/**
 * Subagent: hands a task to an agent, a separate pi with its own context, instructions and tools,
 * and returns only the agent's final answer.
 *
 * Each agent is one file, agents/<name>.md: frontmatter name, description, tools (optional) and
 * model (optional, provider/id), then the instructions. The agent's pi runs as
 *
 *   pi --mode json --no-session --no-context-files --no-skills --provider <p> --model <id> --tools <tools>
 *     --append-system-prompt <instructions> "Task: <task>"
 *
 * It gets only the agent's tools that are on in the session, and never subagent or questionnaire.
 */

import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ExtensionAPI, type JsonAgentSessionEvent, parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";

const AGENTS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "agents");
const MAX_ANSWER = 50_000;
const MAX_ACTIVITY = 12_000;
const MAX_ITEM = 2_000;

type Preview = { activity: string; draft: string };

type Agent = { name: string; description: string; tools?: string[]; model?: string; instructions: string };

/** Every agents/<name>.md, sorted by file name, and a warning for each file that does not parse. */
function loadAgents(): { agents: Agent[]; skipped: string[] } {
	const agents: Agent[] = [];
	const skipped: string[] = [];
	const files = existsSync(AGENTS_DIR) ? readdirSync(AGENTS_DIR).filter((file) => file.endsWith(".md")) : [];
	for (const file of files.sort()) {
		try {
			const text = readFileSync(join(AGENTS_DIR, file), "utf8");
			const { frontmatter, body } = parseFrontmatter<Record<string, unknown>>(text);
			const { name, description, tools, model } = frontmatter;
			agents.push({
				name: String(name ?? file.slice(0, -3)),
				description: String(description ?? ""),
				// "tools: a, b" and "tools: [a, b]" both become "a,b" here; an empty line counts as missing.
				tools: tools == null ? undefined : String(tools).split(",").map((tool) => tool.trim()).filter(Boolean),
				model: model == null ? undefined : String(model),
				instructions: body.trim(),
			});
		} catch (error) {
			const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);
			skipped.push(`Skipped agents/${file}: ${reason}`);
		}
	}
	return { agents, skipped };
}

/** An agent's "provider/id" becomes --provider and --model, since ids such as unsloth/x:Q4 hold "/" and ":" themselves. */
function modelArgs(model: string): string[] {
	const slash = model.indexOf("/");
	return slash < 0 ? ["--model", model] : ["--provider", model.slice(0, slash), "--model", model.slice(slash + 1)];
}

/** Read Pi's UTF-8 event stream, keeping stderr separate for startup failures. */
async function runAgent(args: string[], cwd: string, signal: AbortSignal | undefined, onEvent: (event: JsonAgentSessionEvent) => void) {
	const child = spawn(process.execPath, [process.argv[1], ...args], { cwd, stdio: ["ignore", "pipe", "pipe"] });
	let buffer = "";
	let stderr = "";
	let killTimer: ReturnType<typeof setTimeout> | undefined;
	const abort = () => {
		if (child.kill("SIGTERM")) killTimer = setTimeout(() => child.kill("SIGKILL"), 5000);
	};
	child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
		// Split only on LF: JSON strings can contain Unicode line separators.
		const lines = chunk.split("\n");
		lines[0] = buffer + lines[0];
		buffer = lines.pop() ?? "";
		for (const line of lines) {
			let event: JsonAgentSessionEvent;
			try { event = JSON.parse(line); } catch { continue; }
			onEvent(event);
		}
	});
	child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-MAX_ITEM); });
	try {
		const code = await new Promise<number | null>((resolve, reject) => {
			child.once("error", reject);
			child.once("close", resolve);
			if (signal?.aborted) abort();
			else signal?.addEventListener("abort", abort, { once: true });
		});
		return { code, stderr };
	} finally {
		clearTimeout(killTimer);
		signal?.removeEventListener("abort", abort);
	}
}

function textContent(content: { type: string; text?: string }[]): string {
	return content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
}

/** Treat child output as text, not terminal control sequences. */
function terminalText(text: string): string {
	return text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
}

