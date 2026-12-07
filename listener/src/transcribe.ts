/**
 * Voice-message transcription via whisper.cpp.
 *
 * Wired into the message handler in index.ts. When Slack delivers an audio
 * file (voice memo or attached audio clip), the transcript replaces the
 * usual "here's a download command" stub so the agent receives plain text
 * instead of a file pointer it cannot open.
 *
 * Whisper.cpp + the model are installed *eagerly* by `scripts/install-whisper.sh`
 * (run from the setup skill, on user opt-in). This module is purely a runtime
 * shim — if the binary or model is missing it logs once and returns null,
 * letting audio fall back to the standard download-stub behavior.
 *
 * Cost / privacy: zero network calls per transcription, fully local CPU.
 */

import { spawn } from "child_process";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";

const WHISPER_DIR = path.join(__dirname, "..", ".whisper");
const WHISPER_REPO = path.join(WHISPER_DIR, "whisper.cpp");
const MODEL_DIR = path.join(WHISPER_REPO, "models");
// Nitay 2026-11-09: voice notes are mostly Hebrew. ivrit.ai's Hebrew
// large-v3-turbo (quantized q5_0, ~570 MB) when present, else the stock small model.
const MODEL_NAMES = ["ggml-ivrit-large-v3-turbo-q5_0.bin", "ggml-ivrit-large-v3-turbo.bin", "ggml-small.bin"];
// 2026-12-07: the Hebrew model writes any other language as Hebrew letters (French, English, Russian and
// Arabic all came out as nonsense). "auto" detects the language with a multilingual model first; only
// Hebrew goes to the Hebrew model. Optional: without one of these, "auto" behaves as before.
const MULTILINGUAL_NAMES = ["ggml-large-v3-turbo-q5_0.bin", "ggml-large-v3-turbo.bin", "ggml-small.bin"];

type Exists = (p: string) => boolean;

function firstExisting(dir: string, names: string[], exists: Exists): string | null {
	for (const n of names) {
		const p = path.join(dir, n);
		if (exists(p)) return p;
	}
	return null;
}

export function pickWhisperModel(dir: string, exists: Exists = fs.existsSync): string | null {
	return firstExisting(dir, MODEL_NAMES, exists);
}

/** A model that is not tuned to one language, or null. */
export function multilingualModel(dir: string, exists: Exists = fs.existsSync): string | null {
	return firstExisting(dir, MULTILINGUAL_NAMES, exists);
}

/** Hebrew: the Hebrew model. Anything else (or unknown): the multilingual one when there is one. */
export function modelForLanguage(lang: string | null, dir: string, exists: Exists = fs.existsSync): string | null {
	if (lang === "he") return pickWhisperModel(dir, exists);
	return multilingualModel(dir, exists) || pickWhisperModel(dir, exists);
}

export function parseDetectedLanguage(output: string): string | null {
	const m = /auto-detected language:\s*([a-z]{2,3})\b/.exec(output);
	return m ? m[1] : null;
}

/**
 * whisper.cpp always encodes a 30 s window. A short clip only needs its own
 * length: on the VM a 3 s voice note took 101 s with the full window and 13 s
 * with this. 0 = whisper's default (full window), used for 28 s and longer.
 */
export function audioContextFor(seconds: number): number {
	if (!Number.isFinite(seconds) || seconds <= 0 || seconds >= 28) return 0;
	const ctx = Math.ceil((seconds / 30) * 1500) + 128;
	return Math.min(1500, Math.ceil(ctx / 64) * 64);
}

const WHISPER_THREADS = String(Math.max(1, Math.min(16, os.cpus().length - 2)));
// One transcription at a time: each uses most of the CPU.
let whisperChain: Promise<unknown> = Promise.resolve();

// Modern whisper.cpp (CMake) puts the binary at build/bin/whisper-cli.
// Older Make builds produced ./main. We probe both.
const BIN_CANDIDATES = [
	path.join(WHISPER_REPO, "build", "bin", "whisper-cli"),
	path.join(WHISPER_REPO, "main"),
];

const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25MB — well above any Slack voice memo
const TRANSCRIBE_TIMEOUT_MS = 5 * 60_000; // 5min cap for very long audio
// ffmpeg / ffprobe: a corrupt file must never hold the one-at-a-time queue (review r1).
const TOOL_TIMEOUT_MS = 60_000;

let warnedMissing = false;

export function isAudioMime(mime: string): boolean {
	return /^audio\//i.test(mime);
}

export function whisperReady(): boolean {
	return Boolean(findBinary() && pickWhisperModel(MODEL_DIR));
}

/** Transcribe audio bytes (any format ffmpeg reads). null when whisper is missing or fails. */
export async function transcribeBuffer(audio: Buffer, opts: { language?: string } = {}): Promise<string | null> {
	return (await transcribeDetailed(audio, opts)).text;
}

