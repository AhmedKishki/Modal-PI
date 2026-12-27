import { Input, isKeyRelease, parseKey, sliceByColumn, stripTerminalSequences, truncateToWidth, visibleWidth, type TUI } from "@earendil-works/pi-tui";

export const plain = (line = "") => stripTerminalSequences(line).trimEnd();
type Hit = { row: number; text: string; start: number; end: number };

// Prefer literal matches, then tighter fuzzy spans. Keep transcript order for ties.
function findHits(lines: string[], query: string) {
	const needle = query.trim().toLowerCase();
	const hits: Hit[] = [];
	if (!needle) return hits;
	const reverse = Array.from(needle).reverse();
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
			// Walk back to avoid highlighting an unrelated prefix.
			start = end;
			for (const char of reverse) start = lower.lastIndexOf(char, start - 1);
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

/** The popup, transcript highlight and n/N all use the same result list. */
export class TranscriptSearch extends Input {
	private source?: readonly string[];
	private lines: string[] = [];
	private query = "";
	private hits: Hit[] = [];
	private index = 0;

	constructor(private tui: TUI, private readLines: () => readonly string[]) {
		super({ prompt: "search: " });
	}

	private refresh() {
		const source = this.readLines();
		const query = this.getValue();
		if (source === this.source && query === this.query) return;
		if (source !== this.source) this.lines = source.map(plain);
		if (query !== this.query) this.index = 0;
		this.source = source;
		this.query = query;
		this.hits = findHits(this.lines, query);
		this.index = Math.max(0, Math.min(this.index, this.hits.length - 1));
	}

	match(step = 0) {
		this.refresh();
		if (!this.hits.length) return;
		this.index = (this.index + step + this.hits.length) % this.hits.length;
		const { row, text, start, end } = this.hits[this.index];
		return { row, col: visibleWidth(text.slice(0, start)), text: text.slice(start, end) };
	}

	private page() { return Math.max(1, Math.min(7, this.tui.terminal.rows - 7)); }

	preview(width: number) {
		this.refresh();
		const inner = Math.max(1, width - 4);
		const frame = (s: string) => `│ ${truncateToWidth(s, inner, "…", true)} │`;
		const rule = "─".repeat(Math.max(0, width - 2));
		const count = this.hits.length ? `${this.index + 1}/${this.hits.length} matches` : this.getValue() ? "no matches" : "type to search the transcript";
		const size = this.page();
		const start = Math.max(0, Math.min(this.index - Math.floor(size / 2), this.hits.length - size));
		const rows = this.hits.slice(start, start + size).map((hit, i) => {
			const selected = start + i === this.index;
			const label = `${selected ? "›" : " "} ${hit.row + 1}  `;
			const line = frame(label + snippet(hit, Math.max(1, inner - label.length)));
			return selected ? `\x1b[7m${line}\x1b[27m` : line;
		});
		while (rows.length < size) rows.push(frame(""));
		return [`┌${rule}┐`, frame(super.render(inner)[0] ?? ""), frame(count), ...rows,
			frame("↑↓ choose · enter jump · esc cancel"), `└${rule}┘`];
	}

	handleInput(data: string) {
		if (isKeyRelease(data)) return;
		switch (parseKey(data)) {
			case "down": this.index++; break;
			case "up": this.index--; break;
			case "pageDown": this.index += this.page(); break;
			case "pageUp": this.index -= this.page(); break;
			default: super.handleInput(data); this.refresh();
		}
		this.index = Math.max(0, Math.min(this.index, this.hits.length - 1));
		this.tui.requestRender();
	}
}
