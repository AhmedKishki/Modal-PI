import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { framed } from "./frame.ts";

const HELP = [
	"Modal-PI help",
	"",
	"modes",
	"  normal      command window · navigate · / command · ! shell",
	"  insert      i opens the prompt · esc returns to normal · / and ! stay literal",
	"  alt+v       toggle normal / insert · each window preserves its draft",
	"  prompt      enter sends text to agent · shift+enter newline · alt+enter queue",
	"  edit        shift+arrows or shift+home/end select · ctrl+shift+←/→ by word · ctrl+a all",
	"              ctrl+c copy · ctrl+x cut · ctrl+v paste · backspace delete selection",
	"  command     / or ! starts fresh · esc keeps draft · ↑ after / or ! recalls it",
	"  complete    ↑↓ choose · tab completes · enter runs the highlighted command",
	"  labels      local: Pi command · agent: prompt template or skill",
	"  search      ? or alt+/ fuzzy · ↑↓ choose · enter jump · n/N next/previous",
	"  move        arrows or hjkl · home/end · gg/G · ctrl+d/u · ctrl+f/b",
	"  scroll      pgup/pgdn full page · move up pauses follow",
	"  jump        w/b/e words · ^ first text · { } previous/next prompt of yours",
	"  reply       after a prompt, the cursor goes to the first line of the reply",
	"  find        f/F to character · t/T until · ; repeat · , reverse",
	"  select      v characters · V lines · o swap ends · shift+arrows or shift+home/end",
	'  copy        y selection · yy line · yw word · yi" inside quotes · yi( inside parentheses',
	"  interrupt   ctrl+c in normal · esc closes help, dialogs and search",
	"",
	"sessions",
	"  pi          start or reattach a live session",
	"  /sessions   alt+s picker · /attach name · /detach leave running",
	"  /live-new   alt+n new live session here",
	"  /next /prev alt+j/k switch sessions · alt+h last two",
	"  tab         switch sessions/history · ctrl+r rename saved session",
	"  /quit       quit this Pi · /quit-all confirm stopping everything in pi.slice",
	"  /name       name this session",
	"",
	"workspace",
	"  /workspace [path]   show or move workspace · !git status runs here",
	"  /files              click workspace · browse files without changing directory",
	"  /diff               click diff · staged, unstaged and untracked changes",
	"  read only           arrows or hjkl · gg/G · ? search · enter open · esc back",
	"                      v select · y copy · r refresh",
	"  tab                 complete a folder for /workspace or a name for /attach",
	"  /commit /review     prompt templates from normal mode",
	"",
	"assistant tools",
	"  web_search, web_fetch   research pages and PDFs",
	"  pdf_reader              local PDF pages (1-based, max 20 per call)",
	"  subagent                web / worker task; ctrl+o previews activity",
	"  questionnaire           multiple-choice questions · ←→ part · ↑↓ choose · enter select · esc cancel",
	"",
	"pi basics and settings",
	"  ctrl+o expand · /settings /login /logout /model /thinking",
	"  /tree /resume /session /reload /hotkeys /compact /export",
	"  /contract show status · /personality [name] set personality",
	"  /help       show this manual",
	"  window label bottom right: normal | insert",
	"  footer: sessions N · workspace · diff +N -N · vram · model · thinking · ctx",
];

export default function (pi: ExtensionAPI) {
	pi.registerCommand("help", {
		description: "Show the keys and commands",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui") {
				ctx.ui.notify(HELP.join("\n"), "info");
				return;
			}
			await ctx.ui.custom<void>((tui, theme, keys, done) => {
				let offset = 0;
				const page = () => Math.max(1, tui.terminal.rows - 5);
				return framed({
					invalidate() {},
					render(width) {
						const rows = HELP.flatMap((line) => wrapTextWithAnsi(/^\S/.test(line) ? theme.fg("accent", line) : line, width));
						offset = Math.max(0, Math.min(offset, rows.length - page()));
						const lines = rows.slice(offset, offset + page());
						if (rows.length > page()) lines.push(theme.fg("dim", truncateToWidth("↑↓ / pgup/pgdn scroll · esc close", width)));
						return lines;
					},
					handleInput(data) {
						if (keys.matches(data, "tui.select.cancel") || matchesKey(data, "enter") || matchesKey(data, "q")) return done(undefined);
						if (matchesKey(data, "up") || matchesKey(data, "k")) offset--;
						else if (matchesKey(data, "down") || matchesKey(data, "j")) offset++;
						else if (matchesKey(data, "pageUp")) offset -= page();
						else if (matchesKey(data, "pageDown")) offset += page();
						else return;
						tui.requestRender();
					},
				}, theme);
			}, { overlay: true, overlayOptions: { anchor: "center", width: "86%", margin: 1 } });
		},
	});
}
