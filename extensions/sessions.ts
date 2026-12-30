import { dirname, resolve } from "node:path";
import { getAgentDir, SessionManager, type ExtensionAPI, type ExtensionCommandContext, type SessionInfo } from "@earendil-works/pi-coding-agent";
import { decodePrintableKey, fuzzyFilter, matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { framed } from "./frame.ts";

type Choice = { label: string; search: string; target?: string; saved?: SessionInfo };

async function history(ctx: ExtensionCommandContext): Promise<Choice[]> {
	// listAll already visits every project folder directly under Pi's sessions directory.
	const dir = ctx.sessionManager.getSessionDir();
	const savedSessions = await SessionManager.listAll();
	if (dir && dirname(resolve(dir)) !== resolve(getAgentDir(), "sessions")) {
		savedSessions.push(...await SessionManager.listAll(dir));
		savedSessions.sort((a, b) => b.modified.getTime() - a.modified.getTime());
	}
	return savedSessions.map((saved) => {
		const name = saved.name || saved.firstMessage.split(/\r?\n/, 1)[0] || "untitled";
		const label = `${name} · ${saved.cwd}`;
		return { label, search: `${label} ${saved.id}`, saved };
	});
}

/** Live choices hand off the terminal. Only history may replace the current conversation. */
export async function pickSession(pi: ExtensionAPI, ctx: ExtensionCommandContext, live: [string, string][], current?: string): Promise<string | undefined> {
	const sessions: Choice[] = live.map(([id, status]) => ({
		label: `${!current || id === current ? "▶ " : "  "}${status}`, search: `${id} ${status}`, target: id,
	}));
	if (current) {
		sessions.unshift({ label: "+ new session", search: "+ new session", target: "new" });
		sessions.push({ label: "detach", search: "detach", target: "detach" });
	}
	const choice = await ctx.ui.custom<(Choice & { rename?: boolean }) | undefined>((tui, theme, keys, done) => {
		let saved: Choice[] | undefined;
		let loading = false;
		let showingHistory = false;
		let query = "";
		const currentIndex = Math.max(0, sessions.findIndex(item => item.target === current));
		let index = currentIndex;
		let start = 0;
		let visible = 0;
		const page = () => Math.max(1, Math.min(18, tui.terminal.rows - 7));
		const header = () => `sessions ${live.length}  history ${saved?.length ?? "…"}  close`;
		let list = sessions;
		const move = (step: number) => { index = Math.max(0, Math.min(list.length - 1, index + step)); };
		function filter(value = query) {
			query = value;
			list = fuzzyFilter(showingHistory ? saved ?? [] : sessions, query, (item) => item.search);
			index = !showingHistory && !query ? currentIndex : 0;
		}
		function setTab(toHistory: boolean) {
			showingHistory = toHistory;
			filter();
			// Don't make switching wait for a scan of every saved conversation.
			if (toHistory && !saved && !loading) {
				loading = true;
				history(ctx).then(rows => {
					saved = rows;
					if (showingHistory) filter();
				}).catch(() => ctx.ui.notify("could not load history.", "error")).finally(() => {
					loading = false;
					tui.requestRender();
				});
			}
		}
		function select(item?: Choice) {
			if (item?.target || item?.saved) done(item);
		}
		function typeQuery(data: string) {
			const printable = decodePrintableKey(data) ?? (data.length === 1 && data.charCodeAt(0) >= 32 ? data : undefined);
			if (printable === undefined) return false;
			filter(query + printable);
			return true;
		}
		return framed({
			invalidate() {},
			render(width) {
				const size = page();
				start = Math.floor(index / size) * size;
				const labels = list.slice(start, start + size).map((item) => item.label);
				visible = labels.length;
				if (!labels.length) {
					if (showingHistory && !saved) labels.push(loading ? "loading…" : "history unavailable");
					else labels.push(showingHistory && !saved?.length ? "no saved sessions" : "no matches");
				}
				const hint = showingHistory ? "↑↓ move · enter resume · ctrl+r rename · tab sessions · esc"
					: current ? "↑↓ move · enter open · tab history · alt+n new · esc" : "tab history · esc close";
				return [header(), `filter: ${query}`, ...labels, hint].map((text, i) => {
					const clean = truncateToWidth(text.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, " "), width);
					const padded = clean + " ".repeat(Math.max(0, width - visibleWidth(clean)));
					const selected = i >= 2 && i - 2 + start === index && i - 2 < visible;
					return theme.bg(selected ? "selectedBg" : "toolPendingBg", i ? padded : theme.fg("accent", padded));
				});
			},
			handleInput(data) {
				if (keys.matches(data, "tui.select.cancel")) return done(undefined);
				if (matchesKey(data, "tab")) setTab(!showingHistory);
				else if (keys.matches(data, "tui.select.up")) move(-1);
				else if (keys.matches(data, "tui.select.down")) move(1);
				else if (keys.matches(data, "tui.select.pageUp")) move(-page());
				else if (keys.matches(data, "tui.select.pageDown")) move(page());
				else if (keys.matches(data, "tui.select.confirm")) return select(list[index]);
				else if (matchesKey(data, "alt+n") && current) return done(sessions[0]);
				else if (matchesKey(data, "backspace") || keys.matches(data, "tui.editor.deleteCharBackward")) filter(Array.from(query).slice(0, -1).join(""));
				else if (matchesKey(data, "ctrl+r") && showingHistory && list[index]?.saved) return done({ ...list[index], rename: true });
				else if (!typeQuery(data)) return;
				tui.requestRender();
			},
			handleMouse(event) {
				if (event.type === "wheel" && event.wheelDelta) move(event.wheelDelta);
				else if (event.type !== "click" || event.button !== "left") return;
				else if (event.y > visible + 1) return;
				else if (event.y > 1) select(list[start + event.y - 2]);
				else if (event.y === 0) {
					const text = header();
					const hit = (word: string) => event.x >= text.indexOf(word) && event.x < text.indexOf(word) + word.length;
					if (hit("sessions")) setTab(false);
					else if (hit("history")) setTab(true);
					else if (hit("close")) done(undefined);
				}
				return { handled: true };
			},
		}, theme);
	}, { overlay: true, overlayOptions: { anchor: "top-right", width: 62, margin: 1 }, blocked: { kind: "question", message: "pick a session" } });

	const session = choice?.saved;
	if (!session) return choice?.target;
	if (choice?.rename) {
		const name = (await ctx.ui.input("rename session", session.name || "new name"))?.trim();
		if (!name) return;
		if (session.path === ctx.sessionManager.getSessionFile()) pi.setSessionName(name);
		else SessionManager.open(session.path).appendSessionInfo(name);
	} else if (session.path !== ctx.sessionManager.getSessionFile()) {
		if (!ctx.isIdle()) { ctx.ui.notify("finish the current run before resuming a saved session.", "info"); return; }
		await ctx.switchSession(session.path);
	}
}
