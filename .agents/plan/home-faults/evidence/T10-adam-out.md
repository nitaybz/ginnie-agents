# Owner change 2026-12-09 (relayed by ginnie-ai#111): Adam out of the loop for Omer

Branch home-faults/T10 (ginnie-agents-private, from live 0918e82), commit 428ceb6.
- Shared Studio core (Sally's copy identical): `cliConfig(profile, creds)` gives a profile with `nitayDirect` its questions channel = Nitay's DM (the agent's alert path, `U09TE8Y3S10`) and an escalation after `escalateAfterWorkingHours` (4). `notifyNitay` with nitayDirect posts the line straight to Nitay's DM with the link, no Adam mention. `askDirect` drops the tag in a DM and records the DM's own channel id so his reply is read. `checkBugs` step 5: a direct question with no reply after 4 working hours (Sun to Thu, 08:00 to 22:00 Israel, `workingHoursBetween`) goes to Adam once in the hand-off channel (`escalatedAt`), never again.
- Omer profiles (studio-tasks PROFILE, FAULT_PROFILE, STUDY_PROFILE) set nitayDirect + 4; fault-queue and fleet-studies CLIs build cfg with cliConfig. Sally unchanged (no nitayDirect).
- PROMPT.md: "Urgent items for Nitay's WhatsApp (through Adam)" replaced by "Telling Nitay: directly in Slack" (DM, one line with link; Adam only as the one-time escalation); other "through Adam" lines changed. AGENT.md, schedules.json fault-queue text, studio-tasks SKILL.md updated.
- Tests: 4 new core tests (Omer settings, opened chat told in DM with :8443 link, question in DM then one escalation after 4 working hours and never twice, weekend not counted) fail without the change; fault-queue and fleet-studies tests now assert the DM; Sally test updated to the new rule. All suites 580 pass.

## Fix round 1 (reviews/T10-r1.md FAIL: an answer typed below the question in the DM was not read, so Adam would be asked anyway)
Commit 147ee43. checkBugs also reads conversations.history of the DM after the question (top-level messages, not thread replies already read) for direct questions in a D-channel; PROMPT: a Nitay DM answering the open question is relayed, never treated as a new request; the answer settles it, nothing is escalated. Test: his answer below the question is returned in answers and Adam gets nothing (fails on the previous helper). All suites 581 pass.

## Fix round 2 (reviews/T10-r2.md FAIL: one reply counted for every open question)
Commit a8da3c0. A message typed below the questions in Nitay's DM goes only to the latest open question asked before it, across Omer's three tools (profile.peerStateFiles: studio-tasks, fault-chats, fleet-studies); thread replies still go to their question. Escalation: a question not yet relayed goes to Adam once 4 working hours after it was asked or after his last message to it (a reply restarts the clock, never blocks it). PROMPT: relay a message only to the question it really answers. Tests: two open questions across two tools (only the latest gets the answer, the other is escalated once); an unrelated message restarts the clock and the question still reaches Adam once. All suites 583 pass; the new tests fail on the previous helper.

## Fix round 3 (reviews/T10-r3.md FAIL: an answer Omer replied under became a thread parent and was skipped)
Commit 2777b6b. A message counts when it has no thread or starts its own (thread_ts equal to its ts); only replies inside a thread are skipped. Test with a thread-starting answer (fails on the previous helper). All suites 584 pass.

## Review r4: PASS (reviews/T10-r4.md). Live
- live fast-forwarded to 2777b6b at 2026-12-09 15:16 UTC, then 93b8980 (the fault-queue routine names the one-time --first study for each of the four Nitay named; the 16:45 and 17:15 runs skipped it).
- The 17:15 IST run started 66 s before the change landed (old code): it closed wyoming, tuya_local, webostv as fixed (Studio reported FIXED; verdicts say the fixes await a release) and sent 3 result lines through Adam. Runs from 17:45 use the direct path.
