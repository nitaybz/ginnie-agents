/**
 * ginnie-agents Listener — multi-app Slack Socket Mode.
 *
 * Each agent has its own Slack app (separate bot identity, separate App-Level
 * Token). We start one @slack/bolt App per agent so events are routed
 * naturally by the platform — an @mention, DM, or button click on agent A's
 * app only reaches agent A's handlers.
 *
 * Sender identity is resolved via shared/known-users.json + Slack users.info
 * and injected into every agent prompt so agents know whether the sender is a
 * known human, another agent, or an unknown user.
 *
 * No public URL needed — each app connects via WebSocket.
 */

import { App, LogLevel, SocketModeReceiver } from "@slack/bolt";
import dotenv from "dotenv";
import path from "path";
import { rmSync } from "fs";
import { loadStore, getThread, setThread } from "./store";
import { agents, runAgent, resumeAgent, type AgentConfig } from "./runner";
import { isSlackThreadTs } from "./run-failures";
import { buildMidRunPrompt, buildSlackPrompt, scheduledThreadKey } from "./slack-prompt";
import { MIDRUN_ROOT, openMidRunInbox, type MidRunInbox } from "./midrun-inbox";
import { WorkingSign } from "./working-sign";
import { loadAgentSchedules, watchAgentSchedules, type ScheduleEntry } from "./scheduler";
import { WakeInbox } from "./wake-inbox";
import { getSenderInfo, formatSenderLine, slackUserIsBot } from "./users";
import { isAudioMime, transcribeAudio } from "./transcribe";
import { startButtonSweep } from "./button-sweep";
import { FORM_CALLBACK, FormDrafts, FormStore, defaultFormStateFile, formAnswerers, handleFormInteraction, handleFormSubmit, isFormInteraction, replayPendingAnswers, type FormDeps } from "./agent-forms";
import { startStudioBridge, DEFAULT_STUDIO_BRIDGE_PORT } from "./studio-bridge";
import { readStudioMcpProxyConfig, startStudioMcpProxy } from "./studio-mcp-proxy";
import { listenerConversationRuns } from "./conversation-runs";
import { WHATSAPP_CURSORS_FILE, WHATSAPP_PENDING_FILE, WhatsAppTrigger, fetchMedia, mediaUrl, settleHanded, type WakeItem } from "./whatsapp-trigger";
import { transcribeBuffer, transcribeDetailed, whisperReady } from "./transcribe";
import { getKnownUsersFor } from "./users";
import { AGENT_TURNS_FILE, AgentTurns, BotEventSeen } from "./bot-allow";
import { passesSenderPolicy, resolveInbound, type InboundResult } from "./inbound-gate";
import { mentionsAgent } from "./bot-allow";
import { ThreadDispatcher, agentInvolved, queueKey, withThreadNote } from "./thread-routing";
import {
	SLACK_HEARTBEAT_DIR,
	SLACK_HEARTBEAT_INTERVAL_MS,
	clearSlackHeartbeat,
	ensureSlackHeartbeat,
	pruneSlackHeartbeats,
	writeSlackHeartbeat,
} from "./slack-heartbeat";

// Load env from repo root. .env is the authoritative source for
// CLAUDE_CODE_OAUTH_TOKEN, TZ, etc. — override any stale values that may
// have leaked from the shell (e.g., an old export in ~/.zshrc).
dotenv.config({
	path: path.join(__dirname, "..", "..", ".env"),
	override: true,
});

// Initialize thread store
loadStore();

// ─── Per-thread message queue ──────────────────────────────
// Prevents race conditions when multiple messages arrive for the same thread
// while the agent is still processing.

interface QueuedMessage {
	agent: AgentConfig;
	channel: string;
	threadTs: string;
	message: string;
	isThreadReply: boolean;
	messageTs: string;
	userId: string;
	senderLine: string;
	/** Woken by another agent's message in a thread it takes part in: no "is thinking" shimmer, since it may stay silent. */
	quiet?: boolean;
	/** The messages batched into this run (set when the run starts). */
	parts?: QueuedMessage[];
}

const DEBOUNCE_MS = 20_000; // Wait 20s for additional messages before processing
// Delay before clearing the "is thinking…" status so Slack has time to fan out
// the agent's reply to the user's client. Without this, the clear event can race
// ahead of the reply event and the user sees the shimmer disappear before the
// answer lands.
const STATUS_DELETE_DELAY_MS = 1500;
// Slack clears the status two minutes after it was last set AND every time the
// bot posts a message, and agents post while they work. So re-set it often
// (Slack allows 600 of these calls a minute per app). See working-sign.ts.
// Slack drops the status whenever the agent posts a message, so the gap until the next
// re-set is what a person sees as "the sign vanished" (measured 2026-11-17: gone right
// after a progress message, back within one heartbeat). 5 seconds keeps that gap short.
const STATUS_HEARTBEAT_MS = 5_000;

// Inboxes of the runs working right now, by agent+thread (midrun-inbox.ts).
const midRunInboxes = new Map<string, MidRunInbox<QueuedMessage>>();

