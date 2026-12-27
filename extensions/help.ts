import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth } from "@earendil-works/pi-tui";

const HELP = [
	"pi-loadout help",
	"",
	"modes",
	"  alt+v       toggle prompt / navigate",
	"  prompt      type and edit; arrows move the editor cursor",
	"  navigate    arrows or hjkl move · home/end line edges · gg/G top/bottom",
	"  scroll      ctrl+d/u half page · ctrl+f/b or pgdn/pgup full page",
	"  / or alt+/  fuzzy search · ↑↓ choose · enter jump · n/N next/previous",
	"  esc         cancel search and return to prompt",
	"",
	"sessions",
	"  pi          start or reattach a live session",
	"  alt+s       session / history picker (/sessions, /switch); type to fuzzy filter",
	"  alt+n       new session here",
	"  alt+j/k     next / previous session · alt+h last two",
	"  tab         switch sessions/history · ctrl+r rename saved session",
	"  /detach     leave running · /quit close this · /quit-all stop slice",
	"  /name       name this session",
	"",
	"workspace and prompts",
	"  /workspace [path]   show or move workspace",
	"  /commit [hint]      commit staged changes",
	"  /review [focus]     review uncommitted changes",
	"",
	"assistant tools",
	"  web_search, web_fetch   research pages and PDFs",
	"  pdf_reader              local PDF pages (1-based, max 20 per call)",
	"  subagent                web / worker task; ctrl+o previews activity",
	"",
	"pi basics and settings",
	"  enter send · shift+enter newline · alt+enter queue · esc interrupt · ctrl+o expand",
	"  /model /thinking /tree /resume /new /compact /reload /hotkeys",
	"  /agreement show status · /personality [name] set personality",
	"  /help       show this manual",
	"  footer: prompt|navigate · sessions N · ram · cpu · vram · model · thinking · ctx",
];

export default function (pi: ExtensionAPI) {
	pi.registerCommand("help", {
		description: "Show a concise manual of pi-loadout features",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui") {
				ctx.ui.notify(HELP.join("\n"), "info");
				return;
			}
			await ctx.ui.custom<void>((tui, theme, keys, done) => {
				let offset = 0;
				const page = () => Math.max(1, tui.terminal.rows - 4);
				return {
					invalidate() {},
					render(width) {
						const visible = page();
						offset = Math.max(0, Math.min(offset, Math.max(0, HELP.length - visible)));
						const lines = HELP.slice(offset, offset + visible).map((line) => {
							const clean = truncateToWidth(line, width);
							return /^\S/.test(clean) ? theme.fg("accent", clean) : clean;
						});
						if (HELP.length > visible) lines.push(theme.fg("dim", "↑↓ / pgup/pgdn scroll · esc close"));
						return lines;
					},
					handleInput(data) {
						if (keys.matches(data, "tui.select.cancel") || matchesKey(data, "enter") || matchesKey(data, "q")) return done(undefined);
						if (matchesKey(data, "up") || matchesKey(data, "k")) offset--;
						else if (matchesKey(data, "down") || matchesKey(data, "j")) offset++;
						else if (matchesKey(data, "pageUp")) offset -= page();
						else if (matchesKey(data, "pageDown")) offset += page();
						else return;
						offset = Math.max(0, Math.min(offset, Math.max(0, HELP.length - page())));
						tui.requestRender();
					},
				};
			}, { overlay: true, overlayOptions: { anchor: "center", width: "86%", maxHeight: "90%" } });
		},
	});
}
