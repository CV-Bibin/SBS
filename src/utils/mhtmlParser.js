/**
 * Decodes quoted-printable strings into proper UTF-8 text.
 */
function decodeQuotedPrintable(input) {
  if (!input) return '';
  const cleaned = input.replace(/=(?:\r\n|\n|\r)/g, '');
  const bytes = [];

  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
      bytes.push(parseInt(cleaned.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      const code = cleaned.charCodeAt(i);
      if (code <= 0xff) {
        bytes.push(code);
      } else {
        bytes.push(...new TextEncoder().encode(cleaned[i]));
      }
    }
  }

  return new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(bytes));
}

/**
 * Decodes base64-encoded UTF-8 HTML parts.
 */
function decodeBase64Utf8(input) {
  const clean = input.replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

/**
 * Extracts text from a detached DOMParser document while keeping line breaks for block tags.
 */
function extractTextWithNewlines(doc) {
  if (!doc?.body) return '';
  const clone = doc.body.cloneNode(true);
  clone.querySelectorAll('script, style').forEach((el) => el.remove());
  clone.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  clone
    .querySelectorAll('div, p, li, tr, h1, h2, h3, h4, h5, h6, section, article, blockquote')
    .forEach((el) => {
      el.prepend('\n');
      el.append('\n');
    });

  return (clone.textContent || '')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/**
 * Extracts MIME parts from a Chrome "Webpage, Single File (*.mhtml)" file.
 */
function extractMimeParts(rawMhtml) {
  const boundaryMatch = rawMhtml.match(/boundary=(?:"([^"]+)"|([^\s;\r\n]+))/i);
  const boundaryToken = boundaryMatch?.[1] || boundaryMatch?.[2];
  if (!boundaryToken) {
    throw new Error('Invalid MHTML file: MIME boundary not found.');
  }

  const boundary = `--${boundaryToken}`;
  const rawParts = rawMhtml.split(boundary);
  const cidMap = new Map();
  const assetMap = new Map();
  let mainHtml = '';
  let firstHtml = '';

  for (const part of rawParts) {
    const trimmed = part.trim();
    if (!trimmed || trimmed === '--') continue;

    const splitIndex = trimmed.search(/\r?\n\r?\n/);
    if (splitIndex === -1) continue;

    const headerBlock = trimmed.slice(0, splitIndex);
    const bodyBlock = trimmed.slice(splitIndex).replace(/^\r?\n\r?\n/, '');

    const contentTypeMatch = headerBlock.match(/Content-Type:\s*([^\r\n;]+)/i);
    const contentIdMatch = headerBlock.match(/Content-ID:\s*<([^>]+)>/i);
    const encodingMatch = headerBlock.match(/Content-Transfer-Encoding:\s*([^\r\n]+)/i);
    const locationMatch = headerBlock.match(/Content-Location:\s*([^\r\n]+)/i);

    const contentType = contentTypeMatch ? contentTypeMatch[1].trim().toLowerCase() : '';
    const encoding = encodingMatch ? encodingMatch[1].trim().toLowerCase() : '';
    const contentId = contentIdMatch ? contentIdMatch[1].trim() : null;
    const contentLocation = locationMatch ? locationMatch[1].trim() : '';

    if (contentType === 'text/html') {
      let decodedHtml = bodyBlock;
      if (encoding === 'quoted-printable') {
        decodedHtml = decodeQuotedPrintable(bodyBlock);
      } else if (encoding === 'base64') {
        decodedHtml = decodeBase64Utf8(bodyBlock);
      }

      if (!firstHtml) firstHtml = decodedHtml;
      if (!mainHtml && contentLocation.includes('tryrating.com')) {
        mainHtml = decodedHtml;
      }
      if (contentId) {
     cidMap.set(contentId.toLowerCase(), decodedHtml);
   }
   if (contentLocation && !contentLocation.includes('tryrating.com')) {
     cidMap.set(contentLocation.replace(/^cid:/i, '').toLowerCase(), decodedHtml);
   }
 } else if (contentType.startsWith('image/') && encoding === 'base64') {
   const dataUri = `data:${contentType};base64,${bodyBlock.replace(/\s+/g, '')}`;
   if (contentId) assetMap.set(`cid:${contentId.toLowerCase()}`, dataUri);
   if (contentLocation) assetMap.set(contentLocation.toLowerCase(), dataUri);
 }
  }

  if (!mainHtml) {
    mainHtml = firstHtml || cidMap.values().next().value || '';
  }

  return { mainHtml, cidMap, assetMap };
}

/**
 * Parses the inner iframe HTML of an individual TryRating SBS result card.
 */
function parseResultIframe(iframeHtml, assetMap = new Map()) {
  if (!iframeHtml) {
    return {
      resultType: 'Suggested Website',
      title: '',
      url: '',
      contentText: '',
      imageUrls: [],
      rawHtml: '',
    };
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(iframeHtml, 'text/html');
  const fullText = extractTextWithNewlines(doc);

  const knownTypes = [
    'Suggested Websites',
    'Suggested Website',
    'Websites',
    'Website',
    'Top Hit',
    'Knowledge',
    'Answers',
    'App Store',
    'Apps',
    'Dictionary',
    'Flights',
    'Maps',
    'Movies',
    'Book Store',
    'Books',
    'iTunes Store',
    'Music',
    'TV Show',
    'TV Shows',
    'News',
    'Sports',
    'Stocks',
    'Weather',
    'Web Images',
    'Web Videos',
    'Web Video',
  ];

  let resultType = 'Suggested Website';
  const lines = fullText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length > 0 && knownTypes.some((t) => t.toLowerCase() === lines[0].toLowerCase())) {
    const matchedType = lines[0];
    resultType = /^websites?$/i.test(matchedType) ? 'Suggested Website' : matchedType;
  }

  let title = '';
  let url = '';
  let contentText = '';

  const titleMatch = fullText.match(/Title:\s*\n?([^\n]+)/i);
  if (titleMatch) {
    const candidate = titleMatch[1].trim();
    if (!/^(Original Url|Content):/i.test(candidate)) {
      title = candidate;
    }
  }

  const anchor = doc.querySelector('a[href^="http"]');
  if (anchor) {
    url = anchor.getAttribute('href').trim();
  } else {
    const urlMatch = fullText.match(/Original Url:\s*\n?(https?:\/\/[^\s]+)/i);
    if (urlMatch) url = urlMatch[1].trim();
  }

  const contentMatch = fullText.match(/Content:\s*\n?([\s\S]*)$/i);
  if (contentMatch) {
    contentText = contentMatch[1].trim();
  } else if (!title) {
    title = lines[1] || lines[0] || '';
    contentText = lines.slice(1).join(' | ');
  }

  const imageUrls = Array.from(doc.querySelectorAll('img'))
    .map((img) => {
      const src = img.getAttribute('src')?.trim() || '';
   return assetMap.get(src.toLowerCase()) || src;
    })
    .filter((src) => src && (src.startsWith('http') || src.startsWith('data:image')));

  return {
    resultType,
    title,
    url,
    contentText,
    imageUrls,
    rawHtml: iframeHtml,
  };
}

/**
 * Extracts query and Google/Bing research links across main and CID frames.
 */
function extractQueryAndLinks(mainDoc, cidDocs) {
  let query = '';
  let googleLink = '';
  let bingLink = '';
  const allDocs = [mainDoc, ...cidDocs];

  for (const d of allDocs) {
    if (!googleLink) {
      googleLink = d.querySelector('a[href*="google.com/search"]')?.getAttribute('href') || '';
    }
    if (!bingLink) {
      bingLink = d.querySelector('a[href*="bing.com/search"]')?.getAttribute('href') || '';
    }
    if (!query) {
      const text = extractTextWithNewlines(d);
      const bracketMatch = text.match(/Query:\s*\[([^\]]+)\]/i);
      if (bracketMatch && bracketMatch[1].trim()) {
        query = bracketMatch[1].trim();
      }
    }
  }

  if (!query && (googleLink || bingLink)) {
    try {
      const parsedUrl = new URL(googleLink || bingLink);
      const qParam = parsedUrl.searchParams.get('q');
      if (qParam) query = qParam.trim();
    } catch {
      // Ignore malformed URL
    }
  }

  if (!query) {
    for (const d of allDocs) {
      const text = extractTextWithNewlines(d);
      const lineMatch = text.match(/Query:\s*([^\n(]+)/i);
      if (lineMatch && lineMatch[1].trim() && lineMatch[1].trim() !== '[]') {
        query = lineMatch[1].trim();
        break;
      }
    }
  }

  if (!googleLink && query) {
    googleLink = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
  }
  if (!bingLink && query) {
    bingLink = `https://www.bing.com/search?q=${encodeURIComponent(query)}`;
  }

  return { query, googleLink, bingLink };
}

/**
 * Extracts query context (locale, location, date) from main or CID frames.
 * Properly handles empty locations like "issued this query from on 2022-07-25."
 */
function extractQueryContext(mainDoc, cidDocs) {
  let contextText = '';
  for (const d of [mainDoc, ...cidDocs]) {
    const el = d.querySelector('[data-cy="cy-field-vowel"]');
    if (el && (el.textContent || '').trim()) {
      contextText = (el.textContent || '').replace(/\s+/g, ' ').trim();
      break;
    }
    const bodyText = extractTextWithNewlines(d);
    const match = bodyText.match(/Query Context:\s*([^\n]+)/i);
    if (match) {
      contextText = match[0].trim();
      break;
    }
  }

  const localeMatch = contextText.match(/([a-z]{2}[_-][A-Z]{2}|English\s*\([A-Z]{2}\))/i);
  const dateMatch = contextText.match(/\b(\d{4}-\d{2}-\d{2})\b/);

  let location = null;
  const locationMatch = contextText.match(
    /(?:from|located in)\s+(.*?)(?=\s+on\s+\d{4}-\d{2}-\d{2}|[.\n]|$)/i
  );
  if (locationMatch?.[1]) {
    const cleanedLoc = locationMatch[1].replace(/^[,;\s-]+|[,;\s-]+$/g, '').trim();
    if (
      cleanedLoc &&
      !/^(?:on\s+\d{4}-\d{2}-\d{2}|unknown|missing|none|n\/a)$/i.test(cleanedLoc)
    ) {
      location = cleanedLoc;
    }
  }

  return {
    raw: contextText,
    locale: localeMatch ? localeMatch[1] : 'en-US',
    location,
    date: dateMatch ? dateMatch[1] : null,
  };
}

/**
 * Determines whether a td.sbs-item cell is visually on the Left or Right side.
 * Priority: 1. Visual column index inside parent <tr> (0 = Left, 1 = Right)
 *           2. Explicit "Same as R#" (means Left) / "Same as L#" (means Right)
 *           3. Fallback to CSS class sbs-side-left / sbs-side-right
 */
function detectVisualSide(cell, sameAsSlot) {
  const row = cell.closest('tr');
  if (row) {
    const rowCells = Array.from(row.children).filter(
      (el) => el.tagName === 'TD' || el.tagName === 'TH'
    );
    const colIndex = rowCells.indexOf(cell);
    if (rowCells.length >= 2) {
      if (colIndex === 0) return true;
      if (colIndex === rowCells.length - 1) return false;
    }
  }

  if (sameAsSlot) {
    if (/^R\d+$/i.test(sameAsSlot)) return true;
    if (/^L\d+$/i.test(sameAsSlot)) return false;
  }

  if (cell.classList.contains('sbs-side-left')) return true;
  if (cell.classList.contains('sbs-side-right')) return false;
  return true;
}

function relabelSide(cards, prefix) {
  return cards.map((card, idx) => {
    const rank = card.rank || idx + 1;
    return {
      ...card,
      side: prefix,
      rank,
      slotId: `${prefix}${rank}`,
    };
  });
}

/**
 * Main entry point: parses a TryRating Search SBS .mhtml string into structured JSON.
 */
export function parseTryRatingMhtml(rawMhtml) {
  const { mainHtml, cidMap, assetMap } = extractMimeParts(rawMhtml);
  if (!mainHtml) {
    throw new Error('Could not find TryRating main frame inside .mhtml file.');
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(mainHtml, 'text/html');
  const cidDocs = Array.from(cidMap.values()).map((html) =>
    parser.parseFromString(html, 'text/html')
  );

  // 1. Metadata (Task Type, Estimated Time, Request ID)
  let taskType = 'Search SBS';
  let estimatedTime = '8 minutes';
  let requestId = '';

  doc.querySelectorAll('.labeled-attribute').forEach((attr) => {
    const label = attr.querySelector('.labeled-attribute__label')?.textContent?.trim();
    const value = attr.querySelector('.label-value')?.textContent?.trim();
    if (label === 'Task Type' && value) taskType = value;
    if (label === 'Estimated Rating Time' && value) estimatedTime = value;
    if (label === 'Request ID' && value) requestId = value;
  });

  // 2. Query & Research Links
  const { query, googleLink, bingLink } = extractQueryAndLinks(doc, cidDocs);

  // 3. Query Context (Locale, Location, Date)
  const queryContext = extractQueryContext(doc, cidDocs);

  // 4. Side-by-Side Result Cards (Left & Right)
  let leftCards = [];
  let rightCards = [];

  const cells = doc.querySelectorAll('td.sbs-item');
  cells.forEach((cell) => {
    const sameAsText =
      cell.querySelector('.items-same-as')?.textContent?.trim() || 'Only in this list';
    const sameAsMatch = sameAsText.match(/Same as\s+([LR]\d+)/i);
    const sameAsSlot = sameAsMatch ? sameAsMatch[1].toUpperCase() : null;

    const iframe = cell.querySelector('.sbs-item-info iframe');
    const src = iframe?.getAttribute('src') || '';
    const cid = src.replace(/^cid:/i, '').toLowerCase();
    const iframeHtml = cidMap.get(cid) || '';
    const parsedCard = parseResultIframe(iframeHtml, assetMap);

    // Skip empty table cells when Left and Right sides have unequal result counts
    const hasCardContent = Boolean(
      parsedCard.title?.trim() ||
        parsedCard.url?.trim() ||
        parsedCard.contentText?.trim() ||
        (parsedCard.imageUrls && parsedCard.imageUrls.length > 0)
    );
    if (!hasCardContent) return;

    const isLeft = detectVisualSide(cell, sameAsSlot);
    const side = isLeft ? 'L' : 'R';
    const rankText = cell.querySelector('.sbs-item-number')?.textContent?.trim() || '';
    const rankMatch = rankText.match(/\d+/);
    const rank = rankMatch
      ? parseInt(rankMatch[0], 10)
      : (isLeft ? leftCards.length : rightCards.length) + 1;
    const slotId = `${side}${rank}`;

    const cardObj = {
      slotId,
      side,
      rank,
      sameAsText,
      sameAsSlot,
      ...parsedCard,
      flags: [],
      grade: 'N/A',
      aiGrade: null,
      aiFlags: [],
      aiReason: '',
      confidence: 1,
      needsManualCheck: false,
      scrapedPage: null,
    };

    if (isLeft) leftCards.push(cardObj);
    else rightCards.push(cardObj);
  });

 // Safety cross-check: Left cards can only say "Same as R#", Right cards only "Same as L#"
  const leftInverted = leftCards.some((c) => /^L\d+$/i.test(c.sameAsSlot || ''));
  const rightInverted = rightCards.some((c) => /^R\d+$/i.test(c.sameAsSlot || ''));
  const leftValid = leftCards.some((c) => /^R\d+$/i.test(c.sameAsSlot || ''));
  const rightValid = rightCards.some((c) => /^L\d+$/i.test(c.sameAsSlot || ''));

  if ((leftInverted || rightInverted) && !leftValid && !rightValid) {
    const origLeft = leftCards;
    leftCards = relabelSide(rightCards, 'L');
    rightCards = relabelSide(origLeft, 'R');
  }

  // 5. Missing-Side UI Rule Detection
  const taskValidationCid = doc
    .querySelector('[data-cy="cy-extra-wrapper-task_validations"] iframe')
    ?.getAttribute('src')
    ?.replace(/^cid:/i, '')
?.toLowerCase();
  const taskValidationHtml = taskValidationCid ? cidMap.get(taskValidationCid) || '' : '';

  return {
    requestId,
    taskType,
    estimatedTime,
    query,
    googleLink,
    bingLink,
    queryContext,
    leftCards,
    rightCards,
    missingSideRuleHtml: taskValidationHtml,
    opr: {
      verdict: null,
      comment: '',
    },
  };
}