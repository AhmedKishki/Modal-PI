import { CustomEditor, type ExtensionAPI, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { parseKey, stripTerminalSequences, truncateToWidth, visibleWidth, type AutocompleteProvider, type EditorTheme, type TUI } from "@earendil-works/pi-tui";

type Draft = { text: string; cursor?: { line: number; col: number } };

/** A persistent command window sharing Pi's completion UI with the prompt editor. */
export class CommandLine extends CustomEditor {
	private entries: Draft[] = [];
	private index = 0;
	private draft: Draft = { text: "" };
	private fresh = false;

	constructor(tui: TUI, theme: EditorTheme, bindings: ConstructorParameters<typeof CustomEditor>[2], run: (text: string) => void) {
		super(tui, theme, bindings, { embedWorkingStatus: true });
		this.onSubmit = value => {
			const text = value.trim();
			this.remember({ text });
			run(text);
		};
	}

	private snapshot(): Draft {
		const text = this.getExpandedText();
		// Expanded paste markers no longer have the same cursor coordinates.
		return { text, cursor: text === this.getText() ? this.getCursor() : undefined };
	}

	private restore({ text, cursor }: Draft) {
		this.setText(text);
		// Pi 1.12 exposes getCursor but no setter. Only restore a position saved with this exact text.
		const state = this["state"];
		if (cursor && state && this.getText() === text) {
			state.cursorLine = cursor.line;
			state.cursorCol = cursor.col;
		}
	}

	private remember(entry: Draft) {
		if (entry.text.trim().length > 1) {
			if (entry.text === this.entries.at(-1)?.text) this.entries.pop();
			this.entries.push(entry);
			if (this.entries.length > 100) this.entries.shift();
		}
		this.index = this.entries.length;
		this.draft = { text: "" };
	}

	start(prefix: "/" | "!") {
		this.remember(this.snapshot());
		this.setText(prefix);
		this.fresh = true;
		if (prefix === "/") super.handleInput("\t");
	}

	protected confirmAutocomplete() {
		// Pi keeps the previous menu visible while suggestions refresh. Only run a
		// selection computed for this entire command name, never an argument or path.
		const text = this.getText();
		if (!/^\/\S*$/.test(text) || this.getCursor().col !== text.length || this["autocompletePrefix"] !== text) return "none";
		return super.confirmAutocomplete();
	}

	protected renderBottomBorder(width: number, hiddenLineCount: number) {
		const border = stripTerminalSequences(super.renderBottomBorder(width, hiddenLineCount));
		const label = truncateToWidth(" normal ", width, "");
		const fill = Math.max(0, width - visibleWidth(label));
		return this.borderColor(truncateToWidth(border, fill, "").padEnd(fill, " ") + label);
	}

	handleInput(data: string) {
		const key = parseKey(data);
		const recall = this.fresh && key === "up" && this.entries.length > 0;
		this.fresh = false;
		if (recall || (!this.isShowingAutocomplete() && (key === "up" || key === "down"))) {
			if (this.index === this.entries.length) this.draft = this.snapshot();
			this.index = Math.max(0, Math.min(this.entries.length, this.index + (key === "up" ? -1 : 1)));
			this.restore(this.entries[this.index] ?? this.draft);
			return;
		}
		this.index = this.entries.length;
		super.handleInput(data);
		// Pi 1.12 has no public request-only key. Simulating Tab would silently insert a sole match.
		if (!this.isShowingAutocomplete() && (data === " " || data === "/" || key === "tab")) {
			const text = this.getText();
			if (hasChoices(text) && /[ /]$/.test(text)) this["tryTriggerAutocomplete"]?.();
		}
	}
}

const hasChoices = (text: string) => /^\/(attach|workspace) /.test(text);

export function commandCompletions(provider: AutocompleteProvider, pi: ExtensionAPI): AutocompleteProvider {
	return {
		triggerCharacters: provider.triggerCharacters,
		applyCompletion: provider.applyCompletion.bind(provider),
		shouldTriggerFileCompletion: (lines, row, col) => hasChoices(lines[row]) || (provider.shouldTriggerFileCompletion?.(lines, row, col) ?? true),
		async getSuggestions(lines, row, col, options) {
			const before = lines[row].slice(0, col);
			// On argument Tab, ask the registered command rather than forcing file completion.
			const result = await provider.getSuggestions(lines, row, col, hasChoices(before) ? { ...options, force: false } : options);
			if (!result || !/^\/\S*$/.test(before)) return result;
			const agents = new Set(pi.getCommands().filter(c => c.source !== "extension").map(c => c.name));
			const items = result.items.map(item => {
				const target = !builtin.has(item.value) && agents.has(item.value) ? "agent" : "local";
				return { ...item, description: item.description ? `${target} · ${item.description}` : target };
			});
			return { ...result, items };
		},
	};
}

// Pi's normal submit handler sends unrecognized slash commands and extra arguments to the model.
// Forward only the exact built-in forms and known extension/template/skill commands.
const builtin = new Map<string, boolean>([
	["settings", false], ["scoped-models", false], ["session", false], ["hotkeys", false], ["tree", false],
	["fork", false], ["clone", false], ["trust", false], ["logout", false], ["new", false], ["resume", false],
	["reload", false], ["quit", false], ["changelog", false], ["share", false], ["copy", false],
	["name", true], ["model", true], ["thinking", true], ["login", true], ["export", true], ["import", true],
	["bug", true], ["compact", true],
]);
const live = new Set(["live-new", "attach", "detach", "next", "prev"]);
const extensionArgs = new Set(["workspace", "personality", "attach"]);

export function runCommand(text: string, pi: ExtensionAPI, ui: ExtensionUIContext, submit: (text: string) => void) {
	const raw = text.trim();
	if (!raw) return;
	if (raw.startsWith("!")) {
		const command = raw.slice(1).trim();
		if (command) submit(`!!${command}`);
		return;
	}
	if (!raw.startsWith("/")) {
		return ui.notify("Use / for a command or ! for Bash. See /help.", "error");
	}
	const body = raw.slice(1).trim();
	const space = body.search(/\s/);
	const name = space < 0 ? body : body.slice(0, space);
	const args = space < 0 ? "" : body.slice(space + 1).trim();
	const fail = () => ui.notify(`Unknown command or invalid arguments: /${name}. See /help.`, "error");
	if (!name) return fail();
	if (builtin.has(name)) {
		if (args && !builtin.get(name)) return fail();
		return submit(`/${name}${args ? ` ${args}` : ""}`);
	}
	const found = pi.getCommands().find(command => command.name === name);
	if (found) {
		if (found.source === "extension" && args && !extensionArgs.has(name)) return fail();
		const slash = `/${name}${args ? ` ${args}` : ""}`;
		if (found.source === "extension") {
			// Registered extension commands execute before prompt processing, even while streaming.
			pi.sendUserMessage(slash, { expandPromptTemplates: true });
		} else {
			// Prompt templates and skills are agent-routed, but only invoked from normal mode.
			pi.sendUserMessage(slash, { expandPromptTemplates: true, deliverAs: "steer" });
		}
		return;
	}
	if (live.has(name)) {
		ui.notify("Start with bare pi for live session controls.", "info");
		return;
	}
	fail();
}
