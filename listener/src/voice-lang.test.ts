// Voice notes in any language (2026-12-07): the Hebrew-tuned model turns French, English, Russian and
// Arabic into Hebrew letters, so "auto" first detects the language with a multilingual model and only
// Hebrew goes to the Hebrew model. Host scripts (Sally's and Shai's chat hosts) reach the same one-at-a-time
// whisper queue through the bridge's POST /studio/transcribe.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import type { AddressInfo } from "net";
import { modelForLanguage, multilingualModel, parseDetectedLanguage } from "./transcribe";
import { startStudioBridge, MAX_TRANSCRIBE_AUDIO_BYTES } from "./studio-bridge";

const has = (names: string[]) => (p: string) => names.includes(path.basename(p));
const ALL = ["ggml-ivrit-large-v3-turbo-q5_0.bin", "ggml-large-v3-turbo-q5_0.bin", "ggml-small.bin"];

test("Hebrew goes to the Hebrew model, every other language to the multilingual one", () => {
	assert.match(modelForLanguage("he", "/m", has(ALL))!, /ivrit/);
	for (const l of ["fr", "en", "ru", "ar"]) assert.match(modelForLanguage(l, "/m", has(ALL))!, /ggml-large-v3-turbo-q5_0\.bin$/, l);
	assert.match(modelForLanguage(null, "/m", has(ALL))!, /ggml-large-v3-turbo-q5_0\.bin$/, "unknown language: multilingual");
});

test("the multilingual model never falls back to the Hebrew-tuned one", () => {
	assert.match(multilingualModel("/m", has(["ggml-small.bin", "ggml-ivrit-large-v3-turbo-q5_0.bin"]))!, /ggml-small\.bin$/);
	assert.equal(multilingualModel("/m", has(["ggml-ivrit-large-v3-turbo-q5_0.bin"])), null);
	assert.match(modelForLanguage("fr", "/m", has(["ggml-ivrit-large-v3-turbo-q5_0.bin"]))!, /ivrit/, "no multilingual model: the old behaviour");
	assert.match(modelForLanguage("he", "/m", has(["ggml-small.bin"]))!, /ggml-small\.bin$/);
});

test("the detected language is read from whisper's output", () => {
	assert.equal(parseDetectedLanguage("whisper_full_with_state: auto-detected language: fr (p = 0.996096)\n"), "fr");
	assert.equal(parseDetectedLanguage("nothing here"), null);
});

const KEY = "k".repeat(64);
async function bridge(transcribe?: (a: Buffer) => Promise<{ text: string | null; language: string | null }>) {
	const dir = mkdtempSync(path.join(tmpdir(), "voice-lang-"));
	const keyFile = path.join(dir, "key");
	writeFileSync(keyFile, KEY);
	const server = startStudioBridge({ port: 0, keyFile, listAgents: () => [], transcribe });
	await new Promise<void>((r) => server.once("listening", () => r()));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/studio/transcribe`;
	return { url, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test("POST /studio/transcribe hands the raw audio bytes over and answers text and language", async () => {
	let got: Buffer | null = null;
	const b = await bridge(async (a) => { got = a; return { text: "Bonjour", language: "fr" }; });
	try {
		const audio = Buffer.from([0x4f, 0x67, 0x67, 0x53, 0x00, 0xff]);
		const r = await fetch(b.url, { method: "POST", headers: { "x-studio-key": KEY, "content-type": "audio/ogg" }, body: audio });
		assert.equal(r.status, 200);
		assert.deepEqual(await r.json(), { text: "Bonjour", language: "fr" });
		assert.ok(got && (got as Buffer).equals(audio), "bytes arrive unchanged");
	} finally { await b.close(); }
});

test("POST /studio/transcribe: wrong key 401, empty 400, too large 413, no transcriber 404", async () => {
	const b = await bridge(async () => ({ text: "x", language: "en" }));
	try {
		assert.equal((await fetch(b.url, { method: "POST", headers: { "x-studio-key": "nope" }, body: "a" })).status, 401);
		assert.equal((await fetch(b.url, { method: "POST", headers: { "x-studio-key": KEY }, body: "" })).status, 400);
		const big = Buffer.alloc(MAX_TRANSCRIBE_AUDIO_BYTES + 1);
		assert.equal((await fetch(b.url, { method: "POST", headers: { "x-studio-key": KEY }, body: big })).status, 413);
	} finally { await b.close(); }
	const none = await bridge();
	try {
		assert.equal((await fetch(none.url, { method: "POST", headers: { "x-studio-key": KEY }, body: "a" })).status, 404);
	} finally { await none.close(); }
});

test("POST /studio/transcribe: a failed transcription is text null, never an error page", async () => {
	const b = await bridge(async () => { throw new Error("whisper died"); });
	try {
		const r = await fetch(b.url, { method: "POST", headers: { "x-studio-key": KEY }, body: "a" });
		assert.equal(r.status, 200);
		assert.deepEqual(await r.json(), { text: null, language: null });
	} finally { await b.close(); }
});
