/**
 * An in-machine door to Ginnie Studio's tools, for agents on the same machine.
 *
 * Studio listens on 127.0.0.1 only, which a container cannot reach. Its public
 * address works, but every call then leaves the machine and comes back through
 * the public relay: on 2026-12-29 that path failed for hours ("fetch failed",
 * HTTP 502) while Studio was up.
 *
 * Off by default. In .env:
 *   STUDIO_MCP_PROXY_PORT=18094                          turns it on
 *   STUDIO_MCP_UPSTREAM=http://127.0.0.1:27633/mcp       optional, this is the default
 * An agent uses it with "studio_mcp_url": "http://172.17.0.1:18094/mcp" in its
 * credentials.json.
 *
 * Security posture:
 *  - binds the docker host address only, never a public interface
 *  - passes exactly `POST /mcp`. Studio trusts loopback callers on some other
 *    routes, and through this door every caller looks like loopback, so
 *    nothing else may reach it
 *  - adds no key of its own: the caller's key goes through untouched and
 *    Studio checks it, as on the public address. Nothing of a call is logged
 */

import http from "http";
import { DOCKER_HOST_IP } from "./tool-servers";

const DEFAULT_UPSTREAM = "http://127.0.0.1:27633/mcp";
const MCP_PATH = "/mcp";
/** The only request headers handed on. Origin stays, so Studio's own origin check still works. */
const PASS_HEADERS = ["authorization", "content-type", "content-length", "accept", "origin", "mcp-protocol-version", "mcp-session-id"];
/** Headers about one connection, never handed on. */
const HOP_HEADERS = ["connection", "keep-alive", "transfer-encoding", "upgrade", "trailer", "te"];

export interface StudioMcpProxyConfig {
	port: number;
	upstream: string;
}

export interface StudioMcpProxyOptions extends StudioMcpProxyConfig {
	host?: string;
	/** Wait before binding again when the address is not there yet (docker starts after us). */
	retryMs?: number;
	log?: (line: string) => void;
}

/** Null = off. A bad value is one warning and off, never a crash. */
export function readStudioMcpProxyConfig(env: Record<string, string | undefined>, warn: (line: string) => void): StudioMcpProxyConfig | null {
	const rawPort = (env.STUDIO_MCP_PROXY_PORT || "").trim();
	if (!rawPort) return null;
	const port = Number(rawPort);
	if (!/^\d+$/.test(rawPort) || port < 1 || port > 65535) {
		warn("STUDIO_MCP_PROXY_PORT is not a port number; the in-machine Studio address is off");
		return null;
	}
	const upstream = (env.STUDIO_MCP_UPSTREAM || "").trim() || DEFAULT_UPSTREAM;
	let url: URL | null = null;
	try { url = new URL(upstream); } catch { /* refused below */ }
	if (!url || url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.pathname !== MCP_PATH || url.search) {
		warn("STUDIO_MCP_UPSTREAM must be http://127.0.0.1:<port>/mcp; the in-machine Studio address is off");
		return null;
	}
	return { port, upstream };
}

export function startStudioMcpProxy(opts: StudioMcpProxyOptions): http.Server {
	const { port, upstream, host = DOCKER_HOST_IP, retryMs = 10_000, log = (line) => console.error(line) } = opts;

	const server = http.createServer((req, res) => {
		const refuse = (status: number) => {
			if (res.headersSent) { res.destroy(); return; }
			res.writeHead(status, { "Content-Type": "application/json", Connection: "close" });
			res.end(JSON.stringify({ error: status === 404 ? "not_found" : "studio_unreachable" }));
		};
		// The raw request target, compared as is: no decoding or tidying that Studio might do differently.
		if (req.method !== "POST" || req.url !== MCP_PATH) { refuse(404); return; }

		const headers: http.OutgoingHttpHeaders = {};
		for (const name of PASS_HEADERS) if (req.headers[name] !== undefined) headers[name] = req.headers[name];
		// A new connection per call: a kept one that Studio just closed would fail a write that cannot be sent again.
		// No time limit either: Studio can be busy for many seconds, and the caller decides how long to wait.
		let answered = false;
		const up = http.request(upstream, { method: "POST", headers, agent: false }, (r) => {
			answered = true;
			const out = { ...r.headers };
			for (const name of HOP_HEADERS) delete out[name];
			res.writeHead(r.statusCode || 502, out);
			r.on("error", () => res.destroy());
			r.pipe(res);
		});
		// Studio may answer (a refused key) before it read the whole request: the answer then decides, not the cut request.
		up.on("error", () => { if (!answered) refuse(502); });
		res.on("close", () => up.destroy());
		req.pipe(up);
	});
	server.requestTimeout = 0;

	let closed = false;
	let retry: NodeJS.Timeout | undefined;
	let told = false;
	server.on("error", (err: NodeJS.ErrnoException) => {
		// Agents' Slack connections live in this process: a failed bind is never fatal.
		if (!told) log(`[studio-mcp-proxy] cannot listen on ${host}:${port} (${err.code || err.message}); trying again every ${Math.round(retryMs / 1000)}s`);
		told = true;
		if (!closed) retry = setTimeout(() => server.listen(port, host), retryMs);
	});
	const close = server.close.bind(server);
	server.close = (cb?: (err?: Error) => void) => {
		closed = true;
		clearTimeout(retry);
		return close(cb);
	};
	server.listen(port, host);
	return server;
}
