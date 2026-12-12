/**
 * /quit-all: quits every pi session in pi.slice and everything they run, then this pi.
 *
 * Stopping the slice makes systemd send SIGTERM to every process in it; pi quits on SIGTERM as on
 * Ctrl+C. --no-block only queues the stop, since systemctl itself runs inside the slice it stops.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	pi.registerCommand("quit-all", {
		description: "Quit every pi session and everything they run",
		handler: async (_args, ctx) => {
			const result = await pi.exec("systemctl", ["--user", "--no-block", "stop", "pi.slice"]);
			if (result.code !== 0) {
				ctx.ui.notify(`quit-all: ${result.stderr.trim().split("\n").pop() || `exit code ${result.code}`}`, "error");
				return;
			}
			ctx.shutdown();
		},
	});
}
