import { CustomEditor } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, decodePrintableKey, parseKey, type TUI } from "@earendil-works/pi-tui";

type Position = { line: number; col: number };
type Range = { start: Position; end: Position };
type Screen = TUI & { copyTextToClipboard(text: string): Promise<boolean> };

// Pi 1.12 has no editor selection API. Keep the fixed end here and let Pi move
// the other end, including across soft wraps, graphemes and collapsed pastes.
export class PromptEditor extends CustomEditor {
	private anchor?: Position;

	protected deselectPrompt() { this.anchor = undefined; }

	private range(): Range | undefined {
		const a = this.anchor;
		if (!a) return;
		const b = this.getCursor();
		const order = a.line - b.line || a.col - b.col;
		if (order < 0) return { start: a, end: b };
		if (order > 0) return { start: b, end: a };
	}

	private extend(key: string | undefined) {
		let anchor = this.anchor ?? this.getCursor();
		switch (key) {
			case "ctrl+a": {
				anchor = { line: 0, col: 0 };
				const state = this["state"];
				state.cursorLine = state.lines.length - 1;
				this["moveToLineEnd"]();
				break;
			}
			case "shift+home": this["moveToLineStart"](); break;
			case "shift+end": this["moveToLineEnd"](); break;
			case "shift+ctrl+left": this["moveWordBackwards"](); break;
			case "shift+ctrl+right": this["moveWordForwards"](); break;
			case "shift+left": this["moveCursor"](0, -1); break;
			case "shift+right": this["moveCursor"](0, 1); break;
			// Do not send plain up/down: at the edges those recall prompt history.
			case "shift+up":
				if (this["isOnFirstVisualLine"]()) this["moveToLineStart"]();
				else this["moveCursor"](-1, 0);
				break;
			case "shift+down":
				if (this["isOnLastVisualLine"]()) this["moveToLineEnd"]();
				else this["moveCursor"](1, 0);
				break;
			default: return false;
		}
		this.anchor = anchor;
		this["cancelAutocomplete"]();
		this["jumpMode"] = null;
		return true;
	}

	private async copyPrompt({ start, end }: Range, cut: boolean) {
		const lines = this.getLines().slice(start.line, end.line + 1);
		lines[lines.length - 1] = lines[lines.length - 1].slice(0, end.col);
		lines[0] = lines[0].slice(start.col);
		const text = this["expandPasteMarkers"](lines.join("\n"));
		const anchor = this.anchor;
		const cursor = this.getCursor();
		const copied = await (this.tui as Screen).copyTextToClipboard(text);
		// Never delete on failure, or after the user has moved on to another edit.
		const now = this.getCursor();
		if (cut && copied && anchor === this.anchor && cursor.line === now.line && cursor.col === now.col) {
			this.replace({ start, end }, "");
			this.tui.requestRender();
		}
	}

	private replace({ start, end }: Range, text: string, paste = false) {
		this.deselectPrompt();
		this["cancelAutocomplete"]();
		this["exitHistoryBrowsing"]();
		this["lastAction"] = null;
		this["removedTrigger"] = undefined;
		this["pushUndoSnapshot"]();
		const state = this["state"];
		const joined = state.lines[start.line].slice(0, start.col) + state.lines[end.line].slice(end.col);
		state.lines.splice(start.line, end.line - start.line + 1, joined);
		state.cursorLine = start.line;
		this["setCursorCol"](start.col);
		if (paste) {
			// Use Pi's terminal paste filtering and large-paste markers. Its second
			// snapshot is the intermediate deletion, not a separate user edit.
			this["handlePaste"](text);
			this["undoStack"].pop();
		} else if (text) this["insertTextAtCursorInternal"](text);
		else this.onChange?.(this.getText());
	}

	setText(text: string) {
		this.deselectPrompt();
		super.setText(text);
	}

	// Ctrl+V is asynchronous. Keep the selection until Pi actually has text.
	insertTextAtCursor(text: string) {
		const range = this.range();
		if (range && text) return this.replace(range, text);
		super.insertTextAtCursor(text);
	}

	handleMouse(event: Parameters<CustomEditor["handleMouse"]>[0]) {
		if (event.type === "press" || event.type === "click") this.deselectPrompt();
		return super.handleMouse(event);
	}

	handleInput(data: string) {
		const key = parseKey(data);
		if (this.extend(key)) return;
		const range = this.range();
		if (range) {
			if (key === "ctrl+c" || key === "ctrl+x") return void this.copyPrompt(range, key === "ctrl+x");
			if (key === "ctrl+v") return super.handleInput(data);
			if (key === "backspace" || key === "delete") return this.replace(range, "");
			if (key === "shift+enter" || key === "ctrl+j") return this.replace(range, "\n");
			const pasted = data.match(/^\x1b\[200~([^]*)\x1b\[201~$/)?.[1];
			if (pasted) return this.replace(range, pasted, true);
			if (pasted === "") return;
			const printable = decodePrintableKey(data) ?? (data.charCodeAt(0) >= 32 ? data : undefined);
			if (printable) return this.replace(range, printable);
			if (key === "left" || key === "right") {
				const edge = key === "left" ? range.start : range.end;
				this.deselectPrompt();
				this["state"].cursorLine = edge.line;
				return this["setCursorCol"](edge.col);
			}
		}
		this.deselectPrompt();
		super.handleInput(data);
	}

	render(width: number) {
		const lines = super.render(width);
		const range = this.range();
		if (!range) return lines;
		const { start, end } = range;
		const result = [...lines];
		const layout = this["getVisualLayout"](this["lastWidth"]);
		const padding = Math.min(this.getPaddingX(), Math.floor((width - 1) / 2));
		for (let i = 0; i < this["renderedVisibleLineCount"]; i++) {
			const index = this["scrollOffset"] + i;
			const row = layout.rows[index];
			if (row.logicalLine < start.line || row.logicalLine > end.line) continue;
			const from = row.logicalLine === start.line ? Math.max(0, start.col - row.startCol) : 0;
			// A selected newline occupies one padding cell, unlike a soft wrap.
			const newline = row.logicalLine < end.line && layout.rows[index + 1]?.logicalLine !== row.logicalLine;
			const to = row.logicalLine === end.line ? Math.min(row.length, end.col - row.startCol) : row.length + Number(newline);
			if (from >= to) continue;
			// Keep Pi's zero-width IME marker, but don't reverse one extra character at the caret.
			const line = lines[i + 1].replace(/\x1b_pi:\/?fc\x07/g, "");
			const marker = line.indexOf(CURSOR_MARKER);
			const offset = (n: number) => padding + n + (marker >= 0 && marker < padding + n ? CURSOR_MARKER.length : 0);
			const a = offset(from), b = offset(to);
			result[i + 1] = line.slice(0, a) + "\x1b[7m" + line.slice(a, b) + "\x1b[27m" + line.slice(b);
		}
		return result;
	}
}
