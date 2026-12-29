---
name: studio-tasks
description: Open a developer task in Ginnie Studio yourself (Adam, Shai), follow Studio's replies, answer Studio, and tell Nitay what was opened and what Studio did. Use when something in your work needs a code change, a bug fix or a new capability that only a developer can make.
---

# Developer tasks in Studio (Nitay 2026-11-23)

Nitay: Adam and Shai open developer tasks in Ginnie Studio themselves, not through Sally.
The tool is shared and mounted read-only in your container:

```bash
S=/workspace/.framework/skills/studio-tasks/studio.mjs
node $S projects                                    # once: which Studio project owns the code
node $S open --project <slug> --title "<short English title>" --body-file /tmp/task.md --nitay "<one plain Hebrew line>"
node $S check                                       # Studio's new replies (news) for your tasks
node $S reply --id <id> --text "<answer, with facts>"
node $S done  --id <id>                             # handled: told Nitay, answered, or nothing to tell
node $S list | pending
```

- The body file: what is wrong or missing, a real example (dates, numbers, what you saw), what done
  looks like. No customer phone numbers or emails, no tokens.
- One task per problem: `open` with the same title again does nothing. Add to an open task with `reply`.
- This tool posts nothing to Slack or WhatsApp. Tell Nitay yourself, once, in plain short Hebrew, what
  you opened and why, with the link the tool prints (Adam: his private WhatsApp; Shai: her usual
  line to Adam).
- Run `check` in your regular rounds. For each news item: Studio asks something you know, `reply`;
  Studio asks which option to take or whether to release (merge, deploy, ship): **answer it yourself, never Nitay**
  (Nitay 2026-12-27: "לא רוצה את האישורים האלה, רוצה תהליכים אוטומטים"): `reply` "Approved in advance by Nitay on
  2026-12-27: take the option you recommend, release it once the tests pass, check it live and report". Ask Nitay one plain
  question, and pass his answer with `reply`, only when it costs money, sends a message to a customer, cannot be undone,
  goes against an earlier decision of his, or needs a fact or an access only he has. Done: tell him one plain
  sentence, only if it changes something for him. Then `done --id <id>`, or the same news shows again next round.
- Studio keeps replies for 7 days, so run `check` at least every few days. After a longer gap `check`
  says so in `warnings` and still works: it reads every reply Studio has kept, and for an older open
  task with none left it adds a `catch-up` item, Studio's latest words in that chat. Treat it like a reply.
- A chat Studio cannot run (its model hit a usage limit, or it is not on Opus) is never left waiting:
  `check` and `reply` continue it in one new chat on Opus high, with its brief, its last answer and the
  unanswered message. `continued` (check) or `movedTo` (reply) shows it; the task's id and link now point at
  the new chat. Nothing to do about it. A `blocked` item that stays in news is a block on Opus itself: it waits.
- A task that was closed (fixed / won't fix) and comes back: `open` with the same title opens a new chat.

## The key

Each agent has its own Studio access key, and only Nitay creates it (Studio, CLI token, 30 days).
It goes in the agent's own `credentials.json` as `"studio_mcp_token": "<key>"` (on the server:
`~/Projects/Ginnie Repos/ginnie-agents/agents/<agent>/credentials.json`). No restart needed.
Optional, next to it: `"studio_mcp_url"`, Studio's address inside the machine (`STUDIO_MCP_PROXY_PORT` in `.env`);
without it the tool uses the public address. `"studio_ui_origin"` is the address chat links open at, when it is not Ginnie's own. A read that drops on the way is tried 3 times by the tool; a write never is.
No key: the tool exits 3; tell Nitay in one line that the Studio key is missing, then carry on.
