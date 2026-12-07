# Plan: home-faults

Repos: ginnie-cloud (database change, AutoFix page), ginnie-agents (Omer), ginnie-ai (customer message). Each task works in its own worktree under `/srv/ginnie-build/worktrees/` from that repo's `origin/main`.

## T1: One fault record per case
- **depends on:** none
- **satisfies:** R1, A1
- **outcome:** The cloud database can hold kind, outcome, how-handled, handler and Studio link for every fault, from all three sources; older reports are marked once.
- **scope:** ginnie-cloud `supabase/migrations/` (one migration), `apps/cloud/src/integrations/supabase/types.ts`. Decide by reading the existing `ai_issues` and `autofix_events` schema and rights: extend `ai_issues` (with a `source` for auto-fix give-ups and a merge key per home and integration) unless that table's rights or shape make it wrong; record the ruling.
- **acceptance:** migration applies cleanly on a local stack; columns, checks and rights as R1; the backfill marks every existing report; nothing a box writes today breaks.
- **verify:** local Supabase apply + SQL checks; ginnie-cloud tests and build. Production apply only after Nitay's yes, then the three verification queries.
- **constraints:** Production steps each need Nitay's yes. Stop the local Supabase stack when done.

## T2: Studio links that open
- **depends on:** none
- **satisfies:** R8, A3
- **outcome:** Every Studio link Omer's tool writes carries the port and opens; stored links in `data/studio-tasks.json` are corrected.
- **scope:** `agents/omer/skills/studio-tasks/studio.mjs` and its tests.
- **acceptance:** a test fails on a link without the port.
- **verify:** Omer's test suite.

## T3: Omer owns the queue
- **depends on:** T1, T2 (its customer step uses the T6 channel once built; until then a customer-needed fault waits with Omer, never goes to Gilad)
- **satisfies:** R2, R3, R4, R5a, A2, A4
- **outcome:** Omer's scans read new records, sort and route them, open Studio chats with standing instructions per kind (AI rule for ginnie-ai chats, the safe-actions list for home repair chats), group similar faults and send repeats to Nitay, verify before closing and write the outcome.
- **scope:** `agents/omer/PROMPT.md`, `AGENT.md`, `schedules.json`, a new skill folder for the queue with its scripts and tests; `studio-tasks` reused, not copied.
- **acceptance:** A2 and A4.
- **verify:** Omer's tests; a dry run on closed real cases with no Studio chat opened and nothing posted.
- **constraints:** Omer stays silent by default. No customer details in chat titles. Switching it on needs Nitay's yes.

## T4: Counts for Nitay
- **depends on:** T1
- **satisfies:** R7, A7
- **outcome:** Omer's Sunday review carries the counts; the cloud AutoFix page shows the counts and the list with how each was handled and its Studio link.
- **scope:** `agents/omer/schedules.json` weekly-review text; ginnie-cloud `apps/cloud/src/pages/autofix/` (one added view, following the page's existing patterns).
- **acceptance:** A7.
- **verify:** cloud tests and build; page checked in a real browser on a preview; counts match SQL.
- **constraints:** merging to ginnie-cloud main deploys: needs Nitay's yes.

## T5: Fleet view of failing connections (design only, then build)
- **depends on:** T1
- **satisfies:** R5b, A5
- **outcome:** A decision page for Nitay with the measured picture (which connections give up most, on how many homes) and design options; build only what he picks.

## T6: Ginnie tells the customer, and support talks with the customer through Ginnie (design, then build)
- **depends on:** T1
- **satisfies:** R6, R9, A5, A6, A9
- **steps before build:** measure the expected customer message volume per home per day and week (A6b) and the reply-or-new-request decision question on real conversations (A9b); bring both to Nitay.
- **outcome:** A decision page with the message wording rules, examples in two languages, how a support case is attached to the customer's conversation, how Ginnie decides a message relates to it, what goes back to Omer, what the customer sees, and the out-of-window template wording; then built in ginnie-ai (and Omer's side of the channel) after his answers.
- **constraints:** RULE 0 and all ginnie-ai rules; customer_notice marker honored; the template's wording and Meta registration, and the release, each need Nitay's yes.

## T8: Auto-fix keeps tries for a new big outage
- **depends on:** none
- **satisfies:** R10, A10
- **outcome:** In ginnie-pc, a new large outage of a connection opens its own episode with fresh tries even while an older partial episode is open; a partial episode open beyond a limit is reported (a give-up event, so it reaches Omer's queue through the fault records) instead of holding the tries silently.
- **scope:** ginnie-pc auto-fix (`ghEntityMonitorService` / `autofixEpisodeEngine`) and its tests; worktree from origin/main.
- **verify:** ginnie-pc tests; a replay of the gideon-kaempfer sequence in a test.
- **constraints:** customer boxes read-only; release needs Nitay's yes.

## T9: The AutoFix page shows Omer's whole work
- **depends on:** T1, T4, T5
- **satisfies:** R11, A11
- **outcome:** The cloud AutoFix page holds the full picture of R11 in one place: fault list with full history, Studio hand-offs and links, solved and unsolved by whom, breakdowns by kind, outcome, home and integration, trends over time, fleet studies, box auto-fix episodes, customer messages and replies (as they come with T6), repeats sent to Nitay, and the two waiting queues.
- **scope:** ginnie-cloud `apps/cloud/src/pages/autofix/` and the data it needs (views or functions in a migration if needed); following the page's patterns.
- **verify:** cloud tests and build; every number checked against SQL; Nitay sees it in a real browser.
- **constraints:** merging to ginnie-cloud main deploys: needs Nitay's yes; a database change needs his yes.

## T7: Go live
- **depends on:** T1 to T6, T8, T9
- **satisfies:** A8 and the finish boundary
- **outcome:** Each production step done after Nitay's yes, verified, worktrees cleaned.
