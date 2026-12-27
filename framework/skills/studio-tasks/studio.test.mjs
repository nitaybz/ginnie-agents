// Run: node --test framework/skills/studio-tasks/*.test.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { profileFor, buildStudioMessage, openTask, configFrom, anchorFor } from "./studio.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "studio.mjs");
const tmp = () => mkdtempSync(path.join(tmpdir(), "shared-studio-"));

function fakeFetch(handlers) {
	const calls = [];
	const fn = async (url, init) => {
		const body = init?.body ? JSON.parse(init.body) : null;
		calls.push({ url: String(url), body });
		if (String(url).includes("slack.com/api/")) return new Response(JSON.stringify({ ok: true, ts: "9.1" }), { status: 200 });
		const h = handlers[body.params.name];
		const result = typeof h === "function" ? h(body.params.arguments) : h;
		return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result } }), { status: 200 });
	};
	fn.calls = calls;
	return fn;
}

test("profiles exist for adam and shai, with their own title, key prefix and Hebrew line", () => {
	for (const a of ["adam", "shai"]) {
		const p = profileFor(a);
		assert.equal(p.agent, a);
		assert.match(p.keyPrefix, new RegExp(`^${a}-`));
		assert.equal(p.stateFile, "/workspace/data/studio-tasks.json");
		assert.match(p.defaultOpenText("x"), /Studio/);
		assert.doesNotMatch(p.defaultOpenText("x"), /[—–]/);
	}
	assert.throws(() => profileFor("omer"), /adam|shai/);
});

test("the Studio message names the agent, carries the problem and asks for a final status line", () => {
	const m = buildStudioMessage(profileFor("adam"), { title: "iCount sync fails", body: "details here", slackLink: null });
	assert.match(m, /Adam/);
	assert.match(m, /details here/);
	assert.match(m, /STUDIO-STATUS/);
});

// Owner 2026-12-27: a developer task asked him "should I ship it?" three days after he had asked for the fix.
test("the Studio message settles releasing in advance: tested and reversible goes out with no question to the owner", () => {
	for (const a of ["adam", "shai"]) {
		const m = buildStudioMessage(profileFor(a), { title: "x", body: "y" });
		assert.match(m, /approved in advance/i);
		assert.match(m, /merge, release/i);
		assert.match(m, /Never ask whether to ship/i);
		assert.match(m, /money/);
		assert.match(m, /message to a customer/);
		assert.match(m, /cannot be undone/);
		assert.doesNotMatch(m, /a decision\)/);
	}
});

test("open without a Slack message works: a stable anchor from the title, one chat per title", async () => {
	const state = path.join(tmp(), "s.json");
	const f = fakeFetch({ create_chat: () => ({ id: "op1", chatId: "c1", url: "/?chat=c1" }) });
	const cfg = { mcpUrl: "https://studio.example/mcp", token: "t", origin: "https://studio.example", slackToken: null };
	const a = await openTask(profileFor("adam"), cfg, state, { project: "ginnie-agents", title: "Fix X", body: "why" }, f);
	const b = await openTask(profileFor("adam"), cfg, state, { project: "ginnie-agents", title: "Fix X", body: "why" }, f);
	assert.equal(a.chatId, "c1");
	assert.equal(a.studioLink, "https://studio.example/?chat=c1");
	assert.equal(b.id, a.id);
	assert.equal(f.calls.filter((c) => c.body?.params?.name === "create_chat").length, 1);
	const args = f.calls[0].body.params.arguments;
	assert.match(args.idempotencyKey, /^adam-task-/);
	assert.match(args.title, /^Adam: Fix X/);
	assert.equal(f.calls.filter((c) => c.url.includes("slack.com")).length, 0, "Adam tells Nitay himself; no Slack post");
	assert.deepEqual(anchorFor("Fix X"), anchorFor("Fix X"));
	assert.doesNotMatch(args.message, /no-slack/, "no made-up link in the Studio message");
});

test("config: only the agent's own key, and no Slack at all for either agent (no self-relay, no 'no-slack' posts)", () => {
	const d = tmp();
	const creds = path.join(d, "credentials.json");
	writeFileSync(creds, JSON.stringify({ studio_mcp_token: "abc", slack_bot_token: "x", handoff_channel: "C1" }));
	process.env.STUDIO_MCP_TOKEN = "from-env";
	for (const a of ["adam", "shai"]) {
		const c = configFrom(profileFor(a), creds);
		assert.equal(c.token, "abc");
		assert.equal(c.slackToken, null);
		assert.equal(c.handoffChannel, null);
	}
	writeFileSync(creds, JSON.stringify({}));
	assert.equal(configFrom(profileFor("adam"), creds).token, null, "never another agent's key from the environment");
	delete process.env.STUDIO_MCP_TOKEN;
});

