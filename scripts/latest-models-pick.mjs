// Reads `npm view <pkg> time --json` on stdin and prints the newest plain release (x.y.z) that is newer than the
// current one and has been public for at least the given hours. Prints nothing when there is none.
// Usage: latest-models-pick.mjs <current> <soak hours>
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const parts = (v) => v.split(".").map(Number);
export const newer = (a, b) => {
	const [x, y] = [parts(a), parts(b)];
	for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
	return false;
};

export function pick(times, current, soakHours, now = Date.now()) {
	if (!times || typeof times !== "object" || Array.isArray(times)) throw new Error("not a list of versions");
	const plain = Object.entries(times).filter(([v]) => /^\d+\.\d+\.\d+$/.test(v));
	if (!plain.length) throw new Error("no versions in the list");
	let best = current;
	for (const [v, at] of plain) {
		const age = now - Date.parse(at);
		if (!(age >= soakHours * 3600_000)) continue; // also an unreadable date
		if (newer(v, best)) best = v;
	}
	return best === current ? "" : best;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [current, soak] = process.argv.slice(2);
	if (!/^\d+\.\d+\.\d+$/.test(current || "")) throw new Error("the current pin must be an exact version");
	process.stdout.write(pick(JSON.parse(readFileSync(0, "utf8")), current, Number(soak)));
}
