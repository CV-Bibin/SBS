import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

export default function TaskOverviewHeader({
  task,
  lastFileName,
  queryMeta,
  isEvaluating,
  onOpenAllAmberUrls,
  onReRunAi,
}) {
  return (
    <section className="bg-white border border-gray-200 rounded-lg p-5 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-gray-100 pb-3 mb-4 text-xs text-gray-500">
        <div className="flex flex-wrap items-center gap-6">
          <div>
            <span className="block uppercase tracking-wider text-[10px]">Task Type</span>
            <span className="font-semibold text-gray-900 text-sm">{task.taskType}</span>
          </div>
          <div>
            <span className="block uppercase tracking-wider text-[10px]">Est. Time</span>
            <span className="font-semibold text-gray-900 text-sm">{task.estimatedTime}</span>
          </div>
          <div>
            <span className="block uppercase tracking-wider text-[10px]">Request ID</span>
            <span className="font-semibold text-gray-900 text-sm">
              {task.requestId || '—'}
            </span>
          </div>
          {lastFileName && (
            <div>
              <span className="block uppercase tracking-wider text-[10px]">Source File</span>
              <span className="font-mono text-gray-700">{lastFileName}</span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onOpenAllAmberUrls}
            className="flex items-center gap-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 text-xs font-semibold px-3 py-1.5 rounded cursor-pointer"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Open All Amber URLs
          </button>
          <button
            onClick={onReRunAi}
            disabled={isEvaluating}
            className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold px-3 py-1.5 rounded cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isEvaluating ? 'animate-spin' : ''}`} />
            {isEvaluating ? 'Evaluating...' : 'Re-Run AI'}
          </button>
        </div>
      </div>

      <h2 className="text-xl font-normal text-gray-900">
        Query: [<strong className="font-bold">{task.query}</strong>]{' '}
        <span className="text-base text-gray-600">
          (Research on{' '}
          <a
            href={task.googleLink}
            target="_blank"
            rel="noreferrer"
            className="text-blue-600 hover:underline font-medium"
          >
            Google
          </a>{' '}
          and{' '}
          <a
            href={task.bingLink}
            target="_blank"
            rel="noreferrer"
            className="text-blue-600 hover:underline font-medium"
          >
            Bing
          </a>
          )
        </span>
      </h2>

      <p className="text-sm text-gray-700 mt-1">{task.queryContext?.raw}</p>

      <div className="flex flex-wrap gap-2 mt-2">
        <span className="text-xs bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded-full">
          Effective Location: <strong>{task.queryContext?.effectiveLocation}</strong>
        </span>
        {task.queryContext?.effectiveDate && (
          <span className="text-xs bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded-full">
            Effective Date: <strong>{task.queryContext.effectiveDate}</strong>
          </span>
        )}
        {queryMeta.isAdviceOrRecommendation && (
          <span className="text-xs bg-purple-100 text-purple-800 px-2.5 py-0.5 rounded-full font-medium">
            Advice/Recommendation Cap Active (Max: Satisfying)
          </span>
        )}
        {queryMeta.interpretationType === 'multiple_no_dominant' && (
          <span className="text-xs bg-purple-100 text-purple-800 px-2.5 py-0.5 rounded-full font-medium">
            No Dominant Interpretation Cap Active (Max: Satisfying)
          </span>
        )}
      </div>
    </section>
  );
}