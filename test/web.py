"""End-to-end test of extensions/web.ts.

pi runs in print mode with a scripted model (test/scripted-model.ts) that
calls one tool. The pages come from a local web server started here, so
no model, key or internet is needed. The checks read the tool result
from the session file.

Run from the repository root: python3 test/web.py
"""

import gzip
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.dont_write_bytecode = True
from pdf_fixture import sample_pdf

PI = shutil.which("pi")  # resolved once, so tests can change PATH later
EXTENSION = Path("extensions/web.ts").resolve()
MODEL = Path("test/scripted-model.ts").resolve()

# ---------------------------------------------------------------- pages

ARTICLE_SENTENCE = "The river carried the boats slowly past the old mill, where the miller still ground flour by hand."
ARTICLE = f"""<!DOCTYPE html>
<html><head><title>Test Article</title></head><body>
<nav>{" ".join(f'<a href="/n{i}">NAVIGATION JUNK</a>' for i in range(20))}</nav>
<article>
<h1>Test Article</h1>
<h2>Section One</h2>
<p>{ARTICLE_SENTENCE} Every morning the villagers brought their grain, and every evening they carried home sacks of fresh flour for the week ahead.</p>
<p>The mill had stood on the river for three hundred years. Its wheel turned in every season, slowed only by the deepest winter ice, when the miller rested and repaired the wooden gears.</p>
<p>Visitors who want to know more can read the <a href="/other.html">other page</a>, which tells the story of the miller's family and the floods that twice nearly carried the mill away.</p>
</article>
<footer>Footer text</footer>
</body></html>"""

LONG = (
    "<!DOCTYPE html><html><head><title>Long Page</title></head><body><article><h1>Long Page</h1>"
    + "".join(f"<p>Paragraph {n:04d} holds a line of text that is long enough to fill the page.</p>" for n in range(1, 301))
    + "</article></body></html>"
)

LINKS = """<!DOCTYPE html><html><head><title>Links</title></head><body>
<ul><li><a href="/a">First link</a></li><li><a href="/b">Second link</a></li></ul>
</body></html>"""

# HTML allows leaving out <html>, <head> and <body>.
NO_BODY = """<!DOCTYPE html><title>No Body</title><h1>No Body</h1>
<p>This page leaves out the body tag, which HTML allows, and its text must still reach the model in full.</p>"""

# Code as documentation sites write it: <pre> without <code>.
CODE = """<!DOCTYPE html><html><head><title>Code Page</title></head><body><article>
<h1>Code Page</h1>
<p>The wheel class below keeps its parts in a private list, and the constructor accepts any arguments so that subclasses can pass their own settings.</p>
<div class="highlight"><pre>class Wheel:
    def __init__(self, *args, **kwargs):
        self._parts = [1, 2]</pre></div>
<p>Each wheel is created once when the mill starts, and it is kept for as long as the mill keeps running.</p>
</article></body></html>"""

LATIN1 = """<!DOCTYPE html><html><head><title>Mühle</title></head><body><article>
<p>Die Größe der alten Mühle in Köln überrascht jeden Besucher, und der Müller erzählt gern, wie sein Großvater das Rad gebaut hat.</p>
</article></body></html>"""

# <base href> changes where relative links point.
BASE_HREF = """<!DOCTYPE html><html><head><title>Base</title><base href="/docs/"></head><body><article>
<p>The guide explains how the mill is run day to day, and it is the page every new miller reads first: <a href="guide.html">the guide</a>.</p>
</article></body></html>"""

# Readability finds no article here, so the whole page is converted.
SCRIPTS = """<html><body><script>var tracking = {id: 42}</script><style>.x{color:red}</style>
<noscript>Enable JS</noscript></body></html>"""

# Turndown writes list items holding paragraphs with lines of spaces between them.
LIST = """<!DOCTYPE html><html><head><title>List</title></head><body><article>
<p>The mill needs three kinds of care every week, and the miller keeps a list of them on the door so that no task is forgotten.</p>
<ul><li><p>Grease the gears.</p></li><li><p>Check the wheel.</p></li><li><p>Sweep the floor.</p></li></ul>
</article></body></html>"""

