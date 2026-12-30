import { renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { fuzzyFilter } from "@earendil-works/pi-tui";
import { pickSession } from "./sessions.ts";

// Launcher labels: number [attached] · activity · [name ·] workspace.
const sessionName = (label: string) => label.split(" · ").slice(2, -1).join(" · ");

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
	let timer: ReturnType<typeof setInterval> | undefined;
	let snapshot: [string, string][] = [];

	// The picker and footer count the same rows. Status files only supply labels.
	async function list(ctx: ExtensionContext): Promise<[string, string][]> {
		if (!managed) {
			const name = ctx.sessionManager.getSessionName();
			return [[ctx.sessionManager.getSessionId(), `current · ${name ? `${name} · ` : ""}${ctx.cwd}`]];
		}
		const result = await pi.exec(launcher, ["--list"], { timeout: 3000 });
		if (result.code !== 0) throw new Error(result.stderr.trim() || "Cannot list live sessions");
		snapshot = Object.entries(JSON.parse(result.stdout));
		return snapshot;
	}

	pi.on("session_start", (_, ctx) => {
		clearInterval(timer);
		if (ctx.mode !== "tui") return;
		const refresh = async () => {
			if (busy) return;
			const rows = await list(ctx).catch(() => undefined);
			if (!busy) ctx.ui.setStatus("pi-loadout.sessions", `sessions ${rows?.length ?? "…"}`);
		};
		void refresh();
		if (managed) timer = setInterval(refresh, 5000);
	});
	pi.on("session_shutdown", () => clearInterval(timer));

	// Ring the terminal bell when Pi needs the user. Viewers and pickers are "custom" and opened by the user.
	const ring = (ctx: ExtensionContext) => { if (ctx.mode === "tui") process.stdout.write("\x07"); };
	pi.on("agent_settled", (_, ctx) => ring(ctx));
	pi.on("ui_prompt_start", (event, ctx) => { if (event.kind !== "custom") ring(ctx); });

	async function run(ctx: ExtensionContext, choose: () => Promise<string | undefined>) {
		if (ctx.mode !== "tui" || busy) return;
		busy = true;
		try {
			const target = await choose();
			if (!managed || !target || target === current) return;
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
			const rows = await list(ctx);
			ctx.ui.setStatus("pi-loadout.sessions", `sessions ${rows.length}`);
			return pickSession(pi, ctx, rows, managed ? current : undefined);
		});
	}
	for (const name of ["switch", "sessions", "processes"]) {
		pi.registerCommand(name, { description: "Pick a Pi session", handler: open });
	}
	// Dispatch the command so History can use its session controls, even from the shortcut.
	pi.registerShortcut("alt+s", { description: "Pick a Pi session", handler: () => pi.sendUserMessage("/sessions", { expandPromptTemplates: true }) });
	if (!managed) return;
	publishActivity(pi, join(dir, current));
	pi.registerCommand("attach", {
		description: "Attach to a live session by exact name or id",
		getArgumentCompletions(prefix) {
			// Reuse the footer snapshot while typing; the handler checks live rows again.
			const names = snapshot.map(([, label]) => sessionName(label));
			const choices = snapshot.flatMap(([id, label], index) => {
				if (id === current || label.includes(" attached · ")) return [];
				const name = names[index];
				const unique = name && names.indexOf(name) === names.lastIndexOf(name);
				return [{ value: unique ? name : id, label: name || id, description: unique ? label.split(" · ").at(-1) : id }];
			});
			return fuzzyFilter(choices, prefix, item => `${item.label} ${item.value}`);
		},
		handler: (args, ctx) => run(ctx, async () => {
			const name = args.trim();
			if (!name) throw new Error("usage: /attach name");
			const matches = (await list(ctx)).filter(([id, label]) => id === name || sessionName(label) === name);
			if (matches.length !== 1) throw new Error(`${matches.length ? "Ambiguous" : "Unknown"} session: ${name}. Use /sessions.`);
			return matches[0][0];
		}),
	});
	for (const [name, key, target, description] of [
		["detach", undefined, "detach", "Leave this Pi running"],
		["live-new", "alt+n", "new", "Start another Pi here"],
		["next", "alt+j", "next", "Next live session"],
		["prev", "alt+k", "previous", "Previous live session"],
		[undefined, "alt+h", "last", "Return to the last session"],
	] as const) {
		const go = (ctx: ExtensionContext) => run(ctx, async () => target);
		if (key) pi.registerShortcut(key, { description, handler: go });
		if (name) pi.registerCommand(name, { description, handler: (_, ctx) => go(ctx) });
	}
}
