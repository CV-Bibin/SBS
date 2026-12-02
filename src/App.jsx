import React, { useState, useCallback, useEffect, useRef } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  auth,
  loginWithGoogle,
  logoutUser,
  getCachedUrlData,
  setCachedUrlData,
  saveRatedTask,
  getSavedTasks,
} from './firebase';

import { parseTryRatingMhtml } from './utils/mhtmlParser';
import { runPreAiRules, enforceGuidelineRules, updateCardRating } from './utils/ruleEngine';
import { useFolderWatcher } from './hooks/useFolderWatcher';
import { FolderOpen, Upload } from 'lucide-react';
import HeaderBar from './components/HeaderBar';
import AnalysisProgressBar from './components/AnalysisProgressBar';
import TaskOverviewHeader from './components/TaskOverviewHeader';
import ResultCardView from './components/ResultCardView';
import OprSection from './components/OprSection';
import TaskHistorySection from './components/TaskHistorySection';

const LOCAL_HISTORY_KEY = 'sbs_self_rater_history_v1';
const MAX_LOCAL_TASKS = 50;

function sanitizeCardForLocal(card) {
  const { rawHtml, scrapedPage, ...rest } = card;
  const inspectionSummary = scrapedPage
    ? {
        source: scrapedPage.source || 'unknown',
        status: scrapedPage.status ?? null,
        isBroken: Boolean(scrapedPage.isBroken),
        isScraperBlocked: Boolean(scrapedPage.isScraperBlocked),
        isSubscriptionPaywall: Boolean(scrapedPage.isSubscriptionPaywall),
        isUserPastedLiveContent: Boolean(scrapedPage.isUserPastedLiveContent),
        snippetPreview: (scrapedPage.markdownSnippet || '').slice(0, 450),
      }
    : card.inspectionSummary || null;

  return { ...rest, inspectionSummary };
}

function readLocalTasks() {
  try {
    const raw = localStorage.getItem(LOCAL_HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalTask(taskData, queryMeta = {}) {
  const taskId = String(taskData.requestId || taskData.id || `task_${Date.now()}`);
  const { missingSideRuleHtml, ...restTask } = taskData;

  const entry = {
    ...restTask,
    id: taskId,
    leftCards: (taskData.leftCards || []).map(sanitizeCardForLocal),
    rightCards: (taskData.rightCards || []).map(sanitizeCardForLocal),
    queryMeta,
    updatedAtMs: Date.now(),
  };

  const existing = readLocalTasks().filter(
    (t) => String(t.requestId || t.id) !== taskId
  );
  const nextList = [entry, ...existing].slice(0, MAX_LOCAL_TASKS);

  try {
    localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(nextList));
  } catch {
    // If browser storage quota is tight, trim to newest 20 tasks
    try {
      localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(nextList.slice(0, 20)));
    } catch {
      // Ignore storage quota error
    }
  }
  return nextList;
}

function mergeTaskLists(cloudTasks = [], localTasks = []) {
  const byId = new Map();
  for (const item of [...localTasks, ...cloudTasks]) {
    const key = String(item.requestId || item.id || '');
    if (!key) continue;
    const prev = byId.get(key);
    if (!prev || (item.updatedAtMs || 0) >= (prev.updatedAtMs || 0)) {
      byId.set(key, item);
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0)
  );
}

async function postJsonSafe(endpoint, payload, signal) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  const rawText = await res.text();
  let parsedBody = null;
  try {
    parsedBody = rawText ? JSON.parse(rawText) : null;
  } catch {
    parsedBody = null;
  }

  if (!res.ok) {
    const serverMsg = parsedBody?.error || rawText || `HTTP ${res.status}`;
    throw new Error(`${endpoint} (${res.status}): ${serverMsg}`);
  }

  if (!parsedBody) {
    throw new Error(`${endpoint} returned empty or non-JSON response.`);
  }

  return parsedBody;
}

function stripTaskForApi(parsedTask) {
  const stripForApi = ({ rawHtml, scrapedPage, ...rest }) => rest;
  const { missingSideRuleHtml, ...taskHeader } = parsedTask;
  return {
    ...taskHeader,
    leftCards: (parsedTask.leftCards || []).map(stripForApi),
    rightCards: (parsedTask.rightCards || []).map(stripForApi),
  };
}

