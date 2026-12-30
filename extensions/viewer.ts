import { readdir, realpath } from "node:fs/promises";
import { basename, join } from "node:path";
import { copyToClipboard, type ExtensionAPI, type ExtensionContext, type ThemeColor } from "@earendil-works/pi-coding-agent";
import { type Component, type Focusable, fuzzyFilter, Input, parseKey, sliceByColumn, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { changes, lines, readText, type Change } from "./changes.ts";
import { framed } from "./frame.ts";

type Row = { text: string; path?: string; directory?: boolean; line?: number; color?: ThemeColor };
type View = "files" | "diff" | "file" | "find";
type Point = { row: number; col: number };
type Page = {
	view: View; path: string; title: string; rows: Row[]; cursor: Point; top: number;
	search?: Input; matches?: Row[]; beforeSearch?: Point; anchor?: Point; message?: string;
};

// File contents and paths are terminal data, never terminal instructions.
const clean = (s: string) => s.replace(/[\x00-\x08\x0a-\x1f\x7f-\x9f\u2028\u2029]/g, "�");
const display = (s: string) => s.replaceAll("\t", "    ");
const graphemes = new Intl.Segmenter();
function cell(text: string, col: number) {
	const part = graphemes.segment(text).containing(Math.max(0, Math.min(text.length - 1, col)));
	const start = part?.index ?? 0;
	return { start, end: start + (part?.segment.length ?? 0) };
}

async function directory(root: string, path: string) {
	const folder = join(root, path);
	if (await realpath(folder) !== folder) throw new Error("directory changed, refresh to try again");
	const entries = await readdir(folder, { withFileTypes: true });
	return entries.filter(e => e.name !== ".git" && (e.isDirectory() || e.isFile() || e.isSymbolicLink()))
		.map(e => ({ path: join(path, e.name), directory: e.isDirectory(), text: clean(e.name) + (e.isDirectory() ? "/" : "") }))
		.sort((a, b) => Number(b.directory) - Number(a.directory) || a.text.localeCompare(b.text));
}

async function filenames(pi: ExtensionAPI, root: string, path: string, active: () => boolean) {
	const result = await pi.exec("git", ["--no-optional-locks", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
		{ cwd: join(root, path), timeout: 5000, maxBuffer: 8 * 1024 * 1024 });
	if (result.killed || result.truncated) throw new Error("file search exceeded its time or size limit");
	if (!result.code) return result.stdout.split("\0").filter(Boolean).map(name => ({ path: join(path, name), text: clean(name) }));
	// Outside Git, walk ordinary directories only. Do not descend through links.
	const rows: Row[] = [];
	const pending = [path];
	while (pending.length && active()) {
		for (const entry of await directory(root, pending.pop()!)) {
			if (entry.directory) pending.push(entry.path);
			else rows.push({ path: entry.path, text: clean(entry.path) });
		}
	}
	return rows;
}

function report(files: Change[]) {
	const rows: Row[] = [];
	for (const { path, kind, patch } of files) {
		rows.push({ path, text: `${kind} · ${clean(path)}`, color: "accent" });
		let line = 0;
		for (const text of lines(patch, rows.length)) {
			const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(text);
			if (hunk) line = Math.max(1, Number(hunk[1]));
			const color = !line || hunk ? "muted" : text.startsWith("+") ? "success" : text.startsWith("-") ? "error" : undefined;
			rows.push({ path, text: clean(text), color, line });
			if (line && (text.startsWith("+") || text.startsWith(" "))) line++;
		}
	}
	return rows;
}

function selection({ cursor, anchor }: Page, rows: Row[]) {
	if (!anchor) return;
	const reverse = cursor.row < anchor.row || (cursor.row === anchor.row && cursor.col < anchor.col);
	const [first, last] = reverse ? [cursor, anchor] : [anchor, cursor];
	return (row: number) => {
		if (row < first.row || row > last.row) return;
		const text = rows[row].text;
		const start = row === first.row ? first.col : 0;
		const end = row === last.row ? cell(text, last.col).end : text.length;
		return { start, end };
	};
}

/** One overlay owns the directory, report and file pages. Esc restores the previous page in place. */
export async function openViewer(pi: ExtensionAPI, ctx: ExtensionContext, view: "files" | "diff") {
	if (ctx.mode !== "tui") return ctx.ui.notify(`/${view} requires interactive mode.`, "info");
	await ctx.ui.custom<void>((tui, theme, _keys, done) => {
		const stack: Page[] = [];
		let page: Page;
		let closed = false;
		let pendingG = false;
		const height = () => Math.max(1, tui.terminal.rows - 6);
		const list = () => page.matches ?? page.rows;
		const browsing = () => page.view === "files" || page.view === "find";
		function move(row: number, col = page.cursor.col) {
			const rows = list();
			row = Math.max(0, Math.min(rows.length - 1, row));
			page.cursor = { row, col: cell(rows[row]?.text ?? "", col).start };
		}
		function filter() {
			page.matches = fuzzyFilter(page.rows, page.search!.getValue(), row => row.text);
			move(0, 0);
		}
		async function load(view: View, path = "", row = 0) {
			const title = view === "file" ? path : `${view} · ${path || basename(ctx.cwd) || "/"}`;
			const next: Page = { view, path, title: clean(title), rows: [], top: 0, cursor: { row: 0, col: 0 }, message: "loading…" };
			page = next;
			if (view === "find") next.search = new Input({ prompt: "file: " });
			try {
				const root = await realpath(ctx.cwd);
				if (view === "files") next.rows = await directory(root, path);
				if (view === "find") next.rows = await filenames(pi, root, path, () => !closed && page === next);
				if (view === "file") {
					const text = await readText(root, path);
					if (text === undefined) throw new Error("binary file");
					next.rows = lines(text).map((text, i) => ({ text: clean(text), line: i + 1 }));
				}
				if (view === "diff") {
					const { files, totals } = await changes(pi, root, true);
					next.title += ` · +${totals.added} -${totals.removed}${totals.incomplete ? " (partial)" : ""}`;
					next.rows = report(files);
				}
				next.message = next.rows.length ? undefined : view === "diff" ? "no changes" : view === "file" ? "empty file" : "no files";
			} catch (error) {
				next.message = clean(error instanceof Error ? error.message : "unavailable");
			}
			if (closed || page !== next) return;
			if (page.search) filter();
			else move(row, 0);
			page.top = Math.max(0, page.cursor.row - Math.floor(height() / 3));
			tui.requestRender();
		}
		function back(match?: Row) {
			if (page.anchor) page.anchor = undefined;
			else if (page.beforeSearch) {
				page.cursor = page.beforeSearch;
				page.search = page.matches = page.beforeSearch = undefined;
				if (match) move(page.rows.indexOf(match), 0);
				page.top = Math.max(0, page.cursor.row - Math.floor(height() / 3));
			} else if (stack.length) page = stack.pop()!;
			else { closed = true; done(undefined); }
		}
		function open() {
			const item = list()[page.cursor.row];
			if (!item) return;
			if (page.beforeSearch) return back(item);
			if (!item.path) return;
			stack.push(page);
			void load(item.directory ? "files" : "file", item.path, (item.line || 1) - 1);
		}
		async function copy() {
			const target = page;
			const range = selection(page, list());
			if (!range || !page.anchor) return;
			const from = Math.min(page.anchor.row, page.cursor.row);
			const to = Math.max(page.anchor.row, page.cursor.row);
			const selected = list().slice(from, to + 1).map(({ text }, i) => {
				const { start, end } = range(from + i)!;
				return text.slice(start, end);
			});
			try {
				await copyToClipboard(selected.join("\n"));
				target.anchor = undefined;
				target.message = "copied";
			} catch { target.message = "copy failed"; }
			tui.requestRender();
		}
		void load(view);
		const viewer: Component & Focusable = {
			focused: false,
			invalidate() {},
			render(width) {
				const rows = list();
				const { row, col } = page.cursor;
				const size = height();
				page.top = Math.max(0, row - size + 1, Math.min(page.top, row, rows.length - size));
				const digits = page.view === "file" ? String(page.rows.length).length : 0;
				const room = Math.max(1, width - (digits ? digits + 3 : 2));
				const active = rows[row]?.text ?? "";
				const offset = Math.max(0, visibleWidth(display(active.slice(0, col))) - room + 4);
				const range = selection(page, rows);
				const result = [theme.fg("accent", ` ${page.title}`)];
				for (let i = page.top; i < page.top + size; i++) {
					const item = rows[i];
					if (!item) { result.push(!rows.length && !i ? ` ${page.message || "no matches"}` : ""); continue; }
					const prefix = digits ? ` ${String(item.line).padStart(digits)}  ` : "  ";
					let text = item.text;
					const mark = range?.(i) ?? (i === row && !browsing() && !page.search ? cell(text, col) : undefined);
					if (mark) text = text.slice(0, mark.start) + theme.inverse(text.slice(mark.start, mark.end) || " ") + text.slice(mark.end);
					const body = sliceByColumn(display(text), offset, room, true);
					const line = theme.fg("dim", prefix) + (item.color ? theme.fg(item.color, body) : body);
					result.push(i === row ? theme.bg("selectedBg", truncateToWidth(line, width, "", true)) : line);
				}
				if (page.search) {
					page.search.focused = this.focused;
					result.push(page.search.render(Math.max(1, width))[0]);
				} else {
					const info = rows.length ? page.message || `${row + 1}/${rows.length}` : "";
					result.push(theme.fg("dim", ` ${info} · ? search · r refresh · esc ${stack.length ? "back" : "close"}`));
				}
				return result.map(line => truncateToWidth(line, width, "…", true));
			},
			handleInput(data) {
				const key = parseKey(data);
				const { row, col } = page.cursor;
				const pending = pendingG;
				pendingG = false;
				if (page.rows.length) page.message = undefined;
				if (key === "escape" || key === "ctrl+c") back();
				else if (key === "enter") open();
				else if (key === "up") move(row - 1);
				else if (key === "down") move(row + 1);
				else if (key === "pageUp" || key === "ctrl+b") move(row - height());
				else if (key === "pageDown" || key === "ctrl+f") move(row + height());
				else if (page.search) {
					page.search.handleInput(data);
					filter();
				} else if (key === "r") void load(page.view, page.path, row);
				else if (key === "?" || key === "shift+/") {
					page.anchor = undefined;
					if (browsing()) { stack.push(page); void load("find", page.path); }
					else {
						page.beforeSearch = page.cursor;
						page.search = new Input({ prompt: "search: " });
						filter();
					}
				} else if (key === "j") move(row + 1);
				else if (key === "k") move(row - 1);
				else if (key === "g" && !pending) pendingG = true;
				else if (key === "g") move(0, 0);
				else if (key === "G" || key === "shift+g") move(list().length - 1, 0);
				else if (key === "left" || key === "h") browsing() ? back() : move(row, col - 1);
				else if (key === "right" || key === "l") browsing() ? open() : move(row, cell(list()[row]?.text ?? "", col).end);
				else if (key === "0" || key === "home") move(row, 0);
				else if (key === "$" || key === "shift+4" || key === "end") move(row, Infinity);
				else if (key === "v" && !browsing() && list().length) page.anchor = page.anchor ? undefined : page.cursor;
				else if (key === "y") void copy();
				tui.requestRender();
			},
			handleMouse(event) {
				if (event.type === "wheel" && event.wheelDelta) move(page.cursor.row + event.wheelDelta);
				else if (event.type === "click" && event.button === "left" && event.y > 0 && event.y <= height()) {
					const row = page.top + event.y - 1;
					if (list()[row]) { move(row, 0); open(); }
				}
				return { handled: true };
			},
		};
		return framed(viewer, theme);
	}, { overlay: true, overlayOptions: { anchor: "center", width: "94%", margin: 1 } });
}
