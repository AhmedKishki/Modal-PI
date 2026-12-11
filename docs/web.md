# Web extension

## Intent

pi can search the web and read web pages. The loadout targets small local models, so the tools return little text at a time, and nothing keeps running between uses: a search or a page read uses memory only while it runs.

## Decisions

- One extension, `extensions/web.ts`, registers two tools: `web_search` and `web_fetch`.
- `web_search` takes `query` and returns up to 10 results, each with title, URL and snippet.
- `web_search` runs `extensions/web-search.py` with `uv run --script`. The script uses ddgs, a Python library that sends the query to several search engines (Bing, Brave, DuckDuckGo, Google, Mojeek and others) and merges their results. The script's header lists ddgs as its dependency, and uv installs it into uv's own cache on first use.
- Each search is one short program that exits when the results are back. Measured on this machine: 2.5 to 5 s and about 50 MB per search, freed on exit.
- ddgs answered "No results found." in 2 of 11 test searches. It picks the engines in a random order, so the script tries once more before giving up. If the second try also finds nothing, `web_search` says so plainly.
- Without uv, `web_search` returns an error saying it needs uv.
- `web_fetch` takes `url` and `offset` (default 0). It downloads the page and returns its title, its URL and 8,000 characters of Markdown starting at `offset`. If more text follows, the result ends with a line such as `[more: call web_fetch with offset=8000; page is 23,400 characters]`.
- HTML becomes Markdown in three steps: linkedom parses the HTML, Readability picks the article, and Turndown writes the Markdown. If Readability finds no article, Turndown converts the whole page body. Plain text is returned as it is. Any other content type, such as PDF or images, gets the answer "not a text page".
- There is no cache: every `web_fetch` call downloads the page again. If a page changes between two calls, the offsets can shift.
- `web_fetch` accepts `localhost` and addresses on the local network. pi's bash tool can reach them anyway, so blocking them would protect nothing.
- `@mozilla/readability`, `turndown` and `linkedom` are listed under `dependencies` in `package.json`. pi installs them when it installs the loadout from git; for an install from a local folder, run `npm install` in the folder once. `node_modules/` and `package-lock.json` stay out of git.

## Risks

- ddgs reads the search engines' result pages rather than an official API. An engine can block it or change its page, and then results thin out until ddgs is updated. Its README says it is "for educational purposes only".
- Search queries go straight from this machine to the search engines.
- A web page can hold instructions aimed at the model. The tools cannot tell such text from ordinary content.
- With a hosted model, such as DeepSeek or Codex, everything the tools return is sent to that model's provider as part of the conversation.

## Approaches considered

| Approach | Verdict |
| --- | --- |
| ddgs, run once per search | Chosen: nothing runs between searches; needs no Docker, account or key. |
| SearXNG in Docker, always running | Rejected: uses about 60 to 180 MB while idle. |
| SearXNG started and stopped for each search | Rejected: starts a whole server and container for one search, and needs Docker on every machine. |
| Hosted search API (Tavily, Brave, Ollama) | Rejected: queries go to a third party, which needs an account and a key. |
| duck-duck-scrape, an npm package inside the extension | Rejected: last released in January 2025, and scrapers break when engines change their pages. |
| Pages of 8,000 characters, read further with `offset` | Chosen: simple, and works the same with every model. |
| A second model call answers a question about the page | Rejected: one more model run per page, slow on a CPU, and a 0.8B model reading the page misses things. |

## Not in this version

- Pages built by JavaScript, which need a headless browser such as Playwright.
- PDFs and other content that is not text.
- A cache.
- Choosing the region, time range or engines of a search.

## Layout

```text
pi-loadout/
├── extensions/web.ts         web_search and web_fetch
├── extensions/web-search.py  runs one ddgs search; started by web_search through uv
├── test/web.*                test, needs no model and no internet
└── docs/web.md               this file
```
