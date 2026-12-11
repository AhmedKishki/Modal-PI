/**
 * Personality: adds one section to the end of pi's system prompt, chosen per session.
 *
 * pi builds its system prompt as usual. This extension only adds:
 *
 *   <personality>
 *   Your personality is <name>.
 *
 *   <rules from personalities/<name>.md>
 *   </personality>
 *
 * "pi" is the default and adds nothing. `/personality <name>` sets it. In a session
 * without messages it applies at once; otherwise it starts a new session, so a
 * session's personality never changes once the session has started. The session
 * file stores the choice, so resuming a session restores it.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const PERSONALITIES_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "personalities");
const DEFAULT = "pi";
const ENTRY_TYPE = "personality";

/** "pi" followed by the name of every personalities/<name>.md, sorted. */
function listPersonalities(): string[] {
	const files = existsSync(PERSONALITIES_DIR) ? readdirSync(PERSONALITIES_DIR) : [];
	const names = files.filter((file) => file.endsWith(".md")).map((file) => file.slice(0, -3));
	return [DEFAULT, ...names.sort()];
}

/** The rules in personalities/<name>.md, or undefined when there is no such file. */
function readRules(name: string): string | undefined {
	const file = join(PERSONALITIES_DIR, `${name}.md`);
	return existsSync(file) ? readFileSync(file, "utf8").trim() : undefined;
}

/** Show a message; print mode has no UI, so there it goes to stderr. */
function tell(ctx: ExtensionContext, text: string, level: "info" | "error") {
	if (ctx.hasUI) ctx.ui.notify(text, level);
	else console.error(text);
}

export default function (pi: ExtensionAPI) {
	let active = DEFAULT;
	let rules = "";

	function use(name: string, ctx: ExtensionContext) {
		active = name;
		rules = readRules(name) ?? "";
		ctx.ui.setStatus("personality", name);
	}

	pi.on("session_start", (_event, ctx) => {
		let stored = DEFAULT;
		for (const entry of ctx.sessionManager.getEntries()) {
			if (entry.type === "custom" && entry.customType === ENTRY_TYPE) {
				stored = (entry.data as { name: string }).name;
			}
		}
		if (stored !== DEFAULT && readRules(stored) === undefined) {
			tell(ctx, `Personality "${stored}" has no file in ${PERSONALITIES_DIR}; using pi.`, "error");
			stored = DEFAULT;
		}
		use(stored, ctx);
	});

	pi.on("before_agent_start", (event) => {
		const sections = event.systemPromptOptions.sections;
		if (active === DEFAULT) delete sections.personality;
		else sections.personality = `Your personality is ${active}.\n\n${rules}`;
	});

	pi.registerCommand("personality", {
		description: "Show or set the personality: /personality [name]",
		getArgumentCompletions: (prefix) => {
			const matches = listPersonalities().filter((name) => name.startsWith(prefix));
			return matches.length > 0 ? matches.map((name) => ({ value: name, label: name })) : null;
		},
		handler: async (args, ctx) => {
			const name = args.trim();
			const available = listPersonalities();
			if (!name) {
				tell(ctx, `Personality: ${active}. Available: ${available.join(", ")}`, "info");
				return;
			}
			if (!available.includes(name)) {
				tell(ctx, `Unknown personality "${name}". Available: ${available.join(", ")}`, "error");
				return;
			}
			if (name === active) {
				tell(ctx, `Personality is already ${name}.`, "info");
				return;
			}
			const started = ctx.sessionManager.getEntries().some((entry) => entry.type === "message");
			if (!started) {
				pi.appendEntry(ENTRY_TYPE, { name });
				use(name, ctx);
				return;
			}
			await ctx.newSession({
				parentSession: ctx.sessionManager.getSessionFile(),
				setup: async (sessionManager) => {
					sessionManager.appendCustomEntry(ENTRY_TYPE, { name });
				},
			});
		},
	});
}
