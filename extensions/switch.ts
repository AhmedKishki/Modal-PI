import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	pi.registerCommand("switch", {
		description: "Pick a live terminal in tmux without stopping this Pi",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui") return;
			const pane = process.env.TMUX_PANE;
			if (!process.env.TMUX || !pane) {
				ctx.ui.notify("/switch needs Pi to be running inside tmux.", "info");
				return;
			}
			const result = await pi.exec("tmux", ["choose-tree", "-t", pane], { timeout: 3000 });
			if (result.code !== 0) ctx.ui.notify(result.stderr.trim() || "Could not open the tmux picker.", "error");
		},
	});
}
