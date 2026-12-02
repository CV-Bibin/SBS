try {
  const dotenv = await import('dotenv');
  dotenv.default.config({ path: '.env.local' });
  dotenv.default.config();
} catch {
  // On Vercel, env vars are injected automatically
}

function extractStructuredSignals(html) {
  const signals = [];

  const metaDateMatch =
    html.match(
      /<meta[^>]+(?:property|name)=["'](?:article:published_time|datePublished|publish-date|pubdate|og:updated_time)["'][^>]+content=["']([^"']+)["']/i
    ) ||
    html.match(
      /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:article:published_time|datePublished|publish-date|pubdate|og:updated_time)["']/i
    );
  if (metaDateMatch?.[1]) {
    signals.push(`PublishedDate: ${metaDateMatch[1].trim()}`);
  }

  const ldMatches = html.matchAll(
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  );
  for (const m of ldMatches) {
    const rawJson = (m[1] || '').trim();
    if (!rawJson) continue;
    const pubMatch = rawJson.match(/"datePublished"\s*:\s*"([^"]+)"/i);
    if (pubMatch?.[1] && !signals.some((s) => s.startsWith('PublishedDate:'))) {
      signals.push(`PublishedDate: ${pubMatch[1]}`);
    }
    const stockMatch = rawJson.match(/"availability"\s*:\s*"https?:\/\/schema\.org\/([^"]+)"/i);
    if (stockMatch?.[1]) {
      signals.push(`ProductAvailability: ${stockMatch[1]}`);
    }
    const localityMatch = rawJson.match(/"addressLocality"\s*:\s*"([^"]+)"/i);
    const regionMatch = rawJson.match(/"addressRegion"\s*:\s*"([^"]+)"/i);
    if (localityMatch?.[1]) {
      signals.push(
        `SchemaLocation: ${localityMatch[1]}${regionMatch?.[1] ? `, ${regionMatch[1]}` : ''}`
      );
    }
  }

  return signals;
}

function extractCleanPageSummary(html) {
  const structuredSignals = extractStructuredSignals(html);

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';

  const descMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  const description = descMatch ? descMatch[1].replace(/\s+/g, ' ').trim() : '';

  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const h1 = h1Match ? h1Match[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '';

  const bodyHtml = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<(nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');

  const bodyText = bodyHtml
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();

  const headerParts = [...structuredSignals];
  if (title) headerParts.push(`Title: ${title}`);
  if (h1 && h1.toLowerCase() !== title.toLowerCase()) headerParts.push(`H1: ${h1}`);
  if (description) headerParts.push(`Description: ${description}`);

  const prefix = headerParts.length > 0 ? `${headerParts.join(' | ')} | ` : '';
  return {
    title,
    h1,
    bodyText,
    structuredPrefix: structuredSignals.length > 0 ? `${structuredSignals.join(' | ')} | ` : '',
    combined: `${prefix}${bodyText}`.trim(),
  };
}

async function fetchWithRetry(url, attempts = 2) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      clearTimeout(timeout);
      if (res.status >= 500 && i < attempts - 1) continue;
      return res;
    } catch (err) {
      clearTimeout(timeout);
      lastErr = err;
    }
  }
  throw lastErr;
}

