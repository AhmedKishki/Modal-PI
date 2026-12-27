import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	CURSOR_MARKER, Input, isKeyRelease, matchesKey, renderFakeCursor, sliceByColumn,
	stripTerminalSequences, truncateToWidth, visibleWidth, type Component, type Focusable, type OverlayHandle,
	type ScrollView, type TUI,
} from "@earendil-works/pi-tui";

// Extensions may be loaded separately. Share only the mode with the footer.
const key = Symbol.for("pi-loadout.navigation");
const mode = ((globalThis as Record<symbol, { active: boolean }>)[key] ??= { active: false });
export function isNavigating() { return mode.active; }

// Pi 1.12 exposes scrolling but not the rendered transcript through TUI. Read the
// fullscreen frame, not the whole screen (which also contains the draft and footer).
type RenderedLines = {
	width: number;
	joinLines(): readonly string[];
	anchorAt(row: number): unknown;
	rowOf(anchor: unknown): number | undefined;
};
function transcript(tui: TUI) {
	const view = (tui as TUI & { currentLayout?: { primaryScrollView?: ScrollView } }).currentLayout?.primaryScrollView;
	if (!view?.viewportHeight) return;
	// The container already has the new lines when overlays render, even on resize.
	const layout = (view.children[0] as Component & { childLines?: RenderedLines })?.childLines;
	if (layout) return { view, layout, lines: layout.joinLines() };
}
type Transcript = NonNullable<ReturnType<typeof transcript>>;
const plain = (line = "") => stripTerminalSequences(line).trimEnd();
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

type Hit = { row: number; text: string; start: number; end: number };

// Prefer literal matches, then tighter fuzzy spans. Keep transcript order for ties.
function findHits(lines: string[], query: string) {
	const needle = query.trim().toLowerCase();
	const hits: Hit[] = [];
	if (!needle) return hits;
	lines.forEach((text, row) => {
		const lower = text.toLowerCase();
		let start = lower.indexOf(needle);
		let end = start + needle.length;
		if (start < 0) {
			end = 0;
			for (const char of needle) {
				const index = lower.indexOf(char, end);
				if (index < 0) return;
				end = index + char.length;
			}
			// Walk back from the last letter to avoid highlighting an unrelated prefix.
			start = end;
			for (const char of Array.from(needle).reverse()) start = lower.lastIndexOf(char, start - 1);
		}
		hits.push({ row, text, start, end });
	});
	return hits.sort((a, b) => (a.end - a.start) - (b.end - b.start));
}

function snippet({ text, start, end }: Hit, width: number) {
	const prefix = text.slice(0, start);
	const match = text.slice(start, end);
	const skip = Math.max(0, visibleWidth(prefix) - Math.max(0, width - visibleWidth(match) - 4));
	const left = skip ? "…" + sliceByColumn(prefix, skip + 1, width) : prefix;
	return truncateToWidth(`${left}\x1b[1;4m${match}\x1b[22;24m${text.slice(end)}`, width);
}

