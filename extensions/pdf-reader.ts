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

import { resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { PDF_IMAGE_PIXELS, PDF_TEXT_LIMIT, readPdfImage, readPdfText } from "./pdf-text.ts";

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "pdf_reader",
		label: "PDF reader",
		description:
			"Read pages of a PDF as text laid out as on the page, so formulas keep their shape: a sum's limits stand above and below it, a fraction's numerator over its denominator. " +
			`Pages are counted in the file from 1. Output past ${PDF_TEXT_LIMIT} is cut with an offset to continue. \uFFFD marks a glyph that the PDF does not map to text. ` +
			"With image, one page comes back as a picture: use it for a figure, since the text keeps a figure's labels but not its lines and arrows.",
		promptSnippet: "Read pages of a local PDF",
		parameters: Type.Object({
			book: Type.String({ description: "Path of the PDF", minLength: 1 }),
			pages: Type.String({ description: 'A page or range (up to 20 pages), such as "221" or "221-223"' }),
			offset: Type.Optional(Type.Integer({ minimum: 0, description: "Continuation offset from the previous result for the same pages" })),
			image: Type.Optional(Type.Boolean({ description: `Return the single page in pages as a PNG within ${PDF_IMAGE_PIXELS} x ${PDF_IMAGE_PIXELS} pixels instead of text` })),
		}),
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			const file = resolve(ctx.cwd, params.book);
			if (params.image) {
				if (params.offset) throw new Error("offset continues text and cannot be used with image");
				const { count, page, data } = await readPdfImage(pi, file, params.pages, { cwd: ctx.cwd, signal });
				const note = `PDF pages: ${count}\n\n--- page ${page} as an image ---`;
				return { content: [{ type: "text", text: note }, { type: "image", data, mimeType: "image/png" }], details: undefined };
			}
			const text = await readPdfText(pi, file, params.pages, params.offset ?? 0, { cwd: ctx.cwd, signal });
			return { content: [{ type: "text", text }], details: undefined };
		},
	});
}
