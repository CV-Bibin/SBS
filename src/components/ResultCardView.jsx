import React, { useState, useEffect } from 'react';
import { ExternalLink, AlertTriangle, CheckCircle2, Clipboard, X } from 'lucide-react';
import GuidedCheckWizard from './GuidedCheckWizard';


const GRADES = [
    'N/A',
    'Not Satisfying',
    'Somewhat Satisfying',
    'Satisfying',
    'Highly Satisfying',
];

const FLAG_OPTIONS = [
    { id: 'inappropriate', label: 'Inappropriate' },
    { id: 'foreign', label: 'Wrong Language' },
    { id: 'dnl', label: 'Content Unavailable' },
];

function looksLikeSourceCode(text) {
    return /^\s*(import\s+.+\s+from\s+['"]|export\s+(default\s+)?function|const\s+\w+\s*=\s*\()/m.test(
        text
    );
}

export default function ResultCardView({
    card,
    query,
    effectiveLocation,
    onToggleFlag,
    onChangeGrade,
    onPasteRegrade,
    onApplyGuidedResult,
    isRegrading,
}) {
    const [showPasteBox, setShowPasteBox] = useState(false);
    const [manualText, setManualText] = useState('');
    const [pasteWarning, setPasteWarning] = useState('');
    const [zoomedImage, setZoomedImage] = useState(null);
    const [showCheckedContent, setShowCheckedContent] = useState(false);

    useEffect(() => {
        setShowPasteBox(false);
        setManualText('');
        setPasteWarning('');
        setZoomedImage(null);
        setShowCheckedContent(false);
    }, [card.slotId, card.url, card.title]);

    const handleTogglePasteBox = () => {
        setShowPasteBox((prev) => !prev);
        setPasteWarning('');
    };

    const handlePasteFromClipboard = async () => {
        setPasteWarning('');
        try {
            const clipText = await navigator.clipboard.readText();
            if (!clipText?.trim()) {
                setPasteWarning('Clipboard is empty. Copy the open webpage (Ctrl+A, Ctrl+C) first.');
                return;
            }
            if (looksLikeSourceCode(clipText)) {
                setPasteWarning(
                    'Your clipboard currently contains code, not webpage text. Open the link, press Ctrl+A then Ctrl+C, and try again.'
                );
                return;
            }
            setManualText(clipText);
        } catch {
            setPasteWarning('Clipboard access blocked. Click the box below and press Ctrl+V.');
        }
    };

    const borderStyle = card.needsManualCheck
        ? 'border-amber-400 bg-amber-50/20'
        : card.grade !== 'N/A'
            ? 'border-emerald-300 bg-white'
            : 'border-gray-200 bg-white';

    const statusLabel = card.needsManualCheck
        ? 'Manual Check Recommended'
        : card.manualOverride
            ? 'Verified (Manual / Guided)'
            : card.scrapedPage?.isUserPastedLiveContent
                ? 'AI Verified (Live Paste)'
                : `AI Verified (${Math.round((card.confidence ?? 1) * 100)}%)`;

    const hasConstraints =
        (card.matchedConstraints?.length || 0) > 0 || (card.missingConstraints?.length || 0) > 0;

    const checkedInfo = card.scrapedPage || card.inspectionSummary || null;
    const checkedExcerpt =
        card.scrapedPage?.markdownSnippet || card.inspectionSummary?.snippetPreview || '';

    return (
        <div className={`border-2 rounded-md p-3 flex flex-col justify-between h-full ${borderStyle}`}>
            <div>
                <div className="flex items-center justify-between text-xs mb-1">
                    <span className="bg-gray-700 text-white font-bold px-2 py-0.5 rounded-xs">
                        {card.slotId}
                    </span>
                    <span
                        className={`font-semibold ${card.sameAsSlot ? 'text-red-600' : 'text-blue-600'}`}
                    >
                        {card.sameAsText}
                    </span>
                    <span className="text-[11px] text-gray-500 font-medium">{card.resultType}</span>
                </div>

                <p className="text-center text-[11px] italic text-gray-400 mb-2">
                    If result type is missing, assume &quot;Suggested Website&quot;
                </p>

                <div className="border border-gray-200 rounded bg-white p-3 h-48 overflow-y-auto text-sm space-y-2">
                    {card.title && (
                        <div>
                            <div className="font-bold text-gray-700 text-xs">Title:</div>
                            <div className="text-gray-900 font-medium">{card.title}</div>
                        </div>
                    )}

                    {card.url && (
                        <div>
                            <div className="font-bold text-gray-700 text-xs">Original Url:</div>
                            <a
                                href={card.url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-blue-600 hover:underline break-all text-xs inline-flex items-center gap-1"
                            >
                                {card.url}
                                <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                        </div>
                    )}

                    {card.imageUrls?.length > 0 && (
                        <div className="pt-1 space-y-1">
                            <div className="text-[10px] text-gray-400">
                                Click any tile to zoom ({card.imageUrls.length} tiles)
                            </div>
                            <div className="grid grid-cols-4 gap-1.5">
                                {card.imageUrls.map((src, i) => (
                                    <button
                                        key={i}
                                        type="button"
                                        onClick={() => setZoomedImage({ src, index: i + 1 })}
                                        className="p-0 border border-gray-200 rounded overflow-hidden hover:ring-2 hover:ring-blue-400 cursor-zoom-in"
                                    >
                                        <img
                                            src={src}
                                            alt={`tile-${i + 1}`}
                                            className="w-full h-20 object-cover block"
                                        />
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {card.contentText && (
                        <div>
                            <div className="font-bold text-gray-700 text-xs">Content:</div>
                            <div className="text-xs text-gray-700 whitespace-pre-line">{card.contentText}</div>
                        </div>
                    )}
                </div>

                {zoomedImage && (
                    <div
                        className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
                        onClick={() => setZoomedImage(null)}
                    >
                        <div
                            className="relative bg-white rounded-lg p-3 max-w-2xl max-h-[85vh] flex flex-col items-center gap-2"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="w-full flex items-center justify-between text-xs font-semibold text-gray-700">
                                <span>
                                    {card.slotId} — Image Tile #{zoomedImage.index}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setZoomedImage(null)}
                                    className="p-1 rounded hover:bg-gray-100 cursor-pointer"
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            </div>
                            <img
                                src={zoomedImage.src}
                                alt={`tile-zoom-${zoomedImage.index}`}
                                className="max-h-[72vh] max-w-full object-contain rounded"
                            />
                        </div>
                    </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5 mt-3">
                    {FLAG_OPTIONS.map((f) => {
                        const active = (card.flags || []).includes(f.id);
                        return (
                            <button
                                key={f.id}
                                type="button"
                                onClick={() => onToggleFlag(card.slotId, f.id)}
                                className={`text-xs px-2.5 py-1 rounded-full border font-medium transition cursor-pointer ${active
                                        ? 'bg-red-600 text-white border-red-600'
                                        : 'bg-gray-100 text-gray-700 border-gray-300 hover:bg-gray-200'
                                    }`}
                            >
                                {active ? '✓ ' : '+ '}
                                {f.label}
                            </button>
                        );
                    })}

                    {card.url && /^https?:\/\//i.test(card.url) && (
                        <button
                            type="button"
                            onClick={handleTogglePasteBox}
                            disabled={isRegrading}
                            title="Open URL in Chrome, press Ctrl+A then Ctrl+C, and paste here to re-grade"
                            className="ml-auto flex items-center gap-1 text-xs px-2.5 py-1 rounded-full border border-indigo-300 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 font-medium cursor-pointer disabled:opacity-50"
                        >
                            <Clipboard className="w-3 h-3" />
                            {isRegrading ? 'Re-Grading...' : showPasteBox ? 'Close Paste' : 'Paste & Re-Grade'}
                        </button>
                    )}
                </div>

                {showPasteBox && (
                    <div className="mt-2 p-2.5 bg-indigo-50/70 border border-indigo-200 rounded space-y-2">
                        <div className="flex items-center justify-between">
                            <span className="text-[11px] font-medium text-indigo-900">
                                Open site in Chrome → Ctrl+A → Ctrl+C → Paste below
                            </span>
                            <button
                                type="button"
                                onClick={handlePasteFromClipboard}
                                className="text-[11px] px-2 py-0.5 bg-white border border-indigo-300 text-indigo-700 rounded hover:bg-indigo-100 font-medium cursor-pointer"
                            >
                                Read Clipboard
                            </button>
                        </div>
                        {pasteWarning && (
                            <p className="text-[11px] text-amber-800 bg-amber-100 border border-amber-300 rounded px-2 py-1">
                                {pasteWarning}
                            </p>
                        )}
                        <textarea
                            rows={3}
                            value={manualText}
                            onChange={(e) => {
                                setManualText(e.target.value);
                                setPasteWarning('');
                            }}
                            placeholder="Click here and press Ctrl+V to paste live page text..."
                            className="w-full text-xs border border-indigo-300 rounded p-2 bg-white focus:outline-hidden focus:ring-1 focus:ring-indigo-500"
                        />
                        <div className="flex justify-end gap-1.5">
                            <button
                                type="button"
                                onClick={() => {
                                    setManualText('');
                                    setPasteWarning('');
                                    setShowPasteBox(false);
                                }}
                                className="text-xs px-2 py-1 text-gray-600 hover:text-gray-900 cursor-pointer"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                disabled={isRegrading || manualText.trim().length < 20}
                                onClick={async () => {
                                    if (looksLikeSourceCode(manualText)) {
                                        setPasteWarning('This looks like code rather than webpage text.');
                                        return;
                                    }
                                    if (onPasteRegrade) {
                                        await onPasteRegrade(card.slotId, manualText);
                                    }
                                    setManualText('');
                                    setShowPasteBox(false);
                                }}
                                className="text-xs px-2.5 py-1 bg-indigo-600 text-white rounded font-medium disabled:opacity-40 cursor-pointer"
                            >
                                Submit Pasted Text
                            </button>
                        </div>
                    </div>
                )}

                <GuidedCheckWizard
                    card={card}
                    query={query}
                    effectiveLocation={effectiveLocation}
                    onApplyGuidedResult={onApplyGuidedResult}
                    onOpenPasteBox={() => setShowPasteBox(true)}
                />

                <div className="mt-3">
                    <div className="text-xs font-semibold text-gray-700 mb-1">
                        How satisfying is this result?
                    </div>
                    <div className="grid grid-cols-5 gap-1">
                        {GRADES.map((g) => {
                            const selected = card.grade === g;
                            const lockedByFlag = (card.flags || []).length > 0 && g !== 'Not Satisfying';
                            return (
                                <button
                                    key={g}
                                    type="button"
                                    disabled={lockedByFlag}
                                    onClick={() => onChangeGrade(card.slotId, g)}
                                    className={`text-[11px] py-1.5 px-1 rounded border text-center leading-tight cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${selected
                                            ? 'bg-[#3ac552] text-white border-[#2ea843] font-bold'
                                            : 'bg-gray-50 text-gray-700 border-gray-300 hover:bg-gray-100'
                                        }`}
                                >
                                    {g}
                                </button>
                            );
                        })}
                    </div>
                </div>
            </div>
            {(card.aiReason || card.autoNotes?.length > 0 || hasConstraints || checkedInfo) && (
                <div
                    className={`mt-3 p-2.5 rounded text-xs border ${card.needsManualCheck
                            ? 'bg-amber-50 border-amber-300 text-amber-900'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        }`}
                >
                    <div className="flex flex-wrap items-center justify-between gap-1 font-semibold mb-1">
                        <span className="flex items-center gap-1">
                            {card.needsManualCheck ? (
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            ) : (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            )}
                            {statusLabel}
                        </span>
                        <span className="flex items-center gap-1.5">
                            {card.scrapedPage?.source && (
                                <span className="text-[10px] font-mono font-normal px-1.5 py-0.5 rounded bg-white/70 border border-black/10">
                                    {card.scrapedPage.source}
                                </span>
                            )}
                            {card.aiGrade && <span>AI: {card.aiGrade}</span>}
                        </span>
                    </div>

                    {hasConstraints && (
                        <div className="flex flex-wrap gap-1 mb-1.5">
                            {(card.matchedConstraints || []).map((c, idx) => (
                                <span
                                    key={`m-${idx}`}
                                    className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-medium"
                                >
                                    ✓ {c}
                                </span>
                            ))}
                            {(card.missingConstraints || []).map((c, idx) => (
                                <span
                                    key={`x-${idx}`}
                                    className="text-[10px] px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-medium"
                                >
                                    ✗ {c}
                                </span>
                            ))}
                        </div>
                    )}

                    {card.aiReason && <p className="text-[11px] leading-snug">{card.aiReason}</p>}
                    {card.autoNotes?.map((note, idx) => (
            <p key={idx} className="text-[11px] font-medium mt-0.5">
              • {note}
            </p>
          ))}

          {checkedInfo && (
            <div className="mt-1.5 pt-1.5 border-t border-black/10">
              <button
                type="button"
                onClick={() => setShowCheckedContent((p) => !p)}
                className="text-[11px] font-semibold underline cursor-pointer opacity-80 hover:opacity-100"
              >
                {showCheckedContent
                  ? 'Hide Checked Website Data'
                  : `Inspect Checked Website Data (${checkedInfo.source || 'verified'}${
                      checkedInfo.status ? ` • HTTP ${checkedInfo.status}` : ''
                    })`}
              </button>
              {showCheckedContent && (
                <div className="mt-1 p-2 rounded bg-white/85 border border-black/10 text-[10px] font-mono text-gray-700 max-h-28 overflow-y-auto whitespace-pre-wrap">
                  {checkedExcerpt || 'No page text extracted (blocked or non-HTML).'}
                </div>
              )}
            </div>
          )}
        </div>
      )}
        </div>
    );
}