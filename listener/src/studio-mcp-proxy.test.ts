/**
 * The in-machine door to Studio's tools (studio-mcp-proxy.ts): agents reach
 * Studio on the docker host address instead of its public one. It must let
 * through exactly what the public address does for tools, and nothing more:
 * Studio trusts loopback callers on some other routes.
 *
 * Run: cd listener && npx tsc && node --test dist/studio-mcp-proxy.test.js
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { readStudioMcpProxyConfig, startStudioMcpProxy } from "./studio-mcp-proxy";

interface Seen { method?: string; url?: string; headers: http.IncomingHttpHeaders; body: string }

async function fakeStudio(answer: (req: Seen, res: http.ServerResponse) => void) {
	const seen: Seen[] = [];
	const srv = http.createServer((req, res) => {
		let body = "";
		req.on("data", (c) => { body += c; });
		req.on("end", () => { const s = { method: req.method, url: req.url, headers: req.headers, body }; seen.push(s); answer(s, res); });
	});
	await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
	return { seen, srv, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/mcp` };
}

const listening = (srv: http.Server) => new Promise<number>((r) => {
	const port = () => r((srv.address() as AddressInfo).port);
	if (srv.listening) port(); else srv.once("listening", port);
});

/** Raw request: fetch() would tidy the path before sending it. */
function raw(port: number, method: string, path: string, headers: Record<string, string> = {}, body = ""): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
	return new Promise((resolve, reject) => {
		const req = http.request({ host: "127.0.0.1", port, method, path, headers, agent: false }, (res) => {
			let out = "";
			res.on("data", (c) => { out += c; });
			res.on("end", () => resolve({ status: res.statusCode || 0, headers: res.headers, body: out }));
		});
		req.on("error", reject);
		req.end(body);
	});
}

describe("readStudioMcpProxyConfig", () => {
	const warns: string[] = [];
	const read = (env: Record<string, string>) => readStudioMcpProxyConfig(env, (l) => warns.push(l));

	test("off unless a port is set", () => {
		assert.equal(read({}), null);
		assert.equal(read({ STUDIO_MCP_PROXY_PORT: "" }), null);
		assert.equal(warns.length, 0);
	});
	test("a port turns it on, towards Studio on this machine", () => {
		assert.deepEqual(read({ STUDIO_MCP_PROXY_PORT: "18094" }), { port: 18094, upstream: "http://127.0.0.1:27633/mcp" });
		assert.deepEqual(read({ STUDIO_MCP_PROXY_PORT: "18094", STUDIO_MCP_UPSTREAM: "http://127.0.0.1:2637/mcp" }), { port: 18094, upstream: "http://127.0.0.1:2637/mcp" });
	});
	test("a bad port or an address that leaves this machine is refused with a warning", () => {
		const bad: Record<string, string>[] = [
			{ STUDIO_MCP_PROXY_PORT: "abc" }, { STUDIO_MCP_PROXY_PORT: "0" }, { STUDIO_MCP_PROXY_PORT: "70000" },
			{ STUDIO_MCP_PROXY_PORT: "18094", STUDIO_MCP_UPSTREAM: "https://studio.example/mcp" },
			{ STUDIO_MCP_PROXY_PORT: "18094", STUDIO_MCP_UPSTREAM: "http://10.0.0.5:27633/mcp" },
			{ STUDIO_MCP_PROXY_PORT: "18094", STUDIO_MCP_UPSTREAM: "not a url" },
			{ STUDIO_MCP_PROXY_PORT: "18094", STUDIO_MCP_UPSTREAM: "http://127.0.0.1:27633" },
			{ STUDIO_MCP_PROXY_PORT: "18094", STUDIO_MCP_UPSTREAM: "http://127.0.0.1:27633/api/mcp-bridge" },
			{ STUDIO_MCP_PROXY_PORT: "18094", STUDIO_MCP_UPSTREAM: "http://127.0.0.1:27633/mcp?x=1" },
		];
		for (const env of bad) {
			warns.length = 0;
			assert.equal(read(env), null, JSON.stringify(env));
			assert.equal(warns.length, 1, JSON.stringify(env));
		}
	});
});

