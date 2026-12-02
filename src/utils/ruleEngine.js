/**
 * SBS Version 2.2.3 Deterministic Rule Engine
 * Enforces hard guideline rules before and after AI evaluation,
 * and computes dynamic position-weighted OPR verdicts.
 */

const GRADE_RANK = {
  'N/A': -1,
  'Not Satisfying': 0,
  'Somewhat Satisfying': 1,
  'Satisfying': 2,
  'Highly Satisfying': 3,
};

function capGrade(currentGrade, maxAllowedGrade) {
  if (!currentGrade || currentGrade === 'N/A') return currentGrade;
  if (GRADE_RANK[currentGrade] > GRADE_RANK[maxAllowedGrade]) {
    return maxAllowedGrade;
  }
  return currentGrade;
}

function addUniqueNote(notes, text) {
  if (!text) return notes;
  return notes.includes(text) ? notes : [...notes, text];
}

/**
 * 1. Normalize Query Context (Location & Date rules from Section 2.1)
 */
export function normalizeQueryContext(queryContext = {}) {
  const normalized = { ...queryContext, appliedDefaults: [] };

  // Default location rule (v2.2.3): en-US without city -> Cupertino, California
  const isEnUs = /en[_-]?us|english\s*\(us\)/i.test(normalized.locale || '');
  const hasLocation =
    normalized.location && !/unknown|missing|none/i.test(normalized.location.trim());

  if (!hasLocation && isEnUs) {
    normalized.effectiveLocation = 'Cupertino, California';
    normalized.appliedDefaults.push('Default location applied: Cupertino, California (en-US)');
  } else {
    normalized.effectiveLocation = normalized.location || 'Unknown';
  }

  // Query date validation: implausible (1970-01-01 or future) -> use today's local date
  const todayStr = new Date().toLocaleDateString('en-CA');
  if (normalized.date) {
    const parsedTime = Date.parse(normalized.date);
    const isImplausible =
      isNaN(parsedTime) ||
      normalized.date.startsWith('1970-01-01') ||
      parsedTime > Date.now() + 24 * 60 * 60 * 1000;

    if (isImplausible) {
      normalized.effectiveDate = todayStr;
      normalized.appliedDefaults.push(
        `Implausible date (${normalized.date}) replaced with today (${todayStr})`
      );
    } else {
      normalized.effectiveDate = normalized.date;
    }
  } else {
    normalized.effectiveDate = null;
  }

  return normalized;
}

/**
 * 2. Pre-AI Deterministic Checks (run immediately after parsing .mhtml)
 */
export function runPreAiRules(task) {
  const normalizedContext = normalizeQueryContext(task.queryContext);

  const applyCardPreChecks = (card) => {
    const flags = new Set(card.flags || []);
    let grade = card.grade || 'N/A';
    let needsManualCheck = Boolean(card.needsManualCheck);
    let autoNotes = Array.isArray(card.autoNotes) ? [...card.autoNotes] : [];

    // Missing result type defaults to "Suggested Website"
    const resultType = card.resultType || 'Suggested Website';

    // Rule: Maps result missing distance -> Content Unavailable + Not Satisfying
    if (resultType.toLowerCase() === 'maps') {
      const hasDistance = /\b\d+(\.\d+)?\s*(mi|miles|km|kilometers|m|ft)\b/i.test(
        card.contentText || ''
      );
      if (!hasDistance) {
        flags.add('dnl');
        grade = 'Not Satisfying';
        autoNotes = addUniqueNote(autoNotes, 'Auto-flagged CU: Maps result missing distance.');
      }
    }

    // Rule: Web Images always require quick visual check for the 5 image properties
    if (resultType.toLowerCase() === 'web images') {
      needsManualCheck = true;
      autoNotes = addUniqueNote(
        autoNotes,
        'Manual visual check: verify all 5 Web Image properties & no missing tiles.'
      );
    }

    // Rule: HTTP (non-HTTPS) link -> flag for "Not Secure" check
    if (card.url && card.url.startsWith('http://')) {
      needsManualCheck = true;
      autoNotes = addUniqueNote(
        autoNotes,
        'Warning: Non-HTTPS URL (check for "Not Secure" browser warning -> CU).'
      );
    }

    // Rule: Social/Paywall domains often block scrapers -> flag for quick modal X check
    if (
      card.url &&
      /facebook\.com|instagram\.com|nytimes\.com|wsj\.com|economist\.com/i.test(card.url)
    ) {
      needsManualCheck = true;
      autoNotes = addUniqueNote(
        autoNotes,
        'Check if login/paywall modal can be closed with X; if not -> CU.'
      );
    }

    return {
      ...card,
      resultType,
      flags: Array.from(flags),
      grade,
      needsManualCheck,
      autoNotes,
    };
  };

  return enforceGuidelineRules({
    ...task,
    queryContext: normalizedContext,
    leftCards: (task.leftCards || []).map(applyCardPreChecks),
    rightCards: (task.rightCards || []).map(applyCardPreChecks),
  });
}

