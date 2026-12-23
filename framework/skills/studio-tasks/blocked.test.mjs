// Run: node --test framework/skills/studio-tasks/*.test.mjs   (from the repo root)
// 2026-12-23: chats opened before every agent chat was pinned to Opus 5.5 high still ran on another model. When
// that model reached its usage limit, every message to them came back as a "blocked" inbox event, and this core
// queued it like a reply: the task waited for the reset. A chat Studio cannot run, or one that is not on the
// pinned model, now continues in ONE new chat on the pinned model, with its brief and the unanswered message.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as core from "./studio-core.mjs";
import { profileFor } from "./studio.mjs";

const BLOCKED = "Studio cannot run this chat now: sonnet reached its usage limit on every account Studio can use. It resets at 2026-12-26T00:00:00.000Z. Until then the chat waits. Start it again on another model with create_chat if it cannot wait.";
const PROFILE = profileFor("adam");
const cfg = { mcpUrl: "https://studio.example/mcp", token: "t", origin: "https://studio.example", slackToken: null };
const tmpState = (initial) => { const f = path.join(mkdtempSync(path.join(tmpdir(), "studio-blocked-")), "s.json"); writeFileSync(f, JSON.stringify(initial)); return f; };
const read = (file) => JSON.parse(readFileSync(file, "utf8"));

function historyOf(turns, perPage = 50) {
	return ({ from = 1, to = turns.length }) => {
		const a = Math.max(1, from), b = Math.min(turns.length, to, a + perPage - 1);
		const body = turns.slice(a - 1, b).map((t, i) => `[${a + i}] ${t[0]}\n${t[1]}`).join("\n\n");
		return { text: `# This conversation: t (claude)\nTurns ${a}-${b} of ${turns.length}.\n\n${body}` };
	};
}
const TURNS = [
	["USER", "Developer task from Adam (office agent): the receipt sync fails"],
	["ASSISTANT", "Found the cause. Which account should it use?"],
	["USER", "The main account."],
];
function fakeFetch({ models = {}, inbox = [], history = historyOf(TURNS) } = {}) {
	const calls = [];
	let n = 0;
	const handlers = {
		get_chat: ({ chatId }) => (chatId in models ? { chatId, engine: "claude", model: models[chatId] } : {}),
		read_inbox: () => ({ messages: inbox, nextCursor: "cur-2" }),
		read_chat_history: (a) => history(a),
		search_chat_history: () => ({ text: "No matches for: STUDIO-STATUS" }),
		create_chat: () => { n++; return { id: `op-new-${n}`, chatId: `new-${n}`, url: `/?chat=new-${n}` }; },
		send_to_chat: () => ({ id: "op-send" }),
	};
	const fn = async (url, init) => {
		const body = JSON.parse(init.body);
		calls.push(body);
		const result = handlers[body.params.name](body.params.arguments || {});
		return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result } }), { status: 200 });
	};
	fn.tools = (name) => calls.filter((c) => c.params.name === name).map((c) => c.params.arguments);
	return fn;
}
const task = (o = {}) => ({ id: "66cacd1bd744e800", title: "receipt sync fails", project: "ginnie-agents", chatId: "old-1", studioLink: "https://studio.example/?chat=old-1",
	slack: { channel: "no-slack", ts: "x" }, status: "open", openedAt: "2026-12-18T08:00:00.000Z", lastSeenSeq: 100, pending: [], handled: [], ...o });

test("a 'blocked' reply on a chat that is not on the pinned model continues the task in ONE new chat on Opus 5.5 high", async () => {
	const file = tmpState({ bugs: [task()], inboxCursor: "cur-1" });
	const inbox = [{ chatId: "old-1", sequence: 120, kind: "blocked", status: "blocked", text: BLOCKED, createdAt: Date.now() }];
	const f = fakeFetch({ models: { "old-1": "sonnet" }, inbox });
	const res = await core.checkBugs(PROFILE, cfg, file, {}, f);
	const c = f.tools("create_chat");
	assert.equal(c.length, 1);
	assert.deepEqual([c[0].engine, c[0].model, c[0].effort], ["claude", "claude-opus-5-5", "high"]);
	assert.equal(c[0].idempotencyKey, "adam-task-cont-66cacd1bd744e800-old-1");
	assert.match(c[0].message, /replaces/);
	assert.match(c[0].message, /the receipt sync fails/);
	assert.match(c[0].message, /Which account should it use\?/);
	assert.match(c[0].message, /answer this now ---\nThe main account\./);
	const bug = read(file).bugs[0];
	assert.equal(bug.chatId, "new-1");
	assert.equal(bug.studioLink, "https://studio.example/?chat=new-1");
	assert.equal(bug.previousChats[0].chatId, "old-1");
	assert.equal(bug.pending.length, 0);
	assert.deepEqual(res.continued.map((x) => [x.from, x.to]), [["old-1", "new-1"]]);
	assert.equal(f.tools("send_to_chat")[0].chatId, "old-1", "the old chat is told to stand down");
	await core.checkBugs(PROFILE, cfg, file, {}, f);
	assert.equal(f.tools("create_chat").length, 1, "never two live chats for one task");
});

