/**
 * /quit-all: quits every pi session in pi.slice and everything they run, then this pi.
 *
 * Stopping the slice makes systemd send SIGTERM to every process in it; pi quits on SIGTERM as on
 * Ctrl+C. --no-block only queues the stop, since systemctl itself runs inside the slice it stops.
 * A pi outside the slice gets no SIGTERM, so the command quits it.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	// Once pi shuts down, the command's ctx is stale and throws when used.
	let shuttingDown = false;
	pi.on("session_shutdown", () => {
		shuttingDown = true;
	});

	pi.registerCommand("quit-all", {
		description: "Quit every pi session and everything they run",
		handler: async (_args, ctx) => {
			if (ctx.mode === "tui") {
				const choice = await ctx.ui.select("Quit all Pi sessions and stop everything in pi.slice?", ["cancel", "quit all"], { blockedKind: "permission" });
				if (choice !== "quit all") return;
			}
			// The session's folder, the default cwd, may have been moved or deleted.
			const result = await pi.exec("systemctl", ["--user", "--no-block", "stop", "pi.slice"], { cwd: "/" });
			if (shuttingDown) return;
			if (result.code !== 0) {
				ctx.ui.notify(`quit-all: ${result.stderr.trim().split("\n").pop() || `exit code ${result.code}`}`, "error");
				return;
			}
			ctx.shutdown();
		},
	});
}