// One Bolt App per agent (keyed by agent name)
const apps = new Map<string, App>();

// Agent forms (agent-forms.ts): a button that opens a modal with many questions, answered in one submit.
// On disk, so a listener restart still knows which forms were answered.
const formStore = new FormStore(defaultFormStateFile());
const formDrafts = new FormDrafts();
function formDeps(agent: AgentConfig, app: App): FormDeps {
	return {
		agent,
		token: agent.slackBotToken,
		client: app.client as any,
		store: formStore,
		drafts: formDrafts,
		canAnswer: (userId) => formAnswerers(agent, getKnownUsersFor(agent)).includes(userId),
		sender: async (userId) => {
			const s = await getSenderInfo(app, userId, agent);
			return { ok: passesSenderPolicy(agent, s), line: formatSenderLine(s) };
		},
		deliver: (m) => enqueueOrProcess({
			agent, channel: m.channel, threadTs: m.threadTs, message: m.message,
			isThreadReply: true, messageTs: m.threadTs, userId: m.userId, senderLine: m.senderLine,
		}),
	};
}

function threadKey(channel: string, threadTs: string): string {
	return `${channel}:${threadTs}`;
}

// One waiting line per agent per thread (thread-routing.ts). A shared line per
// thread ran a reply meant for two agents only once, as the first of them.
const dispatcher = new ThreadDispatcher<QueuedMessage>({
	debounceMs: DEBOUNCE_MS,
	log: (line) => console.log(line),
	onError: (agentName, err) => console.error(`[${agentName}] Queue drain error:`, err),
	// The agent is working in this thread: hand the message to that run, which
	// gets it between tool calls. False (no inbox, or the run just ended) leaves
	// it in line for the next run, as before.
	offerToRun: (msg, key) => {
		const inbox = midRunInboxes.get(key);
		return !!inbox && inbox.offer(msg, buildMidRunPrompt({
			channel: msg.channel, threadTs: msg.threadTs, message: `${msg.senderLine}\n${msg.message}`,
		}));
	},
	process: async (_agentName, messages) => {
		const firstMsg = messages[0];
		// Preserve each message's sender line so the agent can tell who said what
		const combinedText = messages.length === 1
			? `${messages[0].senderLine}\n${messages[0].message}`
			: messages.map((m) => `${m.senderLine}\n${m.message}`).join("\n\n---\n\n");
		await processMessage({
			...firstMsg,
			message: combinedText,
			senderLine: messages[messages.length - 1].senderLine, // latest sender
			messageTs: messages[messages.length - 1].messageTs,
			userId: messages[messages.length - 1].userId,
			isThreadReply: firstMsg.isThreadReply || messages.length > 1,
			quiet: messages.every((m) => m.quiet),
			parts: messages,
		});
	},
});

function enqueueOrProcess(msg: QueuedMessage): void {
	// Show the sign now, before the debounce wait or the line behind a working run.
	sign.received(msg);
	dispatcher.enqueue(msg);
}

// Does this agent take part in the thread: it posted there or was mentioned
// there (or holds the thread's stored session)? Then it hears every new
// message in the thread and decides for itself whether to answer.
async function threadInvolves(agent: AgentConfig, app: App, channel: string, threadTs: string): Promise<boolean> {
	if (getThread(agent.name, channel, threadTs)) return true;
	try {
		let cursor: string | undefined;
		for (let page = 0; page < 5; page++) {
			const res: any = await app.client.conversations.replies({ token: agent.slackBotToken, channel, ts: threadTs, limit: 200, inclusive: true, cursor });
			if (agentInvolved((res.messages || []) as any[], agent)) return true;
			cursor = res.response_metadata?.next_cursor;
			if (!res.has_more || !cursor) return false;
		}
		return false;
	} catch (err) {
		// Cannot read the thread: do not wake on a guess, but leave a trace.
		console.warn(`[${agent.name}] thread lookup failed for ${channel}:${threadTs}: ${err instanceof Error ? err.message : err}`);
		return false;
	}
}

// ─── Bot allow list ────────────────────────────────────────
// Bot messages wake an agent only from bots in its accept_bots list, only when
// they mention it or sit in one of its handoff_channels, never its own, and at
// most agent_turn_cap of them per thread until a human posts there. The turn
// count is shared by every agent in this listener. See bot-allow.ts.
const agentTurns = new AgentTurns({ file: AGENT_TURNS_FILE });
const botEventsSeen = new BotEventSeen();

// Who sent this event and may it wake the agent (inbound-gate.ts). Bots only
// through the allow list; humans through the sender policy, which refuses
// role "bot" for every agent.
function gateInbound(agent: AgentConfig, app: App, source: "mention" | "message", event: any): Promise<InboundResult> {
	return resolveInbound({
		agent, source, event, turns: agentTurns, seen: botEventsSeen,
		lookupIsBot: (userId) => slackUserIsBot(app, userId),
		lookupSender: (userId) => getSenderInfo(app, userId, agent),
		onHumanInThread: (channel, threadTs) => agentTurns.humanSpoke(threadKey(channel, threadTs)),
		lookupInvolved: (channel, threadTs) => threadInvolves(agent, app, channel, threadTs),
	});
}

