/**
 * ebook_reader: runs one ebook-hero command on one book, a PDF, EPUB or Markdown file, in the
 * session's folder and returns what it prints:
 *
 *   ebook-hero <command> <book> <args...>
 *
 * Output past pi's limit for a tool result is cut. Of stderr, only the `next: --cursor N` line of
 * find and read follows the output; the rest is progress and logs.
 */

import { StringEnum } from "@earendil-works/pi-ai";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, type ExtensionAPI, formatSize, truncateHead } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const COMMANDS = ["info", "outline", "search", "find", "read", "verify", "map"] as const;
const MISSING = "ebook_reader needs ebook-hero: run install.sh in pi-loadout";
const LIMIT = `${DEFAULT_MAX_LINES} lines or ${formatSize(DEFAULT_MAX_BYTES)}`;

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "ebook_reader",
		label: "Ebook reader",
		description:
			"Search and read a book (PDF, EPUB or Markdown): runs `ebook-hero <command> <book> <args>` and returns what it prints.\n" +
			"- info: title, authors, size\n" +
			"- outline: the table of contents, with the passage each entry starts at\n" +
			"- search <query>: the passages that best answer the query; --mode lexical|semantic|hybrid, --top-k <n>\n" +
			"- find <phrase>: every passage that contains the exact phrase\n" +
			"- read <passage id>, --page <n> or --outline <id>: passages as Markdown; --before <n> and --after <n> add passages, --cursor <n> continues a long read\n" +
			"- verify <quote>: whether the quote occurs in the book, and where\n" +
			"- map: the book's concepts and how they link\n" +
			`Output past ${LIMIT} is cut.`,
		promptSnippet: "Search and read a PDF, EPUB or Markdown book",
		parameters: Type.Object({
			book: Type.String({ description: "Path of the book" }),
			command: StringEnum(COMMANDS),
			args: Type.Optional(Type.Array(Type.String(), { description: 'The rest of the command line, e.g. ["104", "--after", "1"]' })),
		}),
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			const result = await pi.exec("ebook-hero", [params.command, params.book, ...(params.args ?? [])], { signal, cwd: ctx.cwd });
			// pi.exec reports a command it cannot start through stderr, as "spawn <command> ENOENT".
			if (result.stderr.startsWith("spawn ebook-hero ENOENT")) throw new Error(MISSING);
			// Exit code 3 is verify's verdict "none", a result like the others.
			if (result.code !== 0 && result.code !== 3) {
				const lastLine = result.stderr.trim().split("\n").pop();
				throw new Error(`ebook-hero ${params.command} failed: ${lastLine || `exit code ${result.code}`}`);
			}
			const output = truncateHead(result.stdout.trim(), { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
			const cut = output.truncated &&
				`[Output cut at ${LIMIT}: ${output.outputLines} of ${output.totalLines} lines, ${formatSize(output.outputBytes)} of ${formatSize(output.totalBytes)}]`;
			const next = result.stderr.split("\n").filter((line) => line.startsWith("next: "));
			const text = [output.content, cut, ...next].filter(Boolean).join("\n\n");
			return { content: [{ type: "text", text }], details: undefined };
		},
	});
}
