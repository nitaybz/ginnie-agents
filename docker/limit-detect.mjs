// Pure helpers for recognizing a Claude subscription usage limit. Kept out of
// entrypoint.mjs (which starts a session on import) so the listener tests can
// exercise them.

// The CLI's own terminal message for a subscription limit, e.g.
// "You've hit your limit · resets 4am (Asia/Jerusalem)", "You've hit your
// weekly limit", "You've hit your Fable limit · ... Switch to another model to
// continue.", possibly wrapped by the SDK as "Error: Claude Code returned an
// error result: <message>". Up to three words may name the limit.
// Anchored to the start so text quoted from tool output never matches.
const LIMIT_PREFIX = String.raw`^\s*(?:Error:\s*)?(?:Claude Code returned an error result:\s*)?`;
const USAGE_LIMIT_TEXT = new RegExp(
	LIMIT_PREFIX + String.raw`(?:You['’]ve hit your (?:[\w'’-]+ ){0,3}limit\b|Claude AI usage limit reached)`,
	"i",
);
// "You've hit your <Model> limit": the one word before "limit".
const NAMED_LIMIT_TEXT = new RegExp(LIMIT_PREFIX + String.raw`You['’]ve hit your ([A-Za-z][\w.-]*) limit\b`, "i");
const MODEL_FAMILIES = ["opus", "sonnet", "haiku", "fable"];
// Words that name a window or a budget, never a model.
const NOT_A_MODEL = new Set(["usage", "weekly", "daily", "monthly", "hourly", "session", "rate", "spend", "plan", "org", "token"]);

export function isUsageLimitText(text) {
	return USAGE_LIMIT_TEXT.test(String(text || ""));
}

/**
 * The model family a limit text is about, or null when the limit is not tied
 * to one model (the whole account is out). A limit on one model leaves the
 * account usable for the others, so the listener must not cool all of it.
 */
export function limitModelFromText(text) {
	const s = String(text || "");
	const m = NAMED_LIMIT_TEXT.exec(s);
	if (!m) return null;
	const word = m[1].toLowerCase();
	if (NOT_A_MODEL.has(word)) return null;
	if (MODEL_FAMILIES.includes(word) || /switch to another model/i.test(s)) return word;
	return null;
}

// SDK `rate_limit_event` with status "rejected" -> { type, resetsAt (ms) }.
export function limitFromEvent(msg) {
	if (!msg || msg.type !== "rate_limit_event") return null;
	const info = msg.rate_limit_info || {};
	if (info.status !== "rejected") return null;
	return {
		type: info.rateLimitType || null,
		resetsAt: typeof info.resetsAt === "number" ? info.resetsAt * 1000 : null,
	};
}

/**
 * Follows one run's SDK messages.
 *  - Counts tool calls, so the listener knows whether a retry on another
 *    account may start over (no tool calls yet) or must resume.
 *  - Remembers a rejected rate_limit_event only while it is the last thing
 *    that happened: any later normal assistant turn or tool result means the
 *    run went on, so a later failure is not a limit.
 */
export function createLimitTracker() {
	let pending = null;
	let toolCalls = 0;
	return {
		observe(msg) {
			if (!msg) return;
			const ev = limitFromEvent(msg);
			if (ev) {
				pending = ev;
				return;
			}
			if (msg.type === "assistant") {
				const content = msg.message?.content;
				if (Array.isArray(content)) {
					for (const block of content) if (block?.type === "tool_use") toolCalls++;
				}
				// The CLI's synthetic "You've hit your limit" turn carries an
				// error; only a normal turn means the run continued.
				if (!msg.error) pending = null;
			} else if (msg.type === "user") {
				pending = null;
			}
		},
		get toolCalls() {
			return toolCalls;
		},
		// Fields for the result JSON when the run's final error is the limit, else null.
		outcome(isError, finalText) {
			if (!isError) return null;
			if (!pending && !isUsageLimitText(finalText)) return null;
			return {
				limit_hit: true,
				limit_type: pending?.type ?? null,
				resets_at: pending?.resetsAt ?? null,
				// The text names the scope; the event's window name does not
				// (a Fable-only stop came as "seven_day_overage_included").
				limit_model: limitModelFromText(finalText),
			};
		},
	};
}