export default function (pi: ExtensionAPI) {
	const { agents, skipped } = loadAgents();
	let runs = 0; // numbers the calls of this session: web #1, worker #2, ...

	// A file that does not parse is left out; print mode has no UI, so there the warning goes to stderr.
	pi.on("session_start", (_event, ctx) => {
		for (const warning of skipped) {
			if (ctx.hasUI) ctx.ui.notify(warning, "warning");
			else console.error(warning);
		}
	});

	pi.registerTool({
		name: "subagent",
		label: "Subagent",
		description:
			"Hand a task to an agent: a separate pi with its own context and tools, which returns only its final answer. Agents:\n" +
			agents.map((agent) => `- ${agent.name}: ${agent.description}`).join("\n"),
		promptSnippet: "Hand a task to an agent, which returns only its answer",
		promptGuidelines: ["Use subagent with the web agent for questions that need several pages read."],
		parameters: Type.Object({
			agent: Type.String({ description: "Name of the agent" }),
			task: Type.String({ description: "The whole task: the agent sees nothing else of this conversation" }),
		}),
		executionMode: "sequential",
		async execute(_toolCallId, params, signal, onUpdate, ctx) {
			const agent = agents.find((candidate) => candidate.name === params.agent);
			if (!agent) {
				throw new Error(`Unknown agent "${params.agent}". Agents: ${agents.map((a) => a.name).join(", ")}`);
			}
			// The agent's own model, otherwise the session's model at the session's thinking level.
			const model = agent.model
				? modelArgs(agent.model)
				: ctx.model && ["--provider", ctx.model.provider, "--model", ctx.model.id, "--thinking", pi.getThinkingLevel()];
			if (!model) throw new Error("subagent needs a model, and none is selected");

			const active = pi.getActiveTools().filter((name) => name !== "subagent" && name !== "questionnaire");
			const tools = agent.tools ? agent.tools.filter((name) => active.includes(name)) : active;
			// The agent works from its task alone: no project files (AGENTS.md, CLAUDE.md) and no skills.
			const args = ["--mode", "json", "--no-session", "--no-context-files", "--no-skills", ...model];
			args.push(...(tools.length > 0 ? ["--tools", tools.join(",")] : ["--no-tools"]));
			if (agent.instructions) args.push("--append-system-prompt", agent.instructions);
			// The prefix keeps a task that starts with "-" or "@" from being read as an option or a file.
			args.push(`Task: ${params.task}`);

			const label = `${agent.name} #${++runs}`;
			let answer = "";
			let failure = "";
			let activity = "";
			let draft = "";
			const preview = ctx.mode === "tui";
			const update = () => onUpdate?.({
				content: [{ type: "text", text: `${label} running` }],
				details: preview ? { activity, draft } satisfies Preview : undefined,
			});
			const note = (item: string) => {
				activity += (activity ? "\n\n" : "") + (item.length > MAX_ITEM ? `${item.slice(0, MAX_ITEM)}…` : item);
				if (activity.length > MAX_ACTIVITY) activity = `… earlier activity omitted …\n${activity.slice(-MAX_ACTIVITY)}`;
			};
			update();
			const result = await runAgent(args, ctx.cwd, signal, (event) => {
				if (event.type === "message_end" && event.message.role === "assistant") {
					const message = event.message;
					answer = textContent(message.content).trim();
					failure = message.stopReason === "error" || message.stopReason === "aborted"
						? message.errorMessage || `Request ${message.stopReason}`
						: message.stopReason === "length" ? "Response was truncated: the model reached its output token limit." : "";
					if (!preview) return;
					if (message.stopReason === "toolUse" && answer) note(`Agent: ${answer}`);
					draft = message.stopReason === "toolUse" ? "" : answer.slice(-MAX_ITEM);
				} else if (!preview) {
					return;
				} else if (event.type === "message_start" && event.message.role === "assistant") {
					draft = "";
				} else if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
					draft = (draft + event.assistantMessageEvent.delta).slice(-MAX_ITEM);
				} else if (event.type === "tool_execution_start") {
					note(`→ ${event.toolName} ${JSON.stringify(event.args)}`);
				} else if (event.type === "tool_execution_end") {
					const text = textContent(event.result.content);
					note(`← ${event.toolName}${event.isError ? " (error)" : ""}${text ? `\n${text}` : ""}`);
				} else {
					return;
				}
				update();
			});
			if (signal?.aborted) throw new Error(`${label} aborted`);
			if (result.code !== 0 || failure) {
				const lastLine = result.stderr.trim().split("\n").pop();
				throw new Error(`${label} failed: ${failure || lastLine || `exit code ${result.code}`}`);
			}
			let text = `${label}: ${answer.slice(0, MAX_ANSWER) || "(no answer)"}`;
			if (answer.length > MAX_ANSWER) text += "\n\n[answer cut at 50,000 characters]";
			return { content: [{ type: "text", text }], details: undefined };
		},
		renderResult(result, { expanded, isPartial }, theme, context) {
			const preview = result.details as Preview | undefined;
			// Keep the activity on this UI row only; the saved result and the model get the answer.
			if (preview) context.state.activity = preview.activity;
			const activity = context.state.activity as string | undefined;
			const answer = textContent(result.content);
			let text: string;
			if (expanded) {
				text = (isPartial ? [answer, activity, preview?.draft] : [activity, answer]).filter(Boolean).join("\n\n");
			} else {
				text = answer.split("\n", 8).join("\n").slice(0, MAX_ITEM);
				const clipped = text.length < answer.length;
				if (clipped) text += "…";
				if (isPartial || activity || clipped) {
					const hint = context.keyHint("app.tools.expand", "expand subagent");
					if (hint) text += isPartial ? ` · ${hint}` : `\n${hint}`;
				}
			}
			const component = context.lastComponent instanceof Text ? context.lastComponent : new Text("", 0, 0);
			component.setText(theme.fg(context.isError ? "error" : "toolOutput", terminalText(text)));
			return component;
		},
	});
}
