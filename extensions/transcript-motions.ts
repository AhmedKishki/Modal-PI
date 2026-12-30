import { visibleWidth } from "@earendil-works/pi-tui";
import { plain } from "./transcript-search.ts";

const graphemes = new Intl.Segmenter();

// Transcript positions are terminal columns, not string indices.
function* cells(text: string) {
	let col = 0;
	for (const { segment } of graphemes.segment(text)) {
		const width = visibleWidth(segment);
		if (!width) continue;
		yield { col, text: segment, width };
		col += width;
	}
}

export function cellAt(text: string, preferred: number) {
	let cell = { col: 0, text: " ", width: 1 };
	for (cell of cells(text)) if (cell.col + cell.width > preferred) break;
	return cell;
}

// Keep punctuation together, but separate it from identifiers: std :: cout.
// `end` is the column of a word's last character, where the cursor stops.
function words(text: string) {
	const runs: { start: number; end: number }[] = [];
	let previous = "";
	for (const cell of cells(text)) {
		const kind = /^\s/u.test(cell.text) ? "" : /^[\p{L}\p{N}_]/u.test(cell.text) ? "word" : "symbol";
		if (kind && kind !== previous) runs.push({ start: cell.col, end: cell.col });
		else if (kind) runs[runs.length - 1].end = cell.col;
		previous = kind;
	}
	return runs;
}

export function wordMotion(lines: readonly string[], row: number, col: number, key: "w" | "b" | "e") {
	const step = key === "b" ? -1 : 1;
	for (; row >= 0 && row < lines.length; row += step) {
		const runs = words(plain(lines[row]));
		const target = key === "w" ? runs.find(run => run.start > col)?.start
			: key === "e" ? runs.find(run => run.end > col)?.end
			: runs.findLast(run => run.start < col)?.start;
		if (target !== undefined) return { row, col: target };
		col = step < 0 ? Infinity : -1;
	}
}

export type Find = { char: string; step: number; till: boolean };

export function findChar(text: string, col: number, find: Find, repeat: boolean) {
	const line = [...cells(text)];
	const current = line.findIndex(cell => cell.col === col);
	if (current < 0) return;
	// Repeating t/T must skip the match immediately beside the cursor.
	const first = current + find.step * (repeat && find.till ? 2 : 1);
	for (let i = first; i >= 0 && i < line.length; i += find.step) {
		if (line[i].text === find.char) return line[find.till ? i - find.step : i].col;
	}
}

type Range = { start: number; end: number };

function insideQuotes(text: string, col: number): Range | undefined {
	let open: number | undefined;
	let escaped = false;
	for (const cell of cells(text)) {
		if (escaped) escaped = false;
		else if (cell.text === "\\") escaped = true;
		else if (cell.text !== '"') continue;
		else if (open === undefined) open = cell.col;
		else if (open <= col && col <= cell.col) return { start: open + 1, end: cell.col };
		else open = undefined;
	}
}

function insideParentheses(text: string, col: number): Range | undefined {
	const opens: number[] = [];
	for (const cell of cells(text)) {
		if (cell.text === "(") opens.push(cell.col);
		if (cell.text !== ")") continue;
		const open = opens.pop();
		if (open !== undefined && open <= col && col <= cell.col) return { start: open + 1, end: cell.col };
	}
}

// Ranges are half-open, so the closing delimiter never enters the clipboard.
export function yankRange(text: string, col: number, keys: string): Range | undefined {
	switch (keys) {
		case "yy": return { start: 0, end: visibleWidth(text) };
		case "yw": {
			const word = words(text).find(word => word.end >= col);
			return word && { start: col, end: word.end + cellAt(text, word.end).width };
		}
		case 'yi"': return insideQuotes(text, col);
		case "yi(": return insideParentheses(text, col);
	}
}
