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
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { containerPrompt, runSession, type ModelRequest } from "./sdk-harness";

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

	test("entrypoint: every query gets its system prompt through sessionPrompt", () => {
		const src = readFileSync(path.join(__dirname, "..", "..", "docker", "entrypoint.mjs"), "utf-8");
		assert.match(src, /import \{[^}]*\bsessionPrompt\b[^}]*\} from "\.\/prompt-skills\.mjs"/);
		assert.equal(src.match(/\bquery\(\{/g)?.length, 1, "one query call");
		assert.match(src, /options: \{\s*systemPrompt: sessionPrompt\(systemPrompt\),/);
	});
});