test("Shai and Adam: open, check and done never post to Slack; a reply shows once, and not again after done", async () => {
	const d = tmp();
	const state = path.join(d, "s.json");
	const creds = path.join(d, "credentials.json");
	writeFileSync(creds, JSON.stringify({ studio_mcp_token: "abc", slack_bot_token: "x", handoff_channel: "C1" }));
	const cfg = configFrom(profileFor("shai"), creds);
	const f = fakeFetch({
		create_chat: () => ({ id: "op1", chatId: "c9", url: "/?chat=c9" }),
		search_chat_history: () => ({ text: "No matches for: STUDIO-STATUS" }),
		read_inbox: () => ({ messages: [{ sequence: 1, chatId: "c9", text: "Which order number?", createdAt: Date.now() }], nextCursor: "k1" }),
	});
	const rec = await openTask(profileFor("shai"), cfg, state, { project: "p", title: "T", body: "b" }, f);
	const { checkBugs, skipItems, loadState } = await import("./studio-core.mjs");
	const r1 = await checkBugs(profileFor("shai"), cfg, state, { post: false }, f);
	assert.equal(f.calls.filter((c) => c.url.includes("slack.com")).length, 0);
	assert.deepEqual(r1.errors, []);
	assert.equal(r1.news.length, 1);
	assert.equal(loadState(state).bugs.find((b) => b.id === rec.id).pending.length, 1);
	skipItems(state, { id: rec.id });
	assert.equal(loadState(state).bugs.find((b) => b.id === rec.id).pending.length, 0);
	const r2 = await checkBugs(profileFor("shai"), cfg, state, { post: false }, f);
	assert.equal(r2.news.length, 0, "a handled reply never shows again");
});

// Studio keeps inbox replies 7 days and refuses a saved place older than that (Adam, 09/12 to 20/12:
// every check failed with this error and news was always empty).
const STALE = "Inbox cursor precedes retained messages";
const DAY = 24 * 3600 * 1000;
const staleInbox = (messages) => (args) => {
	if (args.cursor === "old") return { __error: STALE };
	return { messages: args.cursor ? [] : messages, nextCursor: "fresh" };
};
function fakeFetchErr(handlers) {
	const f = fakeFetch(handlers);
	const wrapped = async (url, init) => {
		const res = await f(url, init);
		const body = await res.clone().json();
		const sc = body.result?.structuredContent;
		if (sc && sc.__error) return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { isError: true, content: [{ type: "text", text: sc.__error }] } }), { status: 200 });
		return res;
	};
	wrapped.calls = f.calls;
	return wrapped;
}
function seedState(file, bugs) {
	writeFileSync(file, JSON.stringify({ inboxCursor: "old", inboxBaselineAt: new Date(Date.now() - 30 * DAY).toISOString(), bugs }));
}
const bugRec = (id, chatId, openedDaysAgo) => ({ id, title: `T ${id}`, project: "p", chatId, studioLink: null, slack: { channel: "no-slack", ts: id }, status: "open", openedAt: new Date(Date.now() - openedDaysAgo * DAY).toISOString(), toldNitay: true, pending: [] });
const history = (turns) => (args) => {
	const total = turns.length;
	const from = args.from || 1;
	const to = Math.min(args.to || total, total);
	const body = turns.slice(from - 1, to).map((t, i) => `[${from + i}] ${t[0]}\n${t[1]}`).join("\n\n");
	return { text: `# This conversation: x (claude)\nTurns ${from}-${to} of ${total}.\n\n${body}` };
};

test("a saved inbox place older than Studio keeps: check reads everything Studio still has, saves a new place, and a second check is clean", async () => {
	const state = path.join(tmp(), "s.json");
	seedState(state, [bugRec("a1", "c1", 3)]);
	const cfg = { mcpUrl: "https://studio.example/mcp", token: "t", origin: "https://studio.example", slackToken: null };
	const f = fakeFetchErr({
		search_chat_history: () => ({ text: "No matches for: STUDIO-STATUS" }),
		read_inbox: staleInbox([{ sequence: 759, chatId: "c1", text: "Need the invoice number", createdAt: Date.now() - 3 * DAY }]),
	});
	const { checkBugs, loadState } = await import("./studio-core.mjs");
	const r1 = await checkBugs(profileFor("adam"), cfg, state, { post: false }, f);
	assert.deepEqual(r1.errors, [], "a stale place is not an error");
	assert.equal(r1.news.length, 1, "a 3-day-old reply is news, not dropped as old history");
	assert.equal(r1.news[0].items[0].text, "Need the invoice number");
	assert.ok(r1.warnings.some((w) => /7 days/.test(w)), "says the place was reset");
	assert.equal(loadState(state).inboxCursor, "fresh");
	const r2 = await checkBugs(profileFor("adam"), cfg, state, { post: false }, f);
	assert.deepEqual(r2.errors, []);
	assert.deepEqual(r2.warnings, []);
	assert.equal(r2.news[0].items.length, 1, "no duplicate on the next check");
});