export default function App() {
  const [user, setUser] = useState(null);
  const [task, setTask] = useState(null);
  const [queryMeta, setQueryMeta] = useState({});
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [regradingSlot, setRegradingSlot] = useState(null);
  const [isRefreshingOpr, setIsRefreshingOpr] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [activeTab, setActiveTab] = useState('workbench'); // 'workbench' | 'history'
  const [savedTasks, setSavedTasks] = useState(() => readLocalTasks());
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  const [progress, setProgress] = useState({
    active: false,
    phaseIndex: 0,
    percent: 0,
    detail: '',
    startedAt: null,
    aiPhaseStartedAt: null,
    elapsedSec: 0,
    estimatedTotalSec: 18,
  });

  const evalAbortRef = useRef(null);
  const evalSeqRef = useRef(0);
  const lastSavedTaskRef = useRef(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => setUser(u));
    return () => unsub();
  }, []);

  const loadSavedTasks = useCallback(async () => {
    const localList = readLocalTasks();
    if (!user) {
      setSavedTasks(localList);
      return;
    }

    setIsLoadingHistory(true);
    try {
      const cloudList = await getSavedTasks(user.uid, 60);
      setSavedTasks(mergeTaskLists(cloudList, localList));
    } catch (err) {
      console.error('Failed to load cloud tasks, showing local history:', err);
      setSavedTasks(localList);
    } finally {
      setIsLoadingHistory(false);
    }
  }, [user]);

  useEffect(() => {
    loadSavedTasks();
  }, [loadSavedTasks]);

  const persistTask = useCallback(
    async (taskToSave, metaToSave) => {
      const updatedLocal = saveLocalTask(taskToSave, metaToSave);
      setSavedTasks((prev) => mergeTaskLists(prev, updatedLocal));

      if (user) {
        try {
          await saveRatedTask(user.uid, taskToSave, metaToSave);
        } catch (err) {
          console.error('Failed to sync task to Firestore:', err);
        }
      }
    },
    [user]
  );

  const handleSelectSavedTask = useCallback((savedItem) => {
    evalAbortRef.current?.abort();
    setIsEvaluating(false);
    setProgress((prev) => ({ ...prev, active: false }));
    const restoredMeta = savedItem.queryMeta || {};
    setQueryMeta(restoredMeta);
    const enforced = enforceGuidelineRules(savedItem, restoredMeta);
    lastSavedTaskRef.current = enforced;
    setTask(enforced);
    setActiveTab('workbench');
    setStatusMsg(`Loaded saved task: ${savedItem.requestId || savedItem.id}`);
  }, []);

  useEffect(() => {
    return () => evalAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    if (!progress.active || !progress.startedAt) return;
    const interval = setInterval(() => {
      setProgress((prev) => {
        if (!prev.active || !prev.startedAt) return prev;
        const elapsedSec = Math.floor((Date.now() - prev.startedAt) / 1000);

        if (prev.aiPhaseStartedAt) {
          const aiSec = (Date.now() - prev.aiPhaseStartedAt) / 1000;
          let phaseIndex = 1;
          let detail = 'Pass 1: Researching query intent & inspecting blocked URLs (Gemini)...';
          let percent = Math.min(55, 35 + Math.round(aiSec * 4));

          if (aiSec >= 5 && aiSec < 12) {
            phaseIndex = 2;
            detail = 'Pass 2: Grading Left & Right cards against SBS v2.2.3 rules (Groq)...';
            percent = Math.min(82, 55 + Math.round((aiSec - 5) * 3.8));
          } else if (aiSec >= 12) {
            phaseIndex = 3;
            detail = 'Pass 3: Comparing sides & writing OPR comment...';
            percent = Math.min(95, 82 + Math.round((aiSec - 12) * 2));
          }
          return { ...prev, elapsedSec, phaseIndex, detail, percent };
        }

        return { ...prev, elapsedSec };
      });
    }, 500);
    return () => clearInterval(interval);
  }, [progress.active, progress.startedAt]);

  useEffect(() => {
    if (
      !task ||
      isEvaluating ||
      regradingSlot ||
      isRefreshingOpr ||
      task === lastSavedTaskRef.current
    ) {
      return;
    }
    const timer = setTimeout(() => {
      persistTask(task, queryMeta).then(() => {
        lastSavedTaskRef.current = task;
      });
    }, 800);
    return () => clearTimeout(timer);
  }, [task, queryMeta, isEvaluating, regradingSlot, isRefreshingOpr, persistTask]);

  const runAiEvaluation = useCallback(
    async (parsedTask) => {
      if (!parsedTask) return;

      evalAbortRef.current?.abort();
      const controller = new AbortController();
      evalAbortRef.current = controller;
      const evalId = ++evalSeqRef.current;

      const allCards = [...(parsedTask.leftCards || []), ...(parsedTask.rightCards || [])];
      const uniqueUrls = [
        ...new Set(
          allCards
            .filter((c) => !c.sameAsSlot && c.url && /^https?:\/\//i.test(c.url))
            .map((c) => c.url)
        ),
      ];

      const estTotal = Math.max(12, uniqueUrls.length * 1.5 + 11);
      const startedAt = Date.now();

      setIsEvaluating(true);
      setStatusMsg('Inspecting unique destination URLs...');
      setProgress({
        active: true,
        phaseIndex: 0,
        percent: 5,
        detail: `Checking ${uniqueUrls.length} unique URLs (0/${uniqueUrls.length})...`,
        startedAt,
        aiPhaseStartedAt: null,
        elapsedSec: 0,
        estimatedTotalSec: Math.round(estTotal),
      });

      try {
        const scrapedPages = {};
        let urlsDone = 0;

        await Promise.all(
          uniqueUrls.map(async (url) => {
            try {
              if (user) {
                try {
                  const cached = await getCachedUrlData(url);
                  if (cached) {
                    scrapedPages[url] = cached;
                    return;
                  }
                } catch {
                  // Ignore cache read error and fetch fresh
                }
              }

              const data = await postJsonSafe('/api/inspect-url', { url }, controller.signal);
              scrapedPages[url] = data;
              if (user && !data.error) {
                await setCachedUrlData(url, data).catch(() => {});
              }
            } catch (err) {
              if (err.name === 'AbortError') throw err;
              scrapedPages[url] = {
                finalUrl: url,
                status: 0,
                isBroken: false,
                isBlockedOrPaywall: true,
                isScraperBlocked: true,
                error: err.message,
                markdownSnippet: '',
              };
            } finally {
              urlsDone += 1;
              if (evalId === evalSeqRef.current) {
                const urlPct = uniqueUrls.length
                  ? 5 + Math.round((urlsDone / uniqueUrls.length) * 30)
                  : 35;
                setProgress((prev) => ({
                  ...prev,
                  percent: urlPct,
                  detail: `Inspecting URLs (${urlsDone}/${uniqueUrls.length})...`,
                }));
              }
            }
          })
        );

        if (evalId !== evalSeqRef.current) return;

        setStatusMsg('Deep-grading query, cards & OPR against SBS v2.2.3...');
        setProgress((prev) => ({
          ...prev,
          phaseIndex: 1,
          percent: 36,
          aiPhaseStartedAt: Date.now(),
          detail: 'Pass 1: Researching query intent & inspecting blocked URLs (Gemini)...',
        }));

        const aiResult = await postJsonSafe(
          '/api/evaluate-sbs',
          { task: stripTaskForApi(parsedTask), scrapedPages },
          controller.signal
        );

        if (evalId !== evalSeqRef.current) return;
        if (aiResult.error) throw new Error(aiResult.error);

        const nextMeta = {
          isAdviceOrRecommendation: Boolean(aiResult.isAdviceOrRecommendation),
          interpretationType:
            aiResult.queryAnalysis?.hasDominantInterpretation === false
              ? 'multiple_no_dominant'
              : 'dominant',
          queryAnalysis: aiResult.queryAnalysis || null,
        };
        setQueryMeta(nextMeta);

        const aiCardsList = Array.isArray(aiResult.cards) ? aiResult.cards : [];
        const aiMap = new Map(aiCardsList.map((c) => [c.slotId, c]));

        const mergeCard = (card) => {
          const targetId = card.sameAsSlot || card.slotId;
          const aiCard = aiMap.get(targetId);
          const scraped = scrapedPages[card.url];

          if (!aiCard) {
            return {
              ...card,
              needsManualCheck:
                Boolean(card.needsManualCheck) ||
                Boolean(scraped?.isBlockedOrPaywall) ||
                Boolean(scraped?.isScraperBlocked),
              scrapedPage: scraped || null,
            };
          }

          const combinedFlags = Array.from(
            new Set([...(card.flags || []), ...(aiCard.flags || [])])
          );
          const needsManual =
            Boolean(card.needsManualCheck) ||
            Boolean(aiCard.needsManualCheck) ||
            Boolean(scraped?.isBlockedOrPaywall) ||
            Boolean(scraped?.isScraperBlocked) ||
            (typeof aiCard.confidence === 'number' && aiCard.confidence < 0.8);

          return {
            ...card,
            flags: combinedFlags,
            aiFlags: aiCard.flags || [],
            grade: combinedFlags.length > 0 ? 'Not Satisfying' : aiCard.grade || card.grade,
            aiGrade: aiCard.grade || null,
            aiReason: aiCard.reason || '',
            matchedConstraints: aiCard.matchedConstraints || [],
            missingConstraints: aiCard.missingConstraints || [],
            confidence: typeof aiCard.confidence === 'number' ? aiCard.confidence : 1,
            needsManualCheck: needsManual,
            isStaleCurrentEventNews: Boolean(aiCard.isStaleCurrentEventNews),
            scrapedPage: scraped || null,
          };
        };

        const mergedTask = enforceGuidelineRules(
          {
            ...parsedTask,
            leftCards: (parsedTask.leftCards || []).map(mergeCard),
            rightCards: (parsedTask.rightCards || []).map(mergeCard),
            opr: {
              verdict: aiResult.oprVerdict || parsedTask.opr?.verdict || null,
              comment: aiResult.oprComment || parsedTask.opr?.comment || '',
              manualVerdictOverride: false,
              needsCommentRefresh: false,
            },
          },
          nextMeta
        );

        lastSavedTaskRef.current = mergedTask;
        setTask(mergedTask);
        await persistTask(mergedTask, nextMeta);

        const totalSec = ((Date.now() - startedAt) / 1000).toFixed(1);
        setStatusMsg(`Evaluation complete in ${totalSec}s.`);
      } catch (err) {
        if (err.name === 'AbortError' || evalId !== evalSeqRef.current) return;
        console.error(err);
        setStatusMsg(`Error: ${err.message}`);
      } finally {
        if (evalId === evalSeqRef.current) {
          setIsEvaluating(false);
          setProgress((prev) => ({ ...prev, active: false, percent: 100 }));
        }
      }
    },
    [user, persistTask]
  );

  const regradeCardWithText = useCallback(
    async (slotId, pastedText) => {
      if (!task || !pastedText?.trim()) return;
      const allCards = [...(task.leftCards || []), ...(task.rightCards || [])];
      const targetCard = allCards.find((c) => c.slotId === slotId);
      if (!targetCard) return;

      const primarySlotId = targetCard.sameAsSlot || targetCard.slotId;
      const primaryCard = allCards.find((c) => c.slotId === primarySlotId) || targetCard;

      setRegradingSlot(slotId);
      setStatusMsg(`Re-grading ${primarySlotId} from pasted live page text...`);

      try {
        const livePage = {
          finalUrl: primaryCard.url,
          status: 200,
          isBroken: false,
          isBlockedOrPaywall: false,
          isScraperBlocked: false,
          isSubscriptionPaywall: false,
          isSoft404OrParked: false,
          isUserPastedLiveContent: true,
          source: 'user-pasted-live',
          markdownSnippet: pastedText.replace(/\s+/g, ' ').trim().slice(0, 6000),
        };

        const scrapedPages = primaryCard.url ? { [primaryCard.url]: livePage } : {};

        const aiResult = await postJsonSafe('/api/evaluate-sbs', {
          task: stripTaskForApi(task),
          scrapedPages,
          regradeSlotId: primarySlotId,
          queryAnalysis: queryMeta.queryAnalysis || null,
        });

        const aiCard = Array.isArray(aiResult.cards) ? aiResult.cards[0] : null;
        if (!aiCard) throw new Error('No evaluation returned for pasted card.');

        const updateFromPaste = (card) => {
          const cardPrimaryId = card.sameAsSlot || card.slotId;
          if (cardPrimaryId !== primarySlotId) return card;

          const nextFlags = Array.isArray(aiCard.flags) ? aiCard.flags : [];
          const stillNeedsManual =
            Boolean(aiCard.needsManualCheck) ||
            (card.resultType || '').toLowerCase() === 'web images' ||
            (card.url || '').startsWith('http://');

          const cleanedAutoNotes = (card.autoNotes || []).filter(
            (n) => !/login\/paywall modal/i.test(n)
          );

          return {
            ...card,
            flags: nextFlags,
            aiFlags: nextFlags,
            grade: nextFlags.length > 0 ? 'Not Satisfying' : aiCard.grade || card.grade,
            aiGrade: aiCard.grade || null,
            aiReason: aiCard.reason || '',
            matchedConstraints: aiCard.matchedConstraints || [],
            missingConstraints: aiCard.missingConstraints || [],
            confidence: typeof aiCard.confidence === 'number' ? aiCard.confidence : 0.95,
            needsManualCheck: stillNeedsManual,
            isStaleCurrentEventNews: Boolean(aiCard.isStaleCurrentEventNews),
            manualOverride: false,
            autoNotes: cleanedAutoNotes,
            scrapedPage: livePage,
          };
        };

        const nextMeta = {
          isAdviceOrRecommendation: Boolean(aiResult.isAdviceOrRecommendation),
          interpretationType:
            aiResult.queryAnalysis?.hasDominantInterpretation === false
              ? 'multiple_no_dominant'
              : 'dominant',
          queryAnalysis: aiResult.queryAnalysis || queryMeta.queryAnalysis || null,
        };
        setQueryMeta(nextMeta);

        const updatedTask = enforceGuidelineRules(
          {
            ...task,
            leftCards: (task.leftCards || []).map(updateFromPaste),
            rightCards: (task.rightCards || []).map(updateFromPaste),
            opr: {
              verdict: aiResult.oprVerdict || task.opr?.verdict || null,
              comment: aiResult.oprComment || task.opr?.comment || '',
              manualVerdictOverride: false,
              needsCommentRefresh: false,
            },
          },
          nextMeta
        );

        lastSavedTaskRef.current = updatedTask;
        setTask(updatedTask);
        await persistTask(updatedTask, nextMeta);
        setStatusMsg(`${primarySlotId} re-graded from live page text.`);
      } catch (err) {
        console.error(err);
        setStatusMsg(`Re-grade error: ${err.message}`);
      } finally {
        setRegradingSlot(null);
      }
    },
    [task, queryMeta, persistTask]
  );

  const refreshOprOnly = useCallback(async () => {
    if (!task) return;
    setIsRefreshingOpr(true);
    setStatusMsg('Recalculating OPR & comment from current card grades...');
    try {
      const aiResult = await postJsonSafe('/api/evaluate-sbs', {
        task: stripTaskForApi(task),
        oprOnly: true,
        queryAnalysis: queryMeta.queryAnalysis || null,
      });

      const updatedTask = enforceGuidelineRules(
        {
          ...task,
          opr: {
            verdict: aiResult.oprVerdict || task.opr?.verdict || null,
            comment: aiResult.oprComment || task.opr?.comment || '',
            manualVerdictOverride: false,
            needsCommentRefresh: false,
          },
        },
        queryMeta
      );

      lastSavedTaskRef.current = updatedTask;
      setTask(updatedTask);
      await persistTask(updatedTask, queryMeta);
      setStatusMsg('OPR verdict & comment updated.');
    } catch (err) {
      console.error(err);
      setStatusMsg(`OPR refresh error: ${err.message}`);
    } finally {
      setIsRefreshingOpr(false);
    }
  }, [task, queryMeta, persistTask]);

  const handleTaskLoaded = useCallback(
    (rawParsed) => {
      const preChecked = runPreAiRules(rawParsed);
      lastSavedTaskRef.current = preChecked;
      setTask(preChecked);
      setActiveTab('workbench');
      runAiEvaluation(preChecked);
    },
    [runAiEvaluation]
  );

  const { isWatching, folderName, lastFileName, watchError, connectFolder, stopWatching } =
    useFolderWatcher(handleTaskLoaded);

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseTryRatingMhtml(text);
      handleTaskLoaded(parsed);
    } catch (err) {
      setStatusMsg(`Parse Error: ${err.message}`);
    }
  };

  const toggleFlag = useCallback(
    (slotId, flagVal) => {
      setTask((prev) => {
        if (!prev) return prev;
        const current = [...(prev.leftCards || []), ...(prev.rightCards || [])].find(
          (c) => c.slotId === slotId
        );
        if (!current) return prev;

        const currentFlags = current.flags || [];
        const exists = currentFlags.includes(flagVal);
        const nextFlags = exists
          ? currentFlags.filter((f) => f !== flagVal)
          : [...currentFlags, flagVal];

        return updateCardRating(prev, slotId, { flags: nextFlags }, queryMeta);
      });
    },
    [queryMeta]
  );

  const changeGrade = useCallback(
    (slotId, nextGrade) => {
      setTask((prev) => {
        if (!prev) return prev;
        return updateCardRating(prev, slotId, { grade: nextGrade }, queryMeta);
      });
    },
    [queryMeta]
  );

  const applyGuidedResult = useCallback(
    (slotId, { flags, grade, note }) => {
      setTask((prev) => {
        if (!prev) return prev;
        const allCards = [...(prev.leftCards || []), ...(prev.rightCards || [])];
        const target = allCards.find((c) => c.slotId === slotId);
        const twinId = target?.sameAsSlot || null;

        const next = updateCardRating(prev, slotId, { flags, grade }, queryMeta);
        const clearAmber = (list) =>
          list.map((c) => {
            const isMatch =
              c.slotId === slotId ||
              c.sameAsSlot === slotId ||
              (twinId && c.slotId === twinId);
            if (!isMatch) return c;

            const baseNotes = (c.autoNotes || []).filter(
              (n) => !/login\/paywall modal|Guided (Image|Page|Video|Maps) Check:/i.test(n)
            );
            const nextNotes = note ? [...baseNotes, note] : baseNotes;

            return {
              ...c,
              needsManualCheck: false,
              confidence: 1,
              autoNotes: nextNotes,
            };
          });

        return {
          ...next,
          leftCards: clearAmber(next.leftCards || []),
          rightCards: clearAmber(next.rightCards || []),
        };
      });
      setStatusMsg(
        `${slotId} verified via Guided Check — click "Refresh OPR & Comment" to sync comment.`
      );
    },
    [queryMeta]
  );

  const openAllAmberUrls = () => {
    if (!task) return;
    const amberUrls = [
      ...new Set(
        [...(task.leftCards || []), ...(task.rightCards || [])]
          .filter((c) => c.needsManualCheck && c.url && /^https?:\/\//i.test(c.url))
          .map((c) => c.url)
      ),
    ];
    amberUrls.forEach((u) => window.open(u, '_blank', 'noopener,noreferrer'));
  };

  const rowCount = task
    ? Math.max(task.leftCards?.length || 0, task.rightCards?.length || 0)
    : 0;

  return (
    <div className="min-h-screen bg-[#f4f6f9] text-[#23232b] pb-16">
      <HeaderBar
        activeTab={activeTab}
        onChangeTab={(tab) => {
          setActiveTab(tab);
          if (tab === 'history') loadSavedTasks();
        }}
        isWatching={isWatching}
        folderName={folderName}
        watchError={watchError}
        statusMsg={statusMsg}
        user={user}
        onConnectFolder={connectFolder}
        onStopWatching={stopWatching}
        onFileUpload={handleFileUpload}
        onLogin={loginWithGoogle}
        onLogout={logoutUser}
        historyCount={savedTasks.length}
      />

      {activeTab === 'history' && (
        <TaskHistorySection
          user={user}
          tasks={savedTasks}
          isLoading={isLoadingHistory}
          onLogin={loginWithGoogle}
          onRefresh={loadSavedTasks}
          onSelectTask={handleSelectSavedTask}
          currentRequestId={task?.requestId}
        />
      )}

      {activeTab === 'workbench' && (
        <>
          {!task && (
            <main className="max-w-3xl mx-auto mt-16 px-4 text-center">
              <div className="bg-white border-2 border-dashed border-gray-300 rounded-xl p-12">
                <FolderOpen className="w-12 h-12 text-blue-500 mx-auto mb-3" />
                <h1 className="text-xl font-semibold text-gray-900">
                  Load a TryRating Task (.mhtml)
                </h1>
                <p className="text-sm text-gray-600 mt-2 max-w-md mx-auto">
                  Click <strong>Watch Save Folder</strong> to auto-load whenever you press{' '}
                  <kbd className="px-1.5 py-0.5 bg-gray-100 border rounded text-xs">Ctrl+S</kbd> →{' '}
                  <kbd className="px-1.5 py-0.5 bg-gray-100 border rounded text-xs">Enter</kbd> on
                  TryRating, or browse manually below.
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={connectFolder}
                    className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium px-4 py-2 rounded-md cursor-pointer"
                  >
                    <FolderOpen className="w-4 h-4" />
                    Watch Save Folder
                  </button>
                  <label className="flex items-center gap-1.5 bg-gray-100 hover:bg-gray-200 text-gray-800 border border-gray-300 text-sm font-medium px-4 py-2 rounded-md cursor-pointer">
                    <Upload className="w-4 h-4" />
                    Manual Browse (.mhtml)
                    <input
                      type="file"
                      accept=".mhtml,.mht"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            </main>
          )}

          {task && (
            <main className="max-w-7xl mx-auto px-4 mt-5 space-y-5">
              <AnalysisProgressBar progress={progress} task={task} />

              <TaskOverviewHeader
                task={task}
                lastFileName={lastFileName}
                queryMeta={queryMeta}
                isEvaluating={isEvaluating}
                onOpenAllAmberUrls={openAllAmberUrls}
                onReRunAi={() => runAiEvaluation(task)}
              />

              <section className="bg-white border border-gray-300 rounded-lg overflow-hidden shadow-2xs">
                <div className="grid grid-cols-2 bg-gray-100 border-b border-gray-300 text-xs font-bold uppercase tracking-wider text-gray-600">
                  <div className="px-4 py-2 border-r border-gray-300">
                    Left Side ({task.leftCards?.length || 0})
                  </div>
                  <div className="px-4 py-2">Right Side ({task.rightCards?.length || 0})</div>
                </div>

                {Array.from({ length: rowCount }).map((_, idx) => {
                  const left = task.leftCards?.[idx];
                  const right = task.rightCards?.[idx];
                  return (
                    <div
                      key={idx}
                      className="grid grid-cols-1 md:grid-cols-2 border-b border-gray-300 last:border-b-0"
                    >
                      <div className="border-r border-gray-300 p-3">
                        {left ? (
                          <ResultCardView
                            card={left}
                            query={task.query}
                            effectiveLocation={task.queryContext?.effectiveLocation}
                            onToggleFlag={toggleFlag}
                            onChangeGrade={changeGrade}
                            onPasteRegrade={regradeCardWithText}
                            onApplyGuidedResult={applyGuidedResult}
                            isRegrading={regradingSlot === left.slotId}
                          />
                        ) : (
                          <div className="h-full flex items-center justify-center text-xs text-gray-400 italic py-12">
                            No result in this slot
                          </div>
                        )}
                      </div>
                      <div className="p-3">
                        {right ? (
                          <ResultCardView
                            card={right}
                            query={task.query}
                            effectiveLocation={task.queryContext?.effectiveLocation}
                            onToggleFlag={toggleFlag}
                            onChangeGrade={changeGrade}
                            onPasteRegrade={regradeCardWithText}
                            onApplyGuidedResult={applyGuidedResult}
                            isRegrading={regradingSlot === right.slotId}
                          />
                        ) : (
                          <div className="h-full flex items-center justify-center text-xs text-gray-400 italic py-12">
                            No result in this slot
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </section>

              <OprSection
                opr={task.opr}
                oprConstraints={task.oprConstraints}
                dynamicOpr={task.dynamicOpr}
                isRefreshingOpr={isRefreshingOpr}
                onRefreshOpr={refreshOprOnly}
                onSelectVerdict={(verdict) =>
                  setTask((prev) => ({
                    ...prev,
                    opr: { ...prev.opr, verdict, manualVerdictOverride: true },
                  }))
                }
                onChangeComment={(comment) =>
                  setTask((prev) => ({
                    ...prev,
                    opr: { ...prev.opr, comment, needsCommentRefresh: false },
                  }))
                }
              />
            </main>
          )}
        </>
      )}
    </div>
  );
}