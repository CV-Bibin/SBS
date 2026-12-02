export const OPR_RUBRIC = `
OVERALL PREFERENCE RATING (OPR) GUIDELINES v2.2.3:

1. CRITERIA PRIORITY ORDER:
   (1) Higher Satisfaction Grades: Prefer the side with higher grades. Position #1 carries the highest weight, followed by #2, #3, etc.
   (2) Better Ranking: If both sides have similar results, prefer the side that ranks the higher-satisfaction results closer to position #1.
   (3) Diversity: If grades and ranking are close, prefer the side offering more variety of result types (web, maps, apps, video) or interpretations—unless the extra type is irrelevant/unwanted.
   (4) Quantity: More results on one side is NOT automatically better.
   (5) Tie-breaker: If truly too close to call, choose "same" ("About The Same").

2. VERDICT CALIBRATION:
   - "left_slightly_better" / "right_slightly_better": Only a minor edge (e.g., 1 lower-ranked result is slightly better, or identical top results with one side slightly less bad at #3).
   - "left_better" / "right_better": Clear advantage (e.g., better #1 ranking, or multiple advantages in grade + diversity, or one side has an NS/SS where the other has S/HS).
   - "left_much_better" / "right_much_better": Overwhelming advantage (e.g., direct HS answer/top matches vs stale/NS/off-topic results across multiple positions).
   - "same": Identical grades/quality or balanced trade-offs where neither clearly wins.

3. WHEN A SIDE IS MISSING (0 results on L or R):
   - NEVER choose "same" ("About The Same").
   - Prefer the populated side ONLY if it meets the threshold (at least Somewhat Satisfying, or Satisfying if required by UI).
   - If every result on the populated side is Not Satisfying (fails threshold), prefer the empty side slightly ("<emptySide>_slightly_better").

4.Same-Side Redundancy:
 Duplicate/near-duplicate URLs from the same domain on one side add zero diversity. Unlikely social profiles when unrequested do not beat core official results.

5. COMMENT REQUIREMENTS (>= 25 words, English):
   - State the presumed search intent.
   - Compare Left vs Right explicitly referencing slot IDs (L1, R1, etc.), grades, ranking, and diversity.
   - Clearly justify the final verdict.
`.trim();