describe("studio mcp proxy", () => {
	test("a tool call and its answer pass unchanged, the key included, with no added sender headers", async () => {
		const studio = await fakeStudio((_s, res) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end('{"ok":"שלום"}'); });
		const proxy = startStudioMcpProxy({ port: 0, upstream: studio.url, host: "127.0.0.1" });
		try {
			const port = await listening(proxy);
			const r = await raw(port, "POST", "/mcp", { authorization: "Bearer key-1", "content-type": "application/json", accept: "application/json, text/event-stream" }, '{"a":"ב"}');
			assert.equal(r.status, 200);
			assert.equal(r.body, '{"ok":"שלום"}');
			assert.equal(r.headers["content-type"], "application/json");
			const s = studio.seen[0];
			assert.equal(s.url, "/mcp");
			assert.equal(s.body, '{"a":"ב"}');
			assert.equal(s.headers.authorization, "Bearer key-1");
			assert.equal(s.headers.accept, "application/json, text/event-stream");
			assert.equal(s.headers.origin, undefined);
			assert.equal(Object.keys(s.headers).some((h) => h.startsWith("x-forwarded")), false);
		} finally { proxy.close(); studio.srv.close(); }
	});

	test("the key check stays Studio's: no key reaches Studio as no key, and its refusal comes back", async () => {
		const studio = await fakeStudio((s, res) => { res.writeHead(s.headers.authorization ? 200 : 401, { "WWW-Authenticate": "Bearer x" }); res.end("{}"); });
		const proxy = startStudioMcpProxy({ port: 0, upstream: studio.url, host: "127.0.0.1" });
		try {
			const r = await raw(await listening(proxy), "POST", "/mcp", { origin: "https://evil.example" }, "{}");
			assert.equal(r.status, 401);
			assert.equal(r.headers["www-authenticate"], "Bearer x");
			assert.equal(studio.seen[0].headers.origin, "https://evil.example", "Studio's own origin check still sees it");
		} finally { proxy.close(); studio.srv.close(); }
	});

	test("nothing but POST /mcp reaches Studio, which trusts loopback callers elsewhere", async () => {
		const studio = await fakeStudio((_s, res) => { res.writeHead(200); res.end("{}"); });
		const proxy = startStudioMcpProxy({ port: 0, upstream: studio.url, host: "127.0.0.1" });
		try {
			const port = await listening(proxy);
			for (const [m, p] of [
				["POST", "/api/mcp-bridge"], ["POST", "/api/mcp-bridge-whoami"], ["POST", "/"], ["GET", "/mcp"], ["POST", "/mcp/"], ["POST", "/mcp?x=1"],
				["POST", "/mcp/../api/mcp-bridge"], ["POST", "/mcp%2f..%2fapi"], ["POST", "//mcp"], ["POST", "http://127.0.0.1/api/mcp-bridge"], ["GET", "/auth/login"],
			]) assert.equal((await raw(port, m, p, { authorization: "Bearer key-1" })).status, 404, `${m} ${p}`);
			// A websocket upgrade is Studio's live UI channel: it must not pass either.
			const up = await new Promise<string>((resolve) => {
				const s = net.connect(port, "127.0.0.1", () => s.write("GET /ws HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n"));
				let out = ""; s.on("data", (c) => { out += c; }); s.on("close", () => resolve(out)); s.on("error", () => resolve(out));
				setTimeout(() => s.destroy(), 500);
			});
			assert.doesNotMatch(up, /101/);
			assert.equal(studio.seen.length, 0);
		} finally { proxy.close(); studio.srv.close(); }
	});

	test("Studio refusing before it read the whole request: the refusal still arrives whole", async () => {
		// Answers at once and closes without reading, while the caller is still sending a large body.
		const studio = net.createServer((s) => {
			s.on("error", () => {});
			s.once("data", () => {
				s.pause();
				s.write("HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: 19\r\nConnection: close\r\n\r\n{\"error\":");
				setTimeout(() => { s.write("\"bad key\"}"); s.end(); }, 60);
			});
		});
		await new Promise<void>((r) => studio.listen(0, "127.0.0.1", () => r()));
		const proxy = startStudioMcpProxy({ port: 0, upstream: `http://127.0.0.1:${(studio.address() as AddressInfo).port}/mcp`, host: "127.0.0.1" });
		try {
			const r = await fetch(`http://127.0.0.1:${await listening(proxy)}/mcp`, { method: "POST", body: "x".repeat(8 * 1024 * 1024) });
			assert.equal(r.status, 401);
			assert.equal(await r.text(), '{"error":"bad key"}');
		} finally { proxy.closeAllConnections(); proxy.close(); studio.close(); }
	});

	test("an answer Studio cuts in the middle reaches the caller as cut, not as complete", async () => {
		const studio = await fakeStudio((_s, res) => { res.writeHead(200, { "Content-Length": "100" }); res.write("{"); setTimeout(() => res.destroy(), 20); });
		const proxy = startStudioMcpProxy({ port: 0, upstream: studio.url, host: "127.0.0.1" });
		try {
			const r = await fetch(`http://127.0.0.1:${await listening(proxy)}/mcp`, { method: "POST", body: "{}" });
			await assert.rejects(r.text());
		} finally { proxy.close(); studio.srv.close(); }
	});

	test("Studio down: 502, which the agents' reads try again", async () => {
		const studio = await fakeStudio(() => {});
		await new Promise<void>((r) => studio.srv.close(() => r()));
		const proxy = startStudioMcpProxy({ port: 0, upstream: studio.url, host: "127.0.0.1" });
		try { assert.equal((await raw(await listening(proxy), "POST", "/mcp", {}, "{}")).status, 502); } finally { proxy.close(); }
	});

	test("an address that is not up yet (docker starts late) is tried again, and never throws", async () => {
		const studio = await fakeStudio((_s, res) => { res.writeHead(200); res.end("{}"); });
		const blocker = http.createServer();
		await new Promise<void>((r) => blocker.listen(0, "127.0.0.1", () => r()));
		const port = (blocker.address() as AddressInfo).port;
		const proxy = startStudioMcpProxy({ port, upstream: studio.url, host: "127.0.0.1", retryMs: 30, log: () => {} });
		try {
			await new Promise((r) => setTimeout(r, 80));
			assert.equal(proxy.listening, false);
			await new Promise<void>((r) => blocker.close(() => r()));
			await listening(proxy);
			assert.equal((await raw(port, "POST", "/mcp", {}, "{}")).status, 200);
		} finally { proxy.close(); studio.srv.close(); }
	});

	test("a caller that goes away also ends the call to Studio", async () => {
		let gone: () => void = () => {};
		const ended = new Promise<void>((r) => { gone = r; });
		const studio = await fakeStudio((_s, res) => { res.on("close", () => gone()); });
		const proxy = startStudioMcpProxy({ port: 0, upstream: studio.url, host: "127.0.0.1" });
		try {
			const port = await listening(proxy);
			const req = http.request({ host: "127.0.0.1", port, method: "POST", path: "/mcp", agent: false });
			req.on("error", () => {});
			req.end("{}");
			while (!studio.seen.length) await new Promise((r) => setTimeout(r, 5));
			req.destroy();
			await ended;
		} finally { proxy.close(); studio.srv.close(); }
	});
});
