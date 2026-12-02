const BASE_SATISFACTION_RULES = `
SATISFACTION SCALE & CORE PRINCIPLES (Section 2.4):
- Highly Satisfying (HS): Almost all users would want to see this. Authoritative, accurate, up-to-date, and directly addresses the full dominant search need (all key constraints met).
- Satisfying (S): Many users would be interested. Helpful/authoritative, or 1 step away (e.g. requires clicking/scrolling, one of several good aggregators/tools, or covers main intent while missing a minor/secondary constraint).
- Somewhat Satisfying (SS): Some users may find it useful, but not what most searchers wanted (indirectly related, uncommon/secondary interpretation, distant but accessible, overly specific, or stale current-event news).
- Not Satisfying (NS): Off-topic, wrong transaction/entity intent, wrong state/country on local/locale-sensitive query, incorrect/misleading info, or any validation flag selected.
- Anti-Rank Bias (Sec 2.5): Use web search ONLY to confirm query meaning and dominant interpretation; NEVER assign a grade based on where a URL ranks on Google or Bing.
- Info Card Timestamps & Related Words: Dynamic facts on Knowledge Cards (e.g. net worth) require a year attached to stay HS (otherwise S). A Dictionary card defining a related root word instead of the exact queried word (e.g. "fleeting meaning" -> "fleet") is SS max.

KEY PRINCIPLES:
- Degrees of Separation: Each hop away from the queried entity lowers the grade by 1 level (e.g. Beyoncé -> official site HS, album S, Rolling Stone review SS, reviewer Twitter NS). Bidirectional 1-degree links also apply: Performer -> Work (e.g. "taylor swift" -> "Lover" album = S) and Creative Work -> Creator (e.g. "fleabag" -> Phoebe Waller-Bridge = S); pre-fame/earlier band hops (e.g. "billy idol" -> "Generation X" = 2 hops) are SS.
- Meaning vs Words: Ignore incidental keyword overlap ("gone girl" query -> 1960s song "My Girl Has Gone" is NS).
- Autocorrect Rule (Note 3): Misspelled or fragment queries ("faceb", "iphon", "Insugram") may be graded as the corrected/completed entity ONLY when web search confirms that intent; if the result contradicts web search intent (e.g. "iphon" -> band "iPhonics"), grade NS. Valid standalone words ("fact" -> "factual") are NEVER treated as autocorrect.
- User Effort: Direct answer info card > clicking & scrolling a webpage.
- Source Quality: Lower grade for ad-heavy, un-cited medical/scientific, poorly written, or hidden-agenda sites.
- General vs Specific / Hierarchy: General query ("dogs") -> overly specific result ("Beagle") = SS max. Page too high (state.gov) or too low (lost passport) for "us passport information" = lower grade.
`.trim();

const AMBIGUITY_AND_LOCALE_RULES = `
AMBIGUITY & INTERPRETATIONS:
- Dominant interpretation exists: grade dominant normally; grade secondary interpretation as "Somewhat Satisfying" max (e.g. "michael jordan" -> actor Michael B. Jordan = SS).
- Multiple interpretations, NONE dominant (e.g. "um athletics"): cap "Highly Satisfying" -> "Satisfying".
- Web Location Mismatch: Even on regular Web Results (not Maps), a local business/service in the wrong state or distant country ("farmers insurance" in TX -> Hawaii; "harold's kitchen menu" in VA -> Canada) is "Not Satisfying". A prominent foreign publication sharing the same name ("el pais" in Colombia -> Madrid) is "Somewhat Satisfying".

LOCALE SENSITIVITY:
- Explicitly locale-sensitive ("amazon france") or implicitly locale-sensitive ("ticketmaster" in US -> ticketmaster.co.uk; "do I need a visa to visit japan" in en-IN -> US state.gov): wrong locale -> "Not Satisfying".
- Mildly locale-sensitive (e.g. "vaccine recommendations" in en-US -> nhs.uk): penalize 1 level (HS->S, S->SS, SS->NS).
- Not locale-sensitive ("tennis news"): no penalty.
- English Results in Non-English Locales: High-fluency non-English locales (e.g. es-US, en-IN, en-SG) -> no penalty; moderate-fluency locales (Western Europe such as fr-FR, de-DE, nl-NL, sv-SE) -> lower by 1 level (NS stays NS); low-fluency locales (e.g. ja-JP, ko-KR, zh-CN, ar-SA) -> "Not Satisfying".
`.trim();

