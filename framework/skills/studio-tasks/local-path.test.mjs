// 29/12/2026: agents reached Studio through its public address, which failed for hours while Studio itself was up.
// Reads are tried again (a write never), and the agents can use an address inside the machine without breaking the
// chat links people open. Run: node --test framework/skills/studio-tasks/local-path.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import * as studio from "./studio.mjs";
import * as core from "./studio-core.mjs";

const UI = "https://ginnie-dev.ayu-cirius.ts.net:8443";
const cfg = { mcpUrl: "http://172.17.0.1:18094/mcp", token: "t", readRetryMs: [1, 1] };
const ok = (o) => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { structuredContent: o } }), { status: 200 });
/** Fails the first `n` calls with `how`, then answers. */
const failing = (n, how) => { const f = async () => { f.calls++; if (f.calls <= n) return how(); return ok({ messages: [] }); }; f.calls = 0; return f; };
const dropped = () => { throw new TypeError("fetch failed"); };
const http = (s) => () => new Response("bad gateway", { status: s });

test("a read that fails twice on the way is answered on the third try", async () => {
	for (const how of [dropped, http(502), http(503), http(504)]) {
		const f = failing(2, how);
		assert.deepEqual(await core.mcpCall(cfg, "read_inbox", {}, f), { messages: [] });
		assert.equal(f.calls, 3);
	}
});

/** A real server: `answer(n, res)` handles the n-th call. */
async function server(answer) {
	let n = 0;
	const srv = createServer((req, res) => { req.resume(); req.on("end", () => answer(++n, res)); });
	await new Promise((r) => srv.listen(0, "127.0.0.1", r));
	return { url: `http://127.0.0.1:${srv.address().port}/mcp`, calls: () => n, close: () => { srv.closeAllConnections(); srv.close(); } };
}
const full = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { structuredContent: { messages: [] } } });

test("a read whose answer is cut in the middle is tried again, a write is not", async () => {
	const s = await server((n, res) => {
		res.writeHead(200, { "Content-Length": full.length });
		if (n === 2 || n === 4) return res.end(full);
		res.write(full.slice(0, 10)); setTimeout(() => res.destroy(), 20);
	});
	try {
		assert.deepEqual(await core.mcpCall({ ...cfg, mcpUrl: s.url }, "read_inbox", {}), { messages: [] });
		assert.equal(s.calls(), 2);
		await assert.rejects(core.mcpCall({ ...cfg, mcpUrl: s.url }, "create_chat", {}));
		assert.equal(s.calls(), 3);
	} finally { s.close(); }
});

test("a read Studio never answers ends after its time limit and is not tried again", async () => {
	const s = await server(() => {});
	try {
		await assert.rejects(core.mcpCall({ ...cfg, mcpUrl: s.url, readTimeoutMs: 60 }, "read_inbox", {}), /no answer/);
		assert.equal(s.calls(), 1);
		await core.mcpCall(cfg, "get_chat", {}, failing(0, dropped)); // one that goes through turns the tries back on
	} finally { s.close(); }
});

test("the list of projects is a read too", async () => {
	const f = failing(1, http(502));
	await core.mcpCall(cfg, "list_projects", {}, f);
	assert.equal(f.calls, 2);
});

test("a write is sent once only", async () => {
	for (const name of ["create_chat", "send_to_chat", "some_new_tool"]) {
		const f = failing(1, dropped);
		await assert.rejects(core.mcpCall(cfg, name, {}, f), /fetch failed/);
		assert.equal(f.calls, 1, name);
	}
});

test("an answer from Studio that is an error is not tried again", async () => {
	const f = failing(1, http(401));
	await assert.rejects(core.mcpCall(cfg, "read_inbox", {}, f), /HTTP 401/);
	assert.equal(f.calls, 1);
});

test("when Studio is really down, only the first read waits; one that goes through turns the tries back on", async () => {
	const down = failing(Infinity, dropped);
	await assert.rejects(core.mcpCall(cfg, "read_inbox", {}, down), /fetch failed/);
	assert.equal(down.calls, 3);
	await assert.rejects(core.mcpCall(cfg, "get_chat", {}, down), /fetch failed/);
	assert.equal(down.calls, 4);
	await core.mcpCall(cfg, "get_chat", {}, failing(0, dropped));
	const f = failing(2, dropped);
	await core.mcpCall(cfg, "get_chat", {}, f);
	assert.equal(f.calls, 3);
});

const profile = studio.profileFor("adam");
const creds = (o) => { const f = path.join(mkdtempSync(path.join(tmpdir(), "st-")), "c.json"); writeFileSync(f, JSON.stringify(o)); return f; };

test("with an address inside the machine, a chat link still opens in Studio's own address", async () => {
	const c = studio.configFrom(profile, creds({ studio_mcp_token: "t", studio_mcp_url: "http://172.17.0.1:18094/mcp" }));
	assert.equal(c.mcpUrl, "http://172.17.0.1:18094/mcp");
	assert.equal(c.origin, UI);
	const stateFile = path.join(mkdtempSync(path.join(tmpdir(), "st-")), "s.json");
	const rec = await studio.openTask(profile, c, stateFile, { project: "p", title: "t", body: "b" }, async () => ok({ id: "op", chatId: "c1" }));
	assert.equal(rec.studioLink, `${UI}/?chat=c1`);
});

test("the Studio address people open can be set, and is the same without an inside address", () => {
	assert.equal(studio.configFrom(profile, creds({ studio_mcp_token: "t" })).origin, UI);
	assert.equal(studio.configFrom(profile, creds({ studio_ui_origin: "https://studio.example/" })).origin, "https://studio.example");
});

test("another Studio's public address keeps its own links; an address inside a machine never makes one", () => {
	const at = (o) => studio.configFrom(profile, creds(o)).origin;
	assert.equal(at({ studio_mcp_url: "https://studio.example/mcp" }), "https://studio.example");
	assert.equal(at({ studio_mcp_url: core.DEFAULT_MCP_URL }), UI);
	assert.equal(at({ studio_mcp_url: "http://127.0.0.1:27633/mcp" }), UI);
});

test("a Studio address that is not a web address falls back instead of making a broken link or stopping the tool", () => {
	for (const bad of ["studio.example:8443", "studio.example", "javascript:alert(1)", 5]) {
		assert.equal(studio.configFrom(profile, creds({ studio_ui_origin: bad })).origin, UI, String(bad));
	}
});
