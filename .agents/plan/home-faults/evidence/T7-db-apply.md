# Production database apply (owner yes 2026-12-07, relayed by ginnie-ai#111; "Add first" 2026-12-09)

Pre-apply review: reviews/found-by-r1.md (PASS). Pre-apply read-only state: 433 ai_issues rows, triggers ai_issues_tag_support_request + ai_issues_updated_at only, no autofix_events trigger, no fleet_connection_studies, none of the new functions or columns, 7 customer_notice marks, last migration 20261207130000.

Applied via MCP apply_migration, 2026-12-09: fault_records, fault_counts, fleet_connection_studies (SQL identical to the repo files; repo files renamed to the recorded versions).

## 1. Recorded in the migrations table (raw)
[{"version":"20261209120101","name":"fault_records"},{"version":"20261209120115","name":"fault_counts"},{"version":"20261209120125","name":"fleet_connection_studies"}]

## 2. Intended state (raw)
cols: device_id:uuid:YES, fault_kind:text:YES, fault_outcome:text:YES, found_by:text:NO, handled_how:text:YES, handler:text:YES, integration:text:YES, last_seen_at:timestamp with time zone:YES, occurrences:integer:NO, studio_link:text:YES
checks: ai_issues_autofix_has_integration_check, ai_issues_fault_kind_check, ai_issues_fault_outcome_check, ai_issues_found_by_check, ai_issues_handler_check, ai_issues_occurrences_check, ai_issues_status_check, ai_issues_studio_link_check
ai_triggers: ai_issues_set_found_by, ai_issues_tag_support_request, ai_issues_updated_at
ae_triggers: autofix_events_gave_up_fault
found_by: ai=1, customer=148, dreamer=250, review=34
kind/outcome: unsorted/-=58, ai/-=43, ai/not_a_fault=39, feature_request/-=1, ai/fixed_in_studio=292
fn_exec_anon: false; fn_exec_trigger_auth: false; studies_rls: true; studies_anon_select: false
studies_policies: Staff and admins change studies, Staff and admins read studies
notices_kept: 7; rows: 433

## 3. Negative test (one DO block, rolled back by its final RAISE; raw)
ROLLED BACK  | fake give-up without its connection refused | wrong found_by refused | Studio link without the port refused | new AI self-report found_by=ai | counts last 7 days=17

## Cloud merge
PR https://github.com/ginnie-smart/ginnie-cloud/pull/502 (branch home-faults/T5 rebased on main 149789f2b; suite 281 files / 3165 tests, typecheck 0).

## Cloud merge and runtime check (2026-12-09)
- PR 502: CI validate, SQL (entitlements + RLS), SQL (iCount), Edge functions (Deno), both Cloudflare Pages: pass. Merged, merge commit e3ec0ed579f7fb9f53e49fd4c60b9bb18296dd44. The deployed bundle (/assets/index-6deU4Cq3.js) contains fault_record_counts.
- Real browser (headless Chromium, signed in as qa-staff through qa-auth; token kept in a private file, deleted after): https://cloud.ginnie.co.il/auto-fix?tab=faults on desktop 1440x1000 and phone 390x844, no console errors. Screens: evidence/screens/faults-desktop.png, faults-phone.png, integrations-desktop.png.
- Page vs SQL, last 30 days: page reported 51, fixed by itself 0, in Studio 9, by Gilad 0, waiting for Nitay 0, waiting for the customer 0; who found it ai 1 / customer 33 / dreamer 17; by kind AI 18 (Studio 9, not a fault 1, open 8), unsorted 33 (closed without details 16, open 17).
  SQL fault_record_counts(now()-30d, now()) by found_by: ai 1, customer 33, dreamer 17, total 51. Direct SQL on ai_issues: ai 18 (fixed_in_studio 9, not_a_fault 1, closed_unrecorded 0, open 8), unsorted 33 (closed_unrecorded 16, open 17), total 51. All equal.