HTML = "text/html; charset=utf-8"
PDF = sample_pdf()
PAGES = {
    "/sample.pdf": ("application/pdf", PDF),
    "/binary.pdf": ("application/octet-stream", PDF),
    "/not-a-pdf": ("application/pdf", b"Not a PDF"),
    "/latin1.html": ("text/html; charset=iso-8859-1", LATIN1.encode("iso-8859-1")),
    "/base.html": (HTML, BASE_HREF.encode()),
    "/scripts.html": (HTML, SCRIPTS.encode()),
    "/list.html": (HTML, LIST.encode()),
    "/data.json": ("application/json", b'{"name": "mill", "wheels": 1}'),
    "/article.html": (HTML, ARTICLE.encode()),
    "/long.html": (HTML, LONG.encode()),
    "/links.html": (HTML, LINKS.encode()),
    "/no-body.html": (HTML, NO_BODY.encode()),
    "/code.html": (HTML, CODE.encode()),
    "/plain.txt": ("text/plain", b"Plain text line one.\nLine two."),
    "/image.png": ("image/png", b"\x89PNG\r\n\x1a\n\x00\x00\x00\x00"),
}


class Pages(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path in {"/redirect", "/pdf-redirect"}:
            self.send_response(302)
            self.send_header("Location", "/article.html" if self.path == "/redirect" else "/sample.pdf")
            self.end_headers()
            return
        if self.path == "/large-pdf":
            self.send_response(200)
            self.send_header("Content-Type", "application/pdf")
            self.send_header("Content-Length", str(21 * 1024 * 1024))
            self.end_headers()
            return
        if self.path == "/compressed-pdf":
            body = gzip.compress(PDF + bytes(20 * 1024 * 1024))
            self.send_response(200)
            self.send_header("Content-Type", "application/pdf")
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path not in PAGES:
            self.send_error(404)
            return
        content_type, body = PAGES[self.path]
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


server = ThreadingHTTPServer(("127.0.0.1", 0), Pages)
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{server.server_port}"

# ---------------------------------------------------------------- pi

tmp = Path(tempfile.mkdtemp())
agent_dir = tmp / "agent"
agent_dir.mkdir()
# Without this, pi retries failed requests with backoff.
(agent_dir / "settings.json").write_text(json.dumps({"retry": {"enabled": False}}))
runs = 0


def call(name: str, arguments: dict, env: dict | None = None) -> tuple[str, bool]:
    """Let the scripted model call one tool; return the tool result's text and its error flag."""
    global runs
    runs += 1
    folder = tmp / f"run{runs}"
    folder.mkdir()
    subprocess.run(
        [PI, "--offline", "-e", str(EXTENSION), "-e", str(MODEL), "--model", "scripted/model", "-p", "go"],
        cwd=folder, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=60,
        env={**os.environ, "PI_CODING_AGENT_DIR": str(agent_dir), "TMPDIR": str(tmp),
             "SCRIPTED_CALLS": json.dumps([{"name": name, "arguments": arguments}]), **(env or {})},
    )
    for file in (agent_dir / "sessions").glob("*/*.jsonl"):
        entries = [json.loads(line) for line in file.read_text().splitlines()]
        if entries[0].get("cwd") != str(folder):
            continue
        for e in entries:
            if e["type"] == "message" and e["message"]["role"] == "toolResult":
                message = e["message"]
                text = "".join(part.get("text", "") for part in message["content"])
                return text, message["isError"]
    return "", False


results = []


def check(case: str, condition: bool, text: str) -> None:
    print(f"PASS {case}" if condition else f"FAIL {case}: got {text[:300]!r}")
    results.append(condition)


def paragraphs(text: str) -> list[int]:
    return [int(n) for n in re.findall(r"Paragraph (\d{4})", text)]


# ---------------------------------------------------------------- web_fetch

text, error = call("web_fetch", {"url": f"{BASE}/article.html"})
check("F1 article", not error and "Test Article" in text and f"{BASE}/article.html" in text
      and "## Section One" in text and ARTICLE_SENTENCE in text
      and "NAVIGATION JUNK" not in text and "[more:" not in text, text)
check("F2 relative link", f"{BASE}/other.html" in text, text)

first, error = call("web_fetch", {"url": f"{BASE}/long.html"})
check("F3 long page, first part",
      re.search(r"\[more: call web_fetch with offset=8000; page is \d{1,3}(,\d{3})+ characters\]", first) is not None, first)

second, error = call("web_fetch", {"url": f"{BASE}/long.html", "offset": 8000})
check("F4 long page, second part", "offset=16000" in second and paragraphs(first) and paragraphs(second)
      and paragraphs(second)[0] > paragraphs(first)[-1], second)

text, error = call("web_fetch", {"url": f"{BASE}/long.html", "offset": 10000000})
check("F5 offset past the end", error and "characters" in text, text)

text, error = call("web_fetch", {"url": f"{BASE}/plain.txt"})
check("F6 plain text", not error and "Plain text line one." in text and "Line two." in text, text)

text, error = call("web_fetch", {"url": f"{BASE}/image.png"})
check("F7 image", error and "not a text page" in text, text)

text, error = call("web_fetch", {"url": f"{BASE}/missing.html"})
check("F8 missing page", error and "404" in text, text)

text, error = call("web_fetch", {"url": f"{BASE}/redirect"})
check("F9 redirect", "/article.html" in text and "Test Article" in text, text)

text, error = call("web_fetch", {"url": f"{BASE}/links.html"})
check("F10 page of links", "First link" in text, text)

text, error = call("web_fetch", {"url": f"{BASE}/no-body.html"})
check("F11 page without a body tag", not error and "its text must still reach the model" in text, text)

text, error = call("web_fetch", {"url": f"{BASE}/code.html"})
check("F12 code block", not error and "```\nclass Wheel:\n    def __init__(self, *args, **kwargs):" in text
      and "self._parts = [1, 2]\n```" in text and "\\_" not in text, text)

text, error = call("web_fetch", {"url": f"{BASE}/latin1.html"})
check("F13 charset", not error and "Die Größe der alten Mühle in Köln" in text, text)

text, error = call("web_fetch", {"url": f"{BASE}/base.html"})
check("F14 base address", f"{BASE}/docs/guide.html" in text, text)

text, error = call("web_fetch", {"url": f"{BASE}/scripts.html"})
check("F15 no script, style or noscript text", not error and "tracking" not in text
      and "color:red" not in text and "Enable JS" not in text, text)

text, error = call("web_fetch", {"url": f"{BASE}/list.html"})
check("F16 no trailing spaces", not error and "Grease the gears." in text
      and re.search(r"[ \t]+$", text, re.M) is None, text)

text, error = call("web_fetch", {"url": f"{BASE}/data.json"})
check("F17 JSON", not error and '{"name": "mill", "wheels": 1}' in text, text)

if shutil.which("pdfinfo") and shutil.which("pdftotext"):
    text, error = call("web_fetch", {"url": f"{BASE}/pdf-redirect"})
    check("F18 PDF redirect, page 1 by default", not error and text.startswith(f"{BASE}/sample.pdf\n\nPDF pages: 2")
          and "--- page 1 ---\nFixture page one." in text and "Fixture page two." not in text, text)

    text, error = call("web_fetch", {"url": f"{BASE}/binary.pdf", "pages": "2"})
    check("F19 octet-stream PDF, selected page", not error and "--- page 2 ---\nFixture page two." in text
          and "Fixture page one." not in text, text)

    text, error = call("web_fetch", {"url": f"{BASE}/sample.pdf", "pages": "2-3"})
    check("F20 web PDF range is checked", error and "PDF has 2 pages" in text, text)
    text, error = call("web_fetch", {"url": f"{BASE}/sample.pdf", "pages": "1-2",
                                     "offset": len("--- page 1 ---\nFixture page one.\n\n--- page 2 ---\n")})
    check("F21 continuation keeps its physical page", not error and "continuing on page 2" in text
          and text.endswith("Fixture page two."), text)
    check("F21b temporary PDFs cleaned up after success and error", not list(tmp.glob("pi-web-pdf-*")), text)
else:
    print("SKIP F18–F21b: pdfinfo and pdftotext are needed for the real PDF checks")

for path, expected in [("large-pdf", "response exceeds 20 MiB"), ("compressed-pdf", "response exceeds 20 MiB"),
                       ("not-a-pdf", "response is not a PDF")]:
    text, error = call("web_fetch", {"url": f"{BASE}/{path}"})
    check(f"F22 rejects {path}", error and expected in text, text)

text, error = call("web_fetch", {"url": f"{BASE}/article.html", "pages": "2"})
check("F23 pages is PDF-only", error and "pages can only be used with a PDF" in text, text)

# ---------------------------------------------------------------- web_search

# A fake uv stands in for the search script: it records its arguments and,
# depending on FAKE_UV, prints 12 results, prints none, or fails.
FAKE_UV = """#!/usr/bin/env python3
import json, os, sys
with open(os.environ["FAKE_UV_ARGS"], "w") as f:
    json.dump(sys.argv[1:], f)
mode = os.environ["FAKE_UV"]
if mode == "results":
    print(json.dumps([{"title": f"Result {n}", "href": f"https://example.com/{n}", "body": f"Snippet {n}"}
                      for n in range(1, 13)]))
elif mode == "empty":
    print("[]")
else:
    sys.exit("boom")
"""
fake_bin = tmp / "bin"
fake_bin.mkdir()
(fake_bin / "uv").write_text(FAKE_UV)
(fake_bin / "uv").chmod(0o755)
uv_args = tmp / "uv-args.json"
# Leaves out the folder of the real uv (often also pi's folder; pi runs by its full path).
no_uv_path = os.pathsep.join([str(Path(shutil.which("node")).parent), "/usr/bin", "/bin"])
fake_uv_path = os.pathsep.join([str(fake_bin), no_uv_path])


def search(query: str, mode: str) -> tuple[str, bool]:
    return call("web_search", {"query": query},
                {"PATH": fake_uv_path, "FAKE_UV": mode, "FAKE_UV_ARGS": str(uv_args)})


text, error = search("old mills", "results")
args = json.loads(uv_args.read_text()) if uv_args.exists() else []
check("S1 results", not error and "1. Result 1" in text and "https://example.com/1" in text
      and "Snippet 1" in text and "10. Result 10" in text and "Result 11" not in text
      and len(args) == 4 and args[:2] == ["run", "--script"]
      and args[2].endswith("extensions/web-search.py") and args[3] == "old mills", f"{text} / args {args}")

text, error = search("old mills", "empty")
check("S2 nothing found", not error and "No results" in text, text)

text, error = search("old mills", "fail")
check("S3 failure", error and "boom" in text, text)

if shutil.which("uv", path=no_uv_path):
    print("SKIP S4 no uv: uv is installed in a system folder")
else:
    text, error = call("web_search", {"query": "old mills"}, {"PATH": no_uv_path})
    check("S4 no uv", error and "web_search needs uv" in text and "docs.astral.sh/uv" in text, text)

# ---------------------------------------------------------------- web-search.py

# A stand-in for the ddgs package: each DDGS().text call returns the next list in FAKE_DDGS_TRIES.
FAKE_DDGS = """
import json, os
_tries = json.loads(os.environ["FAKE_DDGS_TRIES"])
class DDGS:
    def text(self, query, max_results=10):
        return _tries.pop(0)
"""
fake_ddgs = tmp / "fake-ddgs" / "ddgs"
fake_ddgs.mkdir(parents=True)
(fake_ddgs / "__init__.py").write_text(FAKE_DDGS)
(fake_ddgs / "exceptions.py").write_text("class DDGSException(Exception):\n    pass\n")


def run_script(tries: list) -> list:
    """Run web-search.py with the stand-in ddgs; return the results it prints, or its error."""
    out = subprocess.run(
        [sys.executable, "extensions/web-search.py", "old mills"], capture_output=True, text=True, timeout=30,
        env={**os.environ, "PYTHONPATH": str(fake_ddgs.parent), "FAKE_DDGS_TRIES": json.dumps(tries)},
    )
    return json.loads(out.stdout) if out.returncode == 0 else [out.stderr]


BRAVE = {"title": "Brave", "href": "/go/v1/AczJBL8K7NQnax0UVAFeY", "body": "Snippet"}
AD = {"title": "Ad", "href": "https://www.bing.com/aclick?ld=e8hus33o", "body": "Snippet"}
PAGE = {"title": "Page", "href": "https://example.com/page", "body": "Snippet"}

got = run_script([[BRAVE, AD, PAGE]])
check("S5 redirect and ad links dropped", got == [PAGE], json.dumps(got))

got = run_script([[BRAVE, AD], [PAGE]])
check("S6 searches again when every link is dropped", got == [PAGE], json.dumps(got))

server.shutdown()
shutil.rmtree(tmp)
sys.exit(0 if all(results) else 1)
