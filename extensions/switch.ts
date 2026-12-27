import { renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { pickSession } from "./sessions.ts";

/** The launcher owns the terminal. Pi only publishes its status and requests a handoff. */
function publishActivity(pi: ExtensionAPI, file: string) {
	let waiting = false;
	function publish(ctx: ExtensionContext) {
		if (ctx.mode !== "tui") return;
		const activity = waiting ? "waiting" : ctx.isIdle() ? "idle" : "working";
		const name = ctx.sessionManager.getSessionName();
		writeFileSync(`${file}.tmp`, `${activity} · ${name ? `${name} · ` : ""}${ctx.cwd}`, { mode: 0o600 });
		renameSync(`${file}.tmp`, file);
	}
	pi.on("session_start", (_, ctx) => publish(ctx));
	pi.on("session_info_changed", (_, ctx) => publish(ctx));
	pi.on("agent_start", (_, ctx) => publish(ctx));
	pi.on("agent_settled", (_, ctx) => publish(ctx));
	pi.on("ui_prompt_start", (_, ctx) => { waiting = true; publish(ctx); });
	pi.on("ui_prompt_end", (_, ctx) => { waiting = false; publish(ctx); });
	pi.on("session_shutdown", (event, ctx) => {
		if (ctx.mode === "tui" && event.reason === "quit") rmSync(file, { force: true });
	});
}

export default function (pi: ExtensionAPI) {
	const { PI_LIVE: launcher, PI_LIVE_DIR: dir, SHPOOL_SESSION_NAME: current } = process.env;
	const managed = launcher && dir && current && /^pi-[0-9a-f]{12}$/.test(current);
	let busy = false;

	async function run(ctx: ExtensionContext, choose: () => Promise<string | undefined>) {
		if (ctx.mode !== "tui" || busy) return;
		busy = true;
		try {
			const target = await choose();
			if (!target || target === current || !launcher) return;
			const result = await pi.exec(launcher, ["--go", target, ctx.cwd], { timeout: 6000 });
			if (result.code !== 0) throw new Error(result.stderr.trim() || "Cannot detach");
		} catch (error) {
			ctx.ui.notify(`Switch: ${error instanceof Error ? error.message : String(error)}`, "error");
		} finally {
			busy = false;
		}
	}

	function open(_args: string, ctx: ExtensionCommandContext) {
		return run(ctx, async () => {
			if (!managed) return pickSession(pi, ctx, {});
			const result = await pi.exec(launcher, ["--list"], { timeout: 3000 });
			if (result.code !== 0) throw new Error(result.stderr.trim() || "Cannot list live sessions");
			return pickSession(pi, ctx, JSON.parse(result.stdout), current);
		});
	}
	for (const name of ["switch", "sessions", "processes"]) {
		pi.registerCommand(name, { description: "Pick a Pi session", handler: open });
	}
	// Dispatch the command so History can use its session controls, even from the shortcut.
	pi.registerShortcut("alt+s", { description: "Pick a Pi session", handler: () => pi.sendUserMessage("/sessions", { expandPromptTemplates: true }) });
	if (!managed) return;
	publishActivity(pi, join(dir, current));
	pi.registerCommand("detach", { description: "Leave this Pi running", handler: (_, ctx) => run(ctx, async () => "detach") });
	for (const [key, target, description] of [
		["alt+n", "new", "Start another Pi here"],
		["alt+j", "next", "Next live session"],
		["alt+k", "previous", "Previous live session"],
		["alt+h", "last", "Return to the last session"],
	] as const) {
		pi.registerShortcut(key, { description, handler: (ctx) => run(ctx, async () => target) });
	}
}
