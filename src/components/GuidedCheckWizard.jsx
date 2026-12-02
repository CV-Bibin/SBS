import React, { useState, useMemo } from 'react';
import {
  HelpCircle,
  ExternalLink,
  CheckCircle2,
  MapPin,
  Image as ImageIcon,
  PlayCircle,
  Lock,
} from 'lucide-react';

function detectWizardMode(card) {
  const rType = (card.resultType || '').toLowerCase();
  const url = (card.url || '').toLowerCase();

  if (rType.includes('image')) return 'images';
  if (rType.includes('map')) return 'maps';
  if (rType.includes('video') || /youtube\.com|youtu\.be|vimeo\.com/.test(url)) return 'video';
  if (
    card.needsManualCheck ||
    card.scrapedPage?.isScraperBlocked ||
    card.scrapedPage?.isBlockedOrPaywall ||
    url.startsWith('http://')
  ) {
    return 'blocked';
  }
  return null;
}

export default function GuidedCheckWizard({
  card,
  query,
  effectiveLocation,
  onApplyGuidedResult,
  onOpenPasteBox,
}) {
  const mode = detectWizardMode(card);
  const [open, setOpen] = useState(false);

  // Web Images state
  const [imgMissing, setImgMissing] = useState(false);
  const [imgWrongSubject, setImgWrongSubject] = useState(false);
  const [imgAgeSpan, setImgAgeSpan] = useState(false);
  const [imgFlawTier, setImgFlawTier] = useState('none'); // 'none' | '1-2' | 'half' | 'most'

  // Blocked / Paywall / Login state
  const [pageStatus, setPageStatus] = useState(''); // 'broken' | 'not_secure' | 'visit_limit' | 'hard_login' | 'nav_login' | 'readable'

  // Video state
  const [vidStatus, setVidStatus] = useState(''); // 'unavailable' | 'off_topic' | 'exact_match' | 'general_good' | 'general_stale'

  // Maps state
  const [mapsIntent, setMapsIntent] = useState('yes'); // 'yes' | 'no'
  const [mapsType, setMapsType] = useState('business'); // 'poi' | 'business'
  const [mapsDistanceTier, setMapsDistanceTier] = useState('closest'); // 'closest' | 'nearby' | 'moderate' | 'too_far'
  const [mapsClosedOpenNearby, setMapsClosedOpenNearby] = useState(false);

  const computed = useMemo(() => {
    if (mode === 'images') {
      if (imgMissing) {
        return {
          flags: ['dnl'],
          grade: 'Not Satisfying',
          note: 'Guided Image Check: Missing/broken image tile -> Content Unavailable + Not Satisfying.',
        };
      }
      if (imgWrongSubject) {
        return {
          flags: [],
          grade: 'Not Satisfying',
          note: 'Guided Image Check: At least one image shows the wrong subject -> Not Satisfying.',
        };
      }
      if (imgFlawTier === 'most') {
        return {
          flags: [],
          grade: 'Not Satisfying',
          note: 'Guided Image Check: Over half of images fail clarity/focus/duplicate checks -> Not Satisfying.',
        };
      }
      if (imgFlawTier === 'half') {
        return {
          flags: [],
          grade: 'Somewhat Satisfying',
          note: 'Guided Image Check: Up to half of images pass all 5 properties -> Somewhat Satisfying.',
        };
      }
      if (imgFlawTier === '1-2' || imgAgeSpan) {
        return {
          flags: [],
          grade: 'Satisfying',
          note: imgAgeSpan
            ? 'Guided Image Check: Images span 10–15+ years / minor flaws -> Satisfying.'
            : 'Guided Image Check: All but 1–2 images pass all 5 properties -> Satisfying.',
        };
      }
      return {
        flags: [],
        grade: 'Highly Satisfying',
        note: 'Guided Image Check: All image tiles pass all 5 visual properties -> Highly Satisfying.',
      };
    }

    if (mode === 'blocked') {
      if (pageStatus === 'broken') {
        return {
          flags: ['dnl'],
          grade: 'Not Satisfying',
          note: 'Guided Page Check: Blank/404/removed/geo-blocked after 2 refreshes -> Content Unavailable.',
        };
      }
      if (pageStatus === 'not_secure') {
        return {
          flags: ['dnl'],
          grade: 'Not Satisfying',
          note: 'Guided Page Check: Browser "Not Secure" or privacy warning -> Content Unavailable.',
        };
      }
      if (pageStatus === 'visit_limit') {
        return {
          flags: ['dnl'],
          grade: 'Not Satisfying',
          note: 'Guided Page Check: Free visit/article limit banner shown -> Content Unavailable.',
        };
      }
      if (pageStatus === 'hard_login') {
        return {
          flags: ['dnl'],
          grade: 'Not Satisfying',
          note: 'Guided Page Check: Unbypassable login/paywall blocking content -> Content Unavailable.',
        };
      }
      if (pageStatus === 'nav_login') {
        return {
          flags: [],
          grade: 'Highly Satisfying',
          note: 'Guided Page Check: Navigational exception — exact requested site requiring login -> Highly Satisfying.',
        };
      }
      return null;
    }

    if (mode === 'video') {
      if (vidStatus === 'unavailable') {
        return {
          flags: ['dnl'],
          grade: 'Not Satisfying',
          note: 'Guided Video Check: Video deleted, private, or unavailable -> Content Unavailable.',
        };
      }
      if (vidStatus === 'off_topic') {
        return {
          flags: [],
          grade: 'Not Satisfying',
          note: 'Guided Video Check: Video does not match query intent -> Not Satisfying.',
        };
      }
      if (vidStatus === 'exact_match') {
        return {
          flags: [],
          grade: 'Highly Satisfying',
          note: 'Guided Video Check: Exact requested video (graded HS regardless of view count).',
        };
      }
      if (vidStatus === 'general_good') {
        return {
          flags: [],
          grade: 'Satisfying',
          note: 'Guided Video Check: Relevant, popular/timely video for general query -> Satisfying.',
        };
      }
      if (vidStatus === 'general_stale') {
        return {
          flags: [],
          grade: 'Somewhat Satisfying',
          note: 'Guided Video Check: Outdated, low-popularity, or loosely related video -> Somewhat Satisfying.',
        };
      }
      return null;
    }

    if (mode === 'maps') {
      if (mapsIntent === 'no') {
        return {
          flags: [],
          grade: 'Not Satisfying',
          note: 'Guided Maps Check: Query does not have local/Maps intent -> Not Satisfying.',
        };
      }
      if (mapsType === 'poi') {
        return {
          flags: [],
          grade: 'Highly Satisfying',
          note: 'Guided Maps Check: Correct Point of Interest (city/park/landmark) -> Highly Satisfying.',
        };
      }

      const rankOrder = ['Not Satisfying', 'Somewhat Satisfying', 'Satisfying', 'Highly Satisfying'];
      let idx =
        mapsDistanceTier === 'closest'
          ? 3
          : mapsDistanceTier === 'nearby'
          ? 2
          : mapsDistanceTier === 'moderate'
          ? 1
          : 0;

      if (mapsClosedOpenNearby && idx > 0) idx -= 1;

      return {
        flags: [],
        grade: rankOrder[idx],
        note: `Guided Maps Check: ${mapsDistanceTier} business${
          mapsClosedOpenNearby ? ' (-1 penalty for Permanently Closed with open branch nearby)' : ''
        } -> ${rankOrder[idx]}.`,
      };
    }

    return null;
  }, [
    mode,
    imgMissing,
    imgWrongSubject,
    imgAgeSpan,
    imgFlawTier,
    pageStatus,
    vidStatus,
    mapsIntent,
    mapsType,
    mapsDistanceTier,
    mapsClosedOpenNearby,
  ]);

  if (!mode) return null;

  const badgeConfig = {
    images: { label: 'Guided Image Check', icon: ImageIcon },
    blocked: { label: 'Guided Page / Login Check', icon: Lock },
    video: { label: 'Guided Video Check', icon: PlayCircle },
    maps: { label: 'Guided Maps Check', icon: MapPin },
  }[mode];

  const Icon = badgeConfig.icon;
  const mapsVerifyUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `${query || card.title || ''} near ${effectiveLocation || ''}`.trim()
  )}`;

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className="w-full flex items-center justify-between text-xs font-semibold px-2.5 py-1.5 rounded border border-blue-200 bg-blue-50/70 text-blue-800 hover:bg-blue-100 cursor-pointer"
      >
        <span className="flex items-center gap-1.5">
          <Icon className="w-3.5 h-3.5" />
          {badgeConfig.label}
        </span>
        <span className="text-[11px] flex items-center gap-1 font-normal">
          <HelpCircle className="w-3 h-3" />
          {open ? 'Hide Guide' : 'Step-by-Step Helper'}
        </span>
      </button>

      {open && (
        <div className="mt-1.5 p-3 rounded border border-blue-200 bg-white text-xs space-y-2.5 shadow-2xs">
          {/* 1. WEB IMAGES WIZARD */}
          {mode === 'images' && (
            <>
              <p className="text-[11px] text-gray-600">
                Inspect every tile above for: <strong>correct subject</strong>,{' '}
                <strong>clarity/crop</strong>, <strong>main focus</strong>,{' '}
                <strong>current/representative look</strong>, and <strong>no duplicates</strong>.
              </p>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={imgMissing}
                  onChange={(e) => setImgMissing(e.target.checked)}
                />
                <span>At least 1 image tile is missing / blank / failed to load</span>
              </label>

              {!imgMissing && (
                <>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={imgWrongSubject}
                      onChange={(e) => setImgWrongSubject(e.target.checked)}
                    />
                    <span>At least 1 image shows the WRONG person / object / subject</span>
                  </label>

                  {!imgWrongSubject && (
                    <>
                      <div className="space-y-1">
                        <div className="font-semibold text-gray-700">
                          How many images are blurry, cut off, duplicated, or have wrong focus?
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {[
                            { id: 'none', label: '0 flaws (All clear & unique)' },
                            { id: '1-2', label: '1–2 flawed tiles' },
                            { id: 'half', label: '3–4 flawed (up to half pass)' },
                            { id: 'most', label: 'More than half flawed' },
                          ].map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setImgFlawTier(opt.id)}
                              className={`text-[11px] px-2 py-1.5 rounded border text-left cursor-pointer ${
                                imgFlawTier === opt.id
                                  ? 'bg-blue-600 text-white border-blue-600 font-semibold'
                                  : 'bg-gray-50 text-gray-700 border-gray-300 hover:bg-gray-100'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={imgAgeSpan}
                          onChange={(e) => setImgAgeSpan(e.target.checked)}
                        />
                        <span>
                          Person shown across a wide 10–15 year age span (caps HS → Satisfying)
                        </span>
                      </label>
                    </>
                  )}
                </>
              )}
            </>
          )}

          {/* 2. BLOCKED / PAYWALL / LOGIN WIZARD */}
          {mode === 'blocked' && (
            <>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] text-gray-600">
                  Open the URL in Chrome (incognito, ad-blocker off). Solve CAPTCHA or click{' '}
                  <strong>X</strong> on popups, then select what you see:
                </p>
                {card.url && (
                  <a
                    href={card.url}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:underline"
                  >
                    Open <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              <div className="space-y-1.5">
                {[
                  {
                    id: 'readable',
                    label: 'Page loads & is readable (after closing X / CAPTCHA) → Use Paste & Re-Grade',
                  },
                  {
                    id: 'broken',
                    label: 'Blank page, 404, parked domain, or geo-blocked (still broken after 2 refreshes)',
                  },
                  {
                    id: 'not_secure',
                    label: 'Browser shows "Not Secure" or privacy/security warning',
                  },
                  {
                    id: 'visit_limit',
                    label: 'Banner/popup says free article/post limit (even if readable right now)',
                  },
                  {
                    id: 'hard_login',
                    label: 'Login or subscription paywall CANNOT be closed with X (blocks content)',
                  },
                  {
                    id: 'nav_login',
                    label: 'Login cannot be closed, BUT user explicitly searched to visit THIS exact site (e.g. "facebook")',
                  },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPageStatus(opt.id)}
                    className={`w-full text-[11px] px-2.5 py-1.5 rounded border text-left cursor-pointer ${
                      pageStatus === opt.id
                        ? 'bg-blue-600 text-white border-blue-600 font-semibold'
                        : 'bg-gray-50 text-gray-700 border-gray-300 hover:bg-gray-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {pageStatus === 'readable' && onOpenPasteBox && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenPasteBox();
                  }}
                  className="w-full py-1.5 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded font-semibold cursor-pointer"
                >
                  Open Paste & Re-Grade Box (Ctrl+A → Ctrl+C on site)
                </button>
              )}
            </>
          )}

          {/* 3. VIDEO WIZARD */}
          {mode === 'video' && (
            <>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] text-gray-600">
                  Open the video briefly (no need to watch the whole thing) and check availability,
                  relevance, views & upload date:
                </p>
                {card.url && (
                  <a
                    href={card.url}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:underline"
                  >
                    Open Video <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              <div className="space-y-1.5">
                {[
                  { id: 'unavailable', label: 'Video is deleted, private, or region-unavailable' },
                  { id: 'off_topic', label: 'Off-topic or video is not what user wanted' },
                  {
                    id: 'exact_match',
                    label: 'Query asked for THIS specific video (e.g. official music video / lecture)',
                  },
                  {
                    id: 'general_good',
                    label: 'General query: relevant, popular/high views, timely & reputable channel',
                  },
                  {
                    id: 'general_stale',
                    label: 'General query: outdated (several years old), low views, or loosely related',
                  },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setVidStatus(opt.id)}
                    className={`w-full text-[11px] px-2.5 py-1.5 rounded border text-left cursor-pointer ${
                      vidStatus === opt.id
                        ? 'bg-blue-600 text-white border-blue-600 font-semibold'
                        : 'bg-gray-50 text-gray-700 border-gray-300 hover:bg-gray-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </>
          )}

          {/* 4. MAPS WIZARD */}
          {mode === 'maps' && (
            <>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] text-gray-600">
                  Grade <strong>only visible card info</strong> (and only the{' '}
                  <strong>1st listing</strong> if multiple appear). User location:{' '}
                  <strong>{effectiveLocation || 'Unknown'}</strong>.
                </p>
                <a
                  href={mapsVerifyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:underline"
                >
                  Check Closer Branches <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setMapsIntent('yes')}
                  className={`flex-1 py-1 rounded border text-[11px] cursor-pointer ${
                    mapsIntent === 'yes'
                      ? 'bg-blue-600 text-white border-blue-600 font-semibold'
                      : 'bg-gray-50 border-gray-300'
                  }`}
                >
                  Has Local/Maps Intent
                </button>
                <button
                  type="button"
                  onClick={() => setMapsIntent('no')}
                  className={`flex-1 py-1 rounded border text-[11px] cursor-pointer ${
                    mapsIntent === 'no'
                      ? 'bg-blue-600 text-white border-blue-600 font-semibold'
                      : 'bg-gray-50 border-gray-300'
                  }`}
                >
                  Non-Maps Intent (e.g. "prime video")
                </button>
              </div>

              {mapsIntent === 'yes' && (
                <>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setMapsType('business')}
                      className={`flex-1 py-1 rounded border text-[11px] cursor-pointer ${
                        mapsType === 'business'
                          ? 'bg-slate-800 text-white border-slate-800 font-semibold'
                          : 'bg-gray-50 border-gray-300'
                      }`}
                    >
                      Business / Store / Chain
                    </button>
                    <button
                      type="button"
                      onClick={() => setMapsType('poi')}
                      className={`flex-1 py-1 rounded border text-[11px] cursor-pointer ${
                        mapsType === 'poi'
                          ? 'bg-slate-800 text-white border-slate-800 font-semibold'
                          : 'bg-gray-50 border-gray-300'
                      }`}
                    >
                      Point of Interest (City / Park / Landmark)
                    </button>
                  </div>

                  {mapsType === 'business' && (
                    <>
                      <div className="grid grid-cols-2 gap-1.5">
                        {[
                          { id: 'closest', label: 'Closest matching branch' },
                          { id: 'nearby', label: 'Nearby (not closest) / Rural / Car dealer' },
                          { id: 'moderate', label: 'Moderately distant (~17 mi / <1 hr)' },
                          { id: 'too_far', label: 'Unreasonably distant (wrong metro/state)' },
                        ].map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setMapsDistanceTier(opt.id)}
                            className={`text-[11px] px-2 py-1.5 rounded border text-left cursor-pointer ${
                              mapsDistanceTier === opt.id
                                ? 'bg-blue-600 text-white border-blue-600 font-semibold'
                                : 'bg-gray-50 text-gray-700 border-gray-300 hover:bg-gray-100'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={mapsClosedOpenNearby}
                          onChange={(e) => setMapsClosedOpenNearby(e.target.checked)}
                        />
                        <span>
                          Card says <strong>Permanently Closed</strong> AND an open branch of the
                          same/similar business is nearby (-1 level; no penalty if unique business)
                        </span>
                      </label>
                    </>
                  )}
                </>
              )}
            </>
          )}

          {/* LIVE GUIDELINE RECOMMENDATION + APPLY BUTTON */}
          {computed && (
            <div className="pt-2 border-t border-gray-200 flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px]">
                <span className="font-semibold text-gray-700">Guideline Result: </span>
                {computed.flags.includes('dnl') && (
                  <span className="bg-red-100 text-red-700 font-bold px-1.5 py-0.5 rounded mr-1">
                    Content Unavailable
                  </span>
                )}
                <span className="bg-emerald-100 text-emerald-800 font-bold px-1.5 py-0.5 rounded">
                  {computed.grade}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  onApplyGuidedResult(card.slotId, computed);
                  setOpen(false);
                }}
                className="inline-flex items-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold px-3 py-1 rounded cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Apply to {card.slotId}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}