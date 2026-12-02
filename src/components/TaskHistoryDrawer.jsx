import React, { useState, useMemo } from 'react';
import { X, Search, Clock, History, RefreshCw } from 'lucide-react';

const VERDICT_LABELS = {
  left_much_better: 'Left Much Better',
  left_better: 'Left Better',
  left_slightly_better: 'Left Slightly Better',
  same: 'About The Same',
  right_slightly_better: 'Right Slightly Better',
  right_better: 'Right Better',
  right_much_better: 'Right Much Better',
};

export default function TaskHistoryDrawer({
  isOpen,
  onClose,
  tasks,
  isLoading,
  onRefresh,
  onSelectTask,
  currentRequestId,
}) {
  const [searchTerm, setSearchTerm] = useState('');

  const filteredTasks = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return tasks;
    return tasks.filter((t) => {
      const inQuery = (t.query || '').toLowerCase().includes(q);
      const inId = String(t.requestId || t.id || '').toLowerCase().includes(q);
      const inVerdict = (VERDICT_LABELS[t.opr?.verdict] || '').toLowerCase().includes(q);
      const inCards = [...(t.leftCards || []), ...(t.rightCards || [])].some(
        (c) =>
          (c.title || '').toLowerCase().includes(q) || (c.url || '').toLowerCase().includes(q)
      );
      return inQuery || inId || inVerdict || inCards;
    });
  }, [tasks, searchTerm]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex justify-end"
      onClick={onClose}
    >
      <aside
        className="w-full max-w-md bg-white h-full shadow-xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-gray-200 flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-gray-900">
            <History className="w-4 h-4 text-blue-600" />
            Saved Tasks ({tasks.length})
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              title="Refresh saved tasks"
              className="p-1.5 rounded hover:bg-gray-100 text-gray-600 cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded hover:bg-gray-100 text-gray-600 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-3 border-b border-gray-200 bg-gray-50">
          <div className="relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search by query, Request ID, verdict, or site..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-gray-300 rounded-md focus:outline-hidden focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
          {isLoading && tasks.length === 0 ? (
            <p className="text-xs text-gray-500 text-center py-10">Loading saved tasks...</p>
          ) : filteredTasks.length === 0 ? (
            <p className="text-xs text-gray-500 text-center py-10">
              {searchTerm
                ? 'No saved tasks match your search.'
                : 'No saved tasks yet. Rated tasks sync automatically when signed in.'}
            </p>
          ) : (
            filteredTasks.map((item) => {
              const isCurrent =
                currentRequestId && String(item.requestId || item.id) === String(currentRequestId);
              const dateLabel = item.updatedAtMs
                ? new Date(item.updatedAtMs).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : '';

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectTask(item);
                    onClose();
                  }}
                  className={`w-full text-left p-3.5 hover:bg-blue-50/50 transition cursor-pointer ${
                    isCurrent ? 'bg-blue-50 border-l-4 border-blue-600' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-semibold text-sm text-gray-900 line-clamp-2">
                      {item.query || '(Untitled Query)'}
                    </div>
                    {item.opr?.verdict && (
                      <span className="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">
                        {VERDICT_LABELS[item.opr.verdict] || item.opr.verdict}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px] text-gray-500">
                    <span className="font-mono">ID: {item.requestId || item.id}</span>
                    <span>•</span>
                    <span>
                      L:{item.leftCards?.length || 0} / R:{item.rightCards?.length || 0}
                    </span>
                    {dateLabel && (
                      <>
                        <span>•</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {dateLabel}
                        </span>
                      </>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}