/** Like transcribeBuffer, with the language used ("auto" = detected first; null when unknown). */
export async function transcribeDetailed(audio: Buffer, opts: { language?: string } = {}): Promise<{ text: string | null; language: string | null }> {
	const none = { text: null, language: null };
	const bin = findBinary();
	const asked = opts.language || "auto";
	if (!bin || !pickWhisperModel(MODEL_DIR)) {
		warnMissing();
		return none;
	}
	if (audio.length > MAX_AUDIO_BYTES) {
		console.error(`[transcribe] audio too large (${audio.length} bytes, cap ${MAX_AUDIO_BYTES})`);
		return none;
	}
	const id = crypto.randomBytes(8).toString("hex");
	const audioPath = path.join(os.tmpdir(), `ginnie-voice-${id}.audio`);
	const wavPath = path.join(os.tmpdir(), `ginnie-voice-${id}.wav`);
	const job = whisperChain.then(async () => {
		try {
			fs.writeFileSync(audioPath, audio);
			await convertToWav(audioPath, wavPath);
			const ctx = audioContextFor(await durationOf(wavPath));
			let lang: string | null = asked === "auto" ? null : asked;
			const detector = multilingualModel(MODEL_DIR);
			if (asked === "auto" && detector) lang = await detectLanguage(bin, detector, wavPath);
			const model = asked === "auto" && detector ? modelForLanguage(lang, MODEL_DIR) : pickWhisperModel(MODEL_DIR);
			const text = await runWhisper(bin, model as string, wavPath, ctx, lang || "auto");
			return { text: text.trim() || null, language: lang };
		} catch (e) {
			console.error("[transcribe] failed:", (e as Error).message);
			return none;
		} finally {
			try { fs.unlinkSync(audioPath); } catch {}
			try { fs.unlinkSync(wavPath); } catch {}
		}
	});
	whisperChain = job.catch(() => {});
	return job;
}

function warnMissing(): void {
	if (warnedMissing) return;
	warnedMissing = true;
	console.warn(
		"[transcribe] whisper.cpp or its model is not installed: audio passes through as a file " +
		"pointer. Run `scripts/install-whisper.sh`.",
	);
}

export async function transcribeAudio(
	url: string,
	slackToken: string,
): Promise<string | null> {
	const bin = findBinary();
	if (!bin || !pickWhisperModel(MODEL_DIR)) {
		warnMissing();
		return null;
	}

	try {
		const res = await fetch(url, { headers: { Authorization: `Bearer ${slackToken}` } });
		if (!res.ok) throw new Error(`Slack download HTTP ${res.status}`);
		return await transcribeBuffer(Buffer.from(await res.arrayBuffer()));
	} catch (e) {
		console.error("[transcribe] failed:", (e as Error).message);
		return null;
	}
}

function findBinary(): string | null {
	for (const p of BIN_CANDIDATES) if (fs.existsSync(p)) return p;
	return null;
}

async function convertToWav(src: string, dst: string): Promise<void> {
	// whisper.cpp requires 16kHz mono 16-bit PCM WAV.
	await run("ffmpeg", ["-y", "-i", src, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", dst], { timeoutMs: TOOL_TIMEOUT_MS });
}

async function durationOf(wavPath: string): Promise<number> {
	try {
		const out = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wavPath], { timeoutMs: TOOL_TIMEOUT_MS });
		return parseFloat(out.trim());
	} catch {
		return NaN; // unknown length: full window
	}
}

/**
 * The spoken language by the multilingual model, null when it cannot tell (then "auto" decodes).
 * Always the full 30 s window: with the short-clip audio context it called French and Hebrew English
 * (2026-12-07). No `-np`: whisper prints the detected language as one of those prints.
 */
async function detectLanguage(bin: string, model: string, wavPath: string): Promise<string | null> {
	const args = ["-m", model, "-f", wavPath, "-l", "auto", "-dl", "-t", WHISPER_THREADS];
	try {
		return parseDetectedLanguage(await run(bin, args, { timeoutMs: TOOL_TIMEOUT_MS, both: true }));
	} catch (e) {
		console.error("[transcribe] language detection failed:", (e as Error).message);
		return null;
	}
}

async function runWhisper(bin: string, model: string, wavPath: string, audioCtx: number, lang: string): Promise<string> {
	// `-otxt` writes <wav>.txt next to the input; `-nt` suppresses timestamps.
	// Language: "he" for WhatsApp (office chats are Hebrew), "auto" elsewhere.
	const args = ["-m", model, "-f", wavPath, "-otxt", "-nt", "-np", "-l", lang, "-t", WHISPER_THREADS];
	if (audioCtx > 0) args.push("-ac", String(audioCtx));
	const out = await run(bin, args, { timeoutMs: TRANSCRIBE_TIMEOUT_MS });

	const txtPath = wavPath + ".txt";
	if (fs.existsSync(txtPath)) {
		const text = fs.readFileSync(txtPath, "utf8");
		try { fs.unlinkSync(txtPath); } catch {}
		return text;
	}
	// Older whisper.cpp prints to stdout when -otxt isn't honored.
	return out;
}

interface RunOpts { cwd?: string; timeoutMs?: number; /** resolve with stdout + stderr */ both?: boolean; }

function run(cmd: string, args: string[], opts: RunOpts = {}): Promise<string> {
	return new Promise((resolve, reject) => {
		const child = spawn(cmd, args, { cwd: opts.cwd, stdio: ["ignore", "pipe", "pipe"] });
		let stdout = "";
		let stderr = "";
		const timer = opts.timeoutMs ? setTimeout(() => {
			child.kill("SIGKILL");
			reject(new Error(`${cmd} timed out after ${opts.timeoutMs}ms`));
		}, opts.timeoutMs) : null;
		child.stdout.on("data", (d) => stdout += d.toString());
		child.stderr.on("data", (d) => stderr += d.toString());
		child.on("error", (e) => { if (timer) clearTimeout(timer); reject(e); });
		child.on("close", (code) => {
			if (timer) clearTimeout(timer);
			if (code === 0) resolve(opts.both ? `${stdout}\n${stderr}` : stdout);
			else reject(new Error(`${cmd} exited ${code}: ${stderr.trim().slice(0, 500)}`));
		});
	});
}
