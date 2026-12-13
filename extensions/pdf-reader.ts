/**
 * pdf_reader: prints pages of a PDF as text, laid out as on the page, with poppler's pdftotext, in
 * the session's folder:
 *
 *   pdftotext -layout -f <first> -l <last> <book> -
 *
 * The layout keeps a formula's symbols where they are printed, such as a sum's limits above and
 * below it. Each page starts with its number, counted in the file from 1. Output past pi's limit
 * for a tool result is cut.
 */

import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, type ExtensionAPI, formatSize, truncateHead } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const MISSING = "pdf_reader needs pdftotext: install poppler-utils";
const LIMIT = `${DEFAULT_MAX_LINES} lines or ${formatSize(DEFAULT_MAX_BYTES)}`;

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "pdf_reader",
		label: "PDF reader",
		description:
			"Read pages of a PDF as text laid out as on the page, so formulas keep their shape: a sum's limits stand above and below it, a fraction's numerator over its denominator. " +
			`Pages are counted in the file from 1; each starts with a line "--- page N ---". Output past ${LIMIT} is cut.`,
		promptSnippet: "Read pages of a PDF",
		parameters: Type.Object({
			book: Type.String({ description: "Path of the PDF" }),
			pages: Type.String({ description: 'A page or a range, such as "221" or "221-223"' }),
		}),
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			const range = /^(\d+)(?:-(\d+))?$/.exec(params.pages.trim());
			if (!range) throw new Error(`pages must be a page or a range, such as "221" or "221-223", not "${params.pages}"`);
			const first = Number(range[1]);
			const last = Number(range[2] ?? range[1]);
			const result = await pi.exec("pdftotext", ["-layout", "-f", `${first}`, "-l", `${last}`, params.book, "-"], { signal, cwd: ctx.cwd });
			// pi.exec reports a command it cannot start through stderr, as "spawn <command> ENOENT".
			if (result.stderr.startsWith("spawn pdftotext ENOENT")) throw new Error(MISSING);
			if (result.code !== 0) {
				const lastLine = result.stderr.trim().split("\n").pop();
				throw new Error(`pdftotext failed: ${lastLine || `exit code ${result.code}`}`);
			}
			// pdftotext ends each page with a form feed.
			const pages = result.stdout.split("\f").slice(0, -1).map((page, i) => `--- page ${first + i} ---\n${page.trimEnd()}`);
			const output = truncateHead(pages.join("\n\n"), { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
			const cut = output.truncated &&
				`[Output cut at ${LIMIT}: ${output.outputLines} of ${output.totalLines} lines, ${formatSize(output.outputBytes)} of ${formatSize(output.totalBytes)}]`;
			const text = [output.content, cut].filter(Boolean).join("\n\n");
			return { content: [{ type: "text", text }], details: undefined };
		},
	});
}
