# A6b: expected customer message volume (read-only, production, measured 2026-12-07, last 90 days = 13 weeks)

Scenarios (one message per fault):
- S1 only what the customer reported (user reports, feature requests excluded).
- S2 S1 + every box give-up (one per home, connection and day): Nitay's item 6 choice "what he reported and what stopped a device of his" (upper bound: assumes every give-up gets fixed and told).
- S3 every auto-fix episode, even ones that healed by themselves (shown only as the flood to avoid).

| scenario | homes | home-weeks with a message | avg per such week | 90th pct per week | max per week | weeks over 1 | weeks over 3 | max in one day | total |
|---|---|---|---|---|---|---|---|---|---|
| S1 | 21 | 46 | 1.4 | 2 | 3 | 14 | 0 | 3 | 64 |
| S2 | 46 | 156 | 1.4 | 2.5 | 4 | 50 | 4 | 3 | 226 |
| S3 | 69 | 457 | 10.1 | 24.4 | 85 | 367 | 285 | 24 | 4604 |

S2, a second message to the same home soon after the previous one (of 226): within 24 h 34 (~2.6 a week fleet-wide), within 3 days 68 (~5.2 a week), within 7 days 105 (~8 a week). Fleet-wide S2 = ~17.4 messages a week.
