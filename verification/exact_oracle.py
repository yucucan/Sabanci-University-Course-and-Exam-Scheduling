"""Exhaustive search on small instances of the team model's sheets: the ground truth for
"feasible" / "infeasible" (and, when asked, for the best objective). Plain backtracking, no
solver and no project code besides the independent rules in feasibility_checker.py."""

from collections import defaultdict

from feasibility_checker import WORKDAYS, Problem, check_tables, objective, seat_violations


class GaveUp(Exception):
    """The node limit was reached: the instance is too large to decide here."""


class _Search:
    def __init__(self, tables, limit):
        self.p, self.nodes, self.limit = Problem(tables), 0, limit
        p = self.p
        self.keys = [(s, k) for s in p.sections for k in range(len(p.sections[s]["lengths"]))]
        self.rooms = {s: [r for r in p.rooms if p.fits_room(s, r)] for s in p.sections}
        # Pairs of sections that may never share an hour, and the block seat rule's partners.
        self.apart = defaultdict(set)

        def split(a, b):
            if a != b:
                self.apart[a].add(b)
                self.apart[b].add(a)

        names = list(p.sections)
        for i, a in enumerate(names):
            for b in names[i + 1:]:
                if p.sections[a]["staff"] & p.sections[b]["staff"]:
                    split(a, b)
        for course, lectures in p.lectures.items():
            for l in lectures:
                for r in p.practice.get(course, []):
                    split(l, r)
        for must in p.must_attend.values():
            for a in must:
                for b in must:
                    split(a, b)
        self.domain = {}
        for s, k in self.keys:
            n, options = p.sections[s]["lengths"][k], []
            for day in WORKDAYS:
                for slot in range(p.slots - n + 1):
                    cells = p.hours(s, k, day, slot)
                    if cells & p.closed or any((i, *c) in p.away for i in p.sections[s]["staff"] for c in cells):
                        continue
                    if p.fixed.get((s, k), (day, slot)) == (day, slot):
                        options.append((day, slot, cells))
            self.domain[s, k] = options

    def tick(self):
        self.nodes += 1
        if self.nodes > self.limit:
            raise GaveUp

    def rooms_exist(self, at, day):
        """Can the meetings of one day all get a room? Exact, by backtracking in time order."""
        todo = sorted((slot, sk) for sk, (d, slot, _) in at.items() if d == day)
        free_from = {}

        def go(i):
            self.tick()
            if i == len(todo):
                return True
            slot, (s, k) = todo[i]
            tried = set()
            for r in self.rooms[s]:
                if free_from.get(r, 0) <= slot:
                    # Rooms with the same size, equipment and state are interchangeable.
                    twin = (self.p.rooms[r], free_from.get(r, 0) <= slot)
                    if twin in tried:
                        continue
                    tried.add(twin)
                    old = free_from.get(r, 0)
                    free_from[r] = slot + self.p.sections[s]["lengths"][k]
                    if go(i + 1):
                        return True
                    free_from[r] = old
            return False

        return go(0)

    def allowed(self, at, busy, sk, option):
        day, _, cells = option
        s = sk[0]
        if any(at[s2, k2][0] == day for s2, k2 in at if s2 == s):
            return False
        return not any(cells & busy[o] for o in self.apart[s] if o in busy)


def is_feasible(tables, limit=6_000_000):
    """(True, None) / (False, None); raises GaveUp when undecided."""
    x = _Search(tables, limit)
    if any(not x.rooms[s] for s in x.p.sections) or any(not d for d in x.domain.values()):
        return False
    at, busy = {}, defaultdict(set)

    def full_check():
        """Strict order needs every meeting; everything else was checked on the way."""
        rows = [dict(section=s, meeting=k + 1, day=d, start_slot=t, room=None) for (s, k), (d, t, _) in at.items()]
        return not [v for v in check_tables(x.p, rows) if v.code not in ("room", "room-clash")]

    def go():
        x.tick()
        if len(at) == len(x.keys):
            return full_check()
        best, options = None, None
        for sk in x.keys:
            if sk not in at:
                live = [o for o in x.domain[sk] if x.allowed(at, busy, sk, o)]
                if options is None or len(live) < len(options):
                    best, options = sk, live
                    if not live:
                        return False
        s = best[0]
        for option in options:
            at[best] = option
            busy[s] |= option[2]
            # Seats only shrink as sections are placed, so a failed seat rule never recovers.
            if x.rooms_exist(at, option[0]) and not seat_violations(x.p, busy) and go():
                return True
            del at[best]
            busy[s] -= option[2]
        return False

    return go()


def best_objective(tables, limit=3_000_000):
    """The least weighted cost of any feasible timetable, or None when there is none."""
    x = _Search(tables, limit)
    p, best = x.p, [None]
    if any(not x.rooms[s] for s in p.sections):
        return None
    keys = sorted(x.keys, key=lambda sk: len(x.domain[sk]))
    at, busy, rows, taken = {}, defaultdict(set), [], defaultdict(set)

    def go(i):
        x.tick()
        # Every cost term except the lecture-first rule only grows when meetings are added.
        so_far = objective(p, rows, dict(order=0))
        if best[0] is not None and so_far >= best[0] - 1e-9:
            return
        if i == len(keys):
            if not check_tables(p, rows):
                cost = objective(p, rows)
                if best[0] is None or cost < best[0]:
                    best[0] = cost
            return
        sk = keys[i]
        s, k = sk
        for option in x.domain[sk]:
            if not x.allowed(at, busy, sk, option):
                continue
            day, slot, cells = option
            tried = set()
            for r in x.rooms[s]:
                if cells & taken[r]:
                    continue
                twin = (p.rooms[r], p.published.get(sk, ("", 0, ""))[2] == r, frozenset(taken[r]))
                if twin in tried and not p.published:
                    continue
                tried.add(twin)
                at[sk] = option
                busy[s] |= cells
                taken[r] |= cells
                rows.append(dict(section=s, meeting=k + 1, day=day, start_slot=slot, room=r))
                go(i + 1)
                rows.pop()
                taken[r] -= cells
                busy[s] -= cells
                del at[sk]

    go(0)
    return best[0]


def most_sections(tables, limit=400_000):
    """The largest number of sections that fit together (small infeasible instances only)."""
    from itertools import combinations

    names = [r["section"] for r in tables["sections"]]
    for size in range(len(names), -1, -1):
        for keep in combinations(names, size):
            part = {k: ([r for r in v if "section" not in r or r["section"] in keep]) for k, v in tables.items()}
            if not size or is_feasible(part, limit):
                return size
    return 0
