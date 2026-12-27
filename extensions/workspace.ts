/**
 * Workspace: the folder a session works in.
 *
 * When a session starts, the terminal title shows the full path, in pi's own title format:
 * "π - ~/project", or "π - <session name> - ~/project". The start note shows the workspace.
 *
 * /workspace <path> moves the session to another folder: pi copies the conversation there and
 * continues in it. A session without messages has no file to copy yet (pi saves a session from its
 * first message on), so the new session starts with the message "Working in <path>."
 */

import { existsSync, statSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { type ExtensionAPI, type ExtensionContext, SessionManager } from "@earendil-works/pi-coding-agent";

/** The path with the home folder written as ~. */
function show(path: string): string {
	const home = homedir();
	return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/** pi's own title, with the full path in place of the folder name. pi sets its title right after session_start, so this sets it one timer tick later. */
function setTitle(ctx: ExtensionContext) {
	if (!ctx.hasUI) return;
	const name = ctx.sessionManager.getSessionName();
	setTimeout(() => ctx.ui.setTitle(`π - ${name ? `${name} - ` : ""}${show(ctx.cwd)}`), 0);
}

const expand = (path: string) => path.replace(/^~(?=\/|$)/, homedir());

async function directories(cwd: string, prefix: string) {
	if (prefix === "~") return [{ label: "~/", value: "~/" }];
	const base = prefix.slice(0, prefix.lastIndexOf("/") + 1);
	const partial = prefix.slice(base.length);
	const folder = resolve(cwd, expand(base));
	const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
	const matches = [];
	for (const entry of entries) {
		if (!entry.name.startsWith(partial) || (!partial && entry.name.startsWith("."))) continue;
		const target = entry.isSymbolicLink() ? await stat(resolve(folder, entry.name)).catch(() => undefined) : entry;
		if (target?.isDirectory()) matches.push({ label: `${entry.name}/`, value: `${base}${entry.name}/` });
	}
	return matches;
}

export default function (pi: ExtensionAPI) {
	let cwd = process.cwd();
	pi.on("session_start", (_event, ctx) => {
		cwd = ctx.cwd;
		setTitle(ctx);
		const hint = ctx.mode === "tui" ? "" : ". Change it with /workspace <path>.";
		if (ctx.hasUI) ctx.ui.notify(`Workspace: ${show(ctx.cwd)}${hint}`, "info");
	});

	pi.registerCommand("workspace", {
		description: "Show or change the workspace: /workspace [path]",
		getArgumentCompletions: prefix => directories(cwd, prefix),
		handler: async (args, ctx) => {
			if (!args.trim()) {
				ctx.ui.notify(`Workspace: ${show(ctx.cwd)}`, "info");
				return;
			}
			const target = resolve(ctx.cwd, expand(args.trim()));
			if (!existsSync(target) || !statSync(target).isDirectory()) {
				ctx.ui.notify(`Not a folder: ${show(target)}`, "error");
				return;
			}
			const file = ctx.sessionManager.getSessionFile();
			let next: SessionManager;
			if (file && existsSync(file)) {
				next = SessionManager.forkFrom(file, target);
			} else {
				next = SessionManager.create(target);
				next.appendMessage({ role: "user", content: [{ type: "text", text: `Working in ${show(target)}.` }], timestamp: Date.now() });
			}
			await ctx.switchSession(next.getSessionFile()!);
		},
	});
}