/**
 * Deterministic OPR Calculator (Guidelines v2.2.3 Sections 1.1 & 1.2)
 * Priority: 1. Higher grades (weighted heavily by Rank #1 > #2 > #3...)
 *           2. Better ranking of higher-satisfaction results
 *           3. Result-type diversity among useful results (>= Somewhat Satisfying)
 *           4. Quantity alone is NOT rewarded (uses position-weighted normalized scores)
 */
export function computeDynamicOpr(leftCards = [], rightCards = [], missingSideRuleHtml = '') {
  const POSITION_WEIGHTS = [3.0, 2.0, 1.35, 0.95, 0.7, 0.5];
  const getWeight = (rank, idx) => POSITION_WEIGHTS[rank ? rank - 1 : idx] ?? 0.4;

  const leftEmpty = leftCards.length === 0;
  const rightEmpty = rightCards.length === 0;

  // Section 1.2: When a Side is Missing
  if (leftEmpty && rightEmpty) {
    return { suggestedVerdict: 'same', leftScore: 0, rightScore: 0, reason: 'Both sides empty.' };
  }

  if (leftEmpty || rightEmpty) {
    const populatedSide = leftEmpty ? rightCards : leftCards;
    const populatedLabel = leftEmpty ? 'right' : 'left';
    const emptyLabel = leftEmpty ? 'left' : 'right';

    const anyGraded = populatedSide.some((c) => (GRADE_RANK[c.grade] ?? -1) >= 0);
    if (!anyGraded) {
      return {
        suggestedVerdict: null,
        leftScore: 0,
        rightScore: 0,
        reason: 'Waiting for grades on populated side.',
      };
    }

    const requiresSatisfying = /graded Satisfying or Highly Satisfying/i.test(
      missingSideRuleHtml || ''
    );
    const minRank = requiresSatisfying
      ? GRADE_RANK['Satisfying']
      : GRADE_RANK['Somewhat Satisfying'];

    const bestRank = Math.max(...populatedSide.map((c) => GRADE_RANK[c.grade] ?? -1));
    if (bestRank < minRank) {
      return {
        suggestedVerdict: `${emptyLabel}_slightly_better`,
        leftScore: 0,
        rightScore: 0,
        reason: `Missing-side rule: ${populatedLabel} fails threshold -> prefer empty ${emptyLabel} side.`,
      };
    }

    const strength =
      bestRank >= GRADE_RANK['Highly Satisfying']
        ? 'much_better'
        : bestRank >= GRADE_RANK['Satisfying']
        ? 'better'
        : 'slightly_better';

    return {
      suggestedVerdict: `${populatedLabel}_${strength}`,
      leftScore: leftEmpty ? 0 : bestRank,
      rightScore: rightEmpty ? 0 : bestRank,
      reason: `Missing-side rule: ${populatedLabel} meets threshold.`,
    };
  }

  // Section 1.1: Both sides populated — compare position-weighted grades + useful diversity
  const scoreSide = (cards) => {
    let weightedSum = 0;
    let weightTotal = 0;
    let gradedCount = 0;
    const usefulTypes = new Set();

    cards.forEach((c, idx) => {
      const rankVal = GRADE_RANK[c.grade];
      if (rankVal === undefined || rankVal < 0) return;
      gradedCount += 1;
      const w = getWeight(c.rank, idx);
      weightedSum += rankVal * w;
      weightTotal += w;
      if (rankVal >= GRADE_RANK['Somewhat Satisfying']) {
        usefulTypes.add((c.resultType || 'Suggested Website').toLowerCase());
      }
    });

    const avgWeightedGrade = weightTotal > 0 ? weightedSum / weightTotal : 0;
    const diversityBonus = Math.min(0.25, Math.max(0, usefulTypes.size - 1) * 0.12);
    const pos1Rank = GRADE_RANK[cards[0]?.grade] ?? -1;

    return {
      gradedCount,
      pos1Rank,
      usefulTypeCount: usefulTypes.size,
      totalScore: Number((avgWeightedGrade + diversityBonus).toFixed(3)),
    };
  };

  const left = scoreSide(leftCards);
  const right = scoreSide(rightCards);

  if (left.gradedCount === 0 && right.gradedCount === 0) {
    return { suggestedVerdict: null, leftScore: 0, rightScore: 0, reason: 'Cards not graded yet.' };
  }

  const diff = Number((right.totalScore - left.totalScore).toFixed(3));
  const absDiff = Math.abs(diff);

  let suggestedVerdict = 'same';
  if (absDiff >= 0.12) {
    const winner = diff > 0 ? 'right' : 'left';
    const pos1Gap = Math.abs((right.pos1Rank ?? 0) - (left.pos1Rank ?? 0));

    if (absDiff >= 1.15 || (absDiff >= 0.85 && pos1Gap >= 2)) {
      suggestedVerdict = `${winner}_much_better`;
   } else if (absDiff >= 0.42 || (absDiff >= 0.22 && pos1Gap >= 1)) {
      suggestedVerdict = `${winner}_better`;
    } else {
      suggestedVerdict = `${winner}_slightly_better`;
    }
  }

  return {
    suggestedVerdict,
    leftScore: left.totalScore,
    rightScore: right.totalScore,
    leftUsefulTypes: left.usefulTypeCount,
    rightUsefulTypes: right.usefulTypeCount,
    diff,
  };
}

