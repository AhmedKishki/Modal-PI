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

- Input: `url`, and `offset` (default 0).
- Returns the page title, its URL and 8,000 characters of Markdown from `offset`. When more follows, the last line gives the next offset: `[more: call web_fetch with offset=8000; page is 23,400 characters]`.
- Reads HTML and text pages (plain text, JSON, XML), also from `localhost`.
- HTML goes through linkedom, Readability (the article) and Turndown (Markdown). A page without an article is converted whole.
- Links keep full addresses.

## Test

```bash
python3 test/web.py
```
