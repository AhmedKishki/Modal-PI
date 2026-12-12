# /// script
# requires-python = ">=3.10"
# dependencies = ["ddgs"]
# ///
"""Print the web search results for the query in argv[1] as JSON: [{"title", "href", "body"}].

Run by web_search in web.ts: uv run --script extensions/web-search.py "<query>"
"""

import json
import sys

from ddgs import DDGS
from ddgs.exceptions import DDGSException


def usable(result: dict) -> bool:
    # Brave links to relative redirects (/go/v1/<token>), ads to bing.com/aclick: neither is a page address.
    href = result["href"]
    return href.startswith(("http://", "https://")) and not href.startswith("https://www.bing.com/aclick?")


def search(query: str) -> list[dict]:
    # ddgs tries the engines in a random order, so a second try often finds results.
    for _ in range(2):
        try:
            results = [result for result in DDGS().text(query, max_results=10) if usable(result)]
        except DDGSException:
            continue
        if results:
            return results
    return []


print(json.dumps(search(sys.argv[1]), ensure_ascii=False))