async function extractWithTavily(targetUrl) {
  if (!process.env.TAVILY_API_KEY) return null;
  // Skip social media login walls so we don't waste Tavily credits on Facebook/Instagram
  if (/facebook\.com|instagram\.com|x\.com|twitter\.com|linkedin\.com/i.test(targetUrl)) {
    return null;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch('https://api.tavily.com/extract', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.TAVILY_API_KEY}`,
      },
      body: JSON.stringify({
        urls: [targetUrl],
        extract_depth: 'basic',
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    const firstResult = Array.isArray(data?.results) ? data.results[0] : null;
    const rawContent = (firstResult?.raw_content || '').replace(/\s+/g, ' ').trim();
    return rawContent.length > 140 ? rawContent.slice(0, 4500) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ error: 'Invalid JSON request body' });
    }
  }

  const { url } = body || {};
  if (!url || !/^https?:\/\//i.test(url)) {
    return res.status(400).json({ error: 'Missing or invalid HTTP/HTTPS URL' });
  }

  // Fast keyless YouTube check via oEmbed (catches deleted/private videos cleanly)
  if (/^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/watch|youtu\.be\/)/i.test(url)) {
    const ytController = new AbortController();
    const ytTimeout = setTimeout(() => ytController.abort(), 4000);
    try {
      const ytRes = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`,
        { signal: ytController.signal }
      );
      if (ytRes.status === 404 || ytRes.status === 401) {
        return res.json({
          finalUrl: url,
          status: ytRes.status,
          isBroken: true,
          isBlockedOrPaywall: false,
          isScraperBlocked: false,
          isSubscriptionPaywall: false,
          isSoft404OrParked: false,
          source: 'youtube-oembed',
          markdownSnippet: '[YouTube video unavailable, deleted, or private]',
        });
      }
      if (ytRes.ok) {
        const ytData = await ytRes.json();
        return res.json({
          finalUrl: url,
          status: 200,
          isBroken: false,
          isBlockedOrPaywall: false,
          isScraperBlocked: false,
          isSubscriptionPaywall: false,
          isSoft404OrParked: false,
          source: 'youtube-oembed',
          markdownSnippet: `YouTube Video Title: ${ytData.title || ''} | Channel: ${ytData.author_name || ''}`,
        });
      }
    } catch {
      // Fall through to standard inspection
    } finally {
      clearTimeout(ytTimeout);
    }
  }

  const antiBotRegex =
    /(human verification|verify you are human|are you a robot|cf-browser-verification|attention required! \| cloudflare|just a moment\.\.\.|access denied|403 forbidden|enable javascript and cookies|javascript is disabled|please enable javascript|you need to enable javascript|sorry, something went wrong)/i;

  const subscriptionPaywallRegex =
    /(reached your limit of free articles|free articles remaining|free views remaining|can only see \d+ (?:posts|articles)|subscribe to continue|subscribe to read|get the full story.*subscribe|create a free account to continue|subscribers only|already a subscriber)/i;

  const parkedRegex =
    /(this domain is for sale|domain is for sale|buy this domain|this domain may be for sale|sedoparking|hugedomains|godaddy.*parked|domain parking)/i;

  const soft404Heading =
    /^(?:404|page not found|404 error|not found|sorry, this page isn't available)/i;

  try {
    const directRes = await fetchWithRetry(url, 2);
    const finalUrl = directRes.url || url;
    const status = directRes.status;
    const contentType = (directRes.headers.get('content-type') || '').toLowerCase();

    if (status === 404 || status === 410) {
      return res.json({
        finalUrl,
        status,
        isBroken: true,
        isBlockedOrPaywall: false,
        isScraperBlocked: false,
        isSubscriptionPaywall: false,
        isSoft404OrParked: false,
        source: 'direct-http',
        markdownSnippet: '',
      });
    }

    if (
      contentType &&
      !contentType.includes('text/html') &&
      !contentType.includes('application/xhtml') &&
      !contentType.includes('text/plain')
    ) {
      return res.json({
        finalUrl,
        status,
        isBroken: false,
        isBlockedOrPaywall: false,
        isScraperBlocked: false,
        isSubscriptionPaywall: false,
        isSoft404OrParked: false,
        source: 'non-html',
        markdownSnippet: `[Non-HTML resource: ${contentType}]`,
      });
    }

    const rawHtml = await directRes.text();
    const extracted = extractCleanPageSummary(rawHtml);

    let snippet = '';
    let source = 'direct-html';

    try {
      const jinaController = new AbortController();
      const jinaTimeout = setTimeout(() => jinaController.abort(), 3500);
      try {
        const jinaHeaders = { Accept: 'text/plain' };
        if (process.env.JINA_API_KEY) {
          jinaHeaders.Authorization = `Bearer ${process.env.JINA_API_KEY}`;
        }
        const jinaRes = await fetch(`https://r.jina.ai/${finalUrl}`, {
          headers: jinaHeaders,
          signal: jinaController.signal,
        });
        if (jinaRes.ok) {
          const jinaText = await jinaRes.text();
          if (jinaText && !/InsufficientBalanceError|40203/i.test(jinaText)) {
            const cleanedJina = jinaText
              .replace(/^URL Source:.*$/im, '')
              .replace(/^Markdown Content:\s*/im, '')
              .replace(/\s+/g, ' ')
              .trim();
            if (cleanedJina.length > 80) {
              snippet = `${extracted.structuredPrefix}${cleanedJina}`.slice(0, 4500);
              source = process.env.JINA_API_KEY ? 'jina-keyed' : 'jina-free';
            }
          }
        }
      } finally {
        clearTimeout(jinaTimeout);
      }
    } catch {
      // Ignore Jina error/timeout and use direct HTML extraction below
    }

    if (!snippet) {
      snippet = extracted.combined.slice(0, 4500);
    }

    const isSocialBotBlock =
      (status === 400 || status === 401 || status === 403) &&
      /facebook\.com|instagram\.com|x\.com|twitter\.com|linkedin\.com|tiktok\.com/i.test(finalUrl);

    let isScraperBlocked =
      status === 403 ||
      status === 429 ||
      status >= 500 ||
      isSocialBotBlock ||
      antiBotRegex.test(snippet) ||
      snippet.length < 140;

    // Tier 2 Fallback: If blocked, try Tavily Extract (uses 1,000/mo free credits only on blocked URLs)
    if (isScraperBlocked && !isSocialBotBlock) {
      const tavilySnippet = await extractWithTavily(finalUrl);
      if (tavilySnippet && !antiBotRegex.test(tavilySnippet)) {
        snippet = `${extracted.structuredPrefix}${tavilySnippet}`.slice(0, 4500);
        source = 'tavily-extract';
        isScraperBlocked = false;
      }
    }

    const isSubscriptionPaywall = !isScraperBlocked && subscriptionPaywallRegex.test(snippet);

    const isSoft404OrParked =
      !isScraperBlocked &&
      (parkedRegex.test(snippet) ||
        soft404Heading.test(extracted.title) ||
        soft404Heading.test(extracted.h1));

    const isBlockedOrPaywall = isScraperBlocked || isSubscriptionPaywall;

    return res.json({
      finalUrl,
      status,
      isBroken: false,
      isBlockedOrPaywall,
      isScraperBlocked,
      isSubscriptionPaywall,
      isSoft404OrParked,
      source,
      markdownSnippet: isScraperBlocked
        ? '[Scraper blocked by anti-bot/CAPTCHA/JS wall. Do NOT mark dnl; grade provisionally from card title/snippet and set needsManualCheck: true.]'
        : snippet,
    });
  } catch (err) {
    // Network timeout fallback to Tavily before marking scraper-blocked
    const tavilySnippet = await extractWithTavily(url);
    if (tavilySnippet && !antiBotRegex.test(tavilySnippet)) {
      const isPaywall = subscriptionPaywallRegex.test(tavilySnippet);
      return res.json({
        finalUrl: url,
        status: 200,
        isBroken: false,
        isBlockedOrPaywall: isPaywall,
        isScraperBlocked: false,
        isSubscriptionPaywall: isPaywall,
        isSoft404OrParked: false,
        source: 'tavily-extract',
        markdownSnippet: tavilySnippet,
      });
    }

    return res.json({
      finalUrl: url,
      status: 0,
      isBroken: false,
      isBlockedOrPaywall: true,
      isScraperBlocked: true,
      isSubscriptionPaywall: false,
      isSoft404OrParked: false,
      source: 'error',
      error: err.message,
      markdownSnippet:
        '[Request timed out or blocked by anti-bot firewall. Do NOT mark dnl; grade provisionally and set needsManualCheck: true.]',
    });
  }
}