// A non-capturing overlay paints just the requested cells, not an entire row.
type Mark = { row: number; col: number; text: string };
function marker(tui: TUI, locate: (doc: Transcript) => Mark | undefined) {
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

class ReadingEditor extends CustomEditor {
	private row = -1;
	private column = 0;
	private top = 0;
	private height = 0;
	private layout?: RenderedLines;
	private query = "";
	private pendingG = false;
	private cursor?: OverlayHandle;
	private highlight?: OverlayHandle;
	private popup?: OverlayHandle;
	private hits: Hit[] = [];
	private selected = 0;

	render(width: number) {
		const lines = super.render(width);
		if (!mode.active) return lines;
		return lines.map((line) => line.replaceAll(CURSOR_MARKER, "").replace(/\x1b_pi:\/?fc\x07/g, ""));
	}

	private sync(doc: Transcript) {
		const { view, layout, lines } = doc;
		if (this.layout && this.layout.width !== layout.width) {
			// Use the same content anchor as Pi's ScrollView when text rewraps.
			const anchor = this.layout.anchorAt(this.row);
			if (anchor) this.row = layout.rowOf(anchor) ?? this.row;
			if (this.query) {
				this.hits = findHits(lines.map(plain), this.query);
				this.selected = clamp(this.selected, 0, this.hits.length - 1);
				this.tui.requestRender();
			}
		} else if (layout === this.layout && view.viewportHeight === this.height) {
			// Wheel, PageUp/Down and prompt jumps scroll before the editor sees input.
			this.row += view.scrollTop - this.top;
		}
		this.layout = layout;
		this.height = view.viewportHeight;
		this.top = view.scrollTop;
		this.row = clamp(this.row, 0, lines.length - 1);
		if (this.row < this.top || this.row >= this.top + this.height) this.move(doc, this.row);
	}

	private enter(doc: Transcript, restore = true) {
		if (mode.active) return;
		mode.active = true;
		const { view, lines } = doc;
		if (this.row < 0 || this.row >= lines.length) {
			this.row = Math.max(0, Math.min(lines.length, view.scrollTop + view.viewportHeight) - 1);
			while (this.row > view.scrollTop && !plain(lines[this.row])) this.row--;
			this.column = Math.max(0, plain(lines[this.row]).search(/\S/));
		}
		if (restore) this.move(doc, this.row);
		this.highlight = marker(this.tui, ({ view, lines }) => {
			const hit = this.hits[this.selected];
			if (!this.focused || !hit || plain(lines[hit.row]) !== hit.text) return;
			const col = visibleWidth(hit.text.slice(0, hit.start));
			return { row: hit.row - view.scrollTop, col, text: `\x1b[1;4m${hit.text.slice(hit.start, hit.end)}\x1b[22;24m` };
		});
		this.cursor = marker(this.tui, (current) => {
			if (!this.focused) return;
			this.sync(current);
			const cell = cellAt(plain(current.lines[this.row]), this.column);
			return { row: this.row - this.top, col: cell.col, text: CURSOR_MARKER + renderFakeCursor(cell.text) };
		});
	}

	leave() {
		this.popup?.hide();
		this.popup = undefined;
		this.cursor?.hide();
		this.highlight?.hide();
		this.hits = [];
		this.query = "";
		this.layout = undefined;
		this.pendingG = false;
		mode.active = false;
		this.tui.requestRender();
	}

	private move({ view, layout, lines }: Transcript, row: number, top = view.scrollTop) {
		this.layout = layout;
		this.height = view.viewportHeight;
		this.row = clamp(row, 0, lines.length - 1);
		view.scrollTo(clamp(top, this.row - view.viewportHeight + 1, this.row));
		this.top = view.scrollTop;
		this.tui.requestRender();
	}

	private jump(doc: Transcript, index: number) {
		if (!this.hits.length) return;
		this.selected = (index + this.hits.length) % this.hits.length;
		const hit = this.hits[this.selected];
		this.column = visibleWidth(hit.text.slice(0, hit.start));
		this.move(doc, hit.row, hit.row - Math.floor(doc.view.viewportHeight / 3));
	}

	private search(doc: Transcript) {
		this.enter(doc, false);
		const input = new Input({ prompt: "search: " });
		let source = doc.lines;
		let lines = source.map(plain);
		let results: Hit[] = [];
		let index = 0;
		const page = () => clamp(this.tui.terminal.rows - 7, 1, 7);
		const popup: Component & Focusable = {
			get focused() { return input.focused; },
			set focused(value: boolean) { input.focused = value; },
			invalidate() {},
			render: (width) => {
				const current = transcript(this.tui);
				if (current && source !== current.lines) {
					source = current.lines;
					lines = source.map(plain);
					results = findHits(lines, input.getValue());
					index = clamp(index, 0, results.length - 1);
				}
				const inner = Math.max(1, width - 4);
				const frame = (s: string) => `│ ${truncateToWidth(s, inner, "…", true)} │`;
				const rule = "─".repeat(Math.max(0, width - 2));
				const count = results.length ? `${index + 1}/${results.length} matches` : input.getValue() ? "no matches" : "type to search the transcript";
				const start = clamp(index - Math.floor(page() / 2), 0, results.length - page());
				const rows = results.slice(start, start + page()).map((hit, i) => {
					const selected = start + i === index;
					const label = `${selected ? "›" : " "} ${hit.row + 1}  `;
					const line = frame(label + snippet(hit, Math.max(1, inner - label.length)));
					return selected ? `\x1b[7m${line}\x1b[27m` : line;
				});
				while (rows.length < page()) rows.push(frame(""));
				return [`┌${rule}┐`, frame(input.render(inner)[0]), frame(count), ...rows,
					frame("↑↓ choose · enter jump · esc cancel"), `└${rule}┘`];
			},
			handleInput: (data) => {
				if (isKeyRelease(data)) return;
				if (matchesKey(data, "escape") || matchesKey(data, "alt+v")) return this.leave();
				if (matchesKey(data, "enter")) {
					const current = transcript(this.tui);
					if (!current || !results.length) return;
					this.popup?.hide();
					this.popup = undefined;
					this.query = input.getValue();
					this.hits = results;
					return this.jump(current, index);
				}
				if (matchesKey(data, "down")) index++;
				else if (matchesKey(data, "up")) index--;
				else if (matchesKey(data, "pageDown")) index += page();
				else if (matchesKey(data, "pageUp")) index -= page();
				else {
					const before = input.getValue();
					input.handleInput(data);
					if (before !== input.getValue()) {
						results = findHits(lines, input.getValue());
						index = 0;
					}
				}
				index = clamp(index, 0, results.length - 1);
				this.tui.requestRender();
			},
		};
		this.popup = this.tui.showOverlay(popup, { anchor: "center", width: "76%", minWidth: 40, margin: 1 });
	}

	handleInput(data: string) {
		if (isKeyRelease(data)) return;
		const toggle = matchesKey(data, "alt+v");
		const search = matchesKey(data, "alt+/");
		if (!mode.active && !toggle && !search) return super.handleInput(data);
		if (mode.active && (toggle || matchesKey(data, "escape"))) return this.leave();
		const doc = transcript(this.tui);
		if (!doc) return;
		if (toggle) return this.enter(doc);
		const pending = this.pendingG;
		this.pendingG = false;
		if (search || matchesKey(data, "/")) return this.search(doc);
		this.sync(doc);
		const { lines, view } = doc;
		const half = Math.max(1, Math.floor(view.viewportHeight / 2));
		const page = Math.max(1, view.viewportHeight - 2);
		const scroll = (n: number) => this.move(doc, this.row + n, view.scrollTop + n);
		if (matchesKey(data, "ctrl+d")) return scroll(half);
		if (matchesKey(data, "ctrl+u")) return scroll(-half);
		if (matchesKey(data, "ctrl+f")) return scroll(page);
		if (matchesKey(data, "ctrl+b")) return scroll(-page);
		if (matchesKey(data, "down") || matchesKey(data, "j")) return this.move(doc, this.row + 1);
		if (matchesKey(data, "up") || matchesKey(data, "k")) return this.move(doc, this.row - 1);
		if (matchesKey(data, "shift+g") || data === "G") return this.move(doc, lines.length - 1);
		if (matchesKey(data, "g")) {
			if (pending) return this.move(doc, 0);
			this.pendingG = true;
			return;
		}
		if (matchesKey(data, "shift+n") || data === "N") return this.jump(doc, this.selected - 1);
		if (matchesKey(data, "n")) return this.jump(doc, this.selected + 1);
		const text = plain(lines[this.row]);
		const cell = cellAt(text, this.column);
		if (matchesKey(data, "left") || matchesKey(data, "h")) this.column = cellAt(text, cell.col - 1).col;
		else if (matchesKey(data, "right") || matchesKey(data, "l")) this.column = cellAt(text, cell.col + cell.width).col;
		else if (matchesKey(data, "home") || matchesKey(data, "0")) this.column = 0;
		else if (matchesKey(data, "end") || data === "$") this.column = cellAt(text, Infinity).col;
		else {
			// Allow app and session controls, but never submit or edit a hidden draft.
			if (this.onExtensionShortcut?.(data)) return;
			for (const [action, handler] of this.actionHandlers) {
				if (!action.startsWith("app.message.") && this.bindings.matches(data, action)) return handler();
			}
			return;
		}
		this.tui.requestRender();
	}

	constructor(tui: TUI, theme: ConstructorParameters<typeof CustomEditor>[1], private bindings: ConstructorParameters<typeof CustomEditor>[2]) {
		super(tui, theme, bindings, { embedWorkingStatus: true });
	}
}

export default function (pi: ExtensionAPI) {
	let editor: ReadingEditor | undefined;
	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		ctx.ui.setEditorComponent((tui, theme, bindings) => (editor = new ReadingEditor(tui, theme, bindings)));
	});
	pi.on("session_shutdown", () => {
		if (mode.active) editor?.leave();
		editor = undefined;
	});
}
