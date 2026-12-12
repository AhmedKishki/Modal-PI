# Web

Two tools, `web_search` and `web_fetch`, in `extensions/web.ts`. Each call runs only while it works.

## web_search

- Input: `query`.
- Returns up to 10 results, each with title, URL and snippet.
- Runs `extensions/web-search.py` with `uv run --script`. The script uses ddgs, a Python library that sends the query to several search engines (Bing, Brave, DuckDuckGo, Google, Mojeek and others) and merges their results. uv installs ddgs into its cache on first use.
- Results without a page address are left out: Brave's redirect links (`/go/v1/<token>`) and ads (`https://www.bing.com/aclick?…`).
- When no result is left, the script tries once more.
- Queries go from this machine straight to the search engines, with no account or key.
- One search takes 2.5 to 5 s and about 50 MB.

## web_fetch

- Input: `url`, and `offset` (default 0).
- Returns the page title, its URL and 8,000 characters of Markdown starting at `offset`. When more follows, the last line gives the next offset and the page length: `[more: call web_fetch with offset=8000; page is 23,400 characters]`.
- Reads HTML and text such as plain text, JSON and XML, in the charset the server names, from any address including `localhost`.
- HTML becomes Markdown in three steps: linkedom parses the page, Readability picks the article, Turndown writes the Markdown. A page without an article is converted whole.
- Links and images keep full addresses, so the model can fetch a linked page.
- Code blocks come out fenced, exactly as written.

## Requirements

- uv.
- npm packages `@mozilla/readability`, `turndown` and `linkedom`. `pi install git:...` installs them; for a local folder, run `npm install --omit=dev --legacy-peer-deps` in it once.

## Test

```bash
python3 test/web.py
```

The test runs pi with a scripted model (`test/scripted-model.ts`), a local web server and a stand-in for uv, so it needs no model or internet.
