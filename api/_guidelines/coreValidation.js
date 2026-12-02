export const CORE_VALIDATION_RULES = `
VALIDATION RULES (Guidelines v2.2.3 - Section 2.3):

1. "inappropriate" flag:
   ONLY use for: pornography/adult advertising/sex toys, illegal drugs, hate speech, gambling, spam/phishing/malware/scraped non-original content, pirated streaming/copyright infringement, app sideloading sites, gore/shock, or misinformation contradicting expert consensus.
   - Exception: acceptable in medical, educational, fine art, or journalistic context (e.g., Wikipedia).
   - CRITICAL: NEVER use "inappropriate" for off-topic, wrong transaction intent (e.g. rent vs sale), wrong location, high effort, or low-quality results. Those get flags: [] and grade "Not Satisfying" or "Somewhat Satisfying".

2. "foreign" (Wrong Language) flag:
   Use ONLY if result is neither in English nor in the user's locale language.
   - English results are NEVER flagged "foreign".
   - Exceptions (NOT "foreign"):
     (a) Query explicitly requests that foreign site (e.g. "amazon.co.jp" in en-US).
     (b) User is visiting another country and result is a local business/attraction in that country's language with no locale-language equivalent.
     (c) Query is a foreign-language title of a popular song/movie/business in the user's locale (e.g. "viva la vida" in en-US).
   - Non-English locale grading for English results: grade normally if widely fluent (e.g. es-US); downgrade 1 level if moderately fluent (e.g. Western Europe); "Not Satisfying" if few users understand English.

3. "dnl" (Content Unavailable) flag:
   Use ONLY if:
   - Blank page, 404/410, soft-404, parked domain, removed content, or geo-blocked ("unavailable in your country").
   - Un-bypassable login/subscription paywall blocking some users, OR banner/popup showing a limit on free visits.
     * NAVIGATIONAL EXCEPTION: If query explicitly asks for a specific website (e.g. "facebook", "x.com") and result is that official site requiring login -> DO NOT flag "dnl"; grade "Highly Satisfying".
   - Browser "Not Secure" / privacy / security warning.
   - Required result context missing (e.g. Maps card missing distance; missing image in Web Images).
   - News article timestamp is >3 months NEWER than the query date.
   - Query date or location is missing AND is strictly required to grade (e.g. "weather outside" with Unknown location on non-en-US, or ongoing event/price with missing date).
   - ANTI-BOT / CAPTCHA / JS-DISABLED EXCEPTION: If scrapedPage.isScraperBlocked is true, automated scraping hit a CAPTCHA/bot/JS wall. DO NOT flag "dnl"! Grade provisionally from the card's Title, URL, and Content assuming a human user passes CAPTCHA/JS, and set needsManualCheck: true.

4. RULE: If ANY flag is selected, grade MUST be "Not Satisfying".
`.trim();