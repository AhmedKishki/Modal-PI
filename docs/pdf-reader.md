# PDF reader

`pdf_reader` prints pages from a local PDF, resolving relative paths in the session's folder. It uses Poppler's `pdfinfo` for the page count and `pdftotext` for the text:

```text
pdftotext -layout -f <first> -l <last> <book> -
```

- Pass `book` and `pages`: a single page or range like `221` or `221-223`. Page numbers are 1-based file positions, not printed labels. Invalid or out-of-bounds ranges are rejected; request at most 20 pages at a time.
- `-layout` keeps the spacing of the extracted text. It is useful for formulas and tables but is not a visual rendering. Pages without extractable text are marked; scans are not OCR'd. `�` marks a glyph that the PDF maps to a control character instead of text.
- The result gives the PDF's page count and marks each page with `--- page N ---`. Output beyond 2,000 lines or 50 KiB is cut. To read on, call again with the same `book` and `pages` and the reported `offset`.
- Pass `image: true` with a single page to get that page as a PNG within 1,600 × 1,600 pixels, rendered by `pdftoppm`. Use it for a figure: the text keeps a figure's labels but not its lines and arrows. A model without image input receives a note that the image was omitted.
- Requires `pdfinfo`, `pdftotext` and `pdftoppm` from `poppler-utils`. For HTTP(S) PDFs, use [`web_fetch`](web.md#web_fetch).

## Test

```bash
python3 test/pdf-reader.py
```
