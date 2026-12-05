"""Reads a PDF from stdin and prints its text. Used by tools/recheck.mjs for venues whose menu is a PDF.

Run as:  python3 -I tools/pdf_text.py < menu.pdf
The PDF comes from a venue's website, so it is untrusted: it is read from stdin and never written to disk, and
Python runs isolated (-I). Needs the pypdf package; without it the re-check reports the page as unreadable.
"""
import io
import sys

from pypdf import PdfReader

reader = PdfReader(io.BytesIO(sys.stdin.buffer.read()))
parts = []
for page in reader.pages[:30]:
    try:
        parts.append(page.extract_text() or "")
    except Exception:  # one bad page should not lose the rest
        continue
sys.stdout.write("\n".join(parts))
