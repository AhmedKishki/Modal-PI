# PDF reader

`pdf_reader`, in `extensions/pdf-reader.ts`, prints pages of a PDF as text with poppler's `pdftotext`, in the session's folder:

```text
pdftotext -layout -f <first> -l <last> <book> -
```

- Input: `book`, the PDF, and `pages`, a page or a range such as `221` or `221-223`, counted in the file from 1.
- `-layout` keeps a formula's symbols where they are printed: a sum's limits above and below it, a fraction's numerator over its denominator. Sub- and superscripts stand on the line, as `𝑦𝑗` for y_j.
- Each page starts with `--- page N ---`. Output is cut at 2000 lines or 50KB with a note.
- A failed command returns the last line of its stderr as the error. Without `pdftotext`, the error says to install `poppler-utils`.

## Test

```bash
python3 test/pdf-reader.py
```
