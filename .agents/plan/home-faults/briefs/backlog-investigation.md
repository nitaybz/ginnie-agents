# Brief: investigate open support reports (read-only)

You are helping work the open Ginnie support reports of 2026-12-02. Each report is a row in the Supabase table `ai_issues` (project `duzjtajdoptwtxwolhor`; read it with the Supabase MCP tool `execute_sql`, `select * from ai_issues where id::text like '<id8>%'`). The row holds what the customer said, what the AI found in the conversation, and the conversation itself (`session_logs`).

## Your job

For each report id you are given, find out from real evidence, read-only:

1. **Is it still broken right now?** Read the home's live state.
2. **What kind is it?** AI fault (the assistant did or said something wrong), home fault (a device, connection or setting in the home), app fault (the Ginnie phone app), feature request, or question or feedback.
3. **What is the real cause?** Back it with evidence: the home's history and logbook, the connection's log lines, and the AI's turn record when the AI is involved.
4. **What fixes it, and who can do it?** Choose one:
   - **Safe, no approval needed.** Only these actions qualify: reload a connection (an integration), restart Ginnie Home or a stopped app, update an app to the version already released to everyone. Do NOT do it. Only propose it.
   - **Needs Nitay's or Gilad's yes.** Any change, deletion, install, version change, sign-in at an outside service, or anything the customer would feel at home.
   - **Needs the customer.** For example a password, pressing a button on a device, or a phone setting.
   - **Already fixed, or not a fault.**
5. **Draft one sentence to the customer, in their language.** Say what the problem was and what will be done, or was done. Keep it plain, not technical.

## Access (read-only)

- A home box is reached by `ssh root@<tailscale ip>`. Get the IP from Supabase: `select name, tailscale from devices where name='<device_name>'`.
- Ginnie AI traces are in `/home/ginnie/ginnie-ai/data/logs/traces`. The pm2 logs are in `/root/.pm2/logs`, about 7 days kept. Live memory is in `/root/.ginnie/memory.json`.
- Ginnie Home (Home Assistant) is on the box. Its token is in ginnie-pc storage, under `value['ginnie-home'].apiToken`. Look in `/home/ginnie/ginnie-pc` for the storage file. Call the HA REST API on the box, through SSH, with that token:
  - `/api/states/<entity>`
  - `/api/history/period/...`
  - `/api/logbook/...`
  - `/api/config/config_entries/entry`
  - the HA log via `docker logs` or `/config/home-assistant.log`
- Device-level auto-fix history is in Supabase table `autofix_events`, where `device_id` = `devices.id`.

## Hard rules

- **Never write anything on a box.** No service calls, no reloads, no restarts, no file edits, no config changes. Never move a device.
- **No HTTP calls to a home without its token.** An unsigned probe counts as an attack.
- **Never print a token, password or key** in your output.
- **Do not message customers.** Do not touch the live Ginnie Studio.
- **Use the name Ginnie Home** in customer-facing text, never Home Assistant.
- **If a box is offline, say so.** Then report what Supabase alone shows.

## Report format (your final reply)

One block per report:

```
### <id8> <device_name>
kind: <ai|home|app|feature|question>
still broken now: <yes|no|unknown> (evidence: ...)
cause: <plain words>  (evidence: <the exact lines, entity ids, times>)
fix: <action>  — class: <safe|needs-yes|needs-customer|done-or-not-a-fault>
customer line (<language>): <one sentence>
```

Keep each block under 15 lines. Put the evidence in the block, not in long prose.
