"""Conservative section-count bounds from the weekly grid, staff and academic blocks."""

from collections import defaultdict
from semester import context, grid_options, parts, section_info, sections


def placement_limit(state):
    """Sum bounds only when their witness sections are disjoint.

    Within one academic block, different courses cannot overlap. Selecting just
    one instructor per course also makes the selected sections within that course
    mutually exclusive. Every meeting counted by a witness therefore needs its
    own time. Ignoring rooms and availability can only increase the upper bound.
    """
    ctx = context(state)
    blocks = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))
    section_count = 0
    for key, (course, kind, row) in enumerate(sections(state)):
        section_count += 1
        info = section_info(course, kind, row, ctx)
        teacher = ctx[2].get(row.get("instructor"))
        lengths = [p.get("blocks") for p in parts(row)]
        if (
            not teacher
            or info["fromDate"]
            or info["toDate"]
            or row.get("scheduleType") == "Biweekly"
            or not all(isinstance(n, int) and n > 0 for n in lengths)
        ):
            continue
        for group in info["groups"]:
            blocks[group][course["code"]][teacher].append((key, sum(lengths), max(lengths)))
    if not blocks:
        return None

    grid = grid_options(state)
    weekly_slots = len(grid[1])
    window_counts = {}
    proofs = []
    for group, courses in blocks.items():

        def record(witness, shortage, reason):
            if shortage > 0:
                proofs.append(
                    (
                        set(row[0] for row in witness),
                        {
                            "academicBlock": group,
                            "minimumUnplaced": shortage,
                            "reason": reason,
                        },
                    )
                )

        teachers = [list(teams.values()) for teams in courses.values()]
        busiest = [max(teams, key=lambda rows: sum(row[1] for row in rows)) for teams in teachers]
        witness = [row for rows in busiest for row in rows]
        demand = sum(row[1] for row in witness)
        excess = demand - weekly_slots
        dropped = 0
        for hours in sorted((row[1] for row in witness), reverse=True):
            if excess <= 0:
                break
            excess -= hours
            dropped += 1
        record(witness, dropped, f"{demand} required teaching blocks across {weekly_slots} weekly slots.")

        for length in {row[2] for teams in teachers for rows in teams for row in rows}:
            if length not in window_counts:
                # Earliest finish gives the maximum count of disjoint intervals per day.
                last_end = defaultdict(lambda: -1)
                count = 0
                for day, start, end in sorted(grid[length], key=lambda slot: slot[2]):
                    if start >= last_end[day]:
                        count += 1
                        last_end[day] = end
                window_counts[length] = count
            selected = [
                max(([row for row in rows if row[2] >= length] for rows in teams), key=len)
                for teams in teachers
            ]
            witness = [row for rows in selected for row in rows]
            windows = window_counts[length]
            record(
                witness,
                len(witness) - windows,
                f"{len(witness)} sections need distinct {length}-block windows. The week fits {windows}.",
            )

    covered = set()
    evidence = []
    for witness, proof in sorted(proofs, key=lambda item: (-item[1]["minimumUnplaced"], item[1]["academicBlock"])):
        if covered.isdisjoint(witness):
            covered.update(witness)
            evidence.append(proof)
    if evidence:
        return {
            "maximumPlaced": section_count - sum(p["minimumUnplaced"] for p in evidence),
            "evidence": evidence,
        }
    return None
