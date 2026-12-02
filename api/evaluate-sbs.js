import Groq from 'groq-sdk';
import { GoogleGenAI } from '@google/genai';
import { CORE_VALIDATION_RULES } from './_guidelines/coreValidation.js';
import { buildCardRubric, buildBatchRubric } from './_guidelines/satisfactionRubric.js';
import { OPR_RUBRIC } from './_guidelines/oprRubric.js';

try {
  const dotenv = await import('dotenv');
  dotenv.default.config({ path: '.env.local' });
  dotenv.default.config();
} catch {
  // On Vercel, env vars are injected automatically
}

export const config = {
  maxDuration: 60,
};

const VALID_FLAGS = new Set(['inappropriate', 'foreign', 'dnl']);
const GRADE_RANK = {
  'Not Satisfying': 0,
  'Somewhat Satisfying': 1,
  'Satisfying': 2,
  'Highly Satisfying': 3,
};
const RANK_TO_GRADE = ['Not Satisfying', 'Somewhat Satisfying', 'Satisfying', 'Highly Satisfying'];

function capGrade(grade, maxGrade) {
  const rank = GRADE_RANK[grade];
  const maxRank = GRADE_RANK[maxGrade];
  if (rank === undefined || maxRank === undefined) return 'Somewhat Satisfying';
  return rank > maxRank ? maxGrade : grade;
}

function downgradeByOne(grade) {
  const rank = GRADE_RANK[grade];
  if (rank === undefined) return 'Somewhat Satisfying';
  return RANK_TO_GRADE[Math.max(0, rank - 1)];
}

function extractJsonObject(rawText) {
  const withoutThink = (rawText || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const withoutFences = withoutThink
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  const tryParse = (str) => {
    try {
      return JSON.parse(str);
    } catch {
      // Clean trailing commas before } or ] and retry once
      const cleaned = str.replace(/,\s*([}\]])/g, '$1');
      return JSON.parse(cleaned);
    }
  };

  try {
    return tryParse(withoutFences);
  } catch {
    // Fallback: slice from first '{' to last '}'
    const start = withoutFences.indexOf('{');
    const end = withoutFences.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return tryParse(withoutFences.slice(start, end + 1));
      } catch {
        // Fall through to error
      }
    }
    throw new Error(`JSON_PARSE_FAILED: Model returned invalid JSON (${withoutFences.slice(0, 80)})`);
  }
}

// Remember TPD-exhausted models in warm lambda memory to avoid wasting round-trips
// Remember TPD-exhausted or blocked models in warm lambda memory
const exhaustedModelUntil = new Map();

