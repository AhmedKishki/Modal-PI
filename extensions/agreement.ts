import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";

const SECTION = "ai-human-agreement";

export default function (pi: ExtensionAPI) {
	const file = join(getAgentDir(), "AI_HUMAN_AGREEMENT.md");
	let warned = false;

	function readAgreement(): string | undefined {
		try {
			const text = readFileSync(file, "utf8");
			return text.trim() ? text : undefined;
		} catch {
			return undefined;
		}
	}

	function show(ctx: ExtensionContext, readable: boolean) {
		const status = readable ? "loaded on the next run" : "missing, unreadable, or empty";
		const message = `AI-human agreement: ${file} (${status})`;
		if (ctx.hasUI) ctx.ui.notify(message, readable ? "info" : "warning");
		else console.error(message);
	}

	pi.on("before_agent_start", (event, ctx) => {
		const text = readAgreement();
		const { sections } = event.systemPromptOptions;
		if (text) sections[SECTION] = text;
		else delete sections[SECTION];
		if (!text && !warned) show(ctx, false);
		warned = !text;
	});

	pi.registerCommand("agreement", {
		description: "Show the AI-human agreement file and its status",
		handler: async (_args, ctx) => show(ctx, !!readAgreement()),
	});
}
