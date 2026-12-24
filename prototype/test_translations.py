"""Every message that the worker writes for the website has a Turkish text in
frontend/src/i18n/server.tr.json (shown by frontend/src/serverText.ts)."""

import ast
import json
import re
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
CATALOGUE = HERE.parent / "frontend/src/i18n/server.tr.json"
# The modules whose texts reach a run's error or report.
MODULES = (
    "run_job.py",
    "semester.py",
    "semester_check.py",
    "relaxations.py",
    "room_stage.py",
    "scenario_report.py",
    "section_evidence.py",
    "team_model.py",
    "workbooks.py",
)
# Stored values, workbook columns and names: never shown as a message.
NOT_MESSAGES = {
    "Check Conflicts",
    "Coordinator Only",
    "Multi-Section Choice",
    "Team-Taught Pool",
    "Soft (Weighted)",
    "Lectures Only",
    "Team rule",
    "Same Day",
    "Same Time",
    "Different Day",
    "Different Time",
    "BUILDING CODE",
    "ROOM CODE",
    "Imported subjects",
    "Sabancı University",
    "Sabancı University classroom list",
    "team model workbook",
    "block section students",
    "course prerequisite",
    "faculty day slot",
    "day slot label",
    "day slot",
    "section meeting day slot",
    "section part day start_slot",
    "exam_a exam_b shared_students",
    "instructor day slot penalty",
    "instructor day slot",
    "block course",
    "room capacity capacity_source",
    "date weekday start",
    "exam date start rooms students",
    "name weight",
    # Read in the team model's own (Turkish) error, and the names of a section's internal flag.
    "zaman sınırında",
    "single section",
    "date start end",
    # Units of a certified bound, which the page does not show.
    "disjoint two-block windows",
    "weekly teaching slots",
    "available 2-block windows",
    "available staff slots",
    "eligible room-slots",
    # The relaxation report's scenario label, which the page does not show.
    "Hypothetical relaxation preview — not approved university policy",
    "seconds (hypothetical relaxation preview — not approved university policy)",
}
# A message in Python has two words in a row; sheet columns are lower case with underscores.
PROSE = re.compile(r"[^\W\d_]{2,} [^\W\d_]{2,}")
COLUMNS = re.compile(r"[a-z0-9_]+( [a-z0-9_]+){3,}")


def message_parts(path):
    tree = ast.parse(path.read_text(encoding="utf-8"))
    docstrings = {
        id(node.body[0].value)
        for node in ast.walk(tree)
        if isinstance(node, (ast.Module, ast.FunctionDef, ast.ClassDef)) and isinstance(node.body[0], ast.Expr)
    }
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str) and id(node) not in docstrings:
            text = node.value.strip(" —\n")
            if PROSE.search(text) and not (COLUMNS.fullmatch(text) and "_" in text):
                yield node.lineno, text


class TranslationTest(unittest.TestCase):
    def test_every_message_has_turkish(self):
        catalogue = json.loads(CATALOGUE.read_text(encoding="utf-8"))
        known = "\n".join(text for part in catalogue.values() for text in part)
        missing = [
            f"{module}:{line}: {text}"
            for module in MODULES
            for line, text in message_parts(HERE / module)
            if text not in known and text not in NOT_MESSAGES
        ]
        self.assertEqual(missing, [], "add these to frontend/src/i18n/server.tr.json")


if __name__ == "__main__":
    unittest.main()
