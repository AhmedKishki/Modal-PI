import { readlinkSync } from "node:fs";
import { SessionManager, type ExtensionAPI, type ExtensionCommandContext, type SessionInfo } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { sliceDir, slicePids } from "./resources.ts";

type Item = { title: string; details: string[]; pane?: string; session?: SessionInfo };
type Action = { type: "switch"; pane: string } | { type: "resume" | "rename"; session: SessionInfo };
type Row = { text: string; click?: (x: number) => void; selected?: boolean };

type Process = { pid: number; ppid: number; tty: string; state: string; age: string; command: string };

/** Match an interactive Pi to a tmux pane by its controlling terminal, not its title. */
async function liveItems(pi: ExtensionAPI): Promise<Item[]> {
	const slice = sliceDir();
	const pids = new Set(slice ? slicePids(slice) : []);
	const [ps, tmux] = await Promise.all([
		pi.exec("ps", ["-u", String(process.getuid?.()), "-o", "pid=,ppid=,tty=,stat=,etime=,comm="], { timeout: 2000 }),
		process.env.TMUX && process.env.TMUX_PANE
			? pi.exec("tmux", ["list-panes", "-a", "-f", "#{!:#{pane_dead}}", "-F", "#{pane_tty}\t#{pane_id}"], { timeout: 2000 })
			: undefined,
	]);
	const panes = new Map(tmux?.stdout.trim().split("\n").filter(Boolean).map((line) => {
		const [tty, pane] = line.split("\t");
		return [tty, pane] as const;
	}));
	const processes: Process[] = [];
	for (const line of ps.stdout.split("\n")) {
		const [pid, ppid, tty, state, age, ...name] = line.trim().split(/\s+/);
		if (pid && name.length) processes.push({ pid: Number(pid), ppid: Number(ppid), tty, state, age, command: name.join(" ") });
	}
	const piPids = new Set(processes.filter((proc) => proc.command === "pi").map((proc) => proc.pid));
	return processes.filter((proc) => pids.has(proc.pid) || piPids.has(proc.pid)).sort((a, b) =>
		Number(b.pid === process.pid) - Number(a.pid === process.pid) ||
		Number(piPids.has(b.pid)) - Number(piPids.has(a.pid)) || a.pid - b.pid,
	).map(({ pid, ppid, tty, state, age, command }) => {
		const current = pid === process.pid;
		const child = command === "pi" && piPids.has(ppid);
		const pane = command === "pi" && !child && !current ? panes.get(`/dev/${tty}`) : undefined;
		let cwd: string | undefined;
		try { cwd = readlinkSync(`/proc/${pid}/cwd`); } catch { /* Process exited or cwd is unavailable. */ }
		return {
			title: `${current ? "This Pi" : child ? "Subagent" : command} · ${pid}${pane ? ` · tmux ${pane}` : ""}`,
			details: [`PID ${pid} · parent ${ppid}`, `State ${state} · uptime ${age}`, `Terminal: ${tty}`, ...(cwd ? [`Folder: ${cwd}`] : [])],
			pane,
		};
	});
}

async function historyItems(ctx: ExtensionCommandContext): Promise<Item[]> {
	const lists = await Promise.all([SessionManager.listAll(), SessionManager.listAll(ctx.sessionManager.getSessionDir())]);
	const sessions = [...new Map(lists.flat().map((session) => [session.path, session])).values()];
	return sessions.sort((a, b) => b.modified.getTime() - a.modified.getTime()).map((session) => ({
		title: session.name || session.firstMessage.split(/\r?\n/, 1)[0] || "Untitled session",
		details: [`Folder: ${session.cwd || "Unknown"}`, `Updated: ${session.modified.toLocaleString()}`, `Messages: ${session.messageCount}`, `Session: ${session.id}`],
		session,
	}));
}