// ─── Work hours ────────────────────────────────────────────
//
// work_hours is intentionally NOT enforced on inbound messages. Its purpose is
// to stop an agent from *proactively* bothering the user outside hours — and
// that's already governed by each routine's own cron in schedules.json (some
// agents legitimately schedule routines outside their nominal work hours, e.g.
// a Friday digest on Sun–Thu work-days). Anyone can reach an agent 24/7; the
// agent answers whenever it's spoken to. The `work_hours` config block is kept
// for backwards-compat but no longer gates inbound dispatch.

// ─── Per-agent event wiring ────────────────────────────────
// Each agent gets its own Bolt App. Events from that app's Slack workspace
// are scoped to that agent automatically — no cross-agent routing needed.

function wireAgentApp(agent: AgentConfig, app: App): void {
	// @mention handler
	app.event("app_mention", async ({ event }: any) => {
		const channel = event.channel;
		const threadTs = event.thread_ts || event.ts;
		const isThreadReply = !!event.thread_ts;

		const baseText = (event.text || "").replace(/<@[A-Z0-9]+(\|[^>]*)?>/g, "").trim();
		const hasFiles = !!(event.files && event.files.length > 0);
		// A voice-only @mention has no text after stripping the mention.
		// Drop messages that have neither text nor any attached file.
		if (!baseText && !hasFiles) return;

		// Bots (other agents) only through the allow list; never labelled human.
		const gate = await gateInbound(agent, app, "mention", event);
		if (gate.kind === "drop") return;
		const senderName = gate.kind === "bot" ? gate.decision.sender.name : gate.sender.name;
		const senderRole = gate.kind === "bot" ? gate.decision.sender.role : gate.sender.role;
		const senderLine = gate.kind === "bot" ? gate.decision.senderLine : formatSenderLine(gate.sender);

		// Post early ack BEFORE transcription so the user sees feedback within
		// the same ~200ms window non-audio messages get.
		if (hasFiles && hasAudioAttachment(event.files)) {
			sign.received({ agent, channel, threadTs, messageTs: "" }); // the status at once, before transcription
		}

		const messageText = hasFiles
			? await expandFileAttachments(event.files, agent, baseText)
			: baseText;
		if (!messageText) return;

		console.log(`[@mention] Agent: ${agent.name}, From: ${senderName} (${senderRole}), Channel: ${channel}, Thread: ${threadTs}`);
		enqueueOrProcess({
			agent, channel, threadTs, message: messageText,
			isThreadReply, messageTs: event.ts, userId: event.user, senderLine,
		});
	});

	// Message handler (DMs + channel thread replies)
	app.event("message", async ({ event }: any) => {
		// Subtypes, bots and the sender policy are decided in inbound-gate.ts:
		// plain messages and file shares (`subtype: "file_share"`) only; bot
		// posts (often `subtype: "bot_message"`) only for allowed bots; edits
		// and other subtypes never wake the agent.
		const gate = await gateInbound(agent, app, "message", event);
		if (gate.kind === "drop") return;

		const channel = event.channel;

		// ── Bot (another agent): allow list only ──
		// A bot that mentions the agent in a channel is handled by the
		// app_mention handler; here: hand-off channels, and DMs that mention it.
		if (gate.kind === "bot") {
			const bot = gate.decision;
			let botText = event.text || "";
			if (event.files && event.files.length > 0) botText = await expandFileAttachments(event.files, agent, botText);
			if (!botText) return;
			const threadTs = event.thread_ts || event.ts;
			console.log(`[bot:${bot.via}] Agent: ${agent.name}, From: ${bot.sender.name} (agent), Channel: ${channel}, Thread: ${threadTs}`);
			enqueueOrProcess({
				agent, channel, threadTs, message: bot.via === "thread" ? withThreadNote(botText) : botText, quiet: bot.via === "thread",
				isThreadReply: !!event.thread_ts, messageTs: event.ts, userId: bot.sender.userId, senderLine: bot.senderLine,
			});
			return;
		}
		const sender = gate.sender;

		let messageText = event.text || "";

		// Handle file attachments.
		//
		// SECURITY: filenames in Slack file uploads are user-controlled. Earlier
		// versions of this code interpolated `f.name` raw into both the agent's
		// prompt and into a curl shell command the agent then executed. That
		// allowed (a) shell injection via crafted filenames and (b) prompt
		// injection via filename text. We now:
		//   - reject any file whose `url_private` doesn't come from
		//     files.slack.com (defends against spoofed events)
		//   - sanitize the local filename used in the shell command to a safe
		//     allowlist (alphanumerics, dot, underscore, hyphen)
		//   - JSON-stringify the original filename when it appears in the
		//     prompt body, so prompt-injection-shaped filenames render as
		//     escaped string literals rather than freestanding text
		if (event.files && event.files.length > 0) {
			// Post the early ack now (before transcription) for DMs so the user
			// sees the same ~200ms acknowledgement non-audio messages get.
			// Channel-thread replies skip this because the parent-message check
			// downstream may still drop the message — we don't want to leak a
			// dangling status. The sender already passed the gate above, so
			// we don't ack messages we'll later silently drop.
			if (event.channel_type === "im" && hasAudioAttachment(event.files)) {
				sign.received({ agent, channel, threadTs: event.thread_ts || event.ts, messageTs: "" }); // status only, as above
			}

			messageText = await expandFileAttachments(event.files, agent, messageText);
		}

		if (!messageText) return;

		const senderLine = formatSenderLine(sender);

		// ── DM ──
		if (event.channel_type === "im") {
			const threadTs = event.thread_ts || event.ts;
			console.log(`[DM] Agent: ${agent.name}, From: ${sender.name} (${sender.role}), Thread: ${threadTs}`);
			enqueueOrProcess({
				agent, channel, threadTs, message: messageText,
				isThreadReply: !!event.thread_ts, messageTs: event.ts, userId: event.user, senderLine,
			});
			return;
		}

		// ── Channel thread reply (without @mention of this agent) ──
		// Nitay 2026-11-09: every agent that takes part in the thread hears it
		// and decides whether it is meant for it. A message that mentions this
		// agent is the app_mention handler's job (avoid a second copy).
		if (event.thread_ts && (event.channel_type === "channel" || event.channel_type === "group")) {
			const withoutMentions = (event.text || "").replace(/<@[A-Z0-9]+(\|[^>]*)?>/g, "").trim();
			const mentionHandled = Boolean(withoutMentions) || Boolean(event.files && event.files.length > 0);
			const mentioned = mentionsAgent(event.text, agent.slackBotId);
			if (mentioned && mentionHandled) return;
			if (!(await threadInvolves(agent, app, channel, event.thread_ts))) return;
			console.log(`[thread-reply] Agent: ${agent.name}, From: ${sender.name}, Channel: ${channel}, Thread: ${event.thread_ts} (involved)`);
			enqueueOrProcess({
				agent, channel, threadTs: event.thread_ts,
				// A person's reply shows "is thinking…" also without a mention (Nitay 2026-11-17: "I answer
				// in the thread and see no sign that she is working"). Only a wake by another agent stays quiet.
				message: mentioned ? messageText : withThreadNote(messageText),
				isThreadReply: true, messageTs: event.ts, userId: event.user, senderLine,
			});
		}
	});

	// Interactive message handler (buttons, selects, radios, overflow, checkboxes)
	app.action(/.*/, async ({ action, body, ack }: any) => {
		await ack();

		// Agent forms: the button opens the modal, a choice inside it redraws it (agent-forms.ts).
		if (isFormInteraction(action, body)) {
			await handleFormInteraction(formDeps(agent, app), body, action);
			return;
		}

		const channel = body.channel?.id;
		const threadTs = body.message?.thread_ts || body.message?.ts;
		const messageTs = body.message?.ts;
		const userId = body.user?.id;
		const botId = body.message?.bot_id;

		if (!channel || !threadTs) return;

		// Only handle if this agent posted the message
		if (botId && botId !== agent.slackBotMsgId) return;

		const sender = await getSenderInfo(app, userId, agent);
		if (!passesSenderPolicy(agent, sender)) return;
		const senderLine = formatSenderLine(sender);

		// Pull the human-readable label of what was clicked
		let label = "";
		if (action.type === "button") {
			label = action.text?.text || action.value || action.action_id;
		} else if (action.type === "static_select" || action.type === "external_select" || action.type === "radio_buttons" || action.type === "overflow") {
			label = action.selected_option?.text?.text || action.selected_option?.value || "";
		} else if (action.type === "checkboxes") {
			label = (action.selected_options || []).map((o: any) => o.text?.text || o.value).join(", ");
		} else {
			label = String(action.value || action.action_id || action.type);
		}

		// Immediate visual feedback: rewrite the message to retire ONLY the
		// actions block that was clicked, replacing it in-place with a
		// confirmation context line. Fixes the "no feedback, I clicked it three
		// times" problem — Slack's default click animation is a tiny spinner that
		// doesn't disable the buttons — without wiping sibling actions blocks
		// (e.g. a message carrying two independent proposals: acting on one must
		// leave the other's buttons live).
		try {
			const originalBlocks = body.message?.blocks || [];
			const tz = process.env.TZ || "UTC";
			const time = new Date().toLocaleTimeString("en-GB", {
				hour: "2-digit", minute: "2-digit", timeZone: tz,
			});
			const ackBlock = {
				type: "context",
				elements: [{
					type: "mrkdwn",
					text: `✓ <@${userId}> · *${label}* · ${time} ${tz} · ${agent.name} processing…`,
				}],
			};
			// Slack tells us which block the clicked element lives in. Retire just
			// that one. If block_id is somehow absent, fall back to the old
			// behaviour (strip all actions blocks) so a click never goes silent.
			const clickedBlockId = action.block_id;
			let newBlocks: any[];
			if (clickedBlockId && originalBlocks.some((b: any) => b.type === "actions" && b.block_id === clickedBlockId)) {
				newBlocks = originalBlocks.map((b: any) =>
					(b.type === "actions" && b.block_id === clickedBlockId) ? ackBlock : b,
				);
			} else {
				newBlocks = originalBlocks.filter((b: any) => b.type !== "actions");
				newBlocks.push(ackBlock);
			}
			await app.client.chat.update({
				token: agent.slackBotToken,
				channel,
				ts: messageTs,
				text: body.message?.text || "Acknowledged",
				blocks: newBlocks,
			});
		} catch (_e) {
			// Non-fatal — the agent will still process the click. Logged below.
		}

		// Build the message the agent sees (preserves existing format)
		const verb = (action.type === "button") ? "clicked button"
			: (action.type === "checkboxes") ? "selected"
			: (action.type === "static_select" || action.type === "external_select") ? "selected option"
			: "chose";
		let actionText = `User ${verb}: "${label}"`;
		if (action.action_id) actionText += ` (action: ${action.action_id})`;

		console.log(`[interaction] Agent: ${agent.name}, From: ${sender.name}, Channel: ${channel}, Thread: ${threadTs}, Action: ${actionText}`);

		enqueueOrProcess({
			agent, channel, threadTs, message: actionText,
			isThreadReply: true, messageTs: messageTs || "",
			userId: userId || "", senderLine,
		});
	});

	// Agent forms: the submit hands every answer to the agent at once, at most once per form.
	app.view(FORM_CALLBACK, async ({ ack, body }: any) => {
		await handleFormSubmit(formDeps(agent, app), body, ack);
	});
}