/**
 * 3. Post-AI & Manual Override Enforcement
 * Mirrors "Same as R#/L#" twins, locks flagged cards to Not Satisfying,
 * enforces constraint/advice/stale/interpretation caps, and syncs dynamic OPR.
 */
export function enforceGuidelineRules(task, queryMeta = {}) {
  const allCardsMap = new Map();
  [...(task.leftCards || []), ...(task.rightCards || [])].forEach((c) =>
    allCardsMap.set(c.slotId, c)
  );

  const processCard = (card) => {
    // If this card is a duplicate ("Same as R3"), mirror its twin's flags & grade
    const sourceCard =
      card.sameAsSlot && allCardsMap.has(card.sameAsSlot)
        ? allCardsMap.get(card.sameAsSlot)
        : card;

    const flags = Array.from(new Set(sourceCard.flags || []));
    let grade = sourceCard.grade || 'N/A';
    let confidence = typeof sourceCard.confidence === 'number' ? sourceCard.confidence : 1;
    let needsManualCheck = Boolean(sourceCard.needsManualCheck);
    let autoNotes = Array.isArray(sourceCard.autoNotes) ? [...sourceCard.autoNotes] : [];
    const isManual = Boolean(sourceCard.manualOverride);

    // Hard TryRating UI Rule: ANY flag selected MUST be rated "Not Satisfying"
    if (flags.length > 0) {
      grade = 'Not Satisfying';
    } else if (!isManual && grade !== 'N/A') {
      // Rule: Advice or recommendation queries can NEVER be Highly Satisfying
      if (queryMeta.isAdviceOrRecommendation && grade === 'Highly Satisfying') {
        grade = capGrade(grade, 'Satisfying');
        autoNotes = addUniqueNote(
          autoNotes,
          'Rule Cap: Advice/recommendation query cannot be Highly Satisfying.'
        );
      }

      // Rule: Multiple equal interpretations (no dominant intent) -> cap at Satisfying
      if (
        queryMeta.interpretationType === 'multiple_no_dominant' &&
        grade === 'Highly Satisfying'
      ) {
        grade = capGrade(grade, 'Satisfying');
        autoNotes = addUniqueNote(
          autoNotes,
          'Rule Cap: No dominant interpretation -> max Satisfying.'
        );
      }

      // Rule: Multi-constraint partial match cap
      const missing = Array.isArray(sourceCard.missingConstraints)
        ? sourceCard.missingConstraints.filter(Boolean)
        : [];
      const matched = Array.isArray(sourceCard.matchedConstraints)
        ? sourceCard.matchedConstraints.filter(Boolean)
        : [];
      const totalConstraints = missing.length + matched.length;

      if (missing.length > 0) {
        if (grade === 'Highly Satisfying') {
          grade = capGrade(grade, 'Satisfying');
          autoNotes = addUniqueNote(
            autoNotes,
            `Rule Cap: Missing constraint(s) [${missing.join(', ')}] -> capped at Satisfying.`
          );
        }
        if (totalConstraints >= 2 && missing.length > matched.length) {
          const prev = grade;
          grade = capGrade(grade, 'Somewhat Satisfying');
          if (grade !== prev) {
            autoNotes = addUniqueNote(
              autoNotes,
              `Rule Cap: Over half of constraints missing [${missing.join(', ')}] -> capped at Somewhat Satisfying.`
            );
          }
        }
      }

      // Rule: Stale News (> 3 months older on a current event) capped at Somewhat Satisfying
      if (sourceCard.isStaleCurrentEventNews) {
        grade = capGrade(grade, 'Somewhat Satisfying');
        autoNotes = addUniqueNote(
          autoNotes,
          'Rule Cap: Stale current-event News (>3 months old) -> max Somewhat Satisfying.'
        );
      }
    }

    // Rule: If server scraper was blocked (403/bot wall), cap confidence & require manual check
    if (sourceCard.scrapedPage?.isScraperBlocked || sourceCard.scrapedPage?.scraperBlocked) {
      needsManualCheck = true;
      confidence = Math.min(confidence, 0.75);
    }

    return {
      ...card,
      flags,
      grade,
      confidence,
      needsManualCheck,
      autoNotes,
      manualOverride: isManual,
    };
  };

  const leftCards = (task.leftCards || []).map(processCard);
  const rightCards = (task.rightCards || []).map(processCard);

  // Missing-Side OPR Enforcement (OPR Section 1.2)
  const leftEmpty = leftCards.length === 0;
  const rightEmpty = rightCards.length === 0;
  let oprConstraints = {
    disableAboutTheSame: false,
    allowedSide: null,
    forcedVerdict: null,
    missingSideNotice: '',
  };

  let nextVerdict = task.opr?.verdict || null;

  if (leftEmpty || rightEmpty) {
    oprConstraints.disableAboutTheSame = true;
    const populatedSide = leftEmpty ? rightCards : leftCards;
    const populatedLabel = leftEmpty ? 'right' : 'left';
    const emptyLabel = leftEmpty ? 'left' : 'right';

    const anyGraded = populatedSide.some((c) => (GRADE_RANK[c.grade] ?? -1) >= 0);

    if (anyGraded) {
      const requiresSatisfying = /graded Satisfying or Highly Satisfying/i.test(
        task.missingSideRuleHtml || ''
      );
      const minRank = requiresSatisfying
        ? GRADE_RANK['Satisfying']
        : GRADE_RANK['Somewhat Satisfying'];

      const meetsThreshold = populatedSide.some((c) => (GRADE_RANK[c.grade] ?? -1) >= minRank);

      if (!meetsThreshold) {
        oprConstraints.allowedSide = emptyLabel;
        oprConstraints.forcedVerdict = `${emptyLabel}_slightly_better`;
        oprConstraints.missingSideNotice = `Missing-side rule: ${populatedLabel} side does not meet threshold; prefer the empty ${emptyLabel} side (never choose About the Same).`;
        nextVerdict = oprConstraints.forcedVerdict;
      } else {
        oprConstraints.allowedSide = populatedLabel;
        oprConstraints.missingSideNotice = `Missing-side rule: Prefer the ${populatedLabel} side (do not choose About the Same).`;
        if (nextVerdict === 'same' || nextVerdict?.startsWith(`${emptyLabel}_`)) {
          nextVerdict = null;
        }
      }
    } else {
      oprConstraints.missingSideNotice = `Missing-side rule: Do not choose About the Same when one side has 0 results.`;
    }
  }

  const dynamicOpr = computeDynamicOpr(leftCards, rightCards, task.missingSideRuleHtml);

  // Dynamically update OPR verdict whenever cards were manually changed (or no verdict is set yet)
  if (!oprConstraints.forcedVerdict && !task.opr?.manualVerdictOverride) {
    if ((!nextVerdict || task.opr?.needsCommentRefresh) && dynamicOpr.suggestedVerdict) {
      nextVerdict = dynamicOpr.suggestedVerdict;
    }
  }

  return {
    ...task,
    leftCards,
    rightCards,
    oprConstraints,
    dynamicOpr,
    opr: {
      ...task.opr,
      verdict: nextVerdict,
    },
  };
}

