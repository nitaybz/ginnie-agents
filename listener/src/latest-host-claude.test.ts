import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const SCRIPT = path.join(__dirname, "..", "..", "scripts", "latest-host-claude.sh");

/** A stand-in for Claude Code: says its version, runs "opus" as `opus`, and installs `next` into $HOME. */
function program(file: string, version: string, opus: string | null, next?: { version: string; opus: string | null }) {
	const install = next ? `mkdir -p "$HOME/.local/share/claude/versions"; cp "${file}.next" "$HOME/.local/share/claude/versions/$2"; chmod 755 "$HOME/.local/share/claude/versions/$2"` : "exit 1";
	const answer = opus ? JSON.stringify({ is_error: false, result: "ok", modelUsage: { [opus]: {} } }) : JSON.stringify({ is_error: true, result: "no such model", modelUsage: {} });
	writeFileSync(file, `#!/bin/bash\ncase "$1" in\n--version) echo "${version} (Claude Code)";;\ninstall) ${install};;\n-p) echo '${answer}';;\nesac\n`);
	chmodSync(file, 0o755);
	if (next) program(`${file}.next`, next.version, next.opus);
}

function run(current: [string, string | null], next: [string, string | null], target: string) {
	const dir = mkdtempSync(path.join(tmpdir(), "host-claude-"));
	try {
		mkdirSync(path.join(dir, "versions"));
		mkdirSync(path.join(dir, "notes"));
		const old = path.join(dir, "versions", current[0]);
		program(old, current[0], current[1], { version: next[0], opus: next[1] });
		const link = path.join(dir, "claude");
		symlinkSync(old, link);
		let code = 0;
		let out = "";
		try {
			out = execFileSync("bash", [SCRIPT], { encoding: "utf8", env: { ...process.env, HOST_CLAUDE_LINK: link, HOST_CLAUDE_VERSIONS: path.join(dir, "versions"), HOST_CLAUDE_TARGET: target, HOST_CLAUDE_ENV: "/dev/null", MODELS_STATE_DIR: path.join(dir, "state"), MODELS_FAIL_DIR: path.join(dir, "notes") } });
		} catch (e) {
			code = (e as { status: number }).status;
			out = String((e as { stdout: string }).stdout);
		}
		const note = path.join(dir, "notes", `latest-host-claude-${target}.md`);
		return { code, out, now: path.basename(readlinkSync(link)), oldKept: existsSync(old), note: existsSync(note) ? readFileSync(note, "utf8") : null };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test("this computer's Claude Code moves to the version the agents run, and the old one stays", () => {
	const r = run(["2.1.345", "claude-opus-5-5"], ["2.1.358", "claude-opus-5-6"], "2.1.358");
	assert.deepEqual([r.code, r.now, r.oldKept, r.note], [0, "2.1.358", true, null], r.out);
	assert.match(r.out, /opus is claude-opus-5-6 \(was claude-opus-5-5\)/);
});

test("a version that does not answer, or whose Opus is older, is never switched to", () => {
	for (const opus of [null, "claude-opus-5-4"]) {
		const r = run(["2.1.345", "claude-opus-5-5"], ["2.1.358", opus], "2.1.358");
		assert.deepEqual([r.code, r.now], [1, "2.1.345"], r.out);
		assert.match(r.note ?? "", /Studio keeps running on the version it had/);
	}
});

test("a download of another version than asked is refused", () => {
	const r = run(["2.1.345", "claude-opus-5-5"], ["2.1.357", "claude-opus-5-6"], "2.1.358");
	assert.deepEqual([r.code, r.now], [1, "2.1.345"], r.out);
});

test("never back to an older version", () => {
	const r = run(["2.1.358", "claude-opus-5-6"], ["2.1.345", "claude-opus-5-5"], "2.1.345");
	assert.deepEqual([r.code, r.now, r.out], [0, "2.1.358", ""]);
});