// ─── File / audio attachment helpers ───────────────────────

function hasAudioAttachment(files: any[] | undefined): boolean {
	if (!files) return false;
	return files.some((f) =>
		isAudioMime(String(f?.mimetype || "")) &&
		/^https:\/\/files\.slack\.com\//.test(String(f?.url_private || "")),
	);
}

// Expand Slack file attachments into agent-readable text. Audio files are
// transcribed locally via whisper.cpp and the transcript is spliced inline.
// Non-audio files keep the standard "[File: …] Download: curl …" stub the
// agent runs to fetch them inside its container.
async function expandFileAttachments(
	files: any[],
	agent: AgentConfig,
	baseText: string,
): Promise<string> {
	const audioTranscripts: string[] = [];
	const fileDescriptions: string[] = [];

	for (const f of files as any[]) {
		const url = String(f.url_private || "");
		if (!/^https:\/\/files\.slack\.com\//.test(url)) continue;
		const rawName = String(f.name || "file");
		const safeMime = String(f.mimetype || "unknown")
			.replace(/[^A-Za-z0-9._/+-]/g, "_");

		if (isAudioMime(safeMime)) {
			const text = await transcribeAudio(url, agent.slackBotToken);
			if (text) {
				audioTranscripts.push(
					`[Voice message, transcribed locally — original: ${JSON.stringify(rawName)} (${safeMime})]\n${text}`,
				);
				continue;
			}
			// Transcription failed (ffmpeg missing, build failed, etc.) —
			// fall through to the standard download stub so the agent at
			// least knows audio was attached.
		}

		const id = String(f.id || "").replace(/[^A-Za-z0-9_-]/g, "");
		const safeName = (rawName
			.replace(/[^A-Za-z0-9._-]/g, "_")
			.replace(/^\.+/, "")
			.slice(0, 80)) || "file";
		const sizeKB = f.size ? Math.round(f.size / 1024) + "KB" : "unknown size";
		const localPath = `/workspace/uploads/${id || "file"}_${safeName}`;
		fileDescriptions.push(
			`[File: name=${JSON.stringify(rawName)} (mime: ${safeMime}, size: ${sizeKB})]\n` +
			`Saved-as: ${localPath}\n` +
			`Download: mkdir -p /workspace/uploads && curl -fsSL -H "Authorization: Bearer $SLACK_BOT_TOKEN" "${url}" -o "${localPath}"`,
		);
	}

	let result = baseText;
	if (audioTranscripts.length > 0) {
		result = (result ? result + "\n\n" : "") + audioTranscripts.join("\n\n");
	}
	if (fileDescriptions.length > 0) {
		result = (result ? result + "\n\n" : "") + "Attached files:\n" + fileDescriptions.join("\n\n");
	}
	return result;
}

// ─── Working sign (scoped to agent) ────────────────────────
// Slack's "is thinking…" status on the thread, the only sign (Nitay 2026-11-23). See working-sign.ts.
const sign = new WorkingSign({
	status: async (agentName, channel, threadTs, text) => {
		const app = apps.get(agentName);
		const agent = agents.find((a) => a.name === agentName);
		if (!app || !agent) return;
		await app.client.assistant.threads.setStatus({ token: agent.slackBotToken, channel_id: channel, thread_ts: threadTs, status: text });
	},
}, { heartbeatMs: STATUS_HEARTBEAT_MS, clearDelayMs: STATUS_DELETE_DELAY_MS, log: (line) => console.log(line) });

// Post a fallback reply when an agent run errored before posting anything of
// its own (container crash, API rejection, etc.). Without this the user sees
// the status spinner vanish and gets no answer at all.
async function postRunFailure(
	agent: AgentConfig,
	channel: string,
	threadTs: string,
	rawError: string,
): Promise<void> {
	const app = apps.get(agent.name);
	if (!app) return;
	// Scheduled runs have no real thread to reply in; the watcher's
	// consecutive-failure alert covers them instead.
	if (!isSlackThreadTs(threadTs)) return;
	const err = String(rawError || "");
	let text = "⚠️ Sorry — I hit an error processing that and couldn't finish a reply. Mind trying again?";
	// Give a useful, specific hint for the most common cause we've seen.
	if (/could not process image|invalid_request_error.*image|image.*invalid/i.test(err)) {
		text = "⚠️ I couldn't read that image — it may be an unsupported shape, format, or size for me to view. A standard screenshot or photo (not an extreme thin/wide crop) usually works. Want to describe what's in it, or resend a different version?";
	}
	try {
		await app.client.chat.postMessage({
			token: agent.slackBotToken,
			channel,
			thread_ts: threadTs,
			text,
		});
		console.log(`[${agent.name}] Posted run-failure fallback to thread ${threadTs}`);
	} catch (e) {
		console.error(`[${agent.name}] Failed to post run-failure fallback:`, e);
	}
}

// ─── Fetch thread history from Slack ───────────────────────
async function getThreadContext(agent: AgentConfig, channel: string, threadTs: string): Promise<string> {
	const app = apps.get(agent.name);
	if (!app) return "";
	try {
		const result = await app.client.conversations.replies({
			token: agent.slackBotToken,
			channel,
			ts: threadTs,
			limit: 30,
		});

		if (!result.messages || result.messages.length <= 1) return "";

		const lines: string[] = [];
		for (const msg of result.messages) {
			const who = msg.bot_id === agent.slackBotMsgId ? "(You)" : msg.bot_id ? "(Other agent)" : "(User)";
			const text = (msg.text || "").replace(/<@[A-Z0-9]+>/g, "").trim();
			if (text) lines.push(`${who}: ${text}`);
		}

		if (lines.length === 0) return "";
		return `\n\nThread history (for context — your previous messages are marked "(You)"):\n${lines.join("\n")}\n\n`;
	} catch (_e) {
		return "";
	}
}

// ─── Core message processor ────────────────────────────────
async function processMessage(msg: QueuedMessage): Promise<void> {
	const { agent, channel, threadTs, message, isThreadReply } = msg;
	const key = queueKey(agent.name, channel, threadTs);

	// Messages that arrive for this thread while the run works go into its inbox
	// and reach the session between tool calls (midrun-inbox.ts). A scheduled run
	// has no thread a person can reply in, so it gets none. If the folder cannot
	// be made the run goes the old way: no inbox, later messages wait in line.
	const inbox = agent.midrunMessages !== false && isSlackThreadTs(threadTs)
		? openMidRunInbox<QueuedMessage>(MIDRUN_ROOT, agent.name, (line) => console.warn(line))
		: undefined;
	if (inbox) midRunInboxes.set(key, inbox);

	// The sign stays up for the whole run and comes down on every way out
	// (working-sign.ts). A run woken only by another agent shows no sign: it may end silent.
	await sign.during(msg.parts || [msg], async () => {
		try {
			if (isThreadReply) {
				const existing = getThread(agent.name, channel, threadTs);
				if (existing) {
					console.log(`[${agent.name}] Resuming session for thread ${threadTs}`);
					const agentMessage = buildSlackPrompt({ channel, threadTs, message, resumed: true });
					const r = await resumeAgent(agent, existing.sessionId, agentMessage, "slack", inbox?.dir);
					if (r.isError) await postRunFailure(agent, channel, threadTs, r.result);
					return;
				}
			}

			let threadContext = "";
			if (isThreadReply) {
				threadContext = await getThreadContext(agent, channel, threadTs);
				if (threadContext) {
					console.log(`[${agent.name}] Loaded thread history for context`);
				}
			}

			const agentMessage = buildSlackPrompt({ channel, threadTs, message, threadContext });
			const { sessionId, isError, result } = await runAgent(agent, agentMessage, "slack", inbox?.dir);

			// The agent posts its own reply during the run. If the run errored, it
			// crashed before posting anything — surface a fallback so the user is
			// never left with a vanished spinner and silence.
			if (isError) {
				await postRunFailure(agent, channel, threadTs, result);
			}

			setThread(channel, threadTs, sessionId, agent.name);
			console.log(`[${agent.name}] New session stored for thread ${threadTs}`);
		} finally {
			if (inbox) {
				midRunInboxes.delete(key);
				// What the run was handed but did not get runs next, ahead of later messages.
				const left = inbox.finish();
				if (left.length) console.log(`[${agent.name}] ${left.length} mid-run message(s) not taken by the run, queued for the next run`);
				dispatcher.requeue(key, left);
			}
		}
	});
}

// ─── Conversation runs ─────────────────────────────────────
// One open run per conversation, fed by POST /studio/converse (conversation-runs.ts).
// Its own line, separate from the Slack one: an open conversation run never holds
// up the agent's Slack, schedule or wake work. Its inboxes live under MIDRUN_ROOT,
// which is cleared at start. Only these runs may ask for the open-run wait.
const conversationRuns = listenerConversationRuns();

// ─── Schedule fire handler ─────────────────────────────────
function onScheduleFire(agent: AgentConfig, entry: ScheduleEntry): void {
	const channel = agent.slackChannel;
	if (!channel) {
		console.error(`[scheduler] ${agent.name}: no slack_channel configured — cannot fire ${entry.id}`);
		return;
	}

	// Queue key only; buildSlackPrompt keeps it away from the agent.
	const threadTs = scheduledThreadKey(entry.id);

	enqueueOrProcess({
		agent,
		channel,
		threadTs,
		message: entry.message,
		isThreadReply: false,
		messageTs: threadTs,
		userId: "",
		senderLine: `From: scheduler | role: system | schedule_id: ${entry.id}`,
	});
}

// ─── Wake inbox ────────────────────────────────────────────
// Host jobs with no model (order and mail watchers) wake an agent at once by dropping a file in
// <agent dir>/data/wake/ (wake-inbox.ts). Each file is one run, queued like a schedule fire.
function startWakeInboxes(): void {
	for (const agent of agents) {
		if (!agent.wakeInbox) continue;
		const inbox = new WakeInbox({
			agentName: agent.name,
			dir: path.join(agent.dir, "data", "wake"),
			onWake: (e) => onScheduleFire(agent, { id: `wake-${e.id}`, cron: "", message: e.message, enabled: true } as ScheduleEntry),
		});
		inbox.start();
		console.log(`   Wake inbox: ${agent.name} (data/wake, every 10s)`);
	}
}

// ─── WhatsApp wake-up ──────────────────────────────────────
// Agents with a "whatsapp" block in config.json (and whatsapp_token in
// credentials.json) are woken by new messages in the chats they watch. Each
// batch is a fresh run; the agent decides whether the message is for it and
// replies in WhatsApp itself (framework/skills/whatsapp).
function startWhatsAppTriggers(): void {
	for (const agent of agents) {
		const cfg = agent.whatsapp;
		if (!cfg || (!cfg.watchChats.length && !cfg.conversationDays)) continue;
		if (!agent.whatsappToken) {
			console.log(`[${agent.name}] whatsapp: configured but credentials.json has no whatsapp_token; wake-up off`);
			continue;
		}
		const trigger = new WhatsAppTrigger({
			agentName: agent.name,
			cfg,
			token: agent.whatsappToken,
			cursorFile: WHATSAPP_CURSORS_FILE,
			knownUsers: () => getKnownUsersFor(agent),
			allowSender: (s) => s.known || agent.boundaries === "read-only" || agent.allowUnverifiedSenders,
			// Voice notes become text on this machine before the agent wakes (Nitay 2026-11-09).
			transcribe: whisperReady()
				? async (m) => transcribeBuffer(await fetchMedia(mediaUrl(cfg, m), agent.whatsappToken || "", cfg.localAddress), { language: "he" })
				: undefined,
			// New messages in the chat reach the working run between its steps, as in Slack (Nitay 2026-11-30).
			openInbox: agent.midrunMessages !== false
				? () => openMidRunInbox<WakeItem[]>(MIDRUN_ROOT, agent.name, (line) => console.warn(line))
				: undefined,
			dispatch: async (prompt, chat, inboxDir, outside) => {
				console.log(`[${agent.name}] whatsapp wake for ${chat}`);
				const r = await runAgent(agent, prompt, outside ? "whatsapp-outside" : "whatsapp", inboxDir);
				if (r.isError) console.error(`[${agent.name}] whatsapp-woken run failed${r.limitHit ? " (usage limit)" : ""}`);
			},
		});
		trigger.start();
		if (!whisperReady()) console.warn(`   [${agent.name}] voice notes: whisper or its model is missing, WhatsApp voice notes arrive without text`);
		console.log(`   WhatsApp wake-up: ${agent.name} (${cfg.accountId}, ${cfg.watchChats.length} chat${cfg.watchChats.length > 1 ? "s" : ""}, ${cfg.conversationDays ? ` + conversations it started ${cfg.conversationDays < 0 ? "(all time)" : `in the last ${cfg.conversationDays} days`}` : ""}${cfg.presence ? ", read+typing" : ""}, every ${cfg.pollSeconds}s)`);
	}
}

// ─── Slack socket heartbeat ────────────────────────────────
// Refresh data/slack-heartbeats/<agent>.json while the agent's Socket Mode
// connection is open. The watcher alerts when it goes stale (see
// slack-heartbeat.ts), which is the only signal that an agent has silently
// stopped hearing Slack.
function startSlackHeartbeat(agentName: string, receiver: SocketModeReceiver): void {
	const beat = () => {
		if (receiver.client.websocket?.isActive()) writeSlackHeartbeat(SLACK_HEARTBEAT_DIR, agentName);
	};
	receiver.client.on("connected", beat);
	setInterval(beat, SLACK_HEARTBEAT_INTERVAL_MS);
}

// ─── Start ─────────────────────────────────────────────────
(async () => {
	const started: string[] = [];
	const skipped: string[] = [];

	pruneSlackHeartbeats(SLACK_HEARTBEAT_DIR, agents.map((a) => a.name));
	// Inbox folders left by runs that a listener restart cut short. First note which WhatsApp messages they got.
	settleHanded(WHATSAPP_PENDING_FILE);
	try {
		rmSync(MIDRUN_ROOT, { recursive: true, force: true });
	} catch (err) {
		console.warn(`[midrun] could not clear ${MIDRUN_ROOT}: ${err instanceof Error ? err.message : err}`);
	}

	for (const agent of agents) {
		if (!agent.slackBotToken || !agent.slackAppToken) {
			skipped.push(`${agent.name} (missing slack tokens)`);
			clearSlackHeartbeat(SLACK_HEARTBEAT_DIR, agent.name);
			continue;
		}
		// Explicit receiver (same settings Bolt builds for socketMode: true) so
		// the heartbeat can see the connection state.
		const receiver = new SocketModeReceiver({ appToken: agent.slackAppToken, logLevel: LogLevel.INFO });
		const app = new App({
			token: agent.slackBotToken,
			receiver,
			socketMode: true,
		});
		wireAgentApp(agent, app);
		apps.set(agent.name, app);
		ensureSlackHeartbeat(SLACK_HEARTBEAT_DIR, agent.name);
		startSlackHeartbeat(agent.name, receiver);
		try {
			await app.start();
			started.push(`${agent.name} (bot: ${agent.slackBotId || "NOT SET"}, channel: ${agent.slackChannel || "NOT SET"})`);
		} catch (err) {
			skipped.push(`${agent.name} (start failed: ${err instanceof Error ? err.message : err})`);
		}
	}

	console.log("⚡ ginnie-agents listener running (Socket Mode, multi-app)");
	console.log(`   Started: ${started.length ? started.join(", ") : "none"}`);
	if (skipped.length) console.log(`   Skipped: ${skipped.join(", ")}`);

	// Load and watch each agent's schedules
	for (const agent of agents) {
		loadAgentSchedules(agent, onScheduleFire);
		watchAgentSchedules(agent, onScheduleFire);
	}

	startWhatsAppTriggers();
	startWakeInboxes();

	// Form answers saved but not applied by the agent yet (a restart cut the run short): hand them over again.
	for (const agent of agents) {
		const app = apps.get(agent.name);
		if (app) void replayPendingAnswers(formDeps(agent, app)).catch((e) => console.error(`[${agent.name}] form answers replay failed:`, e));
	}

	// Periodically retire stale, never-clicked buttons from agent messages.
	if (started.length) startButtonSweep(apps, agents);

	// Keep the event loop alive even with zero agents. Without this, a fresh
	// install (no agents, no Bolt apps, no schedules) would let the loop drain
	// and Node would exit — PM2 sees that as a crash and restart-loops. The
	// heartbeat is a no-op; running Bolt apps and schedules already keep the
	// loop alive on their own, so this only matters in the empty-state case.
	if (started.length === 0 && skipped.length === 0) {
		console.log(
			"   No agents configured yet. Listener idle — create your first agent" +
			" with the create-agent skill, then `pm2 restart ginnie-agents-listener`.",
		);
	}
	// Ginnie Studio bridge — loopback only, disabled until a key is installed.
	const studioBridgePort = Number(process.env.STUDIO_BRIDGE_PORT || DEFAULT_STUDIO_BRIDGE_PORT);
	try {
		startStudioBridge({
			port: studioBridgePort,
			converse: (agent, conversation, message, profile) => conversationRuns.deliver(agent, conversation, message, profile),
			// Voice notes from chat hosts (Sally's and Shai's): language detected, same queue as WhatsApp's.
			transcribe: (audio) => transcribeDetailed(audio, { language: "auto" }),
		});
		console.log(`   Studio bridge listening on 127.0.0.1:${studioBridgePort}`);
	} catch (err) {
		console.error("[studio-bridge] failed to start:", err instanceof Error ? err.message : err);
	}

	// In-machine address for Studio's tools (docker host only), off unless STUDIO_MCP_PROXY_PORT is set.
	const studioMcp = readStudioMcpProxyConfig(process.env, (line) => console.warn(`[studio-mcp-proxy] ${line}`));
	if (studioMcp) startStudioMcpProxy(studioMcp).once("listening", () => console.log(`   Studio tools for agents on port ${studioMcp.port} (docker host only)`));

	setInterval(() => { /* keep-alive */ }, 60_000);
})();
