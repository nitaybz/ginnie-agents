# Evidence: who found each fault (owner addition 2026-12-07, relayed by ginnie-ai#111), before the production apply

ginnie-cloud branch home-faults/T5 rebased onto origin/main b9b7c97b3; migrations renamed to 20261207150000_fault_records, 20261207150100_fault_counts, 20261207150200_fleet_connection_studies (commit 90d20e810) so the repo order matches the apply order; found_by commit 641685ead (force-pushed after the rebase).

- ai_issues.found_by text NOT NULL, check in (ai, dreamer, review, customer, omer, autofix, other); one rule ai_issues_found_by_of(source): user_report or empty source -> customer, dreamer, daily_review -> review, autofix, omer, code:<name> -> ai, anything else -> other. BEFORE INSERT trigger fills it when not given (boxes and edge functions unchanged); backfill once; an explicit value is kept; a wrong value refused. Indexed.
- Backfill kind: AI self-filed reports (code:<name>) are AI faults.
- fault_record_counts returns found_by first (came_back / older rows 'all', missing_record 'autofix').
- Page: "Who found it" card (counts per finder; a click filters the fault list, again clears), "Found by" column and mobile row; he/en strings (Ginnie masculine); types.
- Live sources (read-only 2026-12-09): dreamer 250, user_report 148 (58 support requests), daily_review 34, code:fast_lane_unavailable 1.
Tests: harness RED controls ok, GREEN incl. A2 (stored on every old record), H (new records by source, explicit kept, wrong refused), C2b (counts by finder add up). Lib 14, FaultsTab 6 (incl. the filter). Cloud suite 272 files / 2942 tests; typecheck 0; build ok.
