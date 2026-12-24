/**
 * Web tools.
 *
 * web_search: runs web-search.py (ddgs) with uv and lists up to 10 results.
 * web_fetch: reads HTML and text in 8,000-character chunks, or reads pages of a PDF with Poppler.
 * HTML goes through linkedom (parse), Readability (pick the article) and Turndown (Markdown).
 */

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Readability } from "@mozilla/readability";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";
import { Type } from "typebox";
import { PDF_TEXT_LIMIT, readPdfText } from "./pdf-text.ts";

const SEARCH_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "web-search.py");
const SEARCH_TIMEOUT_MS = 60_000;
const UV_MISSING = "web_search needs uv: https://docs.astral.sh/uv/";
const PAGE_SIZE = 8000;
const FETCH_TIMEOUT_MS = 30_000;
const MAX_TEXT_MIB = 5;
const MAX_PDF_MIB = 20;

type SearchResult = { title: string; href: string; body: string };

async function search(pi: ExtensionAPI, query: string, signal?: AbortSignal): Promise<string> {
	const result = await pi.exec("uv", ["run", "--script", SEARCH_SCRIPT, query], { signal, timeout: SEARCH_TIMEOUT_MS });
	// pi.exec reports a command it cannot start through stderr, as "spawn <command> ENOENT".
	if (result.stderr.startsWith("spawn uv ENOENT")) throw new Error(UV_MISSING);
	if (result.code !== 0) {
		const lastLine = result.stderr.trim().split("\n").pop();
		throw new Error(`web_search failed: ${lastLine || `exit code ${result.code}`}`);
	}
	const results: SearchResult[] = JSON.parse(result.stdout);
	if (results.length === 0) return `No results for "${query}".`;
	return results
		.slice(0, 10)
		.map((r, i) => `${i + 1}. ${r.title}\n   ${r.href}\n   ${r.body}`)
		.join("\n\n");
}

/** Parse HTML and make every link and image address absolute, so the model can follow it. */
function parse(html: string, url: string) {
	// HTML allows leaving out the <body> tag, but linkedom then leaves the body empty.
	const { document } = parseHTML(/<body[\s>]/i.test(html) ? html : `<html><body>${html}</body></html>`);
	// Relative addresses count from <base href> when the page has one.
	let base = url;
	try {
		base = new URL(document.querySelector("base[href]")?.getAttribute("href") ?? url, url).href;
	} catch {
		// Keep the page's own address when <base href> does not parse.
	}
	for (const [selector, attribute] of [["a[href]", "href"], ["img[src]", "src"]]) {
		for (const element of document.querySelectorAll(selector)) {
			try {
				element.setAttribute(attribute, new URL(element.getAttribute(attribute), base).href);
			} catch {
				// Leave addresses that do not parse as they are.
			}
		}
	}
	return document;
}

/** The page's title and its content as Markdown. */
function toMarkdown(html: string, url: string): { title: string; markdown: string } {
	const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });
	// Documentation sites write code as <pre> without <code>: keep every <pre> fenced and unescaped.
	turndown.addRule("pre", {
		filter: "pre",
		replacement: (_content, node) => `\n\n\`\`\`\n${(node.textContent ?? "").replace(/\n$/, "")}\n\`\`\`\n\n`,
	});
	turndown.remove(["script", "style", "noscript"]);
	// Turndown leaves spaces at the ends of lines, such as lines of spaces between list items.
	const markdownOf = (content: string) => turndown.turndown(content).replace(/[ \t]+$/gm, "").trim();

	const document = parse(html, url);
	const title = (document.title ?? "").trim();
	const article = new Readability(document).parse();
	if (article?.content && article.textContent?.trim()) {
		return { title: article.title?.trim() || title, markdown: markdownOf(article.content) };
	}
	// Readability changes the document it reads, so convert a fresh copy of the whole body.
	return { title, markdown: markdownOf(parse(html, url).body?.innerHTML ?? "") };
}

/** Enforce the byte limit while reading; a response can omit or understate its length. */
async function readBody(response: Response, maxMiB: number): Promise<Buffer> {
	const maxBytes = maxMiB * 1024 * 1024;
	const tooLarge = `response exceeds ${maxMiB} MiB: ${response.url}`;
	if (Number(response.headers.get("content-length")) > maxBytes) {
		await response.body?.cancel();
		throw new Error(tooLarge);
	}
	const reader = response.body?.getReader();
	if (!reader) return Buffer.alloc(0);
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return Buffer.concat(chunks, size);
			size += value.byteLength;
			if (size > maxBytes) {
				await reader.cancel();
				throw new Error(tooLarge);
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}
}

