import { SessionManager, type ExtensionAPI, type ExtensionCommandContext, type SessionInfo } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

type Choice = { label: string; target?: string; saved?: SessionInfo };

async function history(ctx: ExtensionCommandContext): Promise<Choice[]> {
	const lists = await Promise.all([SessionManager.listAll(), SessionManager.listAll(ctx.sessionManager.getSessionDir())]);
	const unique = new Map(lists.flat().map((session) => [session.path, session]));
	return [...unique.values()].sort((a, b) => b.modified.getTime() - a.modified.getTime()).map((saved) => ({
		label: `${saved.name || saved.firstMessage.split(/\r?\n/, 1)[0] || "Untitled"} · ${saved.cwd}`,
		saved,
	}));
}

/** Live choices hand off the terminal. Only History may replace the current conversation. */
export async function pickSession(pi: ExtensionAPI, ctx: ExtensionCommandContext, live: Record<string, string>, current?: string): Promise<string | undefined> {
	const sessions: Choice[] = [
		{ label: "+ New session", target: "new" },
		...Object.entries(live).map(([id, label]) => ({
			label: id === current ? `▶ ${label.replace(" [attached]", "")}` : `  ${label}`,
			target: id,
		})),
		{ label: "Detach", target: "detach" },
	];
	const choice = await ctx.ui.custom<(Choice & { rename?: boolean }) | undefined>((tui, theme, keys, done) => {
		let saved: Choice[] | undefined;
		let showingHistory = !current;
		let index = 0;
		let start = 0;
		let visible = 0;
		const items = () => showingHistory ? saved ?? [] : sessions;
		const move = (step: number) => { index = Math.max(0, Math.min(items().length - 1, index + step)); };
		function setTab(toHistory: boolean) {
			if (!current && !toHistory) {
				ctx.ui.notify("Start with bare pi for live sessions.", "info");
				return;
			}
			showingHistory = toHistory;
			index = 0;
			// Don't make switching wait for a scan of every saved conversation.
			if (toHistory && !saved) {
				saved = [{ label: "Loading…" }];
				history(ctx).then((rows) => { saved = rows; }, () => { saved = [{ label: "Could not load history" }]; })
					.finally(() => tui.requestRender());
			}
		}
		if (showingHistory) setTab(true);
		function select(item?: Choice) {
			if (item?.target || item?.saved) done(item);
		}
		return {
			invalidate() {},
			render(width) {
				const list = items();
				const page = Math.max(1, Math.min(18, tui.terminal.rows - 4));
				start = Math.floor(index / page) * page;
				const header = showingHistory ? "[Sessions]  [HISTORY]  [Close]" : "[SESSIONS]  [History]  [Close]";
				const hint = showingHistory ? "Enter resume · r rename" : "Enter select · Alt+N new";
				const labels = list.slice(start, start + page).map((item) => item.label);
				visible = labels.length;
				if (!list.length) labels.push("No saved sessions");
				return [header, ...labels, `${hint} · Tab change · Esc close`].map((text, i) => {
					const clean = truncateToWidth(text.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, " "), width);
					const padded = clean + " ".repeat(Math.max(0, width - visibleWidth(clean)));
					return theme.bg(i === index - start + 1 ? "selectedBg" : "toolPendingBg", i ? padded : theme.fg("accent", padded));
				});
			},
			handleInput(data) {
				if (keys.matches(data, "tui.select.cancel")) return done(undefined);
				if (matchesKey(data, "tab")) setTab(!showingHistory);
				else if (keys.matches(data, "tui.select.up")) move(-1);
				else if (keys.matches(data, "tui.select.down")) move(1);
				else if (keys.matches(data, "tui.select.confirm")) return select(items()[index]);
				else if (matchesKey(data, "alt+n") && current) return done(sessions[0]);
				else if (matchesKey(data, "r") && items()[index]?.saved) return done({ ...items()[index], rename: true });
				else return;
				tui.requestRender();
			},
			handleMouse(event) {
				if (event.type === "wheel" && event.wheelDelta) move(event.wheelDelta);
				else if (event.type !== "click" || event.button !== "left") return;
				else if (event.y > visible) return;
				else if (event.y > 0) select(items()[start + event.y - 1]);
				else if (event.x < 10) setTab(false);
				else if (event.x >= 12 && event.x < 21) setTab(true);
				else if (event.x >= 23 && event.x < 30) done(undefined);
				return { handled: true };
			},
		};
	}, { overlay: true, overlayOptions: { anchor: "top-right", width: 58, margin: 1 }, blocked: { kind: "question", message: "Pick a session" } });

	const session = choice?.saved;
	if (!session) return choice?.target;
	if (choice?.rename) {
		const name = (await ctx.ui.input("Rename session", session.name || "New name"))?.trim();
		if (!name) return;
		if (session.path === ctx.sessionManager.getSessionFile()) pi.setSessionName(name);
		else SessionManager.open(session.path).appendSessionInfo(name);
	} else if (session.path !== ctx.sessionManager.getSessionFile()) {
		if (!ctx.isIdle()) { ctx.ui.notify("Finish the current run before resuming a saved session.", "info"); return; }
		await ctx.switchSession(session.path);
	}
}
