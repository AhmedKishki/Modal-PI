import { CustomEditor, type ExtensionAPI, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import {
	CURSOR_MARKER, isKeyRelease, parseKey, renderFakeCursor, truncateToWidth, visibleWidth,
	type AutocompleteProvider, type Component, type OverlayHandle, type ScrollView, type TUI,
} from "@earendil-works/pi-tui";
import { CommandLine, commandCompletions, runCommand } from "./command-line.ts";
import { plain, TranscriptSearch } from "./transcript-search.ts";

// Pi 1.12 exposes selection copying, but not the rendered rows or a keyboard
// selection setter. Use the same document coordinates as its mouse selection.
type Point = { row: number; col: number };
type Endpoint = Point & { scrollView: ScrollView; boundary: boolean };
type Screen = TUI & {
	currentLayout?: { primaryScrollView?: ScrollView };
	selectionAnchor?: Endpoint;
	selectionFocus?: Endpoint;
	resetTextSelection(): void;
	copyActiveSelectionToClipboard(): Promise<boolean>;
};
type RenderedLines = {
	width: number;
	height: number;
	joinLines(): readonly string[];
	anchorAt(row: number): unknown;
	rowOf(anchor: unknown): number | undefined;
};
function transcript(tui: Screen) {
	const view = tui.currentLayout?.primaryScrollView;
	if (!view?.viewportHeight) return;
	const layout = (view.children[0] as Component & { childLines?: RenderedLines })?.childLines;
	if (layout) return { view, layout, lines: layout.joinLines() };
}
type Transcript = NonNullable<ReturnType<typeof transcript>>;
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(n, high));
const graphemes = new Intl.Segmenter();

// A preferred screen column survives short lines. Never land inside a wide glyph.
function cellAt(text: string, preferred: number) {
	let col = 0;
	let cell = { col, text: " ", width: 1 };
	for (const { segment } of graphemes.segment(text)) {
		const width = visibleWidth(segment);
		if (!width) continue;
		cell = { col, text: segment, width };
		col += width;
		if (col > preferred) break;
	}
	return cell;
}

// A non-capturing overlay paints just the requested cells, not an entire row.
type Mark = Point & { text: string };
function marker(tui: Screen, locate: (doc: Transcript) => Mark | undefined) {
	let mark: Mark | undefined;
	return tui.showOverlay({ invalidate() {}, render: () => mark ? [mark.text] : [] }, {
		nonCapturing: true,
		get row() { return mark?.row; },
		get col() { return mark?.col; },
		get width() { return mark && visibleWidth(mark.text); },
		visible: () => {
			const doc = transcript(tui);
			if (!doc) return false;
			mark = locate(doc);
			return !!mark && mark.row >= 0 && mark.row < doc.view.viewportHeight;
		},
	});
}

class ModalEditor extends CustomEditor {
	private row = -1;
	private column = 0;
	private top = 0;
	private height = 0;
	private layout?: RenderedLines;
	private selection?: Point & { visual: boolean; pastEnd: boolean };
	private pendingG = false;
	private mode: "normal" | "insert" = "normal";
	private cursor?: OverlayHandle;
	private highlight?: OverlayHandle;
	private popup?: OverlayHandle;
	private search?: TranscriptSearch;
	private input?: CommandLine | TranscriptSearch;
	private commandInput: CommandLine;
	private dispatching = false;
	private provider?: AutocompleteProvider;

	constructor(private screen: Screen, theme: ConstructorParameters<typeof CustomEditor>[1],
		private bindings: ConstructorParameters<typeof CustomEditor>[2], private ui: ExtensionUIContext, private pi: ExtensionAPI,
		private welcome: boolean) {
		super(screen, theme, bindings, { embedWorkingStatus: true });
		this.commandInput = new CommandLine(screen, theme, bindings, text => {
			this.input = undefined;
			runCommand(text, this.pi, this.ui, command => this.submitLocal(command));
			this.screen.requestRender();
		});
	}

	setWorkingStatusIndicator(indicator: Parameters<CustomEditor["setWorkingStatusIndicator"]>[0]) {
		super.setWorkingStatusIndicator(indicator);
		this.commandInput.setWorkingStatusIndicator(indicator);
	}

	protected renderBottomBorder(width: number, hiddenLineCount: number) {
		const border = plain(super.renderBottomBorder(width, hiddenLineCount));
		const label = truncateToWidth(" insert ", width, "");
		const fill = Math.max(0, width - visibleWidth(label));
		return this.borderColor(truncateToWidth(border, fill, "").padEnd(fill, " ") + label);
	}

	render(width: number) {
		if (this.mode === "insert") return super.render(width);
		if (!this.cursor) {
			const doc = transcript(this.screen);
			if (doc) this.activateNormal(doc);
		}
		this.commandInput.focused = this.focused && this.input === this.commandInput;
		const lines = this.commandInput.render(width);
		if (this.welcome) {
			const text = width < 52 ? "i prompt · esc normal · / command" : "i prompt (insert) · esc normal · / command · /help";
			lines[1] = this.ui.theme.fg("dim", truncateToWidth(text, width, "", true));
		}
		// Editor draws a fake cursor even without focus; only show it while editing a command.
		return this.commandInput.focused ? lines : lines.map(line => line.replace(/\x1b_pi:\/?fc\x07/g, ""));
	}

	get capturesViewportInput() { return (this.mode === "normal" && !!this.input) || super.capturesViewportInput; }

	handleMouse(event: Parameters<CustomEditor["handleMouse"]>[0]) {
		if (this.mode === "insert") return super.handleMouse(event);
		return this.input?.handleMouse(event);
	}

	setAutocompleteProvider(provider: AutocompleteProvider) {
		this.provider = provider;
		this.commandInput.setAutocompleteProvider(commandCompletions(provider, this.pi));
		// Keep file completion, but never turn a literal /path or /command into a slash command.
		super.setAutocompleteProvider({
			triggerCharacters: provider.triggerCharacters,
			getSuggestions: (lines, row, col, options) => lines[0]?.trimStart().startsWith("/") && !options.force
				? Promise.resolve(null) : provider.getSuggestions(lines, row, col, options),
			applyCompletion: provider.applyCompletion.bind(provider),
			shouldTriggerFileCompletion: provider.shouldTriggerFileCompletion?.bind(provider),
		});
	}

	private promptInput(data: string) {
		// Pi 1.12's onChange only selects the !-shell border. This editor never does so in prompt mode.
		this.onChange = undefined;
		const followUp = this.bindings.matches(data, "app.message.followUp");
		const literal = (text: string) => {
			this.addToHistory(text);
			this.pi.sendUserMessage(text, { expandPromptTemplates: false, deliverAs: followUp ? "followUp" : "steer" });
		};
		if (followUp && /^[!/]/.test(this.getExpandedText().trimStart())) {
			const text = this.getExpandedText().trim();
			this.setText("");
			return literal(text);
		}
		// Let the real editor handle paste expansion, multiline editing and normal submission.
		const submit = this.onSubmit;
		this.onSubmit = text => /^[!/]/.test(text) ? literal(text) : submit?.(text);
		try { super.handleInput(data); } finally { this.onSubmit = submit; }
	}

	// Native local handlers synchronously clear the editor or add !! to its prompt history.
	// The actual prompt and its insertion point must survive both operations.
	setText(text: string) { if (!this.dispatching) super.setText(text); }
	addToHistory(text: string) { if (!this.dispatching) super.addToHistory(text); }
	private submitLocal(text: string) {
		this.dispatching = true;
		try { this.onSubmit?.(text); } finally { this.dispatching = false; }
	}

	private openCommand(prefix: "/" | "!") {
		this.commandInput.start(prefix);
		this.input = this.commandInput;
		this.screen.requestRender();
	}

	private sync(doc: Transcript) {
		const { view, layout, lines } = doc;
		const previous = this.layout;
		const sameSize = this.height === view.viewportHeight;
		// Pi handles Ctrl+End before the editor, even when the bottom is already visible.
		const jumpToEnd = layout === previous && sameSize && view.isFollowingEnd;
		if (layout === previous && sameSize && this.top === view.scrollTop && !jumpToEnd) return;
		const resizeAtEnd = previous && !sameSize && this.top + this.height >= previous.height;
		if (jumpToEnd || (previous && this.row >= previous.height - 1 && !this.selection && view.isFollowingEnd)) {
			this.row = lines.length - 1;
		} else if (previous && previous.width !== layout.width) {
			// Use Pi's content anchors for both ends of a selection on rewrap.
			const remap = (row: number) => {
				const anchor = previous.anchorAt(row);
				return anchor ? layout.rowOf(anchor) ?? row : row;
			};
			this.row = remap(this.row);
			if (this.selection) this.selection.row = remap(this.selection.row);
		} else if (layout === previous && sameSize) {
			// Wheel, PageUp/Down and prompt jumps scroll before the editor sees input.
			this.row += view.scrollTop - this.top;
		}
		this.place(doc, resizeAtEnd ? lines.length - view.viewportHeight : view.scrollTop);
	}

	private place({ view, layout, lines }: Transcript, top = view.scrollTop) {
		this.layout = layout;
		this.height = view.viewportHeight;
		this.row = clamp(this.row, 0, lines.length - 1);
		// Seeing the bottom is not the same as reading the last line.
		view.scrollTo(clamp(top, this.row - this.height + 1, this.row), {
			disableFollow: !!this.selection || this.row < lines.length - 1,
		});
		this.top = view.scrollTop;
		if (this.selection) {
			this.selection.row = clamp(this.selection.row, 0, lines.length - 1);
			const { row, col, visual, pastEnd } = this.selection;
			const cell = cellAt(plain(lines[this.row]), this.column);
			// Shift extends to a boundary; visual mode includes the cell under the cursor.
			const single = visual && row === this.row && col === cell.col;
			this.screen.selectionAnchor = { scrollView: view, row, col, boundary: !visual };
			this.screen.selectionFocus = { scrollView: view, row: this.row, boundary: !visual || single,
				col: cell.col + (pastEnd || single ? cell.width : 0) };
		}
	}

	private clearSelection() {
		this.selection = undefined;
		this.screen.resetTextSelection();
	}

	private async copy() {
		const selection = this.selection;
		const copied = await this.screen.copyActiveSelectionToClipboard();
		if (!copied || !this.cursor || this.selection !== selection) return;
		this.clearSelection();
		const doc = transcript(this.screen);
		if (doc) this.place(doc);
		this.screen.requestRender();
	}

	private activateNormal(doc: Transcript, restore = true) {
		if (this.cursor) return;
		const { view, lines } = doc;
		if (this.row < 0 || this.row >= lines.length) {
			this.row = Math.max(0, Math.min(lines.length, view.scrollTop + view.viewportHeight) - 1);
			this.column = Math.max(0, plain(lines[this.row]).search(/\S/));
		}
		if (restore) this.place(doc);
		this.highlight = marker(this.screen, ({ view }) => {
			if (!this.focused || this.input || this.selection) return;
			const hit = this.search?.match();
			if (hit) return { row: hit.row - view.scrollTop, col: hit.col, text: `\x1b[1;4m${hit.text}\x1b[22;24m` };
		});
		this.cursor = marker(this.screen, (current) => {
			if (!this.focused) return;
			this.sync(current);
			if (this.input || this.mode !== "normal" || !current.lines.length) return;
			const cell = cellAt(plain(current.lines[this.row]), this.column);
			const text = this.selection ? `\x1b[4m${cell.text}\x1b[24m` : renderFakeCursor(cell.text);
			return { row: this.row - this.top, col: cell.col, text: CURSOR_MARKER + text };
		});
	}

	private closeInput() {
		// Rebinding cancels both visible and still-pending completion requests without changing the draft.
		if (this.input === this.commandInput && this.provider) this.setAutocompleteProvider(this.provider);
		this.input = undefined;
		this.popup?.hide();
		this.popup = undefined;
		this.screen.requestRender();
	}

	private enterInsert() {
		if (this.mode === "insert") return;
		this.mode = "insert";
		this.closeInput();
		this.cursor?.hide();
		this.cursor = undefined;
		this.highlight?.hide();
		this.highlight = undefined;
		this.search = undefined;
		this.clearSelection();
		this.pendingG = false;
		this.layout = undefined;
		const view = transcript(this.screen)?.view;
		view?.scrollTo(view.scrollTop); // Restore Pi's ordinary follow behaviour at the bottom.
		this.screen.requestRender();
	}

	private enterNormal() {
		if (this.mode === "normal") return;
		this.mode = "normal";
		if (this.provider) this.setAutocompleteProvider(this.provider);
		const doc = transcript(this.screen);
		if (doc) this.activateNormal(doc);
		this.screen.requestRender();
	}

	leave() {
		if (this.mode === "insert") return;
		this.enterInsert();
		this.commandInput.setText("");
		this.input = undefined;
	}

	private jump(step: number) {
		const doc = transcript(this.screen);
		const hit = this.search?.match(step);
		if (!doc || !hit) return;
		this.closeInput();
		this.clearSelection();
		this.row = hit.row;
		this.column = hit.col;
		this.place(doc, hit.row - Math.floor(doc.view.viewportHeight / 3));
		this.screen.requestRender();
	}

	private openSearch() {
		const search = new TranscriptSearch(this.screen, () => transcript(this.screen)?.lines ?? []);
		this.input = search;
		search.focused = true;
		search.onSubmit = () => {
			if (!search.match()) return;
			this.search = search;
			this.closeInput();
			this.jump(0);
		};
		this.popup = this.screen.showOverlay({ invalidate() {}, render: width => search.preview(width) },
			{ nonCapturing: true, anchor: "center", width: "76%", minWidth: 40, margin: 1 });
	}

	handleInput(data: string) {
		if (isKeyRelease(data)) return;
		this.welcome = false;
		const key = parseKey(data);
		if (this.mode === "insert") {
			if (key === "escape" || key === "alt+v") return this.enterNormal();
			return this.promptInput(data);
		}
		if (this.input) {
			if (key === "escape" || key === "ctrl+c") return this.closeInput();
			if (key === "alt+v") return this.enterInsert();
			if (key?.startsWith("alt+") && this.onExtensionShortcut?.(data)) return;
			return this.input.handleInput(data);
		}
		const pending = this.pendingG;
		this.pendingG = false;
		if (key === "alt+v" || key === "i") return this.enterInsert();
		if (key === "/") return this.openCommand("/");
		if (key === "!" || key === "shift+1") return this.openCommand("!");
		if (key === "?" || key === "shift+/" || key === "alt+/") return this.openSearch();
		if (key === "ctrl+c") return this.onEscape?.();
		const doc = transcript(this.screen);
		if (!doc) return;
		if (!this.cursor) this.activateNormal(doc);
		if (key === "escape") {
			this.search = undefined;
			this.clearSelection();
			return this.place(doc);
		}
		this.sync(doc);
		if (key === "n") return this.jump(1);
		if (key === "N" || key === "shift+n") return this.jump(-1);
		if (key === "y") return void this.copy();

		const { lines, view } = doc;
		const row = this.row;
		const text = plain(lines[row]);
		const cell = cellAt(text, this.column);
		const shift = key?.match(/^shift\+(left|right|up|down|home|end)$/)?.[1];
		const half = Math.max(1, Math.floor(view.viewportHeight / 2));
		const page = Math.max(1, view.viewportHeight - 2);
		let scroll = 0;
		let pastEnd = false;
		switch (shift ?? key) {
			case "v": break;
			case "ctrl+d": scroll = half; break;
			case "ctrl+u": scroll = -half; break;
			case "ctrl+f": scroll = page; break;
			case "ctrl+b": scroll = -page; break;
			case "down": case "j": this.row++; break;
			case "up": case "k": this.row--; break;
			case "G": case "shift+g": this.row = lines.length - 1; break;
			case "g":
				if (!pending) { this.pendingG = true; return; }
				this.row = 0;
				break;
			case "left": case "h":
				this.column = this.selection?.pastEnd ? cell.col : cellAt(text, cell.col - 1).col;
				break;
			case "right": case "l":
				this.column = cellAt(text, cell.col + cell.width).col;
				pastEnd = !!shift && this.column === cell.col;
				break;
			case "home": case "0": this.column = 0; break;
			case "end": case "$": case "shift+4":
				this.column = cellAt(text, Infinity).col;
				pastEnd = !!shift;
				break;
			default:
				// Allow app and session controls, but never submit or edit a hidden draft.
				if (this.onExtensionShortcut?.(data)) return;
				for (const [action, handler] of this.actionHandlers) {
					if (!action.startsWith("app.message.") && action !== "app.editor.external" && action !== "app.clear" && this.bindings.matches(data, action)) return handler();
				}
				return;
		}
		if ((shift || key === "v") && !this.selection) {
			this.screen.resetTextSelection();
			const atEnd = cell.col + cell.width === visibleWidth(text);
			const col = shift === "home" && atEnd ? cell.col + cell.width : cell.col;
			this.selection = { row, col, visual: !shift, pastEnd };
		} else if (this.selection && (key === "v" || (!shift && !this.selection.visual))) {
			this.clearSelection();
		}
		if (this.selection) this.selection.pastEnd = pastEnd;
		this.row += scroll;
		this.place(doc, view.scrollTop + scroll);
		this.screen.requestRender();
	}
}

export default function (pi: ExtensionAPI) {
	let editor: ModalEditor | undefined;
	pi.on("session_start", (event, ctx) => {
		if (ctx.mode !== "tui") return;
		ctx.ui.setEditorComponent((tui, theme, bindings) => {
			if (tui.mode !== "fullscreen") return new CustomEditor(tui, theme, bindings, { embedWorkingStatus: true });
			const welcome = event.reason === "startup" && !ctx.sessionManager.getEntries().some(entry => entry.type === "message");
			editor = new ModalEditor(tui as Screen, theme, bindings, ctx.ui, pi, welcome);
			return editor;
		});
	});
	pi.on("session_shutdown", () => { editor?.leave(); editor = undefined; });
}
