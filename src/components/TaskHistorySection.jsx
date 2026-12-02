import React, { useState, useMemo } from 'react';
import { Search, Clock, History, RefreshCw, LogIn, FolderOpen, ArrowRight } from 'lucide-react';

const VERDICT_LABELS = {
  left_much_better: 'Left Much Better',
  left_better: 'Left Better',
  left_slightly_better: 'Left Slightly Better',
  same: 'About The Same',
  right_slightly_better: 'Right Slightly Better',
  right_better: 'Right Better',
  right_much_better: 'Right Much Better',
};

const FILTER_OPTIONS = [
  { id: 'all', label: 'All Tasks' },
  { id: 'left', label: 'Left Preferred' },
  { id: 'right', label: 'Right Preferred' },
  { id: 'same', label: 'About The Same' },
  { id: 'amber', label: 'Has Amber Checks' },
];

export default function TaskHistorySection({
  user,
  tasks,
  isLoading,
  onLogin,
  onRefresh,
  onSelectTask,
  currentRequestId,
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const [verdictFilter, setVerdictFilter] = useState('all');

  const filteredTasks = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();

    return tasks.filter((t) => {
      const verdict = t.opr?.verdict || '';

      if (verdictFilter === 'left' && !verdict.startsWith('left_')) return false;
      if (verdictFilter === 'right' && !verdict.startsWith('right_')) return false;
      if (verdictFilter === 'same' && verdict !== 'same') return false;
      if (verdictFilter === 'amber') {
        const hasAmber = [...(t.leftCards || []), ...(t.rightCards || [])].some(
          (c) => c.needsManualCheck
        );
        if (!hasAmber) return false;
      }

      if (!q) return true;

      const inQuery = (t.query || '').toLowerCase().includes(q);
      const inId = String(t.requestId || t.id || '').toLowerCase().includes(q);
      const inVerdict = (VERDICT_LABELS[verdict] || '').toLowerCase().includes(q);
      const inCards = [...(t.leftCards || []), ...(t.rightCards || [])].some(
        (c) =>
          (c.title || '').toLowerCase().includes(q) || (c.url || '').toLowerCase().includes(q)
      );

      return inQuery || inId || inVerdict || inCards;
    });
  }, [tasks, searchTerm, verdictFilter]);

  if (!user) {
    return (
      <main className="max-w-3xl mx-auto mt-12 px-4 text-center">
        <div className="bg-white border border-gray-200 rounded-xl p-10 shadow-2xs">
          <History className="w-12 h-12 text-blue-500 mx-auto mb-3" />
          <h2 className="text-xl font-bold text-gray-900">Task History</h2>
          <p className="text-sm text-gray-600 mt-2 max-w-md mx-auto">
            Sign in with Google to automatically save every rated task to Firestore, search past
            queries, and reopen them anytime.
          </p>
          <button
            type="button"
            onClick={onLogin}
            className="mt-5 inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold px-5 py-2.5 rounded-md cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            Sign in with Google to View History
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="max-w-7xl mx-auto px-4 mt-5 space-y-4">
      <section className="bg-white border border-gray-200 rounded-lg p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
              <History className="w-5 h-5 text-blue-600" />
              Saved Task History ({filteredTasks.length}
              {filteredTasks.length !== tasks.length ? ` of ${tasks.length}` : ''})
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Click any task below to reopen its cards, checked website data, and OPR in the
              Workbench.
            </p>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold px-3 py-1.5 rounded-md cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            {isLoading ? 'Refreshing...' : 'Refresh List'}
          </button>
        </div>

        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search by query, Request ID, OPR verdict, card title, or URL..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-gray-50 border border-gray-300 rounded-md focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {FILTER_OPTIONS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setVerdictFilter(f.id)}
                className={`text-xs font-medium px-3 py-1.5 rounded-md border cursor-pointer transition ${
                  verdictFilter === f.id
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-white border border-gray-200 rounded-lg overflow-hidden shadow-2xs">
        {isLoading && tasks.length === 0 ? (
          <div className="py-16 text-center text-sm text-gray-500">
            Loading your saved tasks...
          </div>
        ) : filteredTasks.length === 0 ? (
          <div className="py-16 text-center text-sm text-gray-500 space-y-2">
            <FolderOpen className="w-8 h-8 text-gray-300 mx-auto" />
            <p>
              {searchTerm || verdictFilter !== 'all'
                ? 'No saved tasks match your current search or filter.'
                : 'No saved tasks yet. Load and grade a .mhtml task in the Workbench to save it here.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {filteredTasks.map((item) => {
              const isCurrent =
                currentRequestId && String(item.requestId || item.id) === String(currentRequestId);
              const amberCount = [...(item.leftCards || []), ...(item.rightCards || [])].filter(
                (c) => c.needsManualCheck
              ).length;
              const dateLabel = item.updatedAtMs
                ? new Date(item.updatedAtMs).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : '';

              return (
                <div
                  key={item.id}
                  onClick={() => onSelectTask(item)}
                  className={`p-4 hover:bg-blue-50/50 transition cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    isCurrent ? 'bg-blue-50/70 border-l-4 border-blue-600' : ''
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-gray-900 text-sm">
                        {item.query || '(Untitled Query)'}
                      </span>
                      {isCurrent && (
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-blue-600 text-white">
                          Open Now
                        </span>
                      )}
                      {amberCount > 0 && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">
                          {amberCount} Amber
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-gray-500">
                      <span className="font-mono">ID: {item.requestId || item.id}</span>
                      <span>
                        Cards: <strong>L:{item.leftCards?.length || 0}</strong> /{' '}
                        <strong>R:{item.rightCards?.length || 0}</strong>
                      </span>
                      {item.queryContext?.effectiveLocation && (
                        <span>Location: {item.queryContext.effectiveLocation}</span>
                      )}
                      {dateLabel && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          {dateLabel}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {item.opr?.verdict ? (
                      <span className="text-xs font-semibold px-2.5 py-1 rounded bg-emerald-100 text-emerald-800">
                        {VERDICT_LABELS[item.opr.verdict] || item.opr.verdict}
                      </span>
                    ) : (
                      <span className="text-xs px-2.5 py-1 rounded bg-gray-100 text-gray-500">
                        No OPR
                      </span>
                    )}

                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600">
                      Reopen <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}