test("a block on the pinned model itself, or on a chat whose model is unknown, opens nothing", async () => {
	for (const models of [{ "old-1": "claude-opus-5-5" }, {}]) {
		const file = tmpState({ bugs: [task({ pending: [{ key: "m120", kind: "blocked", text: BLOCKED, at: "2026-12-23T07:00:00.000Z" }] })], inboxCursor: "cur-1" });
		const f = fakeFetch({ models });
		await core.checkBugs(PROFILE, cfg, file, {}, f);
		assert.equal(f.tools("create_chat").length, 0);
		assert.equal(read(file).bugs[0].pending[0].kind, "blocked");
	}
});

test("the tail of a long chat is read page by page (Studio cuts a page by size)", async () => {
	const turns = [TURNS[0], ...Array.from({ length: 9 }, (_, i) => ["TOOL Bash", `step ${i}`]), ["ASSISTANT", "Asked for the account."], ["USER", "The main account."]];
	const file = tmpState({ bugs: [task({ pending: [{ key: "m120", kind: "blocked", text: BLOCKED, at: "2026-12-23T07:00:00.000Z" }] })], inboxCursor: "cur-1" });
	const f = fakeFetch({ models: { "old-1": "sonnet" }, history: historyOf(turns, 3) });
	await core.checkBugs(PROFILE, cfg, file, {}, f);
	const m = f.tools("create_chat")[0].message;
	assert.match(m, /said last ---\nAsked for the account\./);
	assert.match(m, /answer this now ---\nThe main account\./);
});

test("a reply to a chat that is not on the pinned model goes to a new chat on it; on the pinned model it is sent as before", async () => {
	const file = tmpState({ bugs: [task({ pending: [{ key: "m90", kind: "reply", text: "Which account?" }] })] });
	const f = fakeFetch({ models: { "old-1": "sonnet" }, history: historyOf(TURNS.slice(0, 2)) });
	const r = await core.replyStudio(PROFILE, cfg, file, { id: "66cacd1bd744e800", text: "The main account." }, f);
	assert.equal(f.tools("send_to_chat").length, 0);
	assert.match(f.tools("create_chat")[0].message, /The main account\./);
	assert.equal(r.movedTo, "new-1");
	assert.equal(read(file).bugs[0].chatId, "new-1");
	const file2 = tmpState({ bugs: [task()] });
	const g = fakeFetch({ models: { "old-1": "claude-opus-5-5" } });
	const r2 = await core.replyStudio(PROFILE, cfg, file2, { id: "66cacd1bd744e800", text: "Thanks." }, g);
	assert.equal(g.tools("send_to_chat")[0].chatId, "old-1");
	assert.equal(r2.movedTo, null);
});

test("after a move the old chat's id still finds the task, and its later replies are ignored", async () => {
	const file = tmpState({ bugs: [task({ chatId: "new-1", previousChats: [{ chatId: "old-1" }] })], inboxCursor: "cur-1" });
	const inbox = [{ chatId: "old-1", sequence: 200, kind: "reply", status: "replied", text: "moved\nSTUDIO-STATUS: WONTFIX moved", createdAt: Date.now() }];
	const f = fakeFetch({ models: { "new-1": "claude-opus-5-5" }, inbox });
	await core.checkBugs(PROFILE, cfg, file, {}, f);
	assert.equal(read(file).bugs[0].pending.length, 0);
	assert.equal(read(file).bugs[0].status, "open");
	assert.deepEqual(core.skipItems(file, { id: "old-1" }), { skipped: [] });
});

test("a closed task is described by who closed it: the chat's own verdict, or the record outside the chat", async () => {
	for (const [last, want, not] of [["Done.\n\nSTUDIO-STATUS: FIXED", /already ended with STUDIO-STATUS: FIXED/, /outside this chat/],
		["Nothing built yet.", /closed this task as FIXED on 2026-12-20, outside this chat/, /already ended with/]]) {
		const file = tmpState({ bugs: [task({ status: "fixed", closedAt: "2026-12-20T13:00:00.000Z", pending: [{ key: "m120", kind: "blocked", text: BLOCKED, at: "2026-12-23T07:00:00.000Z" }] })], inboxCursor: "cur-1" });
		const f = fakeFetch({ models: { "old-1": "sonnet" }, history: historyOf([TURNS[0], ["ASSISTANT", last], ["USER", "One more question."]]) });
		await core.checkBugs(PROFILE, cfg, file, {}, f);
		const m = f.tools("create_chat")[0].message;
		assert.match(m, want);
		assert.doesNotMatch(m, not);
	}
});

test("a working chat is never forked, and a chat on another engine (Codex) is never moved", async () => {
	for (const chat of [{ engine: "claude", model: "sonnet", status: "busy" }, { engine: "codex", model: "gpt-5.5", status: "idle" }]) {
		const file = tmpState({ bugs: [task()] });
		const f = fakeFetch();
		const g = async (url, init) => {
			const body = JSON.parse(init.body);
			if (body.params.name !== "get_chat") return f(url, init);
			const r = { chatId: "old-1", ...chat };
			return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: JSON.stringify(r) }], structuredContent: r } }));
		};
		await core.replyStudio(PROFILE, cfg, file, { id: "66cacd1bd744e800", text: "More facts." }, g);
		assert.equal(f.tools("create_chat").length, 0);
		assert.equal(f.tools("send_to_chat")[0].chatId, "old-1");
	}
});