function buildModelChain(primaryModel) {
  const envExtras = (process.env.GROQ_FALLBACK_MODELS || '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);

  // Matches the 3 chat models enabled in your Groq org
  const defaults = [
    primaryModel,
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
  ];

  const candidates = envExtras.length > 0 ? [primaryModel, ...envExtras] : defaults;
  return candidates.filter((m, idx, arr) => m && arr.indexOf(m) === idx);
}

async function callGeminiJsonFallback(systemPrompt, userPayload) {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('All Groq models are unavailable/rate-limited and GEMINI_API_KEY is missing.');
  }
  const gemini = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const geminiModels = ['gemini-3.5-flash-lite', 'gemini-2.5-flash'];
  let lastErr = null;

  for (const gModel of geminiModels) {
    try {
      const res = await gemini.models.generateContent({
        model: gModel,
        contents: JSON.stringify(userPayload),
        config: {
          systemInstruction: systemPrompt,
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      });
      return extractJsonObject(res?.text || '{}');
    } catch (err) {
      lastErr = err;
      console.warn(`Gemini fallback ${gModel} failed:`, err?.message || err);
    }
  }

  throw lastErr || new Error('Gemini JSON fallback failed.');
}

async function callGroqJson(groq, modelName, systemPrompt, userPayload) {
  const chain = buildModelChain(modelName);
  let lastError = null;

  for (const candidateModel of chain) {
    const blockedUntil = exhaustedModelUntil.get(candidateModel) || 0;
    if (Date.now() < blockedUntil) continue;

    try {
      const completion = await groq.chat.completions.create({
        model: candidateModel,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(userPayload) },
        ],
      });
      return extractJsonObject(completion.choices?.[0]?.message?.content || '{}');
    } catch (err) {
      lastError = err;
      const msg = err?.message || '';
      const status = err?.status;

      // Let evaluateCardBatch's payload-shrinker handle 413 Request Too Large
      if (status === 413 || /request too large/i.test(msg)) {
        throw err;
      }

      const isDailyLimit = /tokens per day|\bTPD\b|requests per day|\bRPD\b/i.test(msg);
      const isRateLimit = status === 429 || /rate limit/i.test(msg);
      const isModelBlockedOrMissing =
        status === 403 ||
        status === 404 ||
        /model_permission_blocked|blocked at the organization|model.*(not found|decommissioned|does not exist)/i.test(
          msg
        );

      if (isDailyLimit || isModelBlockedOrMissing) {
        // Cool down for 15 minutes in warm memory and fail over immediately
        exhaustedModelUntil.set(candidateModel, Date.now() + 15 * 60 * 1000);
        console.warn(`Skipping ${candidateModel} (TPD/blocked/missing):`, msg);
        continue;
      }

      if (isRateLimit) {
        // Per-minute burst limit (TPM/RPM) -> try next model immediately
        console.warn(`Skipping ${candidateModel} (TPM/RPM burst):`, msg);
        continue;
      }

      const isJsonError =
   err instanceof SyntaxError ||
   /JSON_PARSE_FAILED|json_validate_failed|response_format|Expected property name|Unexpected token/i.test(
     msg
   );

 if (status >= 500 || isJsonError) {
   console.warn(`Transient/JSON error on ${candidateModel}, falling back:`, msg);
   continue;
 }

      throw err;
    }
  }

  // Final high-accuracy safety net: Gemini 2.5 Flash JSON mode
  if (process.env.GEMINI_API_KEY) {
    console.warn('All Groq models skipped; routing call to Gemini 2.5 Flash fallback.');
    return callGeminiJsonFallback(systemPrompt, userPayload);
  }

  throw lastError || new Error('All configured LLM models failed.');
}

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      results[current] = await fn(items[current], current);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Shared deterministic post-processor for any graded card (single or batched).
 */
function normalizeEvaluatedCard(card, raw, pageContext, queryAnalysis, taskContext = {}) {
  const isLivePaste = Boolean(pageContext?.isUserPastedLiveContent);

  let flags = Array.isArray(raw?.flags)
    ? Array.from(new Set(raw.flags.filter((f) => VALID_FLAGS.has(f))))
    : [];

  let needsManualCheck = Boolean(raw?.needsManualCheck);
  if (
    !isLivePaste &&
    pageContext?.isScraperBlocked &&
    !pageContext?.isBroken &&
    !pageContext?.isSoft404OrParked
  ) {
    flags = flags.filter((f) => f !== 'dnl');
    needsManualCheck = true;
  }

  // Section 2.1: Missing query date or non-en-US location when strictly required -> dnl
  const isEnUs = /en[_-]?us|english\s*\(us\)/i.test(taskContext.locale || '');
  const hasDate = Boolean(taskContext.effectiveDate);
  const hasLocation =
    Boolean(taskContext.effectiveLocation) &&
    !/unknown|missing|none/i.test(taskContext.effectiveLocation);

  if (queryAnalysis.requiresDate && !hasDate) {
    flags = Array.from(new Set([...flags, 'dnl']));
  }
  if (queryAnalysis.requiresLocation && !isEnUs && !hasLocation) {
    flags = Array.from(new Set([...flags, 'dnl']));
  }

  // Section 6 Note 4: News article dated > 3 months NEWER than query date -> dnl + Not Satisfying
  const isNewsCard =
    (card.resultType || '').toLowerCase().includes('news') ||
    queryAnalysis.intentType === 'news_event';
  const pubMatch = (pageContext?.snippet || '').match(/PublishedDate:\s*([^\s|]+)/i);
  if (isNewsCard && pubMatch?.[1] && taskContext.effectiveDate) {
    const pubMs = Date.parse(pubMatch[1]);
    const queryMs = Date.parse(taskContext.effectiveDate);
    const THREE_MONTHS_MS = 92 * 24 * 60 * 60 * 1000;
    if (!isNaN(pubMs) && !isNaN(queryMs) && pubMs - queryMs > THREE_MONTHS_MS) {
      flags = Array.from(new Set([...flags, 'dnl']));
    }
  }

  let grade = GRADE_RANK[raw?.grade] !== undefined ? raw.grade : 'Somewhat Satisfying';

  if (flags.length > 0 || raw?.interpretationMatch === 'off_topic') {
    grade = 'Not Satisfying';
  } else {
    if (queryAnalysis.isAdviceOrRecommendation) {
      grade = capGrade(grade, 'Satisfying');
    }
    if (queryAnalysis.hasDominantInterpretation === false) {
      grade = capGrade(grade, 'Satisfying');
    }
    if (raw?.interpretationMatch === 'secondary') {
      grade = capGrade(grade, 'Somewhat Satisfying');
    }
    if (raw?.isStaleCurrentEventNews) {
      grade = capGrade(grade, 'Somewhat Satisfying');
    }
    if (typeof raw?.degreesOfSeparation === 'number') {
      if (raw.degreesOfSeparation === 1) grade = capGrade(grade, 'Satisfying');
      if (raw.degreesOfSeparation >= 2) grade = capGrade(grade, 'Somewhat Satisfying');
    }
    if (
      Array.isArray(raw?.constraintsMissed) &&
      raw.constraintsMissed.length > 0 &&
      queryAnalysis.intentType !== 'navigational'
    ) {
      grade = capGrade(grade, 'Satisfying');
    }
    if (raw?.localePenalty === 'wrong_locale_ns') {
      grade = 'Not Satisfying';
    } else if (raw?.localePenalty === 'mild_minus_1') {
      grade = downgradeByOne(grade);
    }
  }

  if (
    (card.resultType || '').toLowerCase() === 'web images' ||
    (card.url || '').startsWith('http://')
  ) {
    needsManualCheck = true;
  }

  return {
    slotId: card.slotId,
    flags,
    grade,
    matchedConstraints: Array.isArray(raw?.constraintsMet) ? raw.constraintsMet : [],
    missingConstraints: Array.isArray(raw?.constraintsMissed) ? raw.constraintsMissed : [],
    confidence: typeof raw?.confidence === 'number' ? raw.confidence : 0.85,
    needsManualCheck,
    isStaleCurrentEventNews: Boolean(raw?.isStaleCurrentEventNews),
    reason: raw?.reason || '',
  };
}

/**
 * PASS 1: Research & classify the query using Gemini + Google Search (with Groq fallback).
 */
async function analyzeQueryIntent(task, groq, modelName) {
  const locale = task.queryContext?.locale || 'en-US';
  const location = task.queryContext?.effectiveLocation || 'Unknown';
  const date = task.queryContext?.effectiveDate || null;

  const prompt = `Analyze this Search SBS query for grading under Search Satisfaction Guidelines v2.2.3.
Query: "${task.query}"
Locale: ${locale}
Location: ${location}
Date: ${date || 'missing'}

Return valid JSON ONLY:
{
  "presumedIntent": "1-2 sentence explanation of what most users want",
  "intentType": "navigational | factual_exact | knowledge_learn | advice_recommendation | local_business | product | news_event | media | general_info",
  "isAdviceOrRecommendation": false,
  "hasDominantInterpretation": true,
  "dominantInterpretation": "primary meaning",
  "secondaryInterpretations": [],
  "requiredQueryConstraints": ["every explicit constraint in query, e.g. 2 bedroom, for sale, city1, city2"],
  "localeSensitivity": "explicit | implicit | mild | none",
  "requiresLocation": false,
  "requiresDate": false,
  "idealResultDescription": "what would earn Highly Satisfying"
}`;

  if (process.env.GEMINI_API_KEY) {
    try {
      const gemini = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const groundingPromise = gemini.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: { tools: [{ googleSearch: {} }] },
      });
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Gemini grounding timed out')), 12000)
      );
      const res = await Promise.race([groundingPromise, timeoutPromise]);
      if (res?.text) {
        return extractJsonObject(res.text);
      }
    } catch {
      // Fall back to Groq query analysis below
    }
  }

  return callGroqJson(
    groq,
    modelName,
    'You are a Search Quality Rater query analyst. Output valid JSON only.',
    { prompt }
  );
}

