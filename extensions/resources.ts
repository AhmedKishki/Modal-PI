/** Interactive footer and the separate resource status for RPC clients. */

import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type Component, type TUI, replaceControlCharacters, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { changes, type Count, type Totals } from "./changes.ts";
import { openViewer } from "./viewer.ts";

const INTERVAL_MS = 5000;
const GIB = 1024 ** 3;

const read = (file: string) => readFileSync(file, "utf8");

/** The pi.slice folder under /sys/fs/cgroup, when pi runs in it. */
export function sliceDir(): string | undefined {
	const path = /^0::(.*\/pi\.slice)\//m.exec(read("/proc/self/cgroup"))?.[1];
	return path && join("/sys/fs/cgroup", path);
}

/** Processes in a control group and in every group below it. A group may exit during the walk. */
export function slicePids(dir: string): number[] {
	try {
		const pids = read(join(dir, "cgroup.procs")).trim().split(/\s+/).filter(Boolean).map(Number);
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (entry.isDirectory()) pids.push(...slicePids(join(dir, entry.name)));
		}
		return pids;
	} catch {
		return [];
	}
}

/** Free RAM in bytes: MemAvailable, no more than the slice has left under its MemoryMax. */
function freeRam(slice: string | undefined): number {
	const available = Number(/^MemAvailable:\s+(\d+) kB/m.exec(read("/proc/meminfo"))?.[1]) * 1024;
	const max = slice ? read(join(slice, "memory.max")).trim() : "max";
	if (max === "max") return available;
	return Math.min(available, Number(max) - Number(read(join(slice!, "memory.current"))));
}

/** Idle and total time of all CPUs since boot: the first line of /proc/stat, user to steal. */
function cpuTimes(): [number, number] {
	const times = read("/proc/stat").split("\n")[0].trim().split(/\s+/).slice(1, 9).map(Number);
	return [times[3] + times[4], times.reduce((sum, time) => sum + time, 0)];
}

type Part = { text: string; click?: () => void };
const SEPARATOR = " · ";

function lineWidth(parts: Part[]): number {
	return parts.reduce((sum, part) => sum + visibleWidth(part.text), 0) + (parts.length - 1) * SEPARATOR.length;
}

