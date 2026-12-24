# Web

`web_search` and `web_fetch`, in `extensions/web.ts`. Each call runs only while it works.

## web_search

- Input: `query`.
- Returns up to 10 results, each with title, URL and snippet.
- Runs `extensions/web-search.py` with `uv run --script`. The script uses ddgs, which queries several search engines and merges their results. No account or key is needed.
- Leaves out results without a page address: Brave's redirect links and ads.
- When no result is left, the script tries once more.
- One search takes 2.5 to 5 s and about 50 MB.

## web_fetch

- Pass an HTTP(S) `url`; `localhost` also works. The result includes the final URL after redirects.
- For HTML and other text (plain text, JSON, XML), returns 8,000 characters at a time. HTML goes through linkedom, Readability, and Turndown. A page without an article is converted whole. Links keep full addresses.
- For PDFs, pass `pages` (default `"1"`), e.g. `"2-4"`. It uses the same Poppler reader and limits as [`pdf_reader`](pdf-reader.md). The download is removed when the call finishes.
- If more text remains, the result gives an `offset`. Reuse the same URL and, for a PDF, the same `pages`. Each call fetches the URL again, so the offset assumes the source has not changed.
- Download limits are 5 MiB for HTML/text and 20 MiB for PDF, including decompressed response data.

## Test

```bash
python3 test/web.py
```
