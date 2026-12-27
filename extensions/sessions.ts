import { SessionManager, type ExtensionAPI, type ExtensionCommandContext, type SessionInfo } from "@earendil-works/pi-coding-agent";
import { decodePrintableKey, fuzzyFilter, matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

type Choice = { label: string; search: string; target?: string; saved?: SessionInfo };

async function history(ctx: ExtensionCommandContext): Promise<Choice[]> {
	const lists = await Promise.all([SessionManager.listAll(), SessionManager.listAll(ctx.sessionManager.getSessionDir())]);
	const unique = new Map(lists.flat().map((session) => [session.path, session]));
	return [...unique.values()].sort((a, b) => b.modified.getTime() - a.modified.getTime()).map((saved) => {
		const name = saved.name || saved.firstMessage.split(/\r?\n/, 1)[0] || "untitled";
		const label = `${name} · ${saved.cwd}`;
		return { label, search: `${label} ${saved.id}`, saved };
	});
}

/** Live choices hand off the terminal. Only history may replace the current conversation. */
export async function pickSession(pi: ExtensionAPI, ctx: ExtensionCommandContext, live: Record<string, string>, current?: string): Promise<string | undefined> {
	const sessions: Choice[] = [
		{ label: "+ new session", search: "+ new session", target: "new" },
		...Object.entries(live).map(([id, status]) => {
			const label = `${id === current ? "▶ " : "  "}${status}`;
			return { label, search: `${id} ${status}`, target: id };
		}),
		{ label: "detach", search: "detach", target: "detach" },
	];
	const choice = await ctx.ui.custom<(Choice & { rename?: boolean }) | undefined>((tui, theme, keys, done) => {
		let saved: Choice[] | undefined;
		let showingHistory = !current;
		let query = "";
		let index = 0;
		let start = 0;
		let visible = 0;
		let tabs = { sessions: 0, sessionsEnd: 0, history: 0, historyEnd: 0, close: 0, closeEnd: 0 };
		const items = () => showingHistory ? saved ?? [] : sessions;
		const shown = () => fuzzyFilter(items(), query, (item) => item.search);
		const move = (step: number) => { index = Math.max(0, Math.min(shown().length - 1, index + step)); };
		function setQuery(value: string) {
			query = value;
			index = 0;
		}
		function setTab(toHistory: boolean) {
			if (!current && !toHistory) {
				ctx.ui.notify("start with bare pi for live sessions.", "info");
				return;
			}
			showingHistory = toHistory;
			index = 0;
			// Don't make switching wait for a scan of every saved conversation.
			if (toHistory && !saved) {
				saved = [];
				history(ctx).then((rows) => { saved = rows; }, () => { saved = []; ctx.ui.notify("could not load history.", "error"); })
					.finally(() => tui.requestRender());
			}
		}
		if (showingHistory) setTab(true);
		function select(item?: Choice) {
			if (item?.target || item?.saved) done(item);
		}
		function typeQuery(data: string) {
			const printable = decodePrintableKey(data) ?? (data.length === 1 && data.charCodeAt(0) >= 32 ? data : undefined);
			if (printable === undefined) return false;
			setQuery(query + printable);
			return true;
		}
		return {
			invalidate() {},
			render(width) {
				const list = shown();
				if (index >= list.length) index = Math.max(0, list.length - 1);
				const page = Math.max(1, Math.min(18, tui.terminal.rows - 6));
				start = Math.floor(index / page) * page;
				const liveCount = Math.max(0, sessions.length - 2);
				const historyCount = saved ? saved.length : "…";
				const header = `sessions ${liveCount}  history ${historyCount}  close`;
				const labels = list.slice(start, start + page).map((item) => item.label);
				visible = labels.length;
				if (!labels.length) labels.push(showingHistory ? "no saved sessions" : "no matches");
				const hint = showingHistory ? "↑↓ move · enter resume · ctrl+r rename · tab sessions · esc" : "↑↓ move · enter open · tab history · alt+n new · esc";
				tabs = {
					sessions: header.indexOf("sessions"),
					sessionsEnd: header.indexOf("sessions") + "sessions".length,
					history: header.indexOf("history"),
					historyEnd: header.indexOf("history") + "history".length,
					close: header.indexOf("close"),
					closeEnd: header.indexOf("close") + "close".length,
				};
				return [header, `filter: ${query}`, ...labels, hint].map((text, i) => {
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
				else if (keys.matches(data, "tui.select.pageUp")) move(-Math.max(1, Math.min(18, tui.terminal.rows - 6)));
				else if (keys.matches(data, "tui.select.pageDown")) move(Math.max(1, Math.min(18, tui.terminal.rows - 6)));
				else if (keys.matches(data, "tui.select.confirm")) return select(shown()[index]);
				else if (matchesKey(data, "alt+n") && current) return done(sessions[0]);
				else if (matchesKey(data, "backspace") || keys.matches(data, "tui.editor.deleteCharBackward")) setQuery(Array.from(query).slice(0, -1).join(""));
				else if (matchesKey(data, "ctrl+r") && showingHistory && shown()[index]?.saved) return done({ ...shown()[index], rename: true });
				else if (!typeQuery(data)) return;
				tui.requestRender();
			},
			handleMouse(event) {
				if (event.type === "wheel" && event.wheelDelta) move(event.wheelDelta);
				else if (event.type !== "click" || event.button !== "left") return;
				else if (event.y > visible + 1) return;
				else if (event.y > 1) select(shown()[start + event.y - 2]);
				else if (event.y === 0) {
					if (event.x >= tabs.sessions && event.x < tabs.sessionsEnd) setTab(false);
					else if (event.x >= tabs.history && event.x < tabs.historyEnd) setTab(true);
					else if (event.x >= tabs.close && event.x < tabs.closeEnd) done(undefined);
				}
				return { handled: true };
			},
		};
	}, { overlay: true, overlayOptions: { anchor: "top-right", width: 58, margin: 1 }, blocked: { kind: "question", message: "pick a session" } });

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
