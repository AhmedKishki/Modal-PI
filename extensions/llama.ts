/**
 * Starts llama.service, the local llama.cpp router, only when Pi needs it: before a request to one
 * of its models, and before a command that contacts it.
 */

import type { ExtensionAPI, ExtensionUIContext } from "@earendil-works/pi-coding-agent";

const LOCAL_ROUTER = /^http:\/\/(127\.0\.0\.1|localhost):9931\b/;

export const needsRouter = (command: string) => /^\/(llama|login llama\.cpp)$/.test(command.trim());

/** systemctl returns once the router answers, and at once if the service already runs. */
export async function startRouter(pi: ExtensionAPI, ui: ExtensionUIContext) {
	const { code, stderr } = await pi.exec("systemctl", ["--user", "start", "llama.service"]);
	if (code !== 0) ui.notify(`llama.service: ${stderr.trim().split("\n")[0] || `exit code ${code}`}`, "error");
}

export default function (pi: ExtensionAPI) {
	// Pi awaits this event before every model request, including compaction.
	pi.on("before_provider_headers", async (_event, ctx) => {
		if (ctx.model?.provider === "llama.cpp" && LOCAL_ROUTER.test(ctx.model.baseUrl)) await startRouter(pi, ctx.ui);
	});
}
