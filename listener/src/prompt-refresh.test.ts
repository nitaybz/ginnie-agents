/**
 * A resumed session must follow the agent's current rules. The SDK records a
 * plain-string system prompt on a session's first request and sends that record
 * on every resume, so a rule changed since then never reached an open
 * conversation (found 2026-11-30). These tests run the real pinned SDK and its
 * Claude program, with docker/prompt-skills.mjs, against a fake model API.
 *
 * Run: cd listener && npx tsc && node --test dist/prompt-refresh.test.js
 */

import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { containerPrompt, fakeModelApi, runSession, type ModelRequest } from "./sdk-harness";

const DOCKER_DIR = path.join(__dirname, "..", "..", "docker");

let sessionPrompt: (text: string | undefined) => unknown;
before(async () => { ({ sessionPrompt } = await containerPrompt()); });

/** Start a session with one system prompt, resume it with another; the resumed run's model requests. */
async function resumedWith(first: unknown, second: unknown): Promise<ModelRequest[]> {
	const home = mkdtempSync(path.join(os.tmpdir(), "prompt-refresh-"));
	const turn = async (prompt: string, systemPrompt: unknown, resume?: string) => {
		const requests: ModelRequest[] = [];
		const run = await runSession({
			inboxDir: mkdtempSync(path.join(home, "inbox-")),
			prompt, systemPrompt, resume, home,
			script: (req) => {
				requests.push(req);
				return resume && req.toolResults === 0 ? { bash: "echo working" } : { text: "ok" };
			},
		});
		assert.equal(run.error, undefined);
		assert.equal(run.results.at(-1)?.subtype, "success");
		return { requests, sessionId: run.results.at(-1).session_id as string };
	};
	try {
		const started = await turn("first-question", first);
		assert.match(started.requests[0].system, /RULES-OLD/);
		const resumed = await turn("second-question", second, started.sessionId);
		assert.equal(resumed.sessionId, started.sessionId, "the resume continued the same session");
		assert.ok(resumed.requests.length >= 2, "the resumed run made a request before and after its tool call");
		return resumed.requests;
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
}

function assertCurrentRules(requests: ModelRequest[]) {
	for (const req of requests) {
		assert.match(req.system, /RULES-NEW/, `request ${req.call} has the current rules`);
		assert.doesNotMatch(req.system, /RULES-OLD/, `request ${req.call} has no old rules`);
		assert.match(req.userText, /first-question/, `request ${req.call} still has the conversation`);
	}
}

describe("the system prompt of a resumed session", () => {
	test("control: with a plain string the SDK keeps sending the first prompt", async () => {
		for (const req of await resumedWith("RULES-OLD", "RULES-NEW")) {
			assert.match(req.system, /RULES-OLD/);
			assert.doesNotMatch(req.system, /RULES-NEW/);
		}
	});

	test("a session started by this runner follows the rules of the resume", async () => {
		assertCurrentRules(await resumedWith(sessionPrompt("RULES-OLD"), sessionPrompt("RULES-NEW")));
	});

	test("a session that already holds a recorded prompt (started before this change) does too", async () => {
		assertCurrentRules(await resumedWith("RULES-OLD", sessionPrompt("RULES-NEW")));
	});

	test("no prompt text stays no prompt", () => {
		assert.equal(sessionPrompt(undefined), undefined);
	});

	// The real entrypoint.mjs end to end, in its own process: only its container
	// paths (/workspace, /app) point at a temp folder.
	test("entrypoint: a resumed run sends the rules and preloaded skill as they are now", async () => {
		const root = mkdtempSync(path.join(os.tmpdir(), "prompt-entrypoint-"));
		const [app, ws, home] = ["app", "workspace", "home"].map((d) => path.join(root, d));
		for (const d of [app, home, path.join(ws, "memory"), path.join(ws, "skills", "demo")]) mkdirSync(d, { recursive: true });
		for (const name of readdirSync(DOCKER_DIR).filter((n) => n.endsWith(".mjs"))) {
			const src = readFileSync(path.join(DOCKER_DIR, name), "utf-8");
			writeFileSync(path.join(app, name), src.replaceAll("/workspace", ws).replaceAll("/app/", `${app}/`));
		}
		symlinkSync(path.join(DOCKER_DIR, "node_modules"), path.join(app, "node_modules"));
		writeFileSync(path.join(ws, "PROMPT.md"), "You are a test agent.");
		const write = (version: string) => {
			writeFileSync(path.join(ws, "memory", "rules.md"), `- RULES-${version}`);
			writeFileSync(path.join(ws, "skills", "demo", "SKILL.md"), `SKILL-${version}`);
		};
		const requests: ModelRequest[] = [];
		const api = await fakeModelApi((req) => {
			requests.push(req);
			return req.userText.includes("second-question") && req.toolResults === 0 ? { bash: "echo working" } : { text: "ok" };
		});
		const start = async (message: string, resume?: string) => {
			const env: NodeJS.ProcessEnv = {
				PATH: process.env.PATH, HOME: home, TMPDIR: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
				ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: "test-key",
				DISABLE_TELEMETRY: "1", DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
				AGENT_NAME: "test", AGENT_MESSAGE: message, MAX_TURNS: "5", ALLOWED_TOOLS: "Bash", PRELOAD_SKILLS: "demo",
				...(resume ? { RESUME_SESSION_ID: resume } : {}),
			};
			const { stdout } = await promisify(execFile)(process.execPath, [path.join(app, "entrypoint.mjs")], { cwd: ws, env, timeout: 60_000 });
			const out = JSON.parse(stdout.trim().split("\n").at(-1) || "{}");
			assert.equal(out.is_error, false);
			return out.session_id as string;
		};
		try {
			write("OLD");
			const session = await start("first-question");
			assert.match(requests[0].system, /RULES-OLD[^]*SKILL-OLD/);
			const before = requests.length;
			write("NEW");
			assert.equal(await start("second-question", session), session, "the same session");
			const resumed = requests.slice(before);
			assert.ok(resumed.length >= 2, "a request before and after the tool call");
			assertCurrentRules(resumed);
			for (const req of resumed) {
				assert.match(req.system, /SKILL-NEW/);
				assert.doesNotMatch(req.system, /SKILL-OLD/);
			}
		} finally {
			await api.close();
			rmSync(root, { recursive: true, force: true });
		}
	});
});
