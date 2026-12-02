import React, { useState } from 'react';
import { Copy, Check, RefreshCw } from 'lucide-react';

const OPR_OPTIONS = [
  { value: 'left_much_better', label: 'Much Better', side: 'Left', bg: 'bg-[#228b22] text-white' },
  { value: 'left_better', label: 'Better', side: 'Left', bg: 'bg-[#78de78] text-gray-900' },
  {
    value: 'left_slightly_better',
    label: 'Slightly Better',
    side: 'Left',
    bg: 'bg-[#d3ffd3] text-gray-900',
  },
  { value: 'same', label: 'About The Same', side: 'Neutral', bg: 'bg-[#f7fff7] text-gray-900' },
  {
    value: 'right_slightly_better',
    label: 'Slightly Better',
    side: 'Right',
    bg: 'bg-[#d3ffd3] text-gray-900',
  },
  { value: 'right_better', label: 'Better', side: 'Right', bg: 'bg-[#78de78] text-gray-900' },
  { value: 'right_much_better', label: 'Much Better', side: 'Right', bg: 'bg-[#228b22] text-white' },
];

export default function OprSection({
  opr,
  oprConstraints,
  dynamicOpr,
  isRefreshingOpr,
  onRefreshOpr,
  onSelectVerdict,
  onChangeComment,
}) {
  const [copied, setCopied] = useState(false);

  const commentText = opr?.comment || '';
  const wordCount = commentText.trim().split(/\s+/).filter(Boolean).length;

  const copyComment = () => {
    if (!commentText) return;
    navigator.clipboard.writeText(commentText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <section className="bg-white border border-gray-200 rounded-lg p-5 shadow-2xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="text-lg font-bold text-gray-900">Overall Preference</h3>
          {dynamicOpr && (dynamicOpr.leftScore > 0 || dynamicOpr.rightScore > 0) && (
            <span className="text-[11px] font-mono bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
              Weighted Score — L: <strong>{dynamicOpr.leftScore}</strong> | R:{' '}
              <strong>{dynamicOpr.rightScore}</strong>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {opr?.needsCommentRefresh && (
            <span className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-300 px-2.5 py-1 rounded">
              Card grades changed
            </span>
          )}
          <button
            onClick={onRefreshOpr}
            disabled={isRefreshingOpr}
            className="flex items-center gap-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-300 text-xs font-semibold px-3 py-1.5 rounded cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingOpr ? 'animate-spin' : ''}`} />
            {isRefreshingOpr ? 'Updating OPR...' : 'Refresh OPR & Comment'}
          </button>
        </div>
      </div>

      {oprConstraints?.missingSideNotice && (
        <div className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 px-3 py-1.5 rounded">
          {oprConstraints.missingSideNotice}
        </div>
      )}

      <div className="grid grid-cols-7 gap-1.5">
        {OPR_OPTIONS.map((opt) => {
          const isSelected = opr?.verdict === opt.value;
          const isDisabled =
            (opt.value === 'same' && oprConstraints?.disableAboutTheSame) ||
            (Boolean(oprConstraints?.forcedVerdict) &&
              opt.value !== oprConstraints.forcedVerdict) ||
            (Boolean(oprConstraints?.allowedSide) &&
              !opt.value.startsWith(`${oprConstraints.allowedSide}_`));

          return (
            <button
              key={opt.value}
              disabled={isDisabled}
              onClick={() => onSelectVerdict(opt.value)}
              className={`py-3 px-2 rounded border text-center transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                opt.bg
              } ${
                isSelected
                  ? 'ring-2 ring-blue-600 border-blue-600 font-bold shadow-sm'
                  : 'border-gray-300 opacity-85 hover:opacity-100'
              }`}
            >
              <div className="text-[10px] uppercase opacity-75">{opt.side}</div>
              <div className="text-xs sm:text-sm mt-0.5">{opt.label}</div>
            </button>
          );
        })}
      </div>

      <div>
        <div className="flex items-center justify-between mb-1">
          <label className="text-sm font-semibold text-gray-800">Your comment</label>
          <button
            onClick={copyComment}
            className="flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-800 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied!' : 'Copy Comment'}
          </button>
        </div>
        <textarea
          rows={4}
          value={commentText}
          onChange={(e) => onChangeComment(e.target.value)}
          className="w-full border border-gray-300 rounded-md p-3 text-sm focus:outline-hidden focus:ring-2 focus:ring-blue-500"
          placeholder="State presumed search intent, compare Left vs Right results, and justify preference (20+ words)..."
        />
        <p
          className={`text-xs mt-1 font-medium ${
            wordCount >= 20 ? 'text-emerald-700' : 'text-amber-700'
          }`}
        >
          Word count: {wordCount} {wordCount < 20 ? '(Minimum 20 words required)' : '✓'}
        </p>
      </div>
    </section>
  );
}