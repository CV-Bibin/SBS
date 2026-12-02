import React, { useMemo, useState } from 'react';
import { RefreshCw, ShieldCheck, Globe, AlertTriangle, ChevronDown, ChevronUp } from 'lucide-react';

const STAGES = [
  '1. Fetch Inside Pages',
  '2. Intent & Indexed Lookup',
  '3. Deep Grade (v2.2.3)',
  '4. OPR Analysis',
];

export default function AnalysisProgressBar({ progress, task }) {
  const [showDetails, setShowDetails] = useState(false);

  const stats = useMemo(() => {
    if (!task) return null;
    const allCards = [...(task.leftCards || []), ...(task.rightCards || [])].filter(
      (c) => !c.sameAsSlot
    );
    const urlCards = allCards.filter((c) => c.url && /^https?:\/\//i.test(c.url));

    let insideReadCount = 0;
    let blockedCount = 0;
    let brokenCount = 0;

    for (const c of urlCards) {
      const info = c.scrapedPage || c.inspectionSummary;
      if (!info) continue;
      if (info.isBroken) brokenCount += 1;
      else if (info.isScraperBlocked) blockedCount += 1;
      else insideReadCount += 1;
    }

    return {
      totalUrls: urlCards.length,
      insideReadCount,
      blockedCount,
      brokenCount,
    };
  }, [task]);

  // Active Deep-Check State
  if (progress?.active) {
    const remainingSec = Math.max(1, progress.estimatedTotalSec - progress.elapsedSec);

    return (
      <section className="bg-white border border-indigo-200 rounded-lg p-4 shadow-xs space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-indigo-900 flex items-center gap-2">
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-600" />
            {progress.detail}
          </span>
          <span className="font-mono text-gray-600">
            Elapsed: <strong>{progress.elapsedSec}s</strong> • Est. remaining:{' '}
            <strong>{remainingSec}s</strong> ({progress.percent}%)
          </span>
        </div>

        <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
          <div
            className="h-full bg-indigo-600 transition-all duration-500 ease-out"
            style={{ width: `${progress.percent}%` }}
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
          {STAGES.map((label, idx) => {
            const done = progress.phaseIndex > idx;
            const current = progress.phaseIndex === idx;
            return (
              <div
                key={label}
                className={`px-2 py-1 rounded text-center font-medium ${
                  done
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : current
                    ? 'bg-indigo-50 text-indigo-700 border border-indigo-300'
                    : 'bg-gray-50 text-gray-400 border border-gray-200'
                }`}
              >
                {done ? '✓ ' : ''}
                {label}
              </div>
            );
          })}
        </div>
      </section>
    );
  }

  // Idle / Ready Verification Summary
  if (!stats) return null;

  return (
    <section className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 shadow-2xs text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            Deep-Check Status: <span className="text-emerald-700">Idle & Ready</span>
          </span>

          <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-full font-medium">
            <Globe className="w-3 h-3" />
            Inside Website Checked: <strong>{stats.insideReadCount}/{stats.totalUrls}</strong>
          </span>

          {stats.blockedCount > 0 && (
            <span className="inline-flex items-center gap-1 bg-amber-50 text-amber-800 border border-amber-300 px-2 py-0.5 rounded-full font-medium">
              <AlertTriangle className="w-3 h-3" />
              Anti-Bot Blocked (Check Manually): <strong>{stats.blockedCount}</strong>
            </span>
          )}

          {stats.brokenCount > 0 && (
            <span className="bg-red-50 text-red-700 border border-red-200 px-2 py-0.5 rounded-full font-medium">
              Broken / 404 Detected: <strong>{stats.brokenCount}</strong>
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowDetails((p) => !p)}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-800 cursor-pointer"
        >
          How Deep-Check Works
          {showDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {showDetails && (
        <div className="mt-2.5 pt-2.5 border-t border-slate-100 grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11px] text-slate-600">
          <div className="bg-slate-50 rounded p-2">
            <strong className="text-slate-800 block mb-0.5">1. Live Inside-Page Reading</strong>
            Opens every unique URL to read full page text, HTTP status (404/redirects), publish
            dates, product stock (JSON-LD), and paywall/visit-limit banners
          </div>
          <div className="bg-slate-50 rounded p-2">
            <strong className="text-slate-800 block mb-0.5">2. Query Research & Blocked Lookup</strong>
            Researches live search intent (dominant vs. secondary meanings, constraints) and checks
            Google&apos;s indexed cache for WAF-blocked sites before grading against SBS v2.2.3.
          </div>
          <div className="bg-slate-50 rounded p-2">
            <strong className="text-slate-800 block mb-0.5">3. Strict Rater Audit Trail</strong>
            Click <em>&quot;Inspect Checked Content&quot;</em> on any card to verify the exact
            inside text the AI read. Blocked sites stay Amber until verified via Guided Check or
            Paste &amp; Re-Grade.
          </div>
        </div>
      )}
    </section>
  );
}