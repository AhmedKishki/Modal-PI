/**
 * Test model for pi: calls the tools listed in SCRIPTED_CALLS, one per turn, then answers "done".
 *
 *   SCRIPTED_CALLS='[{"name": "web_fetch", "arguments": {"url": "http://..."}}]' \
 *     pi -e extensions/web.ts -e test/scripted-model.ts --model scripted/model -p go
 */

import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type Call = { name: string; arguments: Record<string, unknown> };

export default function (pi: ExtensionAPI) {
	const calls: Call[] = JSON.parse(process.env.SCRIPTED_CALLS ?? "[]");
	const faux = fauxProvider({ provider: "scripted", models: [{ id: "model" }] });
	faux.setResponses([
		...calls.map((call) =>
			fauxAssistantMessage(fauxToolCall(call.name, call.arguments), { stopReason: "toolUse" }),
		),
		fauxAssistantMessage("done"),
	]);
	pi.registerProvider(faux.provider);
}
