/**
 * Studio bridge — a loopback HTTP endpoint that lets Ginnie Studio list this
 * installation's agents and run a turn for one of them.
 *
 * Why this exists at all: spawning a container is the framework's job, not
 * Studio's. Everything else Studio needs is a file on disk; this is the one
 * thing that is an action.
 *
 * Security posture:
 *  - binds 127.0.0.1 only, never a routable interface
 *  - every request must carry `x-studio-key` matching <repo>/data/studio-bridge/key
 *  - the key is read per request, so installing it needs no listener restart
 *  - a missing or implausibly short key file disables the bridge (503), it
 *    does not open it
 */

import http from "http";
import { readFileSync } from "fs";
import path from "path";
import { timingSafeEqual } from "crypto";
import { agents, runAgent, resumeAgent, type AgentConfig, type AgentRunResult } from "./runner";
import { buildRoster } from "./studio-roster";
import type { DeliveryOrigin } from "./studio-delivery";
import { CONVERSATION_ID, type Delivery } from "./conversation-runs";

/** Default port. Override with STUDIO_BRIDGE_PORT. */
export const DEFAULT_STUDIO_BRIDGE_PORT = 4870;

/** Shortest string accepted as a key. Studio writes 64 hex characters. */
const MIN_KEY_LENGTH = 32;

/** Refuse request bodies above this size rather than buffering them. */
const MAX_BODY_BYTES = 256 * 1024;

/**
 * Largest conversation message (UTF-8 bytes). The message rides in the
 * container's env, and a much larger one makes docker fail to start (E2BIG)
 * after the request was accepted; refusing it lets the caller fall back.
 */
export const MAX_CONVERSE_MESSAGE_BYTES = 100 * 1024;

/** Largest voice note POST /studio/transcribe takes (transcribe.ts refuses more anyway). */
export const MAX_TRANSCRIBE_AUDIO_BYTES = 25 * 1024 * 1024;

const REPO_ROOT = path.resolve(__dirname, "..", "..");

export const DEFAULT_KEY_FILE = path.join(REPO_ROOT, "data", "studio-bridge", "key");

export interface StudioBridgeOptions {
	port?: number;
	keyFile?: string;
	listAgents?: () => AgentConfig[];
	run?: (agent: AgentConfig, message: string, origin?: DeliveryOrigin) => Promise<AgentRunResult>;
	resume?: (agent: AgentConfig, sessionId: string, message: string, origin?: DeliveryOrigin) => Promise<AgentRunResult>;
	/**
	 * POST /studio/converse: hand one conversation message to its open run
	 * (conversation-runs.ts). Absent = the route answers 404, like a listener
	 * that does not have it, and the caller keeps its old path.
	 */
	converse?: (agent: AgentConfig, conversation: string, message: string, profile?: string) => Delivery;
	/**
	 * POST /studio/transcribe: raw audio bytes in, `{text, language}` out (text null = could not be
	 * transcribed). Lets a host process (a chat host with no model) use the listener's one whisper queue.
	 * Absent = 404.
	 */
	transcribe?: (audio: Buffer) => Promise<{ text: string | null; language: string | null }>;
}

/** Reads the installed key, or null when there is not a usable one. */
export function readBridgeKey(keyFile: string): string | null {
	let raw: string;
	try {
		raw = readFileSync(keyFile, "utf8");
	} catch {
		return null;
	}
	const key = raw.trim();
	if (key.length < MIN_KEY_LENGTH) return null;
	return key;
}

function keysMatch(expected: string, provided: string): boolean {
	const a = Buffer.from(expected, "utf8");
	const b = Buffer.from(provided, "utf8");
	// timingSafeEqual throws on length mismatch, so check length first. The
	// length of a key is not a secret worth protecting.
	if (a.length !== b.length) return false;
	return timingSafeEqual(a, b);
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
	const payload = JSON.stringify(body);
	res.writeHead(status, {
		"content-type": "application/json",
		"content-length": Buffer.byteLength(payload),
	});
	res.end(payload);
}

