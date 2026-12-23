"""Spoiled copies of a workbook, for tests/recovery.browser.ts: python bad-books.py <folder> <workbook>."""

import sys
from pathlib import Path

from openpyxl import Workbook, load_workbook

folder, source = Path(sys.argv[1]), sys.argv[2]


def spoiled(name, change):
    book = load_workbook(source)
    change(book)
    book.save(folder / name)


def column(sheet, name):
    return [cell.value for cell in sheet[1]].index(name) + 1


def set_students(book, row, value):
    sheet = book["sections"]
    sheet.cell(row, column(sheet, "expected_enrollment")).value = value


(folder / "notes.xlsx").write_bytes(b"this is not a workbook")
(folder / "cut-off.xlsx").write_bytes(Path(source).read_bytes()[:3000])
(folder / "old.xls").write_bytes(b"x")
(folder / "nothing.xlsx").write_bytes(b"")
other = Workbook()
other.active["A1"] = "hello"
other.save(folder / "other.xlsx")
spoiled("no-sections.xlsx", lambda book: book.remove(book["sections"]))
spoiled("no-column.xlsx", lambda book: book["sections"].__setitem__("A1", "sektion"))
spoiled("words.xlsx", lambda book: set_students(book, 3, "many"))
spoiled("unknown-section.xlsx", lambda book: book["published_meetings"].append(["NOPE.A", 0, "Mon", 1, 2, "HALL A"]))
spoiled("too-large.xlsx", lambda book: set_students(book, 2, 5000))
