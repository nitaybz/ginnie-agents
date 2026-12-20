/**
 * A limit on one model only (e.g. "You've hit your Fable limit"), and the
 * optional per-agent quota_fallback_model that answers that one run on
 * another model when every account is out for the agent's own model.
 *
 * Seen 2026-12-18 19:34: Sasha (claude-fable-5-2) was called to an urgent
 * meeting; the run stopped at once on "You've hit your Fable limit · resets
 * 2am (Asia/Jerusalem). Switch to another model to continue.", the listener
 * did not recognise it as a limit, logged a failure and posted the error line.
 *
 * Run: cd listener && npx tsc && node --test dist/quota-fallback.test.js
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import {
	accountAttemptOrder,
	loadCooldowns,
	modelFamily,
	recordLimitCooldown,
	runWithModelFallback,
	recordFinalOutcome,
	CONTINUE_ON_FALLBACK_MODEL_MESSAGE,
	type ClaudeAccount,
	type Continuation,
} from "./claude-accounts";
import { parseQuotaFallbackModel, parseRunOutput, profileEnv, type AgentConfig } from "./runner";

const NOW = Date.parse("2026-12-18T17:34:00Z");
const FABLE_TEXT =
	"Error: Claude Code returned an error result: You've hit your Fable limit · resets 2am (Asia/Jerusalem). Switch to another model to continue.";

function tmpDir(): string {
	return mkdtempSync(path.join(tmpdir(), "quota-fb-"));
}

const repoRoot = path.join(__dirname, "..", "..");
const esmImport = new Function("s", "return import(s)") as (s: string) => Promise<any>;
const detect = () => esmImport(require("node:url").pathToFileURL(path.join(repoRoot, "docker", "limit-detect.mjs")).href);

describe("limit text naming one model (docker/limit-detect.mjs)", () => {
	test("the verbatim 18/12 line with no rate-limit event is a limit on the fable model", async () => {
		const t = (await detect()).createLimitTracker();
		assert.deepEqual(t.outcome(true, FABLE_TEXT), { limit_hit: true, limit_type: null, resets_at: null, limit_model: "fable" });
	});

	test("13/12: an event typed seven_day_overage_included with the Fable text is still a fable-only limit", async () => {
		const t = (await detect()).createLimitTracker();
		t.observe({ type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "seven_day_overage_included", resetsAt: 1797631200 } });
		assert.deepEqual(t.outcome(true, FABLE_TEXT), {
			limit_hit: true,
			limit_type: "seven_day_overage_included",
			resets_at: 1797631200 * 1000,
			limit_model: "fable",
		});
	});

	test("account-wide limit texts are limits with no model", async () => {
		const { isUsageLimitText, limitModelFromText } = await detect();
		for (const s of [
			"Error: Claude Code returned an error result: You've hit your weekly limit · resets Dec 20, 3am (Asia/Jerusalem)",
			"Error: Claude Code returned an error result: You've hit your org's monthly spend limit · ask your admin to raise it",
			"You've hit your limit · resets 4am",
			"You've hit your usage limit",
		]) {
			assert.ok(isUsageLimitText(s), s);
			assert.equal(limitModelFromText(s), null, s);
		}
	});

	test("an Opus-only limit names opus", async () => {
		const { limitModelFromText } = await detect();
		assert.equal(limitModelFromText("You've hit your Opus limit · resets 5pm"), "opus");
	});

	test("not ours: server throttling, quoted text, a tool's own limit", async () => {
		const { isUsageLimitText, limitModelFromText } = await detect();
		for (const s of [
			"Error: Claude Code returned an error result: API Error: Server is temporarily limiting requests (not your usage limit) · Rate limited",
			"Supplier says: You've hit your Fable limit",
			"Error: Bash failed: API usage limit exceeded for key",
		]) {
			assert.ok(!isUsageLimitText(s), s);
			assert.equal(limitModelFromText(s), null, s);
		}
	});
});

describe("a limit on one model cools only that model", () => {
	const A: ClaudeAccount = { label: "A", envVar: "CLAUDE_CODE_OAUTH_TOKEN", value: "a" };
	const B: ClaudeAccount = { label: "B", envVar: "CLAUDE_CODE_OAUTH_TOKEN", value: "b" };

	test("claude-fable-5-2 has a family", () => {
		assert.equal(modelFamily("claude-fable-5-2"), "fable");
		assert.equal(modelFamily("claude-opus-5-5"), "opus");
	});

	test("a Fable stop on A leaves A free for Opus and Sonnet agents", () => {
		const file = path.join(tmpDir(), "c.json");
		recordLimitCooldown(file, "A", { type: "seven_day_overage_included", resetsAt: NOW + 3600_000, model: "fable" }, NOW);
		const cd = loadCooldowns(file);
		assert.deepEqual(accountAttemptOrder([A, B], cd, "claude-fable-5-2", NOW).map((a) => a.label), ["B"]);
		assert.deepEqual(accountAttemptOrder([A, B], cd, "opus", NOW).map((a) => a.label), ["A", "B"]);
		assert.deepEqual(accountAttemptOrder([A, B], cd, "claude-sonnet-5-5", NOW).map((a) => a.label), ["A", "B"]);
	});

	test("the container's limit_model reaches the listener", () => {
		const r = parseRunOutput(JSON.stringify({ session_id: "s1", is_error: true, result: FABLE_TEXT, limit_hit: true, limit_type: null, resets_at: null, limit_model: "fable", tool_calls: 0 }), 1);
		assert.deepEqual(r.limit, { type: null, resetsAt: null, model: "fable" });
	});
});

describe("runWithModelFallback", () => {
	const A: ClaudeAccount = { label: "A", envVar: "CLAUDE_CODE_OAUTH_TOKEN", value: "a" };
	const B: ClaudeAccount = { label: "B", envVar: "CLAUDE_CODE_OAUTH_TOKEN", value: "b" };
	const OWN = "claude-fable-5-2";
	const FB = "claude-opus-5-5";
	const ok = { sessionId: "s", isError: false, result: "done", toolCalls: 2 };
	const fableOut = { sessionId: "s", isError: true, result: FABLE_TEXT, toolCalls: 0, limit: { type: null, resetsAt: null, model: "fable" } };
	const weeklyOut = { sessionId: "s", isError: true, result: "You've hit your weekly limit", toolCalls: 0, limit: { type: "seven_day", resetsAt: NOW + 86400_000 } };
	const broken = { sessionId: "s", isError: true, result: "boom", toolCalls: 0 };

	type Try = { account: string; model: string | undefined; cont: Continuation | null };
	async function run(
		outcome: (account: string, model: string | undefined) => any,
		opts: { fallbackModel?: string; file?: string; accounts?: ClaudeAccount[] } = {},
	) {
		const tried: Try[] = [];
		const lines: string[] = [];
		const file = opts.file ?? path.join(tmpDir(), "c.json");
		const out = await runWithModelFallback({
			accounts: opts.accounts ?? [A, B],
			cooldownFile: file,
			model: OWN,
			fallbackModel: "fallbackModel" in opts ? opts.fallbackModel : FB,
			now: () => NOW,
			log: (l) => lines.push(l),
			attempt: async (acct, cont, model) => {
				const label = acct ? acct.label : "none";
				tried.push({ account: label, model, cont });
				return outcome(label, model);
			},
		});
		return { out, tried, lines, file };
	}

	test("18/12: Fable out on A, weekly limit on B: that run is answered once on the fallback model", async () => {
		const { out, tried, lines } = await run((acct, model) => {
			if (model === FB) return acct === "A" ? ok : weeklyOut;
			return acct === "A" ? fableOut : weeklyOut;
		});
		assert.deepEqual(tried.map((t) => [t.account, t.model]), [["A", OWN], ["B", OWN], ["A", FB]]);
		assert.equal(out.isError, false);
		assert.equal(out.fallbackModel, FB);
		assert.equal(out.limitHit, false);
		assert.ok(lines.some((l) => l.includes(OWN) && l.includes(FB) && /every account/.test(l)), lines.join("\n"));
	});

	test("the fallback run with no tool calls yet starts over with the original request", async () => {
		const { tried } = await run((acct, model) => (model === FB ? ok : fableOut));
		const fb = tried.filter((t) => t.model === FB);
		assert.equal(fb.length, 1, "exactly one fallback run");
		assert.equal(fb[0].cont, null);
	});

	test("after tool calls, the fallback resumes the session with a do-not-repeat note", async () => {
		const midway = { ...fableOut, toolCalls: 4, reportedSessionId: "sess-fable" };
		const { tried } = await run((acct, model) => (model === FB ? ok : acct === "A" ? midway : fableOut));
		const fb = tried.find((t) => t.model === FB)!;
		assert.ok(fb.cont, "resumes");
		assert.equal(fb.cont!.message, CONTINUE_ON_FALLBACK_MODEL_MESSAGE);
		assert.match(CONTINUE_ON_FALLBACK_MODEL_MESSAGE, /Do NOT repeat/);
	});

	test("tool calls made and no session to resume: no fallback run (could repeat actions)", async () => {
		const { out, tried } = await run((acct, model) => (model === FB ? ok : { ...fableOut, toolCalls: 3 }), { accounts: [A] });
		assert.ok(!tried.some((t) => t.model === FB));
		assert.ok(out.limitHit);
	});

	test("a normal failure never falls back", async () => {
		const { out, tried } = await run(() => broken);
		assert.deepEqual(tried.map((t) => [t.account, t.model]), [["A", OWN]]);
		assert.ok(out.isError && !out.limitHit);
		assert.equal(out.fallbackModel, undefined);
	});

	test("no fallback configured: behaves as today (limit reported, no other model)", async () => {
		const { out, tried } = await run(() => fableOut, { fallbackModel: undefined });
		assert.ok(tried.every((t) => t.model === OWN));
		assert.ok(out.limitHit);
	});

	test("another account still free for her own model: no fallback (3 accounts, only 2 tried)", async () => {
		const C: ClaudeAccount = { label: "C", envVar: "CLAUDE_CODE_OAUTH_TOKEN", value: "c" };
		const { tried } = await run((acct, model) => (model === FB ? ok : fableOut), { accounts: [A, B, C] });
		assert.ok(!tried.some((t) => t.model === FB));
	});

	test("the fallback is out too: reported as a limit stop, not a failure", async () => {
		const file = path.join(tmpDir(), "c.json");
		const failures = path.join(tmpDir(), "f.json");
		const { out, tried } = await run(() => weeklyOut, { file });
		assert.equal(tried.filter((t) => t.model === FB).length >= 1, true);
		assert.ok(out.isError && out.limitHit);
		assert.equal(recordFinalOutcome(failures, "sasha", out), false);
	});

	test("the next run tries her own model first again", async () => {
		const file = path.join(tmpDir(), "c.json");
		await run((acct, model) => (model === FB ? ok : fableOut), { file });
		const next = await run(() => ok, { file: path.join(tmpDir(), "fresh.json") });
		assert.equal(next.tried[0].model, OWN);
		// Even with the cooldowns of the first run on file, her own model is still what is asked for.
		const same = await run((acct, model) => (model === FB ? ok : fableOut), { file });
		assert.equal(same.tried[0].model, OWN);
	});

	test("a fallback in the same family as her own model is not a fallback", async () => {
		const { tried } = await run(() => fableOut, { fallbackModel: "claude-fable-5-1" });
		assert.ok(tried.every((t) => t.model === OWN));
	});
});

describe("config and container env", () => {
	test("quota_fallback_model: a model id is kept, a bad value is dropped with one warning", () => {
		const warns: string[] = [];
		assert.equal(parseQuotaFallbackModel(undefined, (l) => warns.push(l)), undefined);
		assert.equal(parseQuotaFallbackModel("claude-opus-5-5", (l) => warns.push(l)), "claude-opus-5-5");
		assert.equal(warns.length, 0);
		assert.equal(parseQuotaFallbackModel("two words", (l) => warns.push(l)), undefined);
		assert.equal(parseQuotaFallbackModel(5, (l) => warns.push(l)), undefined);
		assert.equal(warns.length, 2);
	});

	const agent = {
		name: "x",
		model: "claude-fable-5-2",
		runProfiles: { chat: { model: "claude-sonnet-5-5", effort: "low" } },
	} as unknown as AgentConfig;

	test("the fallback model overrides the agent's and the profile's model for that run only", () => {
		assert.deepEqual(profileEnv(agent, undefined, "claude-opus-5-5"), ["-e", "AGENT_MODEL=claude-opus-5-5"]);
		assert.deepEqual(profileEnv(agent, "chat", "claude-opus-5-5"), ["-e", "AGENT_MODEL=claude-opus-5-5", "-e", "AGENT_EFFORT=low"]);
		assert.deepEqual(profileEnv(agent), ["-e", "AGENT_MODEL=claude-fable-5-2"], "the agent's own model is untouched");
		assert.equal(agent.model, "claude-fable-5-2");
	});

	test("spawnContainer uses the model fallback, replay does not", () => {
		const runner = readFileSync(path.join(__dirname, "..", "src", "runner.ts"), "utf-8");
		const replay = readFileSync(path.join(__dirname, "..", "src", "replay.ts"), "utf-8");
		assert.match(runner, /runWithModelFallback\(/);
		assert.match(runner, /fallbackModel: agent\.quotaFallbackModel/);
		assert.doesNotMatch(replay, /runWithModelFallback|quotaFallbackModel/);
	});
});