test("after a reset, an older open task with nothing left in the inbox gets Studio's latest words from its chat, once", async () => {
	const state = path.join(tmp(), "s.json");
	seedState(state, [bugRec("old", "c-old", 20), bugRec("new", "c-new", 2), bugRec("hasmsg", "c-msg", 20)]);
	const cfg = { mcpUrl: "https://studio.example/mcp", token: "t", origin: "https://studio.example", slackToken: null };
	const reads = [];
	const f = fakeFetchErr({
		search_chat_history: () => ({ text: "No matches for: STUDIO-STATUS" }),
		read_inbox: staleInbox([{ sequence: 800, chatId: "c-msg", text: "kept reply", createdAt: Date.now() - DAY }]),
		read_chat_history: (args) => { reads.push(args.chatId); return history([["USER", "task"], ["ASSISTANT", "Which supplier?"], ["TOOL", "ls"], ["ASSISTANT", "Done, waiting for the VAT number."], ["TOOL", "grep"]])(args); },
	});
	const { checkBugs, loadState } = await import("./studio-core.mjs");
	const r1 = await checkBugs(profileFor("adam"), cfg, state, { post: false }, f);
	assert.deepEqual(r1.errors, []);
	const old = r1.news.find((n) => n.id === "old");
	assert.ok(old, "the older task's latest Studio words are news");
	assert.equal(old.items.length, 1);
	assert.equal(old.items[0].kind, "catch-up");
	assert.equal(old.items[0].text, "Done, waiting for the VAT number.");
	assert.ok(!r1.news.some((n) => n.id === "new"), "a task opened within 7 days lost nothing, so no catch-up");
	assert.deepEqual(r1.news.find((n) => n.id === "hasmsg").items.map((i) => i.text), ["kept reply"], "a task with a kept reply gets that, not a catch-up");
	assert.ok(!reads.includes("c-new") && !reads.includes("c-msg"));
	const r2 = await checkBugs(profileFor("adam"), cfg, state, { post: false }, f);
	assert.equal(r2.news.find((n) => n.id === "old").items.length, 1, "catch-up is queued once");
	const { skipItems } = await import("./studio-core.mjs");
	skipItems(state, { id: "old" });
	const r3 = await checkBugs(profileFor("adam"), cfg, state, { post: false }, f);
	assert.ok(!r3.news.some((n) => n.id === "old"));
	assert.equal(loadState(state).bugs.find((b) => b.id === "old").pending.length, 0);
});

test("a catch-up read that fails is a warning, the inbox news still arrives, and the next check tries the chat again", async () => {
	const state = path.join(tmp(), "s.json");
	seedState(state, [bugRec("old", "c-old", 20), bugRec("hasmsg", "c-msg", 20)]);
	const cfg = { mcpUrl: "https://studio.example/mcp", token: "t", origin: "https://studio.example", slackToken: null };
	let readable = false;
	const f = fakeFetchErr({
		search_chat_history: () => ({ text: "No matches for: STUDIO-STATUS" }),
		read_inbox: staleInbox([{ sequence: 800, chatId: "c-msg", text: "kept reply", createdAt: Date.now() - DAY }]),
		read_chat_history: (args) => (readable ? history([["USER", "task"], ["ASSISTANT", "Live now."]])(args) : { __error: "History is unavailable until this conversation is opened in Studio" }),
	});
	const { checkBugs, loadState } = await import("./studio-core.mjs");
	const r = await checkBugs(profileFor("adam"), cfg, state, { post: false }, f);
	assert.deepEqual(r.errors, []);
	assert.ok(r.warnings.some((w) => /^old: .*tried again/.test(w)));
	assert.equal(r.news.length, 1);
	readable = true;
	const r2 = await checkBugs(profileFor("adam"), cfg, state, { post: false }, f);
	assert.deepEqual(r2.errors, []);
	assert.deepEqual(r2.news.find((n) => n.id === "old").items.map((i) => i.text), ["Live now."]);
	assert.equal(loadState(state).bugs.find((b) => b.id === "old").catchupDue, undefined);
	const r3 = await checkBugs(profileFor("adam"), cfg, state, { post: false }, f);
	assert.deepEqual(r3.warnings, []);
});

