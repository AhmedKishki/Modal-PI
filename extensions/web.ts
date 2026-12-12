/**
 * Web tools.
 *
 * web_fetch: downloads a page and returns it as Markdown, 8,000 characters at a time.
 * HTML goes through linkedom (parse), Readability (pick the article) and Turndown (Markdown).
 */

import { Readability } from "@mozilla/readability";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";
import { Type } from "typebox";

const PAGE_SIZE = 8000;
const FETCH_TIMEOUT_MS = 30_000;

/** Parse HTML and make every link and image address absolute, so the model can follow it. */
function parse(html: string, url: string) {
	const { document } = parseHTML(html);
	for (const [selector, attribute] of [["a[href]", "href"], ["img[src]", "src"]]) {
		for (const element of document.querySelectorAll(selector)) {
			try {
				element.setAttribute(attribute, new URL(element.getAttribute(attribute), url).href);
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
	const document = parse(html, url);
	const title = (document.title ?? "").trim();
	const article = new Readability(document).parse();
	if (article?.content && article.textContent?.trim()) {
		return { title: article.title?.trim() || title, markdown: turndown.turndown(article.content).trim() };
	}
	// Readability changes the document it reads, so convert a fresh copy of the whole body.
	const body = parse(html, url).body?.innerHTML ?? "";
	return { title, markdown: turndown.turndown(body).trim() };
}

async function fetchPage(url: string, offset: number, signal?: AbortSignal): Promise<string> {
	const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
	const response = await fetch(url, {
		redirect: "follow",
		signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
	});
	if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);

	const mediaType = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
	let title = "";
	let markdown: string;
	if (mediaType === "text/html" || mediaType === "application/xhtml+xml") {
		({ title, markdown } = toMarkdown(await response.text(), response.url));
	} else if (mediaType.startsWith("text/")) {
		markdown = await response.text();
	} else {
		await response.body?.cancel();
		throw new Error(`not a text page (${mediaType || "no content type"}): ${url}`);
	}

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
		name: "web_fetch",
		label: "Web fetch",
		description:
			"Read a web page as Markdown, 8,000 characters at a time. To read further, call again with the offset from the last line.",
		promptSnippet: "Read a web page as Markdown",
		parameters: Type.Object({
			url: Type.String({ description: "Address of the page" }),
			offset: Type.Optional(Type.Integer({ minimum: 0, description: "Character to start from; default 0" })),
		}),
		async execute(_toolCallId, params, signal) {
			const text = await fetchPage(params.url, params.offset ?? 0, signal);
			return { content: [{ type: "text", text }], details: undefined };
		},
	});
}
