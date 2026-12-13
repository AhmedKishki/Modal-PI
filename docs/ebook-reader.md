# Ebook reader

A work in progress.

`ebook_reader`, in `extensions/ebook-reader.ts`, runs one [ebook-hero](https://github.com/AhmedKishki/ebook-hero) command on one book, a PDF, EPUB or Markdown file, in the session's folder:

```text
ebook-hero <command> <book> <args...>
```

- Input: `book`, `command`, and `args`, the rest of the command line, such as `["104", "--after", "1"]`.
- Commands: `info`, `outline`, `search`, `find`, `read`, `verify` and `map`. `ebook-hero <command> --help` lists their flags.
- Returns what the command prints, cut at 2000 lines or 50KB with a note, followed by the `next: --cursor N` line that `find` and `read` print on stderr when they go on.
- The verdict `none` of `verify`, exit code 3, is a result. Any other failed command returns the last line of its stderr as the error.

## Test

```bash
python3 test/ebook-reader.py
```
