import { constants } from "node:fs";
import { lstat, open, readlink, realpath } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const FILE_LIMIT = 8 * 1024 * 1024;
const REPORT_LIMIT = 16 * 1024 * 1024;
const ROW_LIMIT = 200_000;

/** Never follow a link out of the workspace or wait on a pipe. */
export async function readText(root: string, path: string) {
	const file = join(root, path);
	const parent = relative(root, await realpath(dirname(file)));
	if (parent === ".." || parent.startsWith("../")) throw new Error("outside workspace");
	const stat = await lstat(file);
	if (stat.isSymbolicLink()) return readlink(file);
	if (!stat.isFile()) throw new Error("not a regular file");
	if (stat.size > FILE_LIMIT) throw new Error("file exceeds 8 MiB");
	const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const bytes = await handle.readFile();
		return bytes.includes(0) ? undefined : bytes.toString("utf8");
	} finally {
		await handle.close();
	}
}

// Bound row allocations independently of bytes (e.g. a file of blank lines).
export function lines(text: string, used = 0) {
	if (!text) return [];
	const rows = text.replace(/\r?\n$/, "").split(/\r?\n/, Math.max(1, ROW_LIMIT + 1 - used));
	if (rows.length + used > ROW_LIMIT) throw new Error("view exceeds 200,000 lines");
	return rows;
}

export type Change = { path: string; kind: "staged" | "unstaged" | "untracked"; patch: string };
export type Totals = { added: number; removed: number; incomplete: boolean };
export type Count = { mtime: number; size: number; added: number };

/** The footer asks only for counts. Only the open viewer requests patch bodies. */
export async function changes(pi: ExtensionAPI, cwd: string, details: boolean, cache = new Map<string, Count>()) {
	const git = async (...args: string[]) => {
		const result = await pi.exec("git", ["--no-optional-locks", ...args], { cwd, timeout: 8000, maxBuffer: REPORT_LIMIT });
		if (result.truncated) throw new Error("Git output exceeds 16 MiB");
		if (result.killed) throw new Error("Git timed out");
		if (result.code !== 0) {
			if (result.stderr.includes("not a git repository")) throw new Error("not a git repository");
			throw new Error(result.stderr.trim() || "Git unavailable");
		}
		return result.stdout;
	};
	const untracked = (await git("ls-files", "-z", "--others", "--exclude-standard")).split("\0").filter(Boolean);
	const totals: Totals = { added: 0, removed: 0, incomplete: false };
	const files: Change[] = [];
	for (const kind of ["staged", "unstaged"] as const) {
		const args = ["diff", "--relative", "--no-ext-diff", "--no-textconv", "--no-color", "--submodule=short", "--numstat", "-z"];
		if (kind === "staged") args.push("--cached");
		if (details) args.push("--patch");
		const output = await git(...args, "--");
		// -z keeps tabs, spaces and newlines in filenames unambiguous. A rename
		// has an empty path followed by the old and new names as separate fields.
		const [stats, patch = ""] = output.split("\0\0");
		const paths: string[] = [];
		const fields = stats.split("\0");
		for (let i = 0; fields[i]; i++) {
			const match = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(fields[i]);
			if (!match) throw new Error("unexpected Git diff format");
			const [, added, removed, path] = match;
			totals.added += Number(added) || 0;
			totals.removed += Number(removed) || 0;
			if (!path) i += 2;
			if (details) paths.push(path || fields[i]);
		}
		if (!patch) continue;
		const blocks = patch.split(/\n(?=diff --(?:git|cc|combined) )/);
		// A type change or merge conflict can emit multiple blocks per path.
		// Keep the entire patch rather than link a hunk to the wrong file.
		if (blocks.length !== paths.length) files.push({ path: "", kind, patch });
		else blocks.forEach((patch, i) => files.push({ path: paths[i], kind, patch }));
	}

	// Git omits untracked files from both diffs. Count their text once per
	// modification, not once per footer refresh. Never stage them, even temporarily.
	const root = await realpath(cwd);
	const current = new Set(untracked);
	for (const path of cache.keys()) if (!current.has(path)) cache.delete(path);
	let remaining = REPORT_LIMIT;
	for (const path of untracked) {
		let patch: string;
		try {
			const { mtimeMs: mtime, size } = await lstat(join(root, path));
			if (size > FILE_LIMIT) throw new Error("file exceeds 8 MiB");
			if (size > remaining) throw new Error("untracked text exceeds 16 MiB");
			remaining -= size;
			const saved = cache.get(path);
			if (!details && saved?.mtime === mtime && saved.size === size) {
				totals.added += saved.added;
				continue;
			}
			const text = await readText(root, path);
			let added = text && !text.endsWith("\n") ? 1 : 0;
			if (text) for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) added++;
			if (!details) cache.set(path, { mtime, size, added });
			totals.added += added;
			if (!details) continue;
			if (added > ROW_LIMIT) throw new Error("view exceeds 200,000 lines");
			patch = text === undefined ? "binary file" : !text ? "empty file"
				: `@@ -0,0 +1,${added} @@\n+${text.replace(/\n$/, "").replaceAll("\n", "\n+")}${text.endsWith("\n") ? "" : "\n\\ No newline at end of file"}`;
		} catch (error) {
			totals.incomplete = true;
			patch = error instanceof Error ? error.message : "unavailable";
		}
		if (details) files.push({ path, kind: "untracked", patch });
	}
	return { totals, files: files.sort((a, b) => a.path.localeCompare(b.path)) };
}
