/** Deterministic transcript for testing navigation and search in test/reading.py. */
import type { SimpleStreamOptions, TranscriptContext } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	const lines = Array.from({ length: 120 }, (_, i) => {
		const number = String(i + 1).padStart(3, "0");
		if (i === 118) return `line ${number} a界e\u0301z`;
		return `line ${number} ${i === 10 || i === 94 ? "needle" : "filler"}`;
	});
	const faux = fauxProvider({ provider: "reading", models: [{ id: "model", reasoning: false }] });
	faux.setResponses([
		(_context: TranscriptContext, _options: SimpleStreamOptions | undefined) =>
			fauxAssistantMessage(`\`\`\`\n${lines.join("\n")}\n\`\`\``),
	]);
	pi.registerProvider(faux.provider);
}