test("a chat with no recent Studio answer is named in a warning instead of staying silent", async () => {
	const state = path.join(tmp(), "s.json");
	seedState(state, [bugRec("old", "c-old", 20)]);
	const cfg = { mcpUrl: "https://studio.example/mcp", token: "t", origin: "https://studio.example", slackToken: null };
	const f = fakeFetchErr({
		search_chat_history: () => ({ text: "No matches for: STUDIO-STATUS" }),
		read_inbox: staleInbox([]),
		read_chat_history: history([["USER", "task"], ["TOOL", "ls"]]),
	});
	const { checkBugs } = await import("./studio-core.mjs");
	const r = await checkBugs(profileFor("adam"), cfg, state, { post: false }, f);
	assert.deepEqual(r.errors, []);
	assert.ok(r.warnings.some((w) => /^old: .*no recent answer/.test(w)));
	const r2 = await checkBugs(profileFor("adam"), cfg, state, { post: false }, f);
	assert.deepEqual(r2.warnings, [], "said once");
});

test("any other inbox failure stays an error and the saved place is kept", async () => {
	const state = path.join(tmp(), "s.json");
	seedState(state, [bugRec("a1", "c1", 3)]);
	const cfg = { mcpUrl: "https://studio.example/mcp", token: "t", origin: "https://studio.example", slackToken: null };
	const f = fakeFetchErr({
		search_chat_history: () => ({ text: "No matches for: STUDIO-STATUS" }),
		read_inbox: () => ({ __error: "Invalid inbox cursor" }),
	});
	const { checkBugs, loadState } = await import("./studio-core.mjs");
	const r = await checkBugs(profileFor("adam"), cfg, state, { post: false }, f);
	assert.match(r.errors.join(" "), /Invalid inbox cursor/);
	assert.equal(loadState(state).inboxCursor, "old");
});

test("a task closed as fixed and opened again with the same title gets a new Studio chat", async () => {
	const state = path.join(tmp(), "s.json");
	let n = 0;
	const f = fakeFetch({ create_chat: () => ({ id: `op${++n}`, chatId: `c${n}`, url: `/?chat=c${n}` }) });
	const cfg = { mcpUrl: "https://studio.example/mcp", token: "t", origin: "https://studio.example", slackToken: null };
	const a = await openTask(profileFor("adam"), cfg, state, { project: "p", title: "Same", body: "b" }, f);
	const s = JSON.parse(readFileSync(state, "utf8"));
	s.bugs[0].status = "fixed";
	writeFileSync(state, JSON.stringify(s));
	const b = await openTask(profileFor("adam"), cfg, state, { project: "p", title: "Same", body: "b" }, f);
	assert.notEqual(b.id, a.id);
	assert.equal(b.chatId, "c2");
	const c = await openTask(profileFor("adam"), cfg, state, { project: "p", title: "Same", body: "b" }, f);
	assert.equal(c.id, b.id, "while the new one is open, no third chat");
});

test("no token: exits 3 with a plain line saying where Nitay pastes the key, and never prints a token", () => {
	const d = tmp();
	const creds = path.join(d, "credentials.json");
	writeFileSync(creds, JSON.stringify({}));
	const r = spawnSync(process.execPath, [SCRIPT, "projects", "--agent", "adam", "--creds", creds], { encoding: "utf8" });
	assert.equal(r.status, 3);
	assert.match(r.stderr, /studio_mcp_token/);
	assert.match(r.stderr, /credentials\.json/);
});

test("the core is the same file as Omer's (when the agents folder is next to it)", () => {
	let omer = path.join(HERE, "..", "..", "..", "agents", "omer", "skills", "studio-tasks", "studio-core.mjs");
	const main = path.join(process.env.HOME || "", "Projects", "Ginnie Repos", "ginnie-agents", "agents", "omer", "skills", "studio-tasks", "studio-core.mjs");
	const src = existsSync(omer) ? omer : main;
	assert.ok(existsSync(src), "Omer's studio-core.mjs must be reachable to compare");
	omer = src;
	assert.equal(readFileSync(path.join(HERE, "studio-core.mjs"), "utf8"), readFileSync(omer, "utf8"));
});

test("every Studio chat is opened on Opus 5.5 at high effort, never on Studio's last picked model (Nitay 2026-12-18)", async () => {
	const state = path.join(tmp(), "s.json");
	const f = fakeFetch({ create_chat: () => ({ id: "op1", chatId: "c1", url: "/?chat=c1" }) });
	const cfg = { mcpUrl: "https://studio.example/mcp", token: "t", origin: "https://studio.example", slackToken: null };
	await openTask(profileFor("adam"), cfg, state, { project: "ginnie-agents", title: "Fix Y", body: "why" }, f);
	const args = f.calls.find((c) => c.body?.params?.name === "create_chat").body.params.arguments;
	assert.deepEqual([args.engine, args.model, args.effort], ["claude", "claude-opus-5-5", "high"]);
});
