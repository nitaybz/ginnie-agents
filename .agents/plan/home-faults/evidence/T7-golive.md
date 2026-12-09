# Go-live 2026-12-09 (owner yes relayed by ginnie-ai#111: switch Omer on; release the auto-fix fix)

## Omer
- ginnie-agents-private: latest live merged into home-faults/T5 (conflict in the shared Studio core resolved: live's direct-question option kept, built on the Studio UI address; Omer+Sally suites 575 pass), routine fault-queue enabled (0918e82, 154 agent tests pass), live fast-forwarded to 0918e82 in the running checkout. Listener reloaded schedules ("fault-queue" @ 15,45 9-21 * * 0-4).
- Queue start set: omer/data/fault-queue.json since 2026-12-09T14:41:13Z (only reports from then on).
- First run 16:45 IST: episode "Fault queue empty, no Studio news. Fleet studies: opened wyoming (8 homes), tuya_local (4), webostv (3); Nitay told by the tool." Database: three fleet_connection_studies rows, each with a :8443 Studio link; no ai_issues changed (0 in 20 minutes). Three lines to Nitay through Adam. Nothing posted in #operations; nothing to any customer (Omer has no customer channel).
- Not yet done by the run: the Switcher study with --first and the one-time sort of older unsorted records (the skill says the first working day; to watch on the next runs).

## ginnie-pc 2.12.34
- home-faults/T8 rebased on origin/main 3658d239 (v2.12.33), npm test 4089 pass; release commit 40131250 pushed to main, tag v2.12.34, GitHub release https://github.com/ginnie-smart/ginnie-pc/releases/tag/v2.12.34.
- Canary nitay-bz: device_commands b0d2303c done 14:46:35 UTC, currentVersion 2.12.34, online. On the box (read-only SSH): ginnie-pc online 2.12.34, no new restarts after the update, no auto-fix errors, episodes from before the update loaded.
- Fleet: 46 update commands sent (entitled or no entitlement data, not -pre-), 39 skipped (enforcing, no software_updates), 1 already at 2.12.34 (the canary). Catch-up target panel 2.12.33 -> 2.12.34.
- Result after 7 minutes (2026-12-09): 36 done (all online homes, the canary included), 0 errors; 11 pending, all offline (9 unprovisioned raw-id boxes, silighting-petah-tikva, yaniv-morsiano). The hourly catch-up updates them when they come back (target 2.12.34).
