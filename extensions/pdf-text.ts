import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ExtensionAPI, DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, formatSize, truncateHead } from "@earendil-works/pi-coding-agent";

const MAX_PAGES = 20;
/** A page image fits in a square of this many pixels, whatever the page size. */
export const PDF_IMAGE_PIXELS = 1600;
const COMMAND_TIMEOUT_MS = 15_000;
const COMMAND_MAX_BYTES = 8 * 1024 * 1024;
export const PDF_TEXT_LIMIT = `${DEFAULT_MAX_LINES} lines or ${formatSize(DEFAULT_MAX_BYTES)}`;

type PdfOptions = { cwd: string; signal?: AbortSignal };

async function poppler(pi: ExtensionAPI, command: "pdfinfo" | "pdftotext" | "pdftoppm", args: string[], options: PdfOptions): Promise<string> {
	const result = await pi.exec(command, args, { ...options, timeout: COMMAND_TIMEOUT_MS, maxBuffer: COMMAND_MAX_BYTES });
	if (result.stderr.startsWith(`spawn ${command} ENOENT`)) throw new Error(`PDF reading needs ${command}: install poppler-utils`);
	if (result.truncated) throw new Error(`${command} produced too much output; try fewer PDF pages`);
	if (result.killed) throw new Error(`${command} timed out or was cancelled`);
	if (result.code !== 0) {
		const lastLine = result.stderr.trim().split("\n").pop();
		throw new Error(`${command} failed: ${lastLine || `exit code ${result.code}`}`);
	}
	return result.stdout;
}

async function pageCount(pi: ExtensionAPI, file: string, options: PdfOptions): Promise<number> {
	const info = await poppler(pi, "pdfinfo", [file], options);
	const count = Number([...info.matchAll(/^Pages:[ \t]+(\d+)\r?$/gm)].at(-1)?.[1]);
	if (!Number.isSafeInteger(count) || count < 1) throw new Error("pdfinfo did not report a valid PDF page count");
	return count;
}

/** Render one page as a PNG, for a figure: its text keeps the labels but not the lines and arrows. */
export async function readPdfImage(pi: ExtensionAPI, file: string, page: string, options: PdfOptions): Promise<{ count: number; page: number; data: string }> {
	const number = Number(page.trim());
	if (!/^\d+$/.test(page.trim()) || number < 1 || !Number.isSafeInteger(number)) {
		throw new Error(`image needs a single page, such as "221", not "${page}"`);
	}
	const count = await pageCount(pi, file, options);
	if (number > count) throw new Error(`page ${number} is out of bounds; PDF has ${count} pages`);
	// pdftoppm writes binary data, which pi.exec would decode as text: let it write a file.
	const folder = await mkdtemp(join(tmpdir(), "pi-pdf-image-"));
	try {
		const root = join(folder, "page");
		await poppler(pi, "pdftoppm", ["-png", "-scale-to", `${PDF_IMAGE_PIXELS}`, "-f", `${number}`, "-l", `${number}`, "-singlefile", file, root], options);
		return { count, page: number, data: (await readFile(`${root}.png`)).toString("base64") };
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
}

/** Read a local file or a PDF that web_fetch has downloaded to a temporary file. */
export async function readPdfText(pi: ExtensionAPI, file: string, range: string, offset: number, options: PdfOptions): Promise<string> {
	const match = /^(\d+)(?:-(\d+))?$/.exec(range.trim());
	if (!match) throw new Error(`pages must be a page or a range, such as "221" or "221-223", not "${range}"`);
	const first = Number(match[1]);
	const last = Number(match[2] ?? match[1]);
	if (first < 1 || !Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last < first) {
		throw new Error("pages must be positive integers in ascending order");
	}
	if (last - first + 1 > MAX_PAGES) throw new Error(`request at most ${MAX_PAGES} PDF pages at a time`);

	const count = await pageCount(pi, file, options);
	if (last > count) throw new Error(`pages ${range.trim()} are out of bounds; PDF has ${count} pages`);

	const stdout = await poppler(pi, "pdftotext", ["-layout", "-f", `${first}`, "-l", `${last}`, file, "-"], options);
	// Poppler emits a form feed after every page, including pages without a text layer.
	// A glyph that the PDF does not map to text can arrive as a control character. Show it as a missing glyph.
	const pages = stdout.replace(/[\x00-\x08\x0B\x0E-\x1F\x7F-\x9F]/g, "\uFFFD").split("\f");
	if (pages.pop() !== "" || pages.length !== last - first + 1) throw new Error("pdftotext returned an unexpected number of pages");
	const blocks = pages.map((page, i) => `--- page ${first + i} ---\n${page.trimEnd() || "[No extractable text on this page.]"}`);
	const body = blocks.join("\n\n");
	if (offset >= body.length) throw new Error(`offset ${offset} is past the end of the selected PDF text`);

	// A continued chunk may begin mid-page, without the original page marker.
	let pageAtOffset = first;
	let end = 0;
	for (const block of blocks) {
		end += block.length + 2; // Include the separator before the next page.
		if (offset < end) break;
		pageAtOffset++;
	}
	const rest = body.slice(offset);
	const output = truncateHead(rest);
	// A line wider than the byte limit can leave the chunk empty. Take a safe prefix to advance.
	const text = output.truncated && !output.content
		? rest.slice(0, DEFAULT_MAX_BYTES / 4).replace(/[\uD800-\uDBFF]$/, "")
		: output.content;
	const cut = output.truncated && `[Output cut at ${PDF_TEXT_LIMIT}; use the same pages with offset=${offset + text.length} to continue.]`;
	const header = `PDF pages: ${count}${offset ? ` (continuing on page ${pageAtOffset}, offset ${offset})` : ""}`;
	return [header, text, cut].filter(Boolean).join("\n\n");
}
