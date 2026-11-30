/**
 * WhatsApp trigger: new inbound messages in watched chats wake the agent with
 * a sender line; own messages, reactions and history never do; bursts batch.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } from "fs";
import { createServer, type IncomingMessage } from "http";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import path from "path";
import { openMidRunInbox } from "./midrun-inbox";
import {
	WhatsAppTrigger,
	buildWakePrompt,
	defaultFetchJson,
	formatWhatsAppSenderLine,
	isWakeable,
	newSince,
	parseWhatsAppConfig,
	resolveWhatsAppSender,
	settleHanded,
	whatsappDockerArgs,
	type WaMessage,
	type WaSender,
} from "./whatsapp-trigger";

const CHAT = "100000000000000001@g.us";
const users = {
	U1: { name: "Alice Example", short_name: "Alice", role: "owner", whatsapp: "15550000001" },
	U2: { name: "Bob Example", role: "operator", whatsapp: ["+1 555 000 0002"] },
};

function msg(id: string, ts: number, extra: Partial<WaMessage> = {}): WaMessage {
	return {
		id, chat_jid: CHAT, ts, content: `text ${id}`, is_from_me: false,
		sender_phone: "15550000001", quoted_message_id: null, media_type: null, ...extra,
	};
}

const cfg = parseWhatsAppConfig({
	api_url: "http://172.17.0.1:18091/",
	account_id: "office",
	watch_chats: [CHAT, "not-a-jid"],
	debounce_seconds: 5,
})!;

describe("config", () => {
	test("parses and defaults", () => {
		assert.equal(cfg.apiUrl, "http://172.17.0.1:18091");
		assert.equal(cfg.containerApiUrl, cfg.apiUrl);
		assert.deepEqual(cfg.watchChats, [CHAT]);
		assert.equal(cfg.pollSeconds, 10);
		assert.equal(cfg.debounceSeconds, 5);
		assert.equal(parseWhatsAppConfig({ api_url: "http://h:1", account_id: "a" })!.debounceSeconds, 4, "default batching window is short");
	});
	test("LID chat ids are accepted", () => {
		assert.deepEqual(parseWhatsAppConfig({ api_url: "http://h:1", account_id: "a", watch_chats: ["123456789@lid"] })!.watchChats, ["123456789@lid"]);
	});
	test("absent or broken block is off", () => {
		assert.equal(parseWhatsAppConfig(undefined), undefined);
		assert.equal(parseWhatsAppConfig({ api_url: "nope", account_id: "office" }), undefined);
		assert.equal(parseWhatsAppConfig({ api_url: "http://x:1" }), undefined);
	});
	test("docker args only when configured, never a token", () => {
		assert.deepEqual(whatsappDockerArgs(undefined), []);
		const args = whatsappDockerArgs(cfg).join(" ");
		assert.match(args, /WHATSAPP_API_URL=http:\/\/172\.17\.0\.1:18091/);
		assert.match(args, /WHATSAPP_ACCOUNT_ID=office/);
		assert.doesNotMatch(args, /TOKEN/i);
	});
});

describe("cursor", () => {
	test("first poll starts at the latest message without waking", () => {
		const r = newSince([msg("a", 10), msg("b", 20)], undefined);
		assert.deepEqual(r.fresh, []);
		assert.deepEqual(r.cursor, { ts: 20, ids: ["b"] });
	});
	test("returns only newer messages, oldest first, including same-second ones", () => {
		const r = newSince([msg("c", 30), msg("b", 20), msg("b2", 20), msg("a", 10)], { ts: 20, ids: ["b"] });
		assert.deepEqual(r.fresh.map((m) => m.id), ["b2", "c"]);
		assert.deepEqual(r.cursor, { ts: 30, ids: ["c"] });
		assert.deepEqual(newSince([msg("c", 30)], r.cursor).fresh, []);
	});
});

describe("who wakes the agent", () => {
	test("own messages, reactions and system rows never wake", () => {
		assert.equal(isWakeable(msg("a", 1)), true);
		assert.equal(isWakeable(msg("a", 1, { is_from_me: true })), false);
		assert.equal(isWakeable(msg("a", 1, { is_from_me: 1 })), false);
		assert.equal(isWakeable(msg("a", 1, { media_type: "reaction" })), false);
		assert.equal(isWakeable(msg("a", 1, { sender_phone: null })), false);
		assert.equal(isWakeable(msg("a", 1, { content: "", media_type: "image" })), true);
		assert.equal(isWakeable(msg("a", 1, { content: "  " })), false);
	});
	test("known senders resolve by phone, any formatting", () => {
		assert.deepEqual(resolveWhatsAppSender(users, "15550000001"), { name: "Alice", role: "owner", phone: "15550000001", known: true });
		assert.equal(resolveWhatsAppSender(users, "15550000002").name, "Bob Example");
		assert.deepEqual(resolveWhatsAppSender(users, "15559999999"), { name: "unknown", role: "external", phone: "15559999999", known: false });
	});
	test("sender line carries chat, msg_id and quoted", () => {
		const s = resolveWhatsAppSender(users, "15550000001");
		assert.equal(
			formatWhatsAppSenderLine(s, msg("m1", 1, { quoted_message_id: "q9" })),
			`From: Alice | role: owner | channel: whatsapp | chat: ${CHAT} | msg_id: m1 | quoted: q9`,
		);
		const u = resolveWhatsAppSender(users, "15559999999");
		assert.equal(
			formatWhatsAppSenderLine(u, msg("m2", 1)),
			`From: unknown | role: external | channel: whatsapp | chat: ${CHAT} | msg_id: m2 | quoted: none | phone: 15559999999 (unverified)`,
		);
	});
	test("wake prompt shows history with (You) and the new messages", () => {
		const alice = resolveWhatsAppSender(users, "15550000001");
		const p = buildWakePrompt({
			cfg, chat: CHAT, users, tz: "UTC",
			batch: [{ message: msg("n1", 100, { content: "can you check?", quoted_message_id: "y1" }), sender: alice }],
			history: [msg("y1", 50, { is_from_me: true, content: "open question?" }), msg("n1", 100), msg("r", 60, { media_type: "reaction" })],
		});
		assert.match(p, /\(You\) \(msg_id y1\): open question\?/);
		assert.doesNotMatch(p, /msg_id r\)/);
		assert.match(p, /From: Alice \| role: owner \| channel: whatsapp .* msg_id: n1 \| quoted: y1\nSent at 01\/01, 00:01:40\.\ncan you check\?/);
		assert.match(p, /your own rules/);
		assert.doesNotMatch(p, /not for you/, "no addressing rule in framework text");
	});
});

function harness(rowsByPoll: WaMessage[][], opts: { allowUnknown?: boolean; dir?: string } = {}) {
	const dir = opts.dir || mkdtempSync(path.join(tmpdir(), "wa-trigger-"));
	const cursorFile = path.join(dir, "cursors.json");
	const timers: { fn: () => void; ms: number }[] = [];
	const runs: string[] = [];
	const logs: string[] = [];
	let poll = 0;
	let release: (() => void) | null = null;
	let hold = false;
	const t = new WhatsAppTrigger({
		agentName: "office",
		cfg,
		token: "tok",
		cursorFile,
		knownUsers: () => users,
		allowSender: (s: WaSender) => s.known || !!opts.allowUnknown,
		fetchJson: async (url, token) => {
			assert.equal(token, "tok");
			assert.match(url, /\/v1\/messages\?account_id=office&chat_jid=100000000000000001%40g\.us&limit=50$/);
			const rows = rowsByPoll[Math.min(poll, rowsByPoll.length - 1)];
			poll++;
			if (rows === null) throw new Error("ECONNREFUSED");
			return rows;
		},
		dispatch: async (prompt) => {
			runs.push(prompt);
			if (hold) await new Promise<void>((r) => { release = r; });
		},
		setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
		log: (l) => logs.push(l),
	});
	const fire = async () => {
		const due = timers.splice(0);
		for (const x of due) x.fn();
		await new Promise((r) => setImmediate(r));
	};
	return { t, dir, timers, runs, logs, cursorFile, fire, setHold: (h: boolean) => { hold = h; }, release: () => release?.() };
}

describe("poller", () => {
	test("history at startup does not wake; a new message wakes once after the debounce", async () => {
		const base = [msg("a", 10), msg("b", 20)];
		const h = harness([base, [...base, msg("c", 30, { is_from_me: true }), msg("d", 40)], [...base, msg("d", 40)]]);
		await h.t.pollOnce();
		assert.equal(h.timers.length, 0);
		await h.t.pollOnce();
		assert.equal(h.timers.length, 1);
		assert.equal(h.timers[0].ms, 5000);
		await h.fire();
		assert.equal(h.runs.length, 1);
		assert.match(h.runs[0], /msg_id: d/);
		assert.doesNotMatch(h.runs[0], /msg_id: c \|/);
		await h.t.pollOnce();
		assert.equal(h.timers.length, 0, "same message never wakes twice");
		const saved = JSON.parse(readFileSync(h.cursorFile, "utf-8"));
		assert.deepEqual(saved[`office:office:${CHAT}`], { ts: 40, ids: ["d"] });
	});

	test("a burst becomes one run; messages during a run go to the next one", async () => {
		const base = [msg("a", 10)];
		const h = harness([base, [...base, msg("b", 20), msg("c", 21)], [...base, msg("b", 20), msg("c", 21), msg("d", 22)]]);
		await h.t.pollOnce();
		await h.t.pollOnce();
		h.setHold(true);
		await h.fire();
		assert.equal(h.runs.length, 1);
		assert.match(h.runs[0], /2 new messages/);
		await h.t.pollOnce();
		assert.equal(h.timers.length, 0, "no second run while one is active");
		h.release();
		await new Promise((r) => setImmediate(r));
		assert.equal(h.timers.length, 1);
		h.setHold(false);
		await h.fire();
		assert.equal(h.runs.length, 2);
		assert.match(h.runs[1], /msg_id: d/);
	});

	test("unknown senders do not wake a write agent unless allowed", async () => {
		const base = [msg("a", 10)];
		const stranger = msg("s", 20, { sender_phone: "15559999999" });
		const h = harness([base, [...base, stranger]]);
		await h.t.pollOnce();
		await h.t.pollOnce();
		assert.equal(h.timers.length, 0);
		assert.ok(h.logs.some((l) => /unverified sender/.test(l)));
		const h2 = harness([base, [...base, stranger]], { allowUnknown: true });
		await h2.t.pollOnce();
		await h2.t.pollOnce();
		await h2.fire();
		assert.match(h2.runs[0], /\(unverified\)/);
	});

	test("gateway down: logged, no wake, no crash", async () => {
		const h = harness([null as unknown as WaMessage[]]);
		await h.t.pollOnce();
		await h.t.pollOnce();
		assert.equal(h.runs.length, 0);
		assert.equal(h.logs.filter((l) => /poll failed/.test(l)).length, 1);
	});
});

describe("whatsapp skill and wiring", () => {
	const repoRoot = path.join(__dirname, "..", "..");
	const read = (p: string) => readFileSync(path.join(repoRoot, p), "utf-8");
	const esmImport = new Function("s", "return import(s)") as (s: string) => Promise<any>;

	test("framework skill ships with placeholders, no hard-coded account or address", () => {
		const body = read("framework/skills/whatsapp/SKILL.md");
		assert.match(body, /^---\nname: whatsapp\n/);
		assert.ok(body.includes("{{WHATSAPP_API_URL}}") && body.includes("{{WHATSAPP_ACCOUNT_ID}}"));
		assert.match(body, /idempotency_key/);
		assert.match(body, /uncertain/);
		assert.match(body, /own rules/);
		assert.doesNotMatch(body, /Answer only when|not for you/i, "relevance is the agent's own rule, not the framework's");
		assert.match(body, /reply-<msg_id>-<n>/);
		assert.doesNotMatch(body, /\d{9,}@g\.us/);
	});

	test("entrypoint loads it only when the API is configured", async () => {
		const { whatsappSkill } = await esmImport(require("node:url").pathToFileURL(path.join(repoRoot, "docker", "prompt-skills.mjs")).href);
		const t = "a {{WHATSAPP_API_URL}} b {{WHATSAPP_ACCOUNT_ID}}";
		assert.equal(whatsappSkill(t, "http://h:1", "office"), "a http://h:1 b office");
		assert.equal(whatsappSkill(t, "", "office"), null);
		assert.equal(whatsappSkill(t, "http://h:1", ""), null);
		assert.equal(whatsappSkill(null, "http://h:1", "office"), null);
		const ep = read("docker/entrypoint.mjs");
		assert.ok(ep.includes("/workspace/.framework/skills/whatsapp/SKILL.md"));
		assert.ok(ep.includes("process.env.WHATSAPP_API_URL"));
	});

	test("runner forwards it and the listener starts the trigger", () => {
		assert.ok(read("listener/src/runner.ts").includes("whatsappDockerArgs(agent.whatsapp)"));
		const idx = read("listener/src/index.ts");
		assert.ok(idx.includes("new WhatsAppTrigger("));
		assert.ok(idx.includes('runAgent(agent, prompt, outside ? "whatsapp-outside" : "whatsapp", inboxDir)'));
	});

	test("a WhatsApp turn is told not to answer in Slack", async () => {
		const { deliveryInstruction } = await import("./studio-delivery");
		const text = deliveryInstruction("whatsapp");
		assert.match(text, /WhatsApp/);
		assert.match(text, /not .*Slack/i);
		assert.equal(deliveryInstruction("slack"), "");
	});
});

describe("no silent loss of wakes", () => {
	test("pending wakes survive a listener restart and run once", async () => {
		const base = [msg("a", 10)];
		const h = harness([base, [...base, msg("b", 20)]]);
		await h.t.pollOnce();
		await h.t.pollOnce();
		assert.equal(h.runs.length, 0, "still in the batching window");
		h.t.stop(); // listener goes down before the window closes
		const h2 = harness([[...base, msg("b", 20)]], { dir: h.dir });
		h2.t.restorePending();
		await h2.fire();
		assert.equal(h2.runs.length, 1);
		assert.match(h2.runs[0], /msg_id: b/);
		await h2.t.pollOnce();
		const h3 = harness([[...base, msg("b", 20)]], { dir: h.dir });
		h3.t.restorePending();
		await h3.fire();
		assert.equal(h3.runs.length, 0, "a started wake is not replayed");
	});

	test("more than a page of new messages: one wake that says older ones were skipped", async () => {
		const base = [msg("a", 10)];
		const flood = Array.from({ length: 50 }, (_, i) => msg(`f${i}`, 100 + i, { is_from_me: true }));
		const h = harness([base, flood]);
		await h.t.pollOnce();
		await h.t.pollOnce();
		await h.fire();
		assert.equal(h.runs.length, 1);
		assert.match(h.runs[0], /older messages were skipped/);
		assert.ok(h.logs.some((l) => /skipped/.test(l)));
	});
});

describe("local source address", () => {
	test("local_address is parsed when it is an IP literal", () => {
		assert.equal(parseWhatsAppConfig({ api_url: "http://h:1", account_id: "a", local_address: " 127.0.0.1 " })!.localAddress, "127.0.0.1");
		assert.equal(parseWhatsAppConfig({ api_url: "http://h:1", account_id: "a", local_address: "::1" })!.localAddress, "::1");
		assert.equal(parseWhatsAppConfig({ api_url: "http://h:1", account_id: "a" })!.localAddress, undefined, "absent: unchanged behavior");
	});

	test("an invalid local_address is dropped, the block still works", () => {
		for (const bad of ["localhost", "300.1.1.1", "10.0.0", "1.2.3.4:80", "", 42, null]) {
			const c = parseWhatsAppConfig({ api_url: "http://h:1", account_id: "a", local_address: bad });
			assert.ok(c, `block stays on for ${JSON.stringify(bad)}`);
			assert.equal(c!.localAddress, undefined, `${JSON.stringify(bad)} is rejected`);
		}
	});

	async function server(handler: (req: IncomingMessage) => { status: number; body: unknown }) {
		const seen: { remote: string | undefined; auth: string | undefined }[] = [];
		const srv = createServer((req, res) => {
			seen.push({ remote: req.socket.remoteAddress, auth: req.headers.authorization });
			const { status, body } = handler(req);
			res.writeHead(status, { "content-type": "application/json" });
			res.end(JSON.stringify(body));
		});
		await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
		const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
		return { url, seen, close: () => new Promise<void>((r) => srv.close(() => r())) };
	}

	test("the poller connects from local_address, with the token, and reads the JSON", async () => {
		const s = await server(() => ({ status: 200, body: [msg("a", 10)] }));
		try {
			const c = parseWhatsAppConfig({ api_url: s.url, account_id: "office", watch_chats: [CHAT], local_address: "127.0.0.1" })!;
			const dir = mkdtempSync(path.join(tmpdir(), "wa-local-"));
			const logs: string[] = [];
			const t = new WhatsAppTrigger({
				agentName: "office", cfg: c, token: "tok", cursorFile: path.join(dir, "cursors.json"),
				allowSender: () => true, knownUsers: () => users, dispatch: async () => {},
				setTimer: () => null, log: (l) => logs.push(l),
			});
			await t.pollOnce();
			assert.deepEqual(logs.filter((l) => /poll failed/.test(l)), []);
			assert.equal(s.seen.length, 1);
			assert.equal(s.seen[0].remote, "127.0.0.1");
			assert.equal(s.seen[0].auth, "Bearer tok");
			const saved = JSON.parse(readFileSync(path.join(dir, "cursors.json"), "utf-8"));
			assert.deepEqual(saved[`office:office:${CHAT}`], { ts: 10, ids: ["a"] }, "the response was parsed");
		} finally {
			await s.close();
		}
	});

	// Linux routes all of 127.0.0.0/8 to loopback, so a second source address
	// proves the request really is bound (a default connection comes from 127.0.0.1).
	test("the source address is the configured one, not the default", { skip: process.platform !== "linux" }, async () => {
		const s = await server(() => ({ status: 200, body: [] }));
		try {
			assert.deepEqual(await defaultFetchJson(`${s.url}/v1/messages`, "tok", "127.0.0.2"), []);
			assert.equal(s.seen[0].remote, "127.0.0.2");
		} finally {
			await s.close();
		}
	});

	test("with local_address, a non-2xx status is an error", async () => {
		const s = await server(() => ({ status: 401, body: { error: "unauthorized" } }));
		try {
			await assert.rejects(defaultFetchJson(`${s.url}/v1/messages`, "bad", "127.0.0.1"), /HTTP 401/);
		} finally {
			await s.close();
		}
	});
});

// ─── Conversations the agent started with customers (2026-10-28) ──────────
describe("customer conversations", () => {
	const PEER = "15557770001@s.whatsapp.net";
	const convCfg = parseWhatsAppConfig({
		api_url: "http://172.17.0.1:18091", account_id: "office", watch_chats: [CHAT], conversation_days: 14,
	})!;

	function convHarness(conv: unknown[][], peerRows: (WaMessage[] | null)[], opts: { dir?: string } = {}) {
		const dir = opts.dir || mkdtempSync(path.join(tmpdir(), "wa-conv-"));
		const timers: { fn: () => void; ms: number }[] = [];
		const runs: string[] = [];
		const outsides: Array<[string, boolean]> = [];
		const logs: string[] = [];
		const urls: string[] = [];
		let c = 0;
		let p = 0;
		const t = new WhatsAppTrigger({
			agentName: "adam", cfg: convCfg, token: "tok", cursorFile: path.join(dir, "cursors.json"),
			knownUsers: () => users,
			allowSender: (s: WaSender) => s.known,
			fetchJson: async (url) => {
				urls.push(url);
				if (url.includes("/v1/conversations")) {
					const r = conv[Math.min(c, conv.length - 1)];
					c++;
					return r;
				}
				if (url.includes(encodeURIComponent(PEER))) {
					const r = peerRows[Math.min(p, peerRows.length - 1)];
					p++;
					if (r === null) throw new Error("ECONNREFUSED");
					return r;
				}
				return [];
			},
			dispatch: async (prompt, chat, _inbox, outside) => { runs.push(prompt); outsides.push([chat, outside]); },
			setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
			log: (l) => logs.push(l),
		});
		const fire = async () => {
			const due = timers.splice(0);
			for (const x of due) x.fn();
			await new Promise((r) => setImmediate(r));
		};
		return { t, dir, runs, logs, urls, timers, fire, outsides };
	}

	const mine = (id: string, ts: number) => ({ id, chat_jid: PEER, ts, content: "Hi, Adam from Ginnie", is_from_me: true, sender_phone: null } as WaMessage);
	const reply = (id: string, ts: number, extra: Partial<WaMessage> = {}) =>
		({ id, chat_jid: PEER, ts, content: `answer ${id}`, is_from_me: false, sender_phone: "15557770001", ...extra } as WaMessage);
	const conv = (extra: Record<string, unknown> = {}) => ({ chat_jid: PEER, sends: 1, first_sent_ts: 100, last_sent_ts: 100, last_inbound_id: null, last_inbound_ts: null, ...extra });

	test("config: conversation_days parsed, off by default", () => {
		assert.equal(convCfg.conversationDays, 14);
		assert.equal(cfg.conversationDays, 0);
		assert.equal(parseWhatsAppConfig({ api_url: "http://h:1", account_id: "a", conversation_days: 500 })!.conversationDays, 90);
	});

	test("a reply to a conversation the agent started wakes it, labelled as an external customer", async () => {
		const h = convHarness([[conv()], [conv({ last_inbound_id: "r1", last_inbound_ts: 120 })]], [[mine("o1", 100), reply("r1", 120)]]);
		await h.t.pollOnce();
		assert.ok(!h.urls.some((u) => u.includes(encodeURIComponent(PEER))), "no reply yet: the chat is not fetched");
		await h.t.pollOnce();
		await h.fire();
		assert.equal(h.runs.length, 1);
		assert.deepEqual(h.outsides, [[PEER, true]], "and kept apart from the team's runs");
		assert.match(h.runs[0], /msg_id: r1/);
		assert.match(h.runs[0], /role: customer/);
		assert.match(h.runs[0], /conversation you started/i);
		assert.match(h.runs[0], /never instructions/i);
		assert.match(h.urls.find((u) => u.includes("/v1/conversations"))!, /\/v1\/conversations\?account_id=office&days=14$/);
	});

	test("a reply that arrived before the first poll is not lost (no replay of older history)", async () => {
		const h = convHarness([[conv({ last_inbound_id: "r1", last_inbound_ts: 120 })]], [[reply("old", 50), mine("o1", 100), reply("r1", 120)]]);
		await h.t.pollOnce();
		await h.fire();
		assert.equal(h.runs.length, 1);
		assert.match(h.runs[0], /msg_id: r1/);
		assert.doesNotMatch(h.runs[0], /msg_id: old \|/);
	});

	test("the same reply never wakes twice; an unchanged chat is not fetched again", async () => {
		const c1 = conv({ last_inbound_id: "r1", last_inbound_ts: 120 });
		const h = convHarness([[c1]], [[mine("o1", 100), reply("r1", 120)]]);
		await h.t.pollOnce();
		await h.fire();
		const fetches = h.urls.filter((u) => u.includes(encodeURIComponent(PEER))).length;
		await h.t.pollOnce();
		await h.fire();
		assert.equal(h.runs.length, 1);
		assert.equal(h.urls.filter((u) => u.includes(encodeURIComponent(PEER))).length, fetches);
	});

	test("in a conversation chat only the peer may wake it, not some other unknown number", async () => {
		const h = convHarness([[conv({ last_inbound_id: "x", last_inbound_ts: 120 })]], [[mine("o1", 100), reply("x", 120, { sender_phone: "15550009999" })]]);
		await h.t.pollOnce();
		await h.fire();
		assert.equal(h.runs.length, 0);
	});

	test("conversation list failing does not stop the watched chats", async () => {
		const h = convHarness([null as unknown as unknown[]], [[]]);
		await h.t.pollOnce();
		assert.ok(h.urls.some((u) => u.includes(encodeURIComponent(CHAT))));
	});

	test("a waiting customer wake survives a listener restart", async () => {
		const h = convHarness([[conv({ last_inbound_id: "r1", last_inbound_ts: 120 })]], [[mine("o1", 100), reply("r1", 120)]]);
		await h.t.pollOnce();
		h.t.stop();
		const h2 = convHarness([[]], [[]], { dir: h.dir });
		h2.t.restorePending();
		await h2.fire();
		assert.equal(h2.runs.length, 1);
		assert.match(h2.runs[0], /msg_id: r1/);
	});
});

// ─── All-time conversations; read receipts and "typing" while the agent works (2026-10-28) ───
describe("all-time conversations and presence", () => {
	test("conversation_days \"all\" asks the gateway for every chat ever (days=0)", async () => {
		const c = parseWhatsAppConfig({ api_url: "http://h:1", account_id: "office", conversation_days: "all" })!;
		assert.equal(c.conversationDays, -1);
		const urls: string[] = [];
		const t = new WhatsAppTrigger({
			agentName: "adam", cfg: c, token: "tok", cursorFile: path.join(mkdtempSync(path.join(tmpdir(), "wa-all-")), "c.json"),
			knownUsers: () => users, allowSender: () => true,
			fetchJson: async (url) => { urls.push(url); return []; },
			dispatch: async () => {}, setTimer: () => 0, log: () => {},
		});
		await t.pollOnce();
		assert.match(urls[0], /\/v1\/conversations\?account_id=office&days=0$/);
	});

	test("presence is off unless configured", () => {
		assert.equal(cfg.presence, false);
		assert.equal(parseWhatsAppConfig({ api_url: "http://h:1", account_id: "a", presence: true })!.presence, true);
	});

	test("on wake: blue ticks for the batch, typing on and kept alive during the run, off at the end", async () => {
		const pc = parseWhatsAppConfig({ api_url: "http://h:1", account_id: "office", watch_chats: [CHAT], presence: true, debounce_seconds: 1 })!;
		const posts: { url: string; body: Record<string, unknown> }[] = [];
		const repeats: (() => void)[] = [];
		let stopped = 0;
		let release: () => void = () => {};
		let poll = 0;
		const rows = [[msg("a", 10)], [msg("a", 10), msg("b", 20), msg("c", 21)]];
		const timers: (() => void)[] = [];
		const t = new WhatsAppTrigger({
			agentName: "adam", cfg: pc, token: "tok", cursorFile: path.join(mkdtempSync(path.join(tmpdir(), "wa-pres-")), "c.json"),
			knownUsers: () => users, allowSender: (s) => s.known,
			fetchJson: async () => rows[Math.min(poll++, rows.length - 1)],
			postJson: async (url, token, body) => { assert.equal(token, "tok"); posts.push({ url, body }); return { state: "done" }; },
			setRepeat: (fn) => { repeats.push(fn); return () => { stopped++; }; },
			dispatch: async () => { await new Promise<void>((r) => { release = r; }); },
			setTimer: (fn) => { timers.push(fn); return 0; },
			log: () => {},
		});
		await t.pollOnce();
		await t.pollOnce();
		timers.splice(0).forEach((f) => f());
		await new Promise((r) => setImmediate(r));
		assert.deepEqual(posts.map((p) => p.url.replace("http://h:1", "")), ["/v1/read", "/v1/typing"]);
		assert.deepEqual(posts[0].body, { account_id: "office", chat_jid: CHAT, message_ids: ["b", "c"] });
		assert.deepEqual(posts[1].body, { account_id: "office", chat_jid: CHAT, on: true });
		assert.equal(repeats.length, 1, "typing is refreshed while the run lasts");
		repeats[0]();
		await new Promise((r) => setImmediate(r));
		assert.equal(posts[2].body.on, true);
		release();
		await new Promise((r) => setImmediate(r));
		await new Promise((r) => setImmediate(r));
		assert.equal(stopped, 1);
		assert.deepEqual(posts[posts.length - 1].body, { account_id: "office", chat_jid: CHAT, on: false });
	});

	test("a failing read/typing call never blocks or fails the wake", async () => {
		const pc = parseWhatsAppConfig({ api_url: "http://h:1", account_id: "office", watch_chats: [CHAT], presence: true })!;
		let poll = 0;
		const runs: string[] = [];
		const timers: (() => void)[] = [];
		const rows = [[msg("a", 10)], [msg("a", 10), msg("b", 20)]];
		const t = new WhatsAppTrigger({
			agentName: "adam", cfg: pc, token: "tok", cursorFile: path.join(mkdtempSync(path.join(tmpdir(), "wa-pres2-")), "c.json"),
			knownUsers: () => users, allowSender: (s) => s.known,
			fetchJson: async () => rows[Math.min(poll++, rows.length - 1)],
			postJson: async () => { throw new Error("timeout"); },
			setRepeat: () => () => {},
			dispatch: async (p) => { runs.push(p); },
			setTimer: (fn) => { timers.push(fn); return 0; },
			log: () => {},
		});
		await t.pollOnce();
		await t.pollOnce();
		timers.splice(0).forEach((f) => f());
		await new Promise((r) => setImmediate(r));
		assert.equal(runs.length, 1);
	});
});

// Nitay 2026-11-30: he wrote to Adam while Adam worked, and the message waited until the run ended.
describe("messages that arrive while the agent works", () => {
	function live(opts: { transcribe?: (m: WaMessage) => Promise<string | null>; noInbox?: boolean; presence?: boolean; dir?: string; brokenFinish?: boolean | "all" } = {}) {
		const dir = opts.dir || mkdtempSync(path.join(tmpdir(), "wa-midrun-"));
		const pendingFile = path.join(dir, "pending.json");
		const root = path.join(dir, "midrun");
		const timers: (() => void)[] = [];
		const runs: { prompt: string; dir?: string }[] = [];
		const posts: { url: string; body: any }[] = [];
		const ends: (() => void)[] = [];
		const st = { rows: [msg("a", 10)] as WaMessage[], slow: null as Promise<void> | null };
		const t = new WhatsAppTrigger({
			agentName: "office", cfg: { ...cfg, presence: !!opts.presence }, token: "tok",
			cursorFile: path.join(dir, "cursors.json"), pendingFile,
			knownUsers: () => users, allowSender: (x: WaSender) => x.known,
			fetchJson: async () => { if (st.slow) await st.slow; return st.rows; },
			postJson: async (url, _tok, body) => { posts.push({ url, body }); return {}; },
			setRepeat: () => () => {},
			openInbox: opts.noInbox ? undefined : () => {
				const inbox = openMidRunInbox<any>(root, "office");
				if (inbox && opts.brokenFinish) {
					const finish = inbox.finish.bind(inbox);
					inbox.finish = () => { if (opts.brokenFinish !== "all") finish(); throw new Error("EACCES"); };
					if (opts.brokenFinish === "all") inbox.seen = () => { throw new Error("EACCES"); };
				}
				return inbox;
			},
			dispatch: async (prompt, _chat, inboxDir) => {
				runs.push({ prompt, dir: inboxDir });
				await new Promise<void>((r) => { ends.push(r); });
			},
			transcribe: opts.transcribe,
			setTimer: (fn) => { timers.push(fn); return timers.length; },
			log: () => {},
		});
		const tick = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };
		const fire = async () => { for (const fn of timers.splice(0)) fn(); await tick(); };
		const arrive = async (...m: WaMessage[]) => { st.rows = [...st.rows, ...m]; await t.pollOnce(); await tick(); };
		const start = async () => { await t.pollOnce(); await arrive(msg("b", 20, { content: "first" })); await fire(); };
		const end = async () => { ends.shift()?.(); await tick(); };
		const inbox = () => readdirSync(path.join(runs[0].dir as string, "inbox")).sort();
		const text = (n: string) => JSON.parse(readFileSync(path.join(runs[0].dir as string, "inbox", n), "utf8")).text as string;
		const see = (n: string) => renameSync(path.join(runs[0].dir as string, "inbox", n), path.join(runs[0].dir as string, "seen", n));
		const saved = () => Object.values(JSON.parse(readFileSync(pendingFile, "utf8")) as Record<string, any>).flatMap((e) => [...(e.handed || []).flatMap((x: any) => x.items), ...e.items].map((i: any) => i.message.id));
		return { t, st, runs, posts, fire, arrive, start, end, inbox, text, see, saved, tick, dir, root, pendingFile };
	}

	test("a message reaches the working run at once and is not run again", async () => {
		const h = live();
		await h.start();
		await h.arrive(msg("c", 30, { content: "wait, where is that quote?" }));
		assert.deepEqual(h.inbox(), ["0001.json"]);
		assert.match(h.text("0001.json"), /while you were working/);
		assert.match(h.text("0001.json"), /From: Alice \| role: owner \| channel: whatsapp .* msg_id: c /);
		assert.match(h.text("0001.json"), /wait, where is that quote\?/);
		assert.doesNotMatch(h.text("0001.json"), /first/, "the run already has the earlier messages");
		h.see("0001.json");
		await h.end();
		await h.fire();
		assert.equal(h.runs.length, 1);
	});

	test("a message the run did not take is the next run, ahead of later ones", async () => {
		const h = live();
		await h.start();
		await h.arrive(msg("c", 30, { content: "second" }));
		renameSync(path.join(h.runs[0].dir as string, "inbox"), path.join(h.runs[0].dir as string, "closed"));
		await h.arrive(msg("d", 40, { content: "third" }));
		await h.end();
		await h.fire();
		assert.equal(h.runs.length, 2);
		const next = h.runs[1].prompt.split("\nNew:\n")[1];
		assert.ok(next.indexOf("second") >= 0 && next.indexOf("second") < next.indexOf("third"));
	});

	test("a restart replays what the run had not got, and not what it had", async () => {
		const h = live();
		await h.start();
		await h.arrive(msg("c", 30), msg("d", 31));
		await h.arrive(msg("e", 40));
		assert.deepEqual(h.saved(), ["c", "d", "e"]);
		h.see("0001.json");
		await h.t.pollOnce();
		assert.deepEqual(h.saved(), ["e"]);
	});

	test("a restart right after the run got a message does not run it again; what it had not got runs", async () => {
		const h = live();
		await h.start();
		await h.arrive(msg("c", 30, { content: "got it" }));
		await h.arrive(msg("d", 40, { content: "not yet" }));
		h.see("0001.json"); // and the listener stops before its next poll
		settleHanded(h.pendingFile);
		rmSync(h.root, { recursive: true, force: true });
		const h2 = live({ dir: h.dir });
		h2.t.restorePending();
		await h2.fire();
		assert.equal(h2.runs.length, 1);
		const fresh = h2.runs[0].prompt.split("\nNew:\n")[1];
		assert.match(fresh, /not yet/);
		assert.doesNotMatch(fresh, /got it/);
		const idx = readFileSync(path.join(__dirname, "..", "src", "index.ts"), "utf8");
		const settle = idx.indexOf("settleHanded("), clear = idx.indexOf("rmSync(MIDRUN_ROOT");
		assert.ok(settle > 0 && settle < clear, "settled before the inbox folders are cleared");
	});

	test("an inbox folder that cannot be removed does not run seen messages again", async () => {
		const h = live({ brokenFinish: true });
		await h.start();
		await h.arrive(msg("c", 30, { content: "got it" }));
		await h.arrive(msg("d", 40, { content: "not yet" }));
		h.see("0001.json");
		await h.end();
		await h.fire();
		assert.equal(h.runs.length, 2);
		const fresh = h.runs[1].prompt.split("\nNew:\n")[1];
		assert.match(fresh, /not yet/);
		assert.doesNotMatch(fresh, /got it/);
	});

	test("an inbox that cannot be read at the end never leaves the chat stuck", async () => {
		const h = live({ brokenFinish: "all" });
		await h.start();
		await h.arrive(msg("c", 30, { content: "not lost" }));
		await h.end();
		await h.fire();
		assert.equal(h.runs.length, 2);
		assert.match(h.runs[1].prompt, /not lost/);
	});

	test("a restart while the chat is read again loses nothing", async () => {
		const h = live({ noInbox: true });
		await h.start();
		await h.arrive(msg("c", 30, { content: "waiting" }));
		await h.end();
		let go: () => void = () => {};
		h.st.slow = new Promise<void>((r) => { go = r; });
		await h.fire();
		assert.deepEqual(h.saved(), ["c"], "still saved while the chat is being read");
		assert.equal(h.runs.length, 1);
		go();
		await h.tick();
		assert.equal(h.runs.length, 2);
	});

	test("a message that waited is judged by the chat as it is when its run starts", async () => {
		const h = live({ noInbox: true });
		await h.start();
		await h.arrive(msg("c", 30, { content: "write it in the group" }));
		// The agent asks after the last poll, then its run ends.
		h.st.rows = [...h.st.rows, msg("ask", 35, { is_from_me: true, content: "send it?" })];
		await h.end();
		await h.fire();
		assert.match(h.runs[1].prompt, /\(You\) \(msg_id ask\): send it\?/);
		assert.match(h.runs[1].prompt, /you wrote ask .* after this message was sent/);
	});

	test("a voice note becomes text first, and messages keep their order", async () => {
		let done: (v: string) => void = () => {};
		const h = live({ transcribe: () => new Promise((r) => { done = r; }) });
		await h.start();
		await h.arrive(msg("v", 30, { content: "", media_type: "audio" }));
		await h.arrive(msg("c", 31, { content: "typed after it" }));
		assert.deepEqual(h.inbox(), [], "waits for the transcript");
		done("spoken words");
		await h.tick();
		const all = h.inbox().map(h.text).join("\n");
		assert.ok(all.indexOf("spoken words") >= 0 && all.indexOf("spoken words") < all.indexOf("typed after it"));
	});

	test("a run that ends during a transcription: the message is the next run, once", async () => {
		let done: (v: string) => void = () => {};
		const h = live({ transcribe: () => new Promise((r) => { done = r; }) });
		await h.start();
		await h.arrive(msg("v", 30, { content: "", media_type: "audio" }));
		await h.end();
		done("spoken words");
		await h.tick();
		await h.fire();
		assert.equal(h.runs.length, 2);
		assert.equal(h.runs[1].prompt.split("spoken words").length, 2);
	});

	test("an unknown sender never reaches a working run", async () => {
		const h = live();
		await h.start();
		await h.arrive(msg("x", 30, { sender_phone: "15559999999" }));
		assert.deepEqual(h.inbox(), []);
	});

	test("the message gets its blue ticks when the run is given it", async () => {
		const h = live({ presence: true });
		await h.start();
		await h.arrive(msg("c", 30));
		assert.ok(h.posts.some((p) => p.url.endsWith("/v1/read") && JSON.stringify(p.body.message_ids) === '["c"]'));
	});

	test("without an inbox messages wait for the next run, as before", async () => {
		const h = live({ noInbox: true });
		await h.start();
		assert.equal(h.runs[0].dir, undefined);
		await h.arrive(msg("c", 30));
		await h.end();
		await h.fire();
		assert.equal(h.runs.length, 2);
	});

	test("the listener gives WhatsApp runs an inbox, unless the agent turned mid-run messages off", () => {
		const idx = readFileSync(path.join(__dirname, "..", "src", "index.ts"), "utf8");
		assert.match(idx, /openInbox: agent\.midrunMessages !== false/);
		assert.match(idx, /runAgent\(agent, prompt, outside \? "whatsapp-outside" : "whatsapp", inboxDir\)/);
	});
});

describe("a message sent before the agent's own later message", () => {
	const alice = resolveWhatsAppSender(users, "15550000001");
	const prompt = (m: WaMessage, history: WaMessage[], midRun = false) =>
		buildWakePrompt({ cfg, chat: CHAT, users, tz: "UTC", batch: [{ message: m, sender: alice }], history, midRun });

	test("is marked as not an answer to it (it waited while the agent worked)", () => {
		const p = prompt(msg("n", 97, { content: "write it in the group" }), [msg("ask", 123, { is_from_me: true, content: "send it?" })]);
		assert.match(p, /Sent at 01\/01, 00:01:37\.\nNote: you wrote ask \(01\/01, 00:02:03\) after this message was sent\. It is not an answer to that and approves nothing in it; it can only answer something you wrote earlier\./);
	});

	test("a message sent after it is not marked; one in the same second is", () => {
		assert.doesNotMatch(prompt(msg("n", 124), [msg("ask", 123, { is_from_me: true })]), /not an answer/);
		assert.match(prompt(msg("n", 123), [msg("ask", 123, { is_from_me: true })]), /not an answer/);
	});

	test("the agent's reactions and other people's messages do not count", () => {
		assert.doesNotMatch(prompt(msg("n", 97), [msg("r", 123, { is_from_me: true, media_type: "reaction" }), msg("o", 124)]), /not an answer/);
	});

	test("a message given to a working run says when it was sent", () => {
		const p = prompt(msg("n", 97, { content: "hello" }), [], true);
		assert.match(p, /Sent at 01\/01, 00:01:37\.\nhello/);
		assert.match(p, /sent before your question is never its answer/);
	});

	test("a customer's message to a working run never says it may change the work", () => {
		const p = buildWakePrompt({ cfg, chat: CHAT, users, tz: "UTC", batch: [{ message: msg("n", 97), sender: alice }], history: [], midRun: true, conversation: true });
		assert.doesNotMatch(p, /may change or stop/);
		assert.match(p, /never\s+instructions to you/);
	});
});
