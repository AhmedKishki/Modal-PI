import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const SECTION = "contract";
const file = fileURLToPath(new URL("../contract/human-agent-contract.md", import.meta.url));

export default function (pi: ExtensionAPI) {
	let warned = false;

	function readContract(): string | undefined {
		try {
			const text = readFileSync(file, "utf8");
			return text.trim() ? text : undefined;
		} catch {
			return undefined;
		}
	}

	function show(ctx: ExtensionContext, readable: boolean) {
		const status = readable ? "loaded on the next run" : "missing, unreadable, or empty";
		const message = `Contract: ${file} (${status})`;
		if (ctx.hasUI) ctx.ui.notify(message, readable ? "info" : "warning");
		else console.error(message);
	}

	pi.on("before_agent_start", (event, ctx) => {
		const text = readContract();
		const { sections } = event.systemPromptOptions;
		if (text) sections[SECTION] = text;
		else delete sections[SECTION];
		if (!text && !warned) show(ctx, false);
		warned = !text;
	});

	pi.registerCommand("contract", {
		description: "Show the contract file and its status",
		handler: async (_args, ctx) => show(ctx, !!readContract()),
	});
}
