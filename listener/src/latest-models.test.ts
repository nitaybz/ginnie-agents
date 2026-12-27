/**
 * scripts/latest-models-pick.mjs: which SDK version the nightly update moves to. The rest of the script is run for
 * real (its own checks stop it before the live image is touched).
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";

const PICK = path.resolve(__dirname, "..", "..", "scripts", "latest-models-pick.mjs");
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const run = (times: unknown, current = "0.3.325", soak = "24") =>
	spawnSync(process.execPath, [PICK, current, soak], { input: typeof times === "string" ? times : JSON.stringify(times), encoding: "utf8" });

describe("the nightly model update picks", () => {
	test("the newest release that has been out long enough, compared as numbers", () => {
		assert.equal(run({ created: ago(9999), modified: ago(1), "0.3.99": ago(2000), "0.3.326": ago(200), "0.3.358": ago(48), "0.3.359": ago(3) }).stdout, "0.3.358");
	});
	test("nothing when the pin is the newest, and never an older one", () => {
		assert.equal(run({ "0.3.324": ago(500), "0.3.325": ago(400) }).stdout, "");
		assert.equal(run({ "0.3.324": ago(5) }).stdout, "");
	});
	test("no trial releases, and none with an unreadable date", () => {
		assert.equal(run({ "0.4.0-beta.1": ago(300), "0.3.400": "soon", "0.3.325": ago(400) }).stdout, "");
	});
	test("an answer that is not a version list is an error, not 'up to date'", () => {
		for (const bad of ["", "[]", "{}", "{\"error\":{\"code\":\"E500\"}}"]) assert.notEqual(run(bad).status, 0, bad);
	});
	test("a pin that is not one exact version is refused", () => {
		assert.notEqual(run({ "0.3.358": ago(48) }, "^0.3.325").status, 0);
	});
});