/**
 * 4. Helper when user manually toggles a flag or slider in React UI
 */
export function updateCardRating(task, slotId, { flags, grade }, queryMeta = {}) {
  const applyUpdate = (card) => {
    const nextFlags = flags !== undefined ? flags : card.flags;
    const nextGrade = nextFlags.length > 0 ? 'Not Satisfying' : grade ?? card.grade;
    return {
      ...card,
      flags: nextFlags,
      grade: nextGrade,
      manualOverride: true,
    };
  };

  const updateList = (list) =>
    list.map((card) =>
      card.slotId === slotId || card.sameAsSlot === slotId ? applyUpdate(card) : card
    );

  // Also check if slotId itself had a sameAsSlot twin
  const target = [...(task.leftCards || []), ...(task.rightCards || [])].find(
    (c) => c.slotId === slotId
  );
  const twinId = target?.sameAsSlot;

  const syncTwin = (list) =>
    twinId ? list.map((card) => (card.slotId === twinId ? applyUpdate(card) : card)) : list;

  const updated = {
    ...task,
    leftCards: syncTwin(updateList(task.leftCards || [])),
    rightCards: syncTwin(updateList(task.rightCards || [])),
    opr: {
      ...task.opr,
      manualVerdictOverride: false,
      needsCommentRefresh: true,
    },
  };

  return enforceGuidelineRules(updated, queryMeta);
}