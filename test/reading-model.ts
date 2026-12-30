/** Deterministic transcript for testing navigation and search in test/reading.py. */
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import type { SimpleStreamOptions, TranscriptContext } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	// Exercise Pi's own selection and copy path without touching the real clipboard.
	const clipboard = process.env.READING_CLIPBOARD;
	if (clipboard) pi.on("session_start", (_, ctx) => {
		ctx.ui.setHeader((tui) => {
			Object.assign(tui, { copySelection(text: string) {
				if (existsSync(`${clipboard}.blocked`)) return false;
				writeFileSync(clipboard, text);
				return true;
			} });
			return { render: () => [], invalidate() {} };
		});
	});
	let tick = 0;
	pi.registerShortcut("alt+t", { handler() {
		pi.sendMessage({ customType: "output", content: `incoming ${++tick}`, display: true });
	} });
	const lines = Array.from({ length: 120 }, (_, i) => {
		const number = String(i + 1).padStart(3, "0");
		if (i === 117) return `line ${number} call(outer("a界e\u0301z"), std::cout)`;
		if (i === 118) return `line ${number} a界e\u0301z`;
		return `line ${number} ${i === 10 || i === 94 ? "needle" : "filler"}`;
	});
	const faux = fauxProvider({ provider: "reading", models: [{ id: "model", reasoning: false }] });
	faux.setResponses([
		...Array.from({ length: 16 }, (_, i) => async (context: TranscriptContext, _options: SimpleStreamOptions | undefined) => {
			const log = process.env.READING_LOG;
			if (log) appendFileSync(log, JSON.stringify(context.messages.filter(m => m.role === "user")) + "\n");
			if (JSON.stringify(context.messages.at(-1)).includes('"slow"')) await new Promise(resolve => setTimeout(resolve, 800));
			return fauxAssistantMessage(i === 0 ? `\`\`\`\n${lines.join("\n")}\n\`\`\`` : `reply ${i}`);
		}),
	]);
	pi.registerProvider(faux.provider);
}
