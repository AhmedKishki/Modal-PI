import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { decodePrintableKey, isKeyRelease, matchesKey, type TUI } from "@earendil-works/pi-tui";

type SearchOverlay = {
	setHidden(hidden: boolean): void;
};
type Fullscreen = TUI & {
	scrollBy?(lines: number): void;
	scrollToTop?(): void;
	scrollToBottom?(): void;
	getPrimaryScrollView?(): { viewportHeight: number } | undefined;
	toggleSearch?(): void;
	closeSearch?(): void;
	updateSearchQuery?(query: string): void;
	navigateSearch?(direction: number): void;
	activeSearch?: { query: string; overlay?: SearchOverlay };
};
type State = { active: boolean; searching: boolean; query: string };
const STATE_KEY = Symbol.for("pi-loadout.navigation");
const state: State = ((globalThis as Record<symbol, State | undefined>)[STATE_KEY] ??= { active: false, searching: false, query: "" });
let currentTui: Fullscreen | undefined;

/** Navigation state is shared with the footer through the process-wide symbol. */
export function navigationState(): Readonly<State> {
	return state;
}

/** Whether keyboard transcript navigation is active. */
export function isNavigating(): boolean {
	return state.active;
}

function setNavigating(active: boolean, tui = currentTui) {
	state.active = active;
	if (!active) {
		state.searching = false;
		state.query = "";
	}
	tui?.requestRender();
}

function fullscreen(tui: TUI): Fullscreen | undefined {
	const candidate = tui as Fullscreen;
	return typeof candidate.scrollBy === "function" ? candidate : undefined;
}

function closeSearch(tui: TUI) {
	const screen = fullscreen(tui);
	screen?.closeSearch?.();
	state.searching = false;
	state.query = "";
	tui.requestRender();
}

function searchWindow(tui: TUI): Fullscreen | undefined {
	const screen = fullscreen(tui);
	if (!screen?.toggleSearch) return undefined;
	if (!screen.activeSearch) {
		screen.toggleSearch();
		// Reuse Pi's search index and highlighting without its separate input overlay.
		// Our editor owns the query and the viewport keeps returning to navigation keys.
		(screen.activeSearch as Fullscreen["activeSearch"])?.overlay?.setHidden(true);
	}
	return screen;
}

function updateQuery(tui: TUI, query: string) {
	const screen = searchWindow(tui);
	state.query = query;
	screen?.updateSearchQuery?.(query);
	screen?.requestRender();
}

function startSearch(tui: TUI) {
	if (!searchWindow(tui)) return;
	tui.requestRender();
	state.active = true;
	state.searching = true;
	state.query = "";
	const screen = fullscreen(tui);
	screen?.updateSearchQuery?.("");
	screen?.requestRender();
}

class ReadingEditor extends CustomEditor {
	private pendingG = false;

	constructor(
		tui: TUI,
		theme: ConstructorParameters<typeof CustomEditor>[1],
		keybindings: ConstructorParameters<typeof CustomEditor>[2],
	) {
		super(tui, theme, keybindings, { embedWorkingStatus: true });
		currentTui = fullscreen(tui);
	}

	handleInput(data: string): void {
		if (isKeyRelease(data)) return;

		if (matchesKey(data, "alt+v")) {
			if (!fullscreen(this.tui)) return;
			if (state.active) closeSearch(this.tui);
			setNavigating(!state.active, this.tui);
			this.pendingG = false;
			return;
		}
		if (matchesKey(data, "alt+/")) {
			if (!fullscreen(this.tui)) return;
			startSearch(this.tui);
			this.pendingG = false;
			return;
		}
		if (!state.active) {
			super.handleInput(data);
			return;
		}
		if (state.searching) {
			if (matchesKey(data, "escape")) {
				closeSearch(this.tui);
				setNavigating(false, this.tui);
				return;
			}
			if (matchesKey(data, "enter")) {
				if (state.query.trim()) {
					state.searching = false;
					this.tui.requestRender();
				} else {
					closeSearch(this.tui);
					setNavigating(false, this.tui);
				}
				return;
			}
			if (matchesKey(data, "backspace")) {
				updateQuery(this.tui, Array.from(state.query).slice(0, -1).join(""));
				return;
			}
			const printable = decodePrintableKey(data) ?? (data.length === 1 && data.charCodeAt(0) >= 32 ? data : undefined);
			if (printable !== undefined) updateQuery(this.tui, state.query + printable);
			return;
		}

		const screen = fullscreen(this.tui);
		if (!screen) {
			setNavigating(false, this.tui);
			super.handleInput(data);
			return;
		}
		const viewport = screen.getPrimaryScrollView?.()?.viewportHeight ?? Math.max(1, this.tui.terminal.rows - 5);
		const half = Math.max(1, Math.floor(viewport / 2));
		const page = Math.max(1, viewport - 2);
		const pending = this.pendingG;
		this.pendingG = false;

		if (matchesKey(data, "escape")) {
			closeSearch(this.tui);
			setNavigating(false, this.tui);
			return;
		}
		if (matchesKey(data, "ctrl+d")) { screen.scrollBy?.(half); return; }
		if (matchesKey(data, "ctrl+u")) { screen.scrollBy?.(-half); return; }
		if (matchesKey(data, "ctrl+f")) { screen.scrollBy?.(page); return; }
		if (matchesKey(data, "ctrl+b")) { screen.scrollBy?.(-page); return; }
		if (matchesKey(data, "j")) { screen.scrollBy?.(1); return; }
		if (matchesKey(data, "k")) { screen.scrollBy?.(-1); return; }
		if (matchesKey(data, "shift+g") || data === "G") { screen.scrollToBottom?.(); return; }
		if (matchesKey(data, "g")) {
			if (pending) screen.scrollToTop?.();
			else this.pendingG = true;
			return;
		}
		if (matchesKey(data, "/")) {
			startSearch(this.tui);
			return;
		}
		if (matchesKey(data, "n")) { screen.navigateSearch?.(1); return; }
		if (matchesKey(data, "shift+n") || data === "N") { screen.navigateSearch?.(-1); return; }

		// Ignore printable keys while navigating so drafts cannot change.
		// Keep app controls (Ctrl+C, Ctrl+O, ...) available.
		if (decodePrintableKey(data) !== undefined || (data.length === 1 && data.charCodeAt(0) >= 32)) return;
		super.handleInput(data);
	}
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		ctx.ui.setEditorComponent((tui, theme, keybindings) => new ReadingEditor(tui, theme, keybindings));
	});

	pi.on("session_shutdown", () => {
		closeSearchOnShutdown();
	});
}

function closeSearchOnShutdown() {
	currentTui?.closeSearch?.();
	state.active = false;
	state.searching = false;
	state.query = "";
	currentTui = undefined;
}
