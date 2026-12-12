/**
 * Subagent: hands a task to an agent, a separate pi with its own context, instructions and tools,
 * and returns only the agent's final answer.
 *
 * Each agent is one file, agents/<name>.md: frontmatter name, description, tools (optional) and
 * model (optional, provider/id), then the instructions. The agent's pi runs as
 *
 *   pi -p --no-session --no-context-files --no-skills --provider <p> --model <id> --tools <tools>
 *     --append-system-prompt <instructions> "Task: <task>"
 *
 * It gets only the agent's tools that are on in the session, and never subagent itself.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const AGENTS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "agents");
const MAX_ANSWER = 50_000;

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

			const active = pi.getActiveTools().filter((name) => name !== "subagent");
			const tools = agent.tools ? agent.tools.filter((name) => active.includes(name)) : active;
			// The agent works from its task alone: no project files (AGENTS.md, CLAUDE.md) and no skills.
			const args = ["-p", "--no-session", "--no-context-files", "--no-skills", ...model];
			args.push(...(tools.length > 0 ? ["--tools", tools.join(",")] : ["--no-tools"]));
			if (agent.instructions) args.push("--append-system-prompt", agent.instructions);
			// The prefix keeps a task that starts with "-" or "@" from being read as an option or a file.
			args.push(`Task: ${params.task}`);

			const label = `${agent.name} #${++runs}`;
			onUpdate?.({ content: [{ type: "text", text: `${label} running` }], details: undefined });
			// Run the same pi as this session: process.argv[1] is pi's own script.
			const result = await pi.exec(process.execPath, [process.argv[1], ...args], { signal, cwd: ctx.cwd });
			if (result.code !== 0) {
				const lastLine = result.stderr.trim().split("\n").pop();
				throw new Error(`${label} failed: ${lastLine || `exit code ${result.code}`}`);
			}
			const answer = result.stdout.trim();
			let text = `${label}: ${answer.slice(0, MAX_ANSWER) || "(no answer)"}`;
			if (answer.length > MAX_ANSWER) text += "\n\n[answer cut at 50,000 characters]";
			return { content: [{ type: "text", text }], details: undefined };
		},
	});
}
