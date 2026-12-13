# Ebook reader

`ebook_reader`, in `extensions/ebook-reader.ts`, runs one [ebook-hero](https://github.com/AhmedKishki/ebook-hero) command on one book, a PDF, EPUB or Markdown file, in the session's folder:

```text
ebook-hero <command> <book> <args...>
```

- Input: `book`, `command`, and `args`, the rest of the command line, such as `["104", "--after", "1"]`.
- Commands: `info`, `outline`, `search`, `find`, `read`, `verify` and `map`. `ebook-hero <command> --help` lists their flags.
- Returns what the command prints, followed by its notes on stderr, such as `next: --cursor 8` when a read goes on.
- A failed command returns the last line of its stderr as the error.

## Test

```bash
python3 test/ebook-reader.py
```