/** The body as text, in the charset the server names; UTF-8 when it names none or an unknown one. */
function decode(bytes: Uint8Array, contentType: string): string {
	const charset = /charset=["']?([^;"'\s]+)/i.exec(contentType)?.[1] ?? "utf-8";
	try {
		return new TextDecoder(charset).decode(bytes);
	} catch {
		return new TextDecoder("utf-8").decode(bytes);
	}
}

async function readWebPdf(pi: ExtensionAPI, response: Response, pages: string, offset: number, signal?: AbortSignal): Promise<string> {
	const body = await readBody(response, MAX_PDF_MIB);
	if (!body.subarray(0, 1024).includes(Buffer.from("%PDF-"))) throw new Error(`response is not a PDF: ${response.url}`);
	const cwd = await mkdtemp(join(tmpdir(), "pi-web-pdf-"));
	try {
		const file = join(cwd, "source.pdf");
		await writeFile(file, body, { signal, mode: 0o600 });
		const text = await readPdfText(pi, file, pages, offset, { cwd, signal });
		return `${response.url}\n\n${text}`;
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
}

async function fetchPage(pi: ExtensionAPI, url: string, offset: number, pages?: string, signal?: AbortSignal): Promise<string> {
	if (!/^https?:$/.test(new URL(url).protocol)) throw new Error("web_fetch needs an HTTP or HTTPS URL");
	const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
	const response = await fetch(url, {
		redirect: "follow",
		signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
	});
	if (!response.ok) {
		await response.body?.cancel();
		throw new Error(`HTTP ${response.status} for ${url}`);
	}

	const contentType = response.headers.get("content-type") ?? "";
	const mediaType = contentType.split(";")[0].trim().toLowerCase();
	const isPdf = mediaType === "application/pdf" || (mediaType === "application/octet-stream" &&
		(pages !== undefined || /\.pdf$/i.test(new URL(response.url).pathname)));
	if (isPdf) return readWebPdf(pi, response, pages ?? "1", offset, signal);

	const isHtml = mediaType === "text/html" || mediaType === "application/xhtml+xml";
	const isText = mediaType.startsWith("text/") || /(json|xml|javascript)$/.test(mediaType);
	if (!isHtml && !isText) {
		await response.body?.cancel();
		throw new Error(`not a text page or PDF (${mediaType || "no content type"}): ${url}`);
	}
	if (pages !== undefined) {
		await response.body?.cancel();
		throw new Error(`pages can only be used with a PDF: ${response.url}`);
	}
	const body = decode(await readBody(response, MAX_TEXT_MIB), contentType);
	let title = "";
	let markdown = body;
	if (isHtml) ({ title, markdown } = toMarkdown(body, response.url));

	const total = markdown.length.toLocaleString("en-US");
	if (offset > 0 && offset >= markdown.length) {
		throw new Error(`offset ${offset} is past the end; page is ${total} characters`);
	}
	let text = `${title ? `# ${title}\n` : ""}${response.url}\n\n${markdown.slice(offset, offset + PAGE_SIZE)}`;
	if (offset + PAGE_SIZE < markdown.length) {
		text += `\n\n[more: call web_fetch with offset=${offset + PAGE_SIZE}; page is ${total} characters]`;
	}
	return text;
}

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "web_search",
		label: "Web search",
		description: "Search the web. Returns up to 10 results, each with title, URL and snippet.",
		promptSnippet: "Search the web",
		promptGuidelines: ["Use web_fetch to read a page found with web_search."],
		parameters: Type.Object({
			query: Type.String({ description: "What to search for" }),
		}),
		async execute(_toolCallId, params, signal) {
			const text = await search(pi, params.query, signal);
			return { content: [{ type: "text", text }], details: undefined };
		},
	});

	pi.registerTool({
		name: "web_fetch",
		label: "Web fetch",
		description:
			"Read a web page as Markdown, 8,000 characters at a time, or extract text from a web PDF by page. " +
			`PDF output is limited to ${PDF_TEXT_LIMIT}. To continue, call again with the offset from the last line.`,
		promptSnippet: "Read a web page or PDF",
		parameters: Type.Object({
			url: Type.String({ description: "HTTP or HTTPS address of the page or PDF" }),
			pages: Type.Optional(Type.String({ description: 'PDF only: a page or range, such as "2-4"; default "1"' })),
			offset: Type.Optional(Type.Integer({ minimum: 0, description: "Continuation offset from the previous result for the same URL and PDF pages" })),
		}),
		async execute(_toolCallId, params, signal) {
			const text = await fetchPage(pi, params.url, params.offset ?? 0, params.pages, signal);
			return { content: [{ type: "text", text }], details: undefined };
		},
	});
}
