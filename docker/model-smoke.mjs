// One real, tiny run per model alias inside a freshly built image (scripts/latest-models.sh). Each must use a tool,
// answer right and be of its own family. Prints "opus=<id> sonnet=<id>", exits 1 when anything is off.
import { query } from "@anthropic-ai/claude-agent-sdk";

const ran = [];
for (const alias of ["opus", "sonnet"]) {
	let model = "", tools = 0, answer = "";
	const options = { model: alias, allowedTools: ["Bash"], permissionMode: "bypassPermissions", allowDangerouslySkipPermissions: true, maxTurns: 5 };
	for await (const m of query({ prompt: "Use the Bash tool to run: expr 6 \\* 7 . Answer only with its output.", options })) {
		if (m.type === "assistant") {
			model = m.message.model;
			tools += m.message.content.filter((c) => c.type === "tool_use").length;
		}
		if (m.type === "result") answer = m.subtype === "success" ? m.result : `(${m.subtype})`;
	}
	if (!model.startsWith(`claude-${alias}-`) || !tools || !answer.includes("42")) {
		console.log(`${alias}: ran ${model || "nothing"}, ${tools} tool calls, answered ${JSON.stringify(answer.slice(0, 120))}`);
		process.exit(1);
	}
	ran.push(`${alias}=${model}`);
}
console.log(ran.join(" "));