function showPanel(ctx: ExtensionCommandContext, live: Item[], history: Item[]) {
	return ctx.ui.custom<Action | undefined>((tui, theme, keys, done) => {
		let tab: "live" | "history" = "live";
		let index = 0;
		let inspecting = false;
		let rows: Row[] = [];
		const items = () => tab === "live" ? live : history;
		const changeTab = (next: typeof tab) => { tab = next; index = 0; inspecting = false; };
		const move = (step: number) => { index = Math.max(0, Math.min(items().length - 1, index + step)); };
		const back = () => { if (inspecting) inspecting = false; else done(undefined); };
		const primary = (item: Item | undefined) => {
			if (item?.pane) done({ type: "switch", pane: item.pane });
			else if (item?.session) done({ type: "resume", session: item.session });
		};
		const rename = (item: Item | undefined) => { if (item?.session) done({ type: "rename", session: item.session }); };

		return {
			invalidate() {},
			render(width) {
				rows = [{
					text: tab === "live" ? "[LIVE]  [History]  [Close]" : "[Live]  [HISTORY]  [Close]",
					click: (x) => { if (x < 8) changeTab("live"); else if (x < 19) changeTab("history"); else if (x < 26) done(undefined); },
				}];
				const list = items();
				const item = list[index];
				if (inspecting && item) {
					rows.push({ text: item.title, selected: true }, ...item.details.map((text) => ({ text })));
					if (item.pane || item.session) rows.push({ text: item.pane ? "[Switch]" : "[Resume]", click: () => primary(item) });
					if (item.session) rows.push({ text: "[Rename] (r)", click: () => rename(item) });
					rows.push({ text: "[Back] (Esc)", click: back });
				} else {
					const pageSize = Math.max(1, Math.min(18, tui.terminal.rows - 5));
					const start = Math.floor(index / pageSize) * pageSize;
					for (const [offset, entry] of list.slice(start, start + pageSize).entries()) {
						const pos = start + offset;
						rows.push({ text: ` ${entry.title}`, selected: pos === index, click: () => { index = pos; inspecting = true; } });
					}
					if (!list.length) rows.push({ text: tab === "live" ? "No processes found" : "No saved sessions" });
					rows.push({ text: `${list.length ? `${index + 1}/${list.length} · ` : ""}↑↓ select · Enter inspect · Tab switch` });
				}
				return rows.map(({ text, selected }, i) => {
					const clean = truncateToWidth(text.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, " "), width);
					const padded = clean + " ".repeat(Math.max(0, width - visibleWidth(clean)));
					return theme.bg(selected ? "selectedBg" : "toolPendingBg", i === 0 ? theme.fg("accent", padded) : padded);
				});
			},
			handleInput(data) {
				if (keys.matches(data, "tui.select.cancel")) back();
				else if (matchesKey(data, "tab")) changeTab(tab === "live" ? "history" : "live");
				else if (!inspecting && keys.matches(data, "tui.select.up")) move(-1);
				else if (!inspecting && keys.matches(data, "tui.select.down")) move(1);
				else if (keys.matches(data, "tui.select.confirm")) { if (inspecting) primary(items()[index]); else if (items()[index]) inspecting = true; }
				else if (inspecting && data === "r") rename(items()[index]);
				else return;
				tui.requestRender();
			},
			handleMouse(event) {
				if (!inspecting && event.type === "wheel" && event.wheelDelta) move(event.wheelDelta);
				else if (event.type === "click" && event.button === "left" && rows[event.y]?.click) rows[event.y].click!(event.x);
				else return;
				return { handled: true };
			},
		};
	}, { overlay: true, overlayOptions: { anchor: "top-right", width: 52, margin: 1 } });
}

export default function (pi: ExtensionAPI) {
	let open = false;
	pi.registerCommand("processes", {
		description: "Inspect live processes or open saved Pi sessions",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui" || open) return;
			open = true;
			try {
				const [live, history] = await Promise.all([liveItems(pi), historyItems(ctx)]);
				const action = await showPanel(ctx, live, history);
				if (!action) return;
				if (action.type === "switch") {
					const result = await pi.exec("tmux", ["switch-client", "-t", action.pane], { timeout: 2000 });
					if (result.code !== 0) ctx.ui.notify(result.stderr.trim() || "Could not switch panes.", "error");
				} else if (action.type === "resume") {
					if (action.session.path === ctx.sessionManager.getSessionFile()) return;
					if (!ctx.isIdle()) { ctx.ui.notify("Finish the current run before resuming a saved session.", "info"); return; }
					await ctx.switchSession(action.session.path);
				} else {
					const session = action.session;
					const name = (await ctx.ui.input("Rename session", session.name || "New name"))?.trim();
					if (!name) return;
					if (session.path === ctx.sessionManager.getSessionFile()) pi.setSessionName(name);
					else SessionManager.open(session.path).appendSessionInfo(name);
					ctx.ui.notify(`Renamed: ${name}`, "info");
				}
			} catch (error) {
				ctx.ui.notify(`Processes: ${error instanceof Error ? error.message : String(error)}`, "error");
			} finally {
				open = false;
			}
		},
	});
}
