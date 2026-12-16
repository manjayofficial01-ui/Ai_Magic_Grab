"""Validate the 2026-12-16 App Excellence dossier for internal consistency.

Checks:
- handoff.json parses and required keys exist
- matrix.csv has 14 scenarios x 7 option columns with allowed values
- counts per column and totals match what the brief states
- every E-ID referenced in the brief or matrix exists in evidence.csv
- every M-ID, AC-ID, ADR-ID and fixture ID used in handoff.json resolves in the brief
"""
from __future__ import annotations

import csv
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
D = ROOT / "docs" / "app-excellence-2026-12-16"
OPTIONS = ["CTL", "CAN", "PS", "LG", "LD", "GEN", "AFF"]
ALLOWED = {"0", "1", "2", "?", "NA"}
EXPECTED = {
    "CTL": (9, 4, 1, 0),
    "CAN": (4, 2, 2, 6),
    "PS": (5, 2, 4, 3),
    "LG": (7, 3, 2, 2),
    "LD": (6, 4, 1, 3),
    "GEN": (3, 6, 4, 1),
    "AFF": (4, 2, 5, 3),
}
errors: list[str] = []


def check(cond: bool, msg: str) -> None:
    if not cond:
        errors.append(msg)


brief = (D / "decision-brief.md").read_text(encoding="utf-8")
handoff = json.loads((D / "handoff.json").read_text(encoding="utf-8"))
for key in ("mode", "status", "gates", "contracts", "metrics", "next_step", "dossier"):
    check(key in handoff, f"handoff.json missing key {key}")

with (D / "evidence.csv").open(encoding="utf-8", newline="") as fh:
    evidence_rows = list(csv.DictReader(fh))
evidence_ids = {row["id"] for row in evidence_rows}
check(len(evidence_ids) == len(evidence_rows), "duplicate evidence IDs")

with (D / "matrix.csv").open(encoding="utf-8", newline="") as fh:
    matrix_rows = list(csv.DictReader(fh))
check(len(matrix_rows) == 14, f"expected 14 matrix scenarios, got {len(matrix_rows)}")
totals = {"2": 0, "1": 0, "0": 0, "?": 0, "NA": 0}
print("column  meets partial unsupported unknown applicable/14")
for opt in OPTIONS:
    vals = [row[opt] for row in matrix_rows]
    bad = [v for v in vals if v not in ALLOWED]
    check(not bad, f"{opt} has invalid values {bad}")
    tally = (vals.count("2"), vals.count("1"), vals.count("0"), vals.count("?"))
    for v in vals:
        totals[v] += 1
    known = tally[0] + tally[1] + tally[2]
    print(f"{opt:6}  {tally[0]:5} {tally[1]:7} {tally[2]:11} {tally[3]:7} {known:2}/14 ({known/14:.1%})")
    check(tally == EXPECTED[opt], f"{opt} tally {tally} != brief {EXPECTED[opt]}")
print(f"ALL     {totals['2']:5} {totals['1']:7} {totals['0']:11} {totals['?']:7} "
      f"{totals['2']+totals['1']+totals['0']:2}/98 ({(totals['2']+totals['1']+totals['0'])/98:.1%})")
check((totals["2"], totals["1"], totals["0"], totals["?"]) == (38, 23, 19, 18),
      "overall matrix totals do not match brief (38/23/19/18)")

# Resolve evidence IDs referenced anywhere in the brief, matrix, and handoff.
for name, text in (("decision-brief.md", brief), ("matrix.csv", (D / "matrix.csv").read_text(encoding="utf-8")),
                   ("handoff.json", json.dumps(handoff))):
    for ref in sorted(set(re.findall(r"\bE\d{2}\b", text))):
        check(ref in evidence_ids, f"{name} references undefined {ref}")

# Resolve handoff IDs in the brief.
for ref in handoff["contracts"]:
    check(ref in brief, f"handoff contract {ref} missing from brief")
for ref in handoff["metrics"]:
    check(ref in brief, f"handoff metric {ref} missing from brief")
for ref in re.findall(r"ADR-\d{2}", json.dumps(handoff)):
    check(ref in brief, f"handoff decision {ref} missing from brief")
for ref in re.findall(r"F-\d{2}", json.dumps(handoff)):
    check(ref in brief, f"handoff fixture {ref} missing from brief")

if errors:
    print("\nFAIL")
    for err in errors:
        print(" -", err)
    sys.exit(1)
print(f"\nPASS — {len(evidence_ids)} evidence rows, 14 scenarios, 98 cells, all IDs resolve, handoff.json parses")