const TYPE_RULES = {
  web: `
WEB RESULTS / SUGGESTED WEBSITES:
- Official site / Official online presence for a named entity -> HS.
- Navigational query -> exact requested site (even with login wall) -> HS.
- Authoritative reference (Wikipedia, Mayo Clinic for medical, IMDB/Baseball-Reference for media/sports) -> HS for named entity or knowledge term; S if user asked an exact question that requires clicking & scrolling to find.
- Type of business / general aggregator / calculator / real estate portal / recipe / advice: multiple valid competitors exist -> usually S (never HS for advice/recommendations; cap at S when missing one of multiple queried cities/constraints).
- Related 3rd-party/competing product/channel -> SS.
`,
  maps: `
MAPS RESULTS:
- Grade ONLY on visible card info (do NOT penalize destination URL). If multiple Maps results in card, grade ONLY the FIRST one.
- Missing distance -> flag "dnl" + NS.
- Business: closest match -> HS; nearby not closest -> S; moderately distant (~17 mi / up to 1hr drive) -> SS; unreasonably distant -> NS. Rare expensive purchases (car dealer) & rural locations tolerate larger distances.
- Point of Interest (city, park, landmark): correct -> HS.
- "Permanently closed": on a unique/standalone business (e.g. Mark Twain Brewing Co.) -> no penalty (HS if otherwise HS); on a chain business (e.g. 24 Hour Fitness) when a similar/same business is open nearby -> lower grade by 1 level (S); otherwise no penalty.
- Maps result shown for a non-Maps intent (e.g. "prime video" -> Prime Time Video store 529 mi away) -> NS.
`,
  news: `
NEWS RESULTS:
- Entity must be the primary topic ("aboutness"), not a passing mention.
- Current event <= 3 months older than query date from reputable/established source -> up to HS (if query asks for news or highly topical event) or S.
- Current event > 3 months older than query date -> set isStaleCurrentEventNews: true, cap at "Somewhat Satisfying".
- Historical events (e.g. Challenger disaster, Super Bowl LI if asked specifically): NO age penalty.
- Date > 3 months NEWER than query date -> flag "dnl" + NS.
`,
  apps: `
APPS RESULTS:
- Well-known app query (e.g. "instagram", "spotify") -> official app = HS.
- Business query -> app regularly used by customers to do business (mobile banking, ordering Domino's/Starbucks, airline check-in) = HS; internal/partner app = NOT HS.
- App variant/sequel/same-vendor app, or app matching a functional description ("currency converter") = S.
- Google Play Store link (since searches assume iOS users) -> cap at "Somewhat Satisfying".
`,
  products: `
PRODUCT SEARCHES:
- Reputable vendor page to buy/stream/download product -> S (official product/publisher page -> HS).
- Out-of-stock: specific product/model ("iPhone 14 pro max 512gb", specific book) -> NO penalty; general product ("usb to usb-c adapter") -> lower grade.
`,
  images: `
WEB IMAGES:
- Check 5 properties across the image set: (1) correct subject, (2) clearly shown, (3) subject is focus, (4) representative/current look (or prime era if deceased), (5) no duplicates.
- Any missing/broken image -> flag "dnl" + NS.
- Grading table: All images pass all properties -> "Highly Satisfying"; 1-2 minor issues (crop/angle/10-15 yr age span) -> "Satisfying"; up to half pass -> "Somewhat Satisfying"; ANY image has wrong subject -> "Not Satisfying".
- Since automated text inspection cannot view image pixels, always set needsManualCheck: true.
`,
  directOrMedia: `
KNOWLEDGE / DICTIONARY / WEATHER / STOCKS / SPORTS / FLIGHTS / MOVIES / WEB VIDEO:
- Direct self-contained card giving exact correct answer (age, date, score, stock price, weather for matching city, definition) -> HS. Missing/incorrect answer -> NS.
- Movies/TV/Music cards: not clickable; streaming/buy/rent links -> S.
- Web Video: specific requested video -> HS; general query ("guitar lesson") -> weigh popularity/recency; always set needsManualCheck: true if video availability/views aren't visible.
`,
};

export function buildCardRubric(card, queryAnalysis = {}) {
  const sections = [BASE_SATISFACTION_RULES, AMBIGUITY_AND_LOCALE_RULES];
  const rType = (card.resultType || 'Suggested Website').toLowerCase();

  if (rType.includes('map')) sections.push(TYPE_RULES.maps);
  else if (rType.includes('news')) sections.push(TYPE_RULES.news);
  else if (rType.includes('app') || rType.includes('itunes')) sections.push(TYPE_RULES.apps);
  else if (rType.includes('image')) sections.push(TYPE_RULES.images);
  else if (
    /knowledge|dictionary|weather|stocks|sports|flights|movies|tv show|book|video/i.test(rType)
  ) {
    sections.push(TYPE_RULES.directOrMedia);
  } else {
    sections.push(TYPE_RULES.web);
  }

  if (queryAnalysis.intentType === 'product') {
    sections.push(TYPE_RULES.products);
  }
  if (queryAnalysis.intentType === 'news_event' && !rType.includes('news')) {
    sections.push(TYPE_RULES.news);
  }

  return sections.join('\n\n');
}

export function buildBatchRubric(cards = [], queryAnalysis = {}) {
  const sections = [BASE_SATISFACTION_RULES, AMBIGUITY_AND_LOCALE_RULES];
  const addedTypes = new Set();

  const addType = (key) => {
    if (!addedTypes.has(key) && TYPE_RULES[key]) {
      addedTypes.add(key);
      sections.push(TYPE_RULES[key]);
    }
  };

  for (const card of cards) {
    const rType = (card.resultType || 'Suggested Website').toLowerCase();
    if (rType.includes('map')) addType('maps');
    else if (rType.includes('news')) addType('news');
    else if (rType.includes('app') || rType.includes('itunes')) addType('apps');
    else if (rType.includes('image')) addType('images');
    else if (
      /knowledge|dictionary|weather|stocks|sports|flights|movies|tv show|book|video/i.test(rType)
    ) {
      addType('directOrMedia');
    } else {
      addType('web');
    }
  }

  if (queryAnalysis.intentType === 'product') addType('products');
  if (queryAnalysis.intentType === 'news_event') addType('news');

  return sections.join('\n\n');
}