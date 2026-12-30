import { CustomEditor, UserMessageComponent, type ExtensionAPI, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import {
	CURSOR_MARKER, decodePrintableKey, isKeyRelease, parseKey, renderFakeCursor, truncateToWidth, visibleWidth,
	type AutocompleteProvider, type Component, type OverlayHandle, type ScrollView, type TUI,
} from "@earendil-works/pi-tui";
import { CommandLine, commandCompletions, runCommand } from "./command-line.ts";
import { needsRouter, startRouter } from "./llama.ts";
import { PromptEditor } from "./prompt-editor.ts";
import { framed } from "./frame.ts";
import { plain, TranscriptSearch } from "./transcript-search.ts";
import { cellAt, findChar, wordMotion, yankRange, type Find } from "./transcript-motions.ts";

// Pi 1.12 exposes selection copying, but not the rendered rows or a keyboard
// selection setter. Use the same document coordinates as its mouse selection.
type Point = { row: number; col: number };
type Endpoint = Point & { scrollView: ScrollView; boundary: boolean };
type Screen = TUI & {
	currentLayout?: { primaryScrollView?: ScrollView };
	selectionAnchor?: Endpoint;
	selectionFocus?: Endpoint;
	hasActiveSelection(): boolean;
	resetTextSelection(): void;
	copyActiveSelectionToClipboard(): Promise<boolean>;
};
type RenderedLines = {
	width: number;
	height: number;
	joinLines(): readonly string[];
	anchorAt(row: number): { component: Component } | undefined;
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
const textStart = (line: string) => visibleWidth(plain(line).match(/^\s*/)?.[0] ?? "");

// Pi marks both replies and prompts with OSC 133. Stop at the first text row
// of a user message, not its padding or the assistant's next response.
function promptRow({ layout, lines }: Transcript, row: number, step: number) {
	for (let i = row + step - 1; i >= 0 && i < lines.length - 1; i += step) {
		if (lines[i].startsWith("\x1b]133;A") && layout.anchorAt(i)?.component instanceof UserMessageComponent) return i + 1;
	}
}

function lastPrompt(doc: Transcript) {
	const row = promptRow(doc, doc.lines.length, -1);
	if (row !== undefined) return { row, component: doc.layout.anchorAt(row)?.component };
}

// The first text row under the last prompt. Pi announces a prompt before showing it,
// so `previous` tells whether the last prompt on screen is the new one yet.
function replyRow(doc: Transcript, previous?: Component) {
	const prompt = lastPrompt(doc);
	if (!prompt || prompt.component === previous) return;
	const promptEnd = doc.lines.findIndex((line, i) => i >= prompt.row && line.startsWith("\x1b]133;B"));
	const row = doc.lines.findIndex((line, i) => i > promptEnd && plain(line).trim());
	if (row >= 0) return row;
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

class ModalEditor extends PromptEditor {
	private row = -1;
	private column = 0;
	private top = 0;
	private height = 0;
	private layout?: RenderedLines;
	private selection?: Point & { visual: boolean; linewise: boolean; pastEnd: boolean };
	private pending = "";
	private lastFind?: Find;
	private awaitingReply?: { previousPrompt?: Component };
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
		this.commandInput = new CommandLine(screen, theme, bindings, async text => {
			this.input = undefined;
			if (needsRouter(text)) {
				this.screen.requestRender();
				await startRouter(this.pi, this.ui);
			}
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
		if (this.awaitingReply) return this.goToReply(doc, this.awaitingReply.previousPrompt);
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
			if (this.selection.linewise) {
				const last = Math.max(row, this.row);
				this.screen.selectionAnchor = { scrollView: view, row: Math.min(row, this.row), col: 0, boundary: true };
				this.screen.selectionFocus = { scrollView: view, row: last, col: visibleWidth(lines[last]), boundary: true };
				return;
			}
			const cell = cellAt(plain(lines[this.row]), this.column);
			// Shift extends to a boundary; visual mode includes the cell under the cursor.
			const single = visual && row === this.row && col === cell.col;
			this.screen.selectionAnchor = { scrollView: view, row, col, boundary: !visual };
			this.screen.selectionFocus = { scrollView: view, row: this.row, boundary: !visual || single,
				col: cell.col + (pastEnd || single ? cell.width : 0) };
		}
	}

	/** A sent prompt makes the old reading position obsolete. */
	promptSent(startsRun: boolean) {
		// A queued prompt can arrive while the user is reading. Don't move the cursor then.
		if (this.mode === "normal" && !startsRun) return;
		const doc = transcript(this.screen);
		this.awaitingReply = { previousPrompt: doc && lastPrompt(doc)?.component };
		if (this.mode === "normal") this.clearSelection();
		else doc?.view.scrollToEnd();
	}

	private goToReply(doc: Transcript, previousPrompt?: Component) {
		const reply = replyRow(doc, previousPrompt);
		if (reply !== undefined) this.awaitingReply = undefined;
		// Until the reply arrives, wait on the last line, where the view follows new output.
		this.row = reply ?? doc.lines.length - 1;
		this.column = textStart(doc.lines[this.row]);
		this.place(doc, this.row);
	}

	private clearSelection() {
		this.selection = undefined;
		this.screen.resetTextSelection();
	}

	private yankText(view: ScrollView, text: string, col: number, keys: string) {
		const range = yankRange(text, col, keys);
		if (!range || range.start >= range.end) return;
		const point = { scrollView: view, row: this.row, boundary: true };
		this.screen.selectionAnchor = { ...point, col: range.start };
		this.screen.selectionFocus = { ...point, col: range.end };
		// Pi snapshots the text before awaiting the clipboard. Don't move the reading cursor.
		void this.screen.copyActiveSelectionToClipboard();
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

	private activateNormal(doc: Transcript) {
		if (this.cursor) return;
		const { view, lines } = doc;
		if (this.awaitingReply) this.goToReply(doc, this.awaitingReply.previousPrompt);
		else {
			if (this.row < 0 || this.row >= lines.length) {
				this.row = Math.max(0, Math.min(lines.length, view.scrollTop + view.viewportHeight) - 1);
				this.column = textStart(lines[this.row]);
			}
			this.place(doc);
		}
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
		this.pending = "";
		this.layout = undefined;
		const view = transcript(this.screen)?.view;
		view?.scrollTo(view.scrollTop); // Restore Pi's ordinary follow behaviour at the bottom.
		this.screen.requestRender();
	}

	private enterNormal() {
		if (this.mode === "normal") return;
		this.deselectPrompt();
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
		this.awaitingReply = undefined;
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
		this.popup = this.screen.showOverlay(framed({ invalidate() {}, render: (width: number) => search.preview(width) }, this.ui.theme),
			{ nonCapturing: true, anchor: "center", width: "76%", minWidth: 40, margin: 1 });
	}

	handleInput(data: string) {
		if (isKeyRelease(data)) return;
		this.welcome = false;
		// A shifted key arrives as "G" or, with the Kitty protocol, as an escape sequence. Read both as "G".
		const key = decodePrintableKey(data) ?? parseKey(data);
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
		this.normalInput(data, key);
	}

	private normalInput(data: string, key = "") {
		const pending = this.pending;
		this.pending = "";
		if (key === "alt+v") return this.enterInsert();
		if (key === "ctrl+c") return this.onEscape?.();
		if (pending && key === "escape") return;
		// y, f, F, t and T use the next key as their argument. g only waits for a second g.
		const argument = pending !== "" && pending !== "g";
		if (!argument) switch (key) {
			case "i": return this.enterInsert();
			case "/": case "!": return this.openCommand(key);
			case "?": case "alt+/": return this.openSearch();
		}
		const doc = transcript(this.screen);
		if (!doc) return;
		if (!this.cursor) this.activateNormal(doc);
		if (key === "escape") {
			this.search = undefined;
			this.clearSelection();
			return this.place(doc);
		}
		this.sync(doc);
		this.awaitingReply = undefined;
		const text = plain(doc.lines[this.row]);
		const { col } = cellAt(text, this.column);

		if (pending === "y" && key === "i") { this.pending = "yi"; return; }
		if (pending.startsWith("y")) return this.yankText(doc.view, text, col, pending + key);
		if (argument) {
			const char = decodePrintableKey(data) ?? data;
			if (!/^\P{Cc}$/u.test(char)) return;
			this.lastFind = { char, step: pending === "f" || pending === "t" ? 1 : -1, till: pending.toLowerCase() === "t" };
			this.column = findChar(text, col, this.lastFind, false) ?? this.column;
			return this.moved(doc, doc.view.scrollTop);
		}
		switch (key) {
			case "n": return this.jump(1);
			case "N": return this.jump(-1);
			case "v": case "V": return this.toggleVisual(doc, col, key === "V");
			case "o": return this.swapEnds(doc, col);
			case "y":
				if (this.selection || this.screen.hasActiveSelection()) return void this.copy();
				this.pending = key;
				return;
			case "f": case "F": case "t": case "T":
				this.pending = key;
				return;
			case "g":
				if (pending === "g") break;
				this.pending = key;
				return;
		}

		const shift = key.match(/^shift\+(left|right|up|down|home|end)$/)?.[1];
		const start = { row: this.row, col };
		const top = this.move(shift ?? key, doc, text, col);
		if (top === undefined) return this.appAction(data);
		if (!shift) return this.moved(doc, top);
		if (!this.selection) {
			this.screen.resetTextSelection();
			// Shift+Home from the last character includes that character.
			const width = visibleWidth(text);
			if (shift === "home" && col + cellAt(text, col).width === width) start.col = width;
			this.selection = { ...start, visual: false, linewise: false, pastEnd: false };
		}
		this.moved(doc, top, true, shift === "end" || (shift === "right" && this.column === col));
	}

	/** Move the cursor. Returns the new top row of the view, or undefined if the key has nowhere to go. */
	private move(key: string, doc: Transcript, text: string, col: number) {
		const { lines, view } = doc;
		const half = Math.max(1, Math.floor(view.viewportHeight / 2));
		const page = Math.max(1, view.viewportHeight - 2);
		const scroll = (rows: number) => { this.row += rows; return view.scrollTop + rows; };
		switch (key) {
			case "ctrl+d": return scroll(half);
			case "ctrl+u": return scroll(-half);
			case "ctrl+f": return scroll(page);
			case "ctrl+b": return scroll(-page);
			case "{": case "}": {
				const target = promptRow(doc, this.row, key === "{" ? -1 : 1);
				if (target === undefined) return;
				this.row = target;
				this.column = textStart(lines[target]);
				return target;
			}
			case "down": case "j": this.row++; break;
			case "up": case "k": this.row--; break;
			case "g": this.row = 0; break;
			case "G": this.row = lines.length - 1; break;
			case "left": case "h": this.column = this.selection?.pastEnd ? col : cellAt(text, col - 1).col; break;
			case "right": case "l": this.column = cellAt(text, col + cellAt(text, col).width).col; break;
			case "home": case "0": this.column = 0; break;
			case "end": case "$": this.column = cellAt(text, Infinity).col; break;
			case "^": this.column = textStart(text); break;
			case "w": case "b": case "e": {
				const target = wordMotion(lines, this.row, col, key);
				if (!target) return;
				this.row = target.row;
				this.column = target.col;
				break;
			}
			case ";": case ",": {
				if (!this.lastFind) return;
				const step = key === ";" ? this.lastFind.step : -this.lastFind.step;
				this.column = findChar(text, col, { ...this.lastFind, step }, true) ?? this.column;
				break;
			}
			default: return;
		}
		return view.scrollTop;
	}

	/** Show the cursor after a move. A plain move ends a Shift selection and extends a visual one. */
	private moved(doc: Transcript, top: number, shift = false, pastEnd = false) {
		if (this.selection && !shift && !this.selection.visual) this.clearSelection();
		if (this.selection) this.selection.pastEnd = pastEnd;
		this.place(doc, top);
		this.screen.requestRender();
	}

	private toggleVisual(doc: Transcript, col: number, linewise: boolean) {
		if (!this.selection) {
			this.screen.resetTextSelection();
			this.selection = { row: this.row, col, visual: true, linewise, pastEnd: false };
		} else if (this.selection.visual && this.selection.linewise !== linewise) {
			this.selection.linewise = linewise;
		} else this.clearSelection();
		this.moved(doc, doc.view.scrollTop);
	}

	private swapEnds(doc: Transcript, col: number) {
		if (!this.selection?.visual) return;
		const fixed = { row: this.row, col };
		this.row = this.selection.row;
		this.column = this.selection.col;
		Object.assign(this.selection, fixed);
		this.moved(doc, doc.view.scrollTop);
	}

	/** Allow app and session controls, but never submit or edit a hidden draft. */
	private appAction(data: string) {
		if (this.onExtensionShortcut?.(data)) return;
		for (const [action, handler] of this.actionHandlers) {
			const editsDraft = action.startsWith("app.message.") || action === "app.editor.external" || action === "app.clear";
			if (!editsDraft && this.bindings.matches(data, action)) return handler();
		}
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
	pi.on("before_agent_start", event => { if (event.messageType === "user") editor?.promptSent(true); });
	pi.on("message_start", event => { if (event.message.role === "user") editor?.promptSent(false); });
	pi.on("session_shutdown", () => { editor?.leave(); editor = undefined; });
}