/**
 * TIER 2: Batched Gemini urlContext + googleSearch fallback ONLY for bot-blocked URLs
 * (with Tavily Search fallback if Gemini is unavailable).
 */
async function lookupBlockedUrlsWithGemini(primaryCards, scrapedPages) {
  const blockedCards = primaryCards.filter(
    (c) =>
      c.url &&
      /^https?:\/\//i.test(c.url) &&
      scrapedPages[c.url]?.isScraperBlocked &&
      !scrapedPages[c.url]?.isUserPastedLiveContent
  );

  if (blockedCards.length === 0) return {};

  const uniqueTargets = [];
  const seen = new Set();
  for (const c of blockedCards) {
    if (seen.has(c.url)) continue;
    seen.add(c.url);
    uniqueTargets.push({ url: c.url, title: c.title || '' });
  }

  if (process.env.GEMINI_API_KEY) {
    const prompt = `Our direct server fetch was blocked by anti-bot/WAF on these URLs. Use URL context and Google Search to inspect or retrieve indexed details for each exact URL (what the page actually offers, locations/cities covered, filters/bedrooms/prices, product stock or business type, freshness/date, or if it appears dead/redirected).

URLs:
${JSON.stringify(uniqueTargets.slice(0, 6))}

Return valid JSON ONLY mapping each exact URL string to a concise 2-3 sentence factual summary:
{
  "summaries": {
    "https://example.com/...": "Summary of actual page content, constraints covered, and any caveats."
  }
}`;

    const gemini = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

    const runGemini = async (tools) => {
      const callPromise = gemini.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: { tools },
      });
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Gemini blocked-URL lookup timed out')), 15000)
      );
      const res = await Promise.race([callPromise, timeoutPromise]);
      const parsed = extractJsonObject(res?.text || '{}');
      return parsed?.summaries && typeof parsed.summaries === 'object' ? parsed.summaries : {};
    };

    try {
      const summaries = await runGemini([{ urlContext: {} }, { googleSearch: {} }]);
      if (Object.keys(summaries).length > 0) return summaries;
    } catch {
      try {
        const summaries = await runGemini([{ googleSearch: {} }]);
        if (Object.keys(summaries).length > 0) return summaries;
      } catch {
        // Fall through to Tavily Search fallback below
      }
    }
  }

  // Fallback: Tavily Search for blocked URLs if Gemini returned empty
  if (process.env.TAVILY_API_KEY) {
    const summaries = {};
    await Promise.all(
      uniqueTargets.slice(0, 4).map(async (target) => {
        try {
          const r = await fetch('https://api.tavily.com/search', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${process.env.TAVILY_API_KEY}`,
            },
            body: JSON.stringify({
              query: `"${target.url}" ${target.title}`.trim(),
              search_depth: 'basic',
              max_results: 2,
            }),
          });
          if (!r.ok) return;
          const d = await r.json();
          const topText = (d?.results || [])
            .map((item) => `${item.title}: ${item.content}`)
            .join(' | ')
            .slice(0, 500);
          if (topText) summaries[target.url] = topText;
        } catch {
          // Ignore individual search failure
        }
      })
    );
    return summaries;
  }

  return {};
}

/**
 * PASS 2 (Single Card): Deep-grade a single unique card (used for 1-card Paste & Re-Grade).
 */
async function evaluateSingleCard(
  card,
  scrapedPage,
  tier2Summary,
  task,
  queryAnalysis,
  groq,
  modelName
) {
  const rubric = buildCardRubric(card, queryAnalysis);
  const systemPrompt = `You are an expert TryRating Search SBS v2.2.3 grader. Grade ONE result card deeply against the exact criteria below. Output valid JSON only.

${CORE_VALIDATION_RULES}

${rubric}

CHECKLIST INSTRUCTIONS:
1. Check every item in queryAnalysis.requiredQueryConstraints against the card AND scrapedPage/indexedSummary. List which ones are met vs missed.
2. Check interpretationMatch ("dominant", "secondary", "equal_ambiguous", or "off_topic").
3. Check degreesOfSeparation (0 = exact entity/answer, 1 = one step away, 2+ = multiple hops).
4. Check localePenalty ("none", "mild_minus_1", or "wrong_locale_ns").
5. Only THEN assign preliminaryGrade and final grade. Do NOT give "Highly Satisfying" if required constraints are missed, if it's an advice/recommendation query, if there is no dominant interpretation, or if it's merely one of many generic aggregators.

Return JSON ONLY:
{
  "slotId": "${card.slotId}",
  "flags": [],
  "constraintsMet": [],
  "constraintsMissed": [],
  "interpretationMatch": "dominant",
  "degreesOfSeparation": 0,
  "localePenalty": "none",
  "isStaleCurrentEventNews": false,
  "needsManualCheck": false,
  "confidence": 0.9,
  "grade": "Satisfying",
  "reason": "2-3 concise sentences explaining constraints met/missed, source quality, and why this exact grade applies."
}`;

  const isLivePaste = Boolean(scrapedPage?.isUserPastedLiveContent);
  const maxSnippetChars = isLivePaste ? 4500 : 2200;

  const pageContext = scrapedPage
    ? {
      finalUrl: scrapedPage.finalUrl || card.url,
      status: scrapedPage.status ?? null,
      isBroken: Boolean(scrapedPage.isBroken),
      isScraperBlocked: Boolean(scrapedPage.isScraperBlocked),
      isSubscriptionPaywall: Boolean(scrapedPage.isSubscriptionPaywall),
      isSoft404OrParked: Boolean(scrapedPage.isSoft404OrParked),
      isUserPastedLiveContent: isLivePaste,
      indexedFallbackSummary: tier2Summary || null,
      snippet: (scrapedPage.markdownSnippet || '').slice(0, maxSnippetChars),
    }
    : null;

  const taskContext = {
    locale: task.queryContext?.locale || 'en-US',
    effectiveLocation: task.queryContext?.effectiveLocation || 'Unknown',
    effectiveDate: task.queryContext?.effectiveDate || null,
  };

  const raw = await callGroqJson(groq, modelName, systemPrompt, {
    query: task.query,
    ...taskContext,
    queryAnalysis,
    card: {
      slotId: card.slotId,
      rank: card.rank ?? null,
      resultType: card.resultType || 'Suggested Website',
      imageCount: Array.isArray(card.imageUrls) ? card.imageUrls.length : 0,
      title: card.title || '',
      url: card.url || '',
      contentText: (card.contentText || '').slice(0, 1200),
    },
    scrapedPage: pageContext,
  });

  return normalizeEvaluatedCard(card, raw, pageContext, queryAnalysis, taskContext);
}

/**
 * PASS 2 (Batched by Side): Grades a side's primary cards in 1 Groq call to stay under 7,000 ITPM.
 */
async function evaluateCardBatch(
  cards,
  scrapedPages,
  tier2Summaries,
  task,
  queryAnalysis,
  groq,
  modelName
) {
  if (!cards.length) return [];

  const combinedRubric = buildBatchRubric(cards, queryAnalysis);
  const systemPrompt = `You are an expert TryRating Search SBS v2.2.3 grader. Grade EACH result card deeply against the exact criteria below. Output valid JSON only.

${CORE_VALIDATION_RULES}

${combinedRubric}

CHECKLIST INSTRUCTIONS (for EVERY card):
1. Check every item in queryAnalysis.requiredQueryConstraints against the card AND scrapedPage/indexedFallbackSummary. List which ones are met vs missed.
2. Check interpretationMatch ("dominant", "secondary", "equal_ambiguous", or "off_topic").
3. Check degreesOfSeparation (0 = exact entity/answer, 1 = one step away, 2+ = multiple hops).
4. Check localePenalty ("none", "mild_minus_1", or "wrong_locale_ns").
5. Only THEN assign final grade. Do NOT give "Highly Satisfying" if required constraints are missed, if it's an advice/recommendation query, if there is no dominant interpretation, or if it's merely one of many generic aggregators.

Return JSON ONLY:
{
  "cards": [
    {
      "slotId": "L1",
      "flags": [],
      "constraintsMet": [],
      "constraintsMissed": [],
      "interpretationMatch": "dominant",
      "degreesOfSeparation": 0,
      "localePenalty": "none",
      "isStaleCurrentEventNews": false,
      "needsManualCheck": false,
      "confidence": 0.9,
      "grade": "Satisfying",
      "reason": "2-3 concise sentences explaining constraints met/missed, source quality, and why this exact grade applies."
    }
  ]
}`;

  const taskContext = {
    locale: task.queryContext?.locale || 'en-US',
    effectiveLocation: task.queryContext?.effectiveLocation || 'Unknown',
    effectiveDate: task.queryContext?.effectiveDate || null,
  };

  const buildBatchPayload = (maxSnippetChars) => {
    const pageContextMap = new Map();
    const items = cards.map((card) => {
      const scrapedPage = scrapedPages[card.url];
      const isLivePaste = Boolean(scrapedPage?.isUserPastedLiveContent);
      const pageContext = scrapedPage
        ? {
          finalUrl: scrapedPage.finalUrl || card.url,
          status: scrapedPage.status ?? null,
          isBroken: Boolean(scrapedPage.isBroken),
          isScraperBlocked: Boolean(scrapedPage.isScraperBlocked),
          isSubscriptionPaywall: Boolean(scrapedPage.isSubscriptionPaywall),
          isSoft404OrParked: Boolean(scrapedPage.isSoft404OrParked),
          isUserPastedLiveContent: isLivePaste,
          indexedFallbackSummary: tier2Summaries[card.url] || null,
          snippet: (scrapedPage.markdownSnippet || '').slice(0, maxSnippetChars),
        }
        : null;
      pageContextMap.set(card.slotId, pageContext);

      return {
        card: {
          slotId: card.slotId,
          rank: card.rank ?? null,
          resultType: card.resultType || 'Suggested Website',
          imageCount: Array.isArray(card.imageUrls) ? card.imageUrls.length : 0,
          title: card.title || '',
          url: card.url || '',
          contentText: (card.contentText || '').slice(0, 800),
        },
        scrapedPage: pageContext,
      };
    });

    return {
      pageContextMap,
      payload: {
        query: task.query,
        ...taskContext,
        queryAnalysis,
        items,
      },
    };
  };

  let { pageContextMap, payload } = buildBatchPayload(900);
  let batchResult;
  try {
    batchResult = await callGroqJson(groq, modelName, systemPrompt, payload);
  } catch (err) {
    if (err?.status === 413 || /request too large/i.test(err?.message || '')) {
      ({ pageContextMap, payload } = buildBatchPayload(350));
      batchResult = await callGroqJson(groq, modelName, systemPrompt, payload);
    } else {
      throw err;
    }
  }

  const returnedList = Array.isArray(batchResult?.cards) ? batchResult.cards : [];
  const returnedMap = new Map(returnedList.map((c) => [c.slotId, c]));

  return cards.map((card) =>
    normalizeEvaluatedCard(
      card,
      returnedMap.get(card.slotId) || {},
      pageContextMap.get(card.slotId),
      queryAnalysis,
      taskContext
    )
  );
}

/**
 * PASS 3: Dedicated OPR Verdict & Comment Pass.
 */
async function evaluateOpr(task, queryAnalysis, gradedBySlot, groq, modelName) {
  const summarizeSide = (cards = []) =>
    cards.map((c) => {
      const targetId = c.sameAsSlot || c.slotId;
      const g = gradedBySlot.get(targetId);
      return {
        slotId: c.slotId,
        rank: c.rank ?? null,
        sameAsSlot: c.sameAsSlot || null,
        resultType: c.resultType || 'Suggested Website',
        title: (c.title || '').slice(0, 100),
        flags: g?.flags || c.flags || [],
        grade: g?.grade || c.grade || 'N/A',
        reason: g?.reason || c.aiReason || '',
      };
    });

  const leftSummary = summarizeSide(task.leftCards);
  const rightSummary = summarizeSide(task.rightCards);

  const POS_WEIGHTS = [3.0, 2.0, 1.35, 0.95, 0.7, 0.5];
  const computeSideMetrics = (summary) => {
    let weightedSum = 0;
    let weightTotal = 0;
    const usefulTypes = new Set();
    summary.forEach((c, idx) => {
      const val = GRADE_RANK[c.grade];
      if (val === undefined) return;
      const w = POS_WEIGHTS[c.rank ? c.rank - 1 : idx] ?? 0.4;
      weightedSum += val * w;
      weightTotal += w;
      if (val >= 1) usefulTypes.add((c.resultType || 'Suggested Website').toLowerCase());
    });
    return {
      resultCount: summary.length,
      pos1Grade: summary[0]?.grade || 'N/A',
      weightedAvgGrade: weightTotal > 0 ? Number((weightedSum / weightTotal).toFixed(2)) : 0,
      usefulResultTypeCount: usefulTypes.size,
    };
  };

  const sideMetrics = {
    left: computeSideMetrics(leftSummary),
    right: computeSideMetrics(rightSummary),
  };

  const missingSideInfo =
    leftSummary.length === 0 || rightSummary.length === 0
      ? {
        leftCount: leftSummary.length,
        rightCount: rightSummary.length,
        note: 'One side has 0 results; apply Missing-Side rules and NEVER pick "same".',
      }
      : null;

  const systemPrompt = `You are an expert TryRating Overall Preference Rating (OPR) grader.
${OPR_RUBRIC}

Output valid JSON ONLY:
{
  "oprVerdict": "left_much_better | left_better | left_slightly_better | same | right_slightly_better | right_better | right_much_better",
  "oprComment": ">=25 words stating presumed intent, comparing Left vs Right (grades, Pos 1 ranking, diversity), and justifying the verdict."
}`;

  return callGroqJson(groq, modelName, systemPrompt, {
    query: task.query,
    presumedIntent: queryAnalysis.presumedIntent,
    missingSideInfo,
    sideMetrics,
    leftSide: leftSummary,
    rightSide: rightSummary,
  });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!process.env.GROQ_API_KEY) {
    return res.status(500).json({ error: 'GROQ_API_KEY is missing in environment variables' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ error: 'Invalid JSON request body' });
    }
  }

  const {
    task,
    scrapedPages = {},
    regradeSlotId = null,
    oprOnly = false,
    queryAnalysis: cachedAnalysis = null,
  } = body || {};
  if (!task?.query) {
    return res.status(400).json({ error: 'Missing task.query in request body' });
  }

  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
  const modelName = process.env.GROQ_MODEL || 'qwen/qwen3.8-27b';

  try {
    const allCards = [...(task.leftCards || []), ...(task.rightCards || [])];
    const primaryCards = allCards.filter((c) => !c.sameAsSlot);

    // Fast path 1: Recalculate OPR Verdict & Comment only (after manual card edits)
    if (oprOnly) {
      const queryAnalysis =
        cachedAnalysis && cachedAnalysis.presumedIntent
          ? cachedAnalysis
          : await analyzeQueryIntent(task, groq, modelName);

      const gradedBySlot = new Map(
        allCards.map((c) => [
          c.slotId,
          { flags: c.flags || [], grade: c.grade, reason: c.aiReason || '' },
        ])
      );

      const oprResult = await evaluateOpr(task, queryAnalysis, gradedBySlot, groq, modelName);

      return res.status(200).json({
        oprVerdict: oprResult.oprVerdict || null,
        oprComment: oprResult.oprComment || '',
      });
    }

    // Fast path 2: 1-card "Paste & Re-Grade" from live browser text
    if (regradeSlotId) {
      const targetCard = allCards.find((c) => c.slotId === regradeSlotId);
      if (!targetCard) {
        return res.status(400).json({ error: `Card ${regradeSlotId} not found` });
      }

      const pastedSnippet = scrapedPages[targetCard.url]?.markdownSnippet || '';
      if (
        /(human verification|verify you are human|are you a robot|just a moment\.\.\.|cf-browser-verification|403 forbidden|access denied)/i.test(
          pastedSnippet
        ) &&
        pastedSnippet.length < 1500
      ) {
        return res.status(400).json({
          error:
            'Pasted text looks like a verification/block page. Complete the check in Chrome first, then Ctrl+A -> Ctrl+C the loaded page.',
        });
      }

      const queryAnalysis =
        cachedAnalysis && cachedAnalysis.presumedIntent
          ? cachedAnalysis
          : await analyzeQueryIntent(task, groq, modelName);

      const updatedCard = await evaluateSingleCard(
        targetCard,
        scrapedPages[targetCard.url],
        null,
        task,
        queryAnalysis,
        groq,
        modelName
      );

      const gradedBySlot = new Map(
        allCards.map((c) => {
          const isTargetOrTwin = c.slotId === regradeSlotId || c.sameAsSlot === regradeSlotId;
          return [
            c.slotId,
            isTargetOrTwin
              ? { ...updatedCard, slotId: c.slotId }
              : { flags: c.flags || [], grade: c.grade, reason: c.aiReason || '' },
          ];
        })
      );

      const oprResult = await evaluateOpr(task, queryAnalysis, gradedBySlot, groq, modelName);

      return res.status(200).json({
        isAdviceOrRecommendation: Boolean(queryAnalysis.isAdviceOrRecommendation),
        queryAnalysis,
        cards: [updatedCard],
        oprVerdict: oprResult.oprVerdict || null,
        oprComment: oprResult.oprComment || '',
      });
    }

    // Full evaluation: Run Pass 1 (Query Analysis) + Tier 2 (Blocked-URL Gemini/Tavily lookup) in parallel
    const [queryAnalysis, tier2Summaries] = await Promise.all([
      analyzeQueryIntent(task, groq, modelName),
      lookupBlockedUrlsWithGemini(primaryCards, scrapedPages),
    ]);

    // Pass 2: Batch primary cards by side (2 Groq calls total instead of 6-10)
    const leftPrimary = (task.leftCards || []).filter((c) => !c.sameAsSlot);
    const rightPrimary = (task.rightCards || []).filter((c) => !c.sameAsSlot);
    const sideBatches = [leftPrimary, rightPrimary].filter((batch) => batch.length > 0);

    const batchResults = await mapWithConcurrency(sideBatches, 2, (batch) =>
      evaluateCardBatch(
        batch,
        scrapedPages,
        tier2Summaries,
        task,
        queryAnalysis,
        groq,
        modelName
      )
    );
    const evaluatedCards = batchResults.flat();

    const gradedBySlot = new Map(evaluatedCards.map((c) => [c.slotId, c]));

    // Pass 3: Dedicated OPR evaluation
    const oprResult = await evaluateOpr(task, queryAnalysis, gradedBySlot, groq, modelName);

    return res.status(200).json({
      isAdviceOrRecommendation: Boolean(queryAnalysis.isAdviceOrRecommendation),
      queryAnalysis,
      cards: evaluatedCards,
      oprVerdict: oprResult.oprVerdict || null,
      oprComment: oprResult.oprComment || '',
    });
  } catch (err) {
    console.error('SBS Evaluation Error:', err);
    return res.status(err?.status === 429 ? 429 : 500).json({
      error: err?.message || 'Internal evaluation error',
    });
  }
}