export default function (pi: ExtensionAPI) {
	let timer: ReturnType<typeof setInterval> | undefined;
	let redraw: (() => void) | undefined;
	pi.on("model_select", () => redraw?.());
	pi.on("thinking_level_select", () => redraw?.());

	for (const view of ["files", "diff"] as const) {
		pi.registerCommand(view, {
			description: view === "files" ? "Browse workspace files" : "Read staged, unstaged and untracked changes",
			handler: (_args, ctx) => openViewer(pi, ctx, view),
		});
	}

	pi.on("session_start", (_event, ctx) => {
		// Print and JSON mode, and so every subagent, have no footer: nothing to update there.
		if (!ctx.hasUI) return;
		clearInterval(timer);
		const slice = ctx.mode === "rpc" ? sliceDir() : undefined;
		let last: [number, number] = [0, 0];
		let nvidia = true;
		let vram: string | undefined;
		let totals: Totals | undefined;
		const counts = new Map<string, Count>();
		let updating = false;

		if (ctx.mode === "tui") ctx.ui.setFooter((tui, theme, footer) => {
			redraw = () => tui.requestRender();
			let hits: { start: number; end: number; click: () => void }[] = [];
			let pickingThinking = false;

			function openModelPicker() {
				// Invoke the app action rather than submitting /model and clearing the draft.
				const editor = (tui as TUI & { getFocusedComponent?(): Component | null }).getFocusedComponent?.();
				const select = editor instanceof CustomEditor && editor.actionHandlers.get("app.model.select");
				if (select) select();
				else ctx.ui.notify("Use /model to select a model.", "info");
			}

			async function openThinkingPicker() {
				if (pickingThinking || !ctx.model) return;
				pickingThinking = true;
				try {
					const levels = getSupportedThinkingLevels(ctx.model);
					const selected = await ctx.ui.select(`Thinking level (current: ${pi.getThinkingLevel()})`, levels);
					const level = levels.find((candidate) => candidate === selected);
					if (level) pi.setThinkingLevel(level);
				} finally {
					pickingThinking = false;
				}
			}

			return {
				invalidate() {},
				render(width) {
					const status = footer.getExtensionStatuses();
					const sessions: Part = { text: status.get("pi-loadout.sessions") ?? "sessions …", click: () => pi.sendUserMessage("/sessions", { expandPromptTemplates: true }) };
					const workspace: Part = { text: replaceControlCharacters(basename(ctx.cwd) || "/"), click: () => void openViewer(pi, ctx, "files") };
					const stats = totals ? `${theme.fg("success", `+${totals.added}`)} ${theme.fg("error", `-${totals.removed}`)}${totals.incomplete ? " …" : ""}` : "–";
					const diff: Part = { text: `diff ${stats}`, click: () => void openViewer(pi, ctx, "diff") };
					const metrics: Part[] = vram ? [{ text: vram }] : [];
					const model: Part = { text: (ctx.model?.name || ctx.model?.id || "no model").toLowerCase().replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, " "), click: openModelPicker };
					const thinking: Part = { text: pi.getThinkingLevel().toLowerCase(), click: () => void openThinkingPicker() };
					const percent = ctx.getContextUsage()?.percent;
					const context: Part = { text: `ctx ${percent == null ? "–" : `${Math.round(percent)}%`}` };
					const parts = () => [sessions, workspace, diff, ...metrics, model, thinking, context];
					if (lineWidth(parts()) > width) metrics.pop();
					// Leave enough of each name to recognize it before collapsing either control.
					for (const [part, min] of [[workspace, 12], [model, 6], [workspace, 1], [model, 1]] as const) {
						const overflow = lineWidth(parts()) - width;
						if (overflow <= 0) break;
						part.text = truncateToWidth(part.text, Math.max(min, visibleWidth(part.text) - overflow), "…");
					}
					hits = [];
					let start = 0;
					const line = parts().map(({ text, click }) => {
						const end = start + visibleWidth(text);
						if (click) hits.push({ start, end: Math.min(end, width), click });
						start = end + SEPARATOR.length;
						return theme.fg(click ? "accent" : "dim", text);
					}).join(theme.fg("dim", SEPARATOR));
					return [truncateToWidth(line, width)];
				},
				handleMouse(event) {
					if (event.type !== "click" || event.button !== "left") return;
					const hit = hits.find(({ start, end }) => start <= event.x && event.x < end);
					if (!hit) return;
					hit.click();
					return { handled: true };
				},
			};
		});

		const update = async () => {
			if (updating) return;
			updating = true;
			try {
				if (ctx.mode === "tui") {
					totals = await changes(pi, ctx.cwd, false, counts).then(result => result.totals, () => undefined);
					redraw?.();
				}
				if (nvidia) {
					const result = await pi.exec("nvidia-smi", ["--query-gpu=memory.free", "--format=csv,noheader,nounits"], { timeout: 3000 });
					nvidia = result.code === 0;
					const mib = result.stdout.split("\n").filter(Boolean).reduce((sum, line) => sum + Number(line), 0);
					vram = nvidia ? `vram ${(mib / 1024).toFixed(1)} gib` : undefined;
					redraw?.();
				}
				if (ctx.mode !== "tui") {
					const [idle, total] = cpuTimes();
					const free = [`ram ${(freeRam(slice) / GIB).toFixed(1)} gib`, `cpu ${Math.round((100 * (idle - last[0])) / (total - last[1]))}%`];
					last = [idle, total];
					if (vram) free.push(vram);
					const prefix = slice ? `processes ${new Set(slicePids(slice)).size} · ` : "";
					ctx.ui.setStatus("resources", `${prefix}free: ${free.join(", ")}`);
				}
			} catch {
				// A group can end while it is being read; the next update reads again.
			} finally {
				updating = false;
			}
		};
		update();
		timer = setInterval(update, INTERVAL_MS);
	});

	pi.on("session_shutdown", () => {
		clearInterval(timer);
		redraw = undefined;
	});
}