function readBody(req: http.IncomingMessage): Promise<string | null> {
	return readRaw(req, MAX_BODY_BYTES).then((b) => (b === null ? null : b.toString("utf8")));
}

function readRaw(req: http.IncomingMessage, MAX_BODY_BYTES: number): Promise<Buffer | null> {
	return new Promise((resolve) => {
		let size = 0;
		const chunks: Buffer[] = [];
		let aborted = false;
		req.on("data", (chunk: Buffer) => {
			if (aborted) return;
			size += chunk.length;
			if (size > MAX_BODY_BYTES) {
				aborted = true;
				resolve(null);
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", () => {
			if (!aborted) resolve(Buffer.concat(chunks));
		});
		req.on("error", () => {
			if (!aborted) {
				aborted = true;
				resolve(null);
			}
		});
	});
}

export function startStudioBridge(options: StudioBridgeOptions = {}): http.Server {
	const port = options.port ?? Number(process.env.STUDIO_BRIDGE_PORT || DEFAULT_STUDIO_BRIDGE_PORT);
	const keyFile = options.keyFile ?? DEFAULT_KEY_FILE;
	const listAgents = options.listAgents ?? (() => agents);
	const run = options.run ?? runAgent;
	const resume = options.resume ?? resumeAgent;

	const server = http.createServer((req, res) => {
		void handle(req, res);
	});

	async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
		const key = readBridgeKey(keyFile);
		const provided = String(req.headers["x-studio-key"] || "");

		if (!key) {
			sendJson(res, 503, { error: "no_key" });
			return;
		}
		if (!keysMatch(key, provided)) {
			sendJson(res, 401, { error: "unauthorized" });
			return;
		}

		const url = (req.url || "").split("?")[0];

		if (req.method === "GET" && url === "/studio/roster") {
			sendJson(res, 200, { agents: buildRoster(listAgents()) });
			return;
		}

		if (req.method === "POST" && url === "/studio/run") {
			const raw = await readBody(req);
			if (raw === null) {
				sendJson(res, 413, { error: "too_large" });
				return;
			}

			let parsed: { agent?: unknown; message?: unknown; sessionId?: unknown };
			try {
				parsed = JSON.parse(raw);
			} catch {
				sendJson(res, 400, { error: "bad_request" });
				return;
			}

			const agentName = typeof parsed.agent === "string" ? parsed.agent : "";
			const message = typeof parsed.message === "string" ? parsed.message : "";
			const sessionId = typeof parsed.sessionId === "string" ? parsed.sessionId : "";
			if (!agentName || !message) {
				sendJson(res, 400, { error: "bad_request" });
				return;
			}

			const agent = listAgents().find((a) => a.name === agentName);
			if (!agent) {
				sendJson(res, 404, { error: "unknown_agent" });
				return;
			}

			try {
				const result = sessionId
					? await resume(agent, sessionId, message, "studio")
					: await run(agent, message, "studio");
				sendJson(res, 200, {
					sessionId: result.sessionId,
					isError: result.isError,
					result: result.result,
				});
			} catch (err) {
				const detail = err instanceof Error ? err.message : String(err);
				console.error(`[studio-bridge] run failed for ${agentName}:`, detail);
				sendJson(res, 500, { error: "run_failed", detail });
			}
			return;
		}

		if (req.method === "POST" && url === "/studio/converse" && options.converse) {
			await handleConverse(req, res, options.converse);
			return;
		}

		if (req.method === "POST" && url === "/studio/transcribe" && options.transcribe) {
			await handleTranscribe(req, res, options.transcribe);
			return;
		}

		sendJson(res, 404, { error: "not_found" });
	}

	// The audio and its transcript are a customer's words: neither is logged, only sizes.
	async function handleTranscribe(
		req: http.IncomingMessage,
		res: http.ServerResponse,
		transcribe: NonNullable<StudioBridgeOptions["transcribe"]>,
	): Promise<void> {
		const audio = await readRaw(req, MAX_TRANSCRIBE_AUDIO_BYTES);
		if (audio === null) {
			sendJson(res, 413, { error: "too_large" });
			return;
		}
		if (!audio.length) {
			sendJson(res, 400, { error: "bad_request" });
			return;
		}
		let out: { text: string | null; language: string | null } = { text: null, language: null };
		try {
			out = await transcribe(audio);
		} catch (err) {
			console.error(`[studio-bridge] transcribe failed: ${err instanceof Error ? err.name : "error"}`);
		}
		console.log(`[studio-bridge] transcribe ${audio.length} bytes: ${out.text ? `${out.text.length} chars, ${out.language || "?"}` : "no text"}`);
		sendJson(res, 200, { text: out.text || null, language: out.text ? out.language || null : null });
	}

	// The body carries a conversation's text (names, phone numbers): it is
	// never logged nor echoed back. Log lines name agent, key, delivery and length.
	async function handleConverse(
		req: http.IncomingMessage,
		res: http.ServerResponse,
		converse: NonNullable<StudioBridgeOptions["converse"]>,
	): Promise<void> {
		const raw = await readBody(req);
		if (raw === null) {
			sendJson(res, 413, { error: "too_large" });
			return;
		}
		let parsed: { agent?: unknown; conversation?: unknown; message?: unknown; profile?: unknown };
		try {
			parsed = JSON.parse(raw);
		} catch {
			sendJson(res, 400, { error: "bad_request" });
			return;
		}
		if (!parsed || typeof parsed !== "object") {
			sendJson(res, 400, { error: "bad_request" });
			return;
		}
		const agentName = typeof parsed.agent === "string" ? parsed.agent : "";
		const conversation = typeof parsed.conversation === "string" ? parsed.conversation : "";
		const message = typeof parsed.message === "string" ? parsed.message : "";
		const profileOk = parsed.profile === undefined || (typeof parsed.profile === "string" && parsed.profile !== "");
		if (!agentName || !CONVERSATION_ID.test(conversation) || !message || !profileOk) {
			sendJson(res, 400, { error: "bad_request" });
			return;
		}
		if (Buffer.byteLength(message, "utf8") > MAX_CONVERSE_MESSAGE_BYTES) {
			sendJson(res, 413, { error: "too_large" });
			return;
		}
		const agent = listAgents().find((a) => a.name === agentName);
		if (!agent) {
			sendJson(res, 404, { error: "unknown_agent" });
			return;
		}
		// Only a profile the agent defines (run_profiles); the raw string is never logged.
		const profile = typeof parsed.profile === "string" ? parsed.profile : undefined;
		if (profile !== undefined && !Object.prototype.hasOwnProperty.call(agent.runProfiles ?? {}, profile)) {
			sendJson(res, 400, { error: "bad_request" });
			return;
		}
		try {
			const delivery = converse(agent, conversation, message, profile);
			console.log(`[studio-bridge] converse ${agentName} conversation ${conversation}: ${delivery} (${message.length} chars)`);
			sendJson(res, 202, { delivery });
		} catch (err) {
			console.error(`[studio-bridge] converse failed for ${agentName} conversation ${conversation}: ${err instanceof Error ? err.name : "error"}`);
			sendJson(res, 500, { error: "converse_failed" });
		}
	}

	// A container run can take many minutes. Node would otherwise cut the
	// request off at its 5-minute default and Studio would see a socket hang up
	// with no explanation.
	server.requestTimeout = 0;
	server.headersTimeout = 60_000;
	server.keepAliveTimeout = 5_000;

	// Without this, a bind failure (e.g. EADDRINUSE) arrives as an 'error'
	// event with no listener, which Node throws as an uncaught exception and
	// kills the whole process. This is an optional, opt-in feature — failing
	// to bind must only mean "Studio can't reach this installation right now",
	// never "take down every agent's Slack connection".
	server.on("error", (err: NodeJS.ErrnoException) => {
		console.error(`[studio-bridge] failed to bind 127.0.0.1:${port}, Studio bridge disabled:`, err.message);
	});

	server.listen(port, "127.0.0.1");
	return server;
}
