/**
 * Test model for pi: calls the tools listed in SCRIPTED_CALLS, one per turn, then answers "done".
 *
 *   SCRIPTED_CALLS='[{"name": "web_fetch", "arguments": {"url": "http://..."}}]' \
 *     pi -e extensions/web.ts -e test/scripted-model.ts --model scripted/model -p go
 *
 * SCRIPTED_AGENT sets how the model answers in a pi without the subagent tool, as an agent's pi runs:
 * "report" answers at once with a JSON report of what it was given ({model, tools, system, task});
 * "fail" ends with the error "agent failed".
 */

import type { AssistantMessage, Model, TranscriptContext } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type Call = { name: string; arguments: Record<string, unknown> };

function textOf(content: string | { text?: string }[]): string {
	return typeof content === "string" ? content : content.map((part) => part.text ?? "").join("");
}

/** The tools declared to the model, sorted by name. */
function declaredTools(context: TranscriptContext): string[] {
	const tools = new Set<string>();
	for (const message of context.messages) {
		if (message.role !== "system") continue;
		for (const tool of message.toolsAdded ?? []) tools.add(tool.name);
		for (const tool of message.toolsRemoved ?? []) tools.delete(tool.name);
	}
	return [...tools].sort();
}

function report(context: TranscriptContext, model: Model<string>): AssistantMessage {
	const system = context.messages
		.filter((message) => message.role === "system")
		.map((message) => [textOf(message.content), ...Object.values(message.sections ?? {})].filter(Boolean).join("\n"))
		.join("\n");
	const users = context.messages.filter((message) => message.role === "user");
	const task = users.length > 0 ? textOf(users[users.length - 1].content) : "";
	const tools = declaredTools(context);
	return fauxAssistantMessage(JSON.stringify({ model: `${model.provider}/${model.id}`, tools, system, task }));
}

export default function (pi: ExtensionAPI) {
	const calls: Call[] = JSON.parse(process.env.SCRIPTED_CALLS ?? "[]");
	const agent = process.env.SCRIPTED_AGENT;
	const steps = [
		...calls.map((call) => fauxAssistantMessage(fauxToolCall(call.name, call.arguments), { stopReason: "toolUse" })),
		fauxAssistantMessage("done"),
	];
	const faux = fauxProvider({ provider: "scripted", models: [{ id: "model" }] });
	faux.setResponses(
		steps.map((step) => (context: TranscriptContext, _options: unknown, _state: unknown, model: Model<string>) => {
			if (!agent || declaredTools(context).includes("subagent")) return step;
			if (agent === "fail") return fauxAssistantMessage("", { stopReason: "error", errorMessage: "agent failed" });
			return report(context, model);
		}),
	);
	pi.registerProvider(faux.provider);
}
