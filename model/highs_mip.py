"""A small linear modelling layer solved with HiGHS (highspy).

The model is kept as plain lists of columns and rows, so the same matrix can also be given to another
solver. It has the few operations that
model/comet_sighted.py needs, under the names it has always used: Model, addVar(s), addConstr, quicksum,
setObjective, a start, a time limit, a relative gap, and the rules in conflict when there is no solution.
"""

import itertools
import math
import time

import highspy
import numpy as np

INF = math.inf
_threads = [0]  # how many threads HiGHS works with now (0: its own choice)


class GRB:
    """Kinds of variables and the outcomes of a run."""

    BINARY, CONTINUOUS, INTEGER, MINIMIZE = "B", "C", "I", 1
    OPTIMAL, INFEASIBLE, INF_OR_UNBD, UNBOUNDED, TIME_LIMIT, NUMERIC = 2, 3, 4, 5, 9, 12


class LinExpr:
    __slots__ = ("idx", "val", "const")

    def __init__(self, const=0.0, idx=None, val=None):
        self.const, self.idx, self.val = const, idx if idx is not None else [], val if val is not None else []

    def _with(self, other, sign):
        out = LinExpr(self.const, self.idx[:], self.val[:])
        out._add(other, sign)
        return out

    def _add(self, other, sign=1.0):
        if type(other) is Var:
            self.idx.append(other.index)
            self.val.append(sign)
        elif type(other) is LinExpr:
            self.const += sign * other.const
            self.idx += other.idx
            self.val += other.val if sign == 1 else [sign * v for v in other.val]
        else:
            self.const += sign * other

    def __add__(self, other):
        return self._with(other, 1.0)

    __radd__ = __add__

    def __iadd__(self, other):
        self._add(other)
        return self

    def __sub__(self, other):
        return self._with(other, -1.0)

    def __neg__(self):
        return self * -1.0

    def __rsub__(self, other):
        return (self * -1.0)._with(other, 1.0)

    def __mul__(self, k):
        return LinExpr(self.const * k, self.idx[:], [v * k for v in self.val])

    __rmul__ = __mul__

    def __truediv__(self, k):
        return self * (1.0 / k)

    def __le__(self, other):
        return Row(self - other, "<")

    def __ge__(self, other):
        return Row(self - other, ">")

    def __eq__(self, other):
        return Row(self - other, "=")

    __hash__ = None


class Row:
    __slots__ = ("expr", "sense")

    def __init__(self, expr, sense):
        self.expr, self.sense = expr, sense

    def __bool__(self):
        raise TypeError("A constraint has no truth value; pass it to addConstr.")


class Var:
    __slots__ = ("model", "index")

    def __init__(self, model, index):
        self.model, self.index = model, index

    def _expr(self, k=1.0):
        return LinExpr(0.0, [self.index], [k])

    def __add__(self, other):
        return self._expr() + other

    __radd__ = __add__

    def __sub__(self, other):
        return self._expr() - other

    def __rsub__(self, other):
        return self._expr(-1.0) + other

    def __neg__(self):
        return self._expr(-1.0)

    def __mul__(self, k):
        return self._expr(k)

    __rmul__ = __mul__

    def __truediv__(self, k):
        return self._expr(1.0 / k)

    def __le__(self, other):
        return self._expr() <= other

    def __ge__(self, other):
        return self._expr() >= other

    def __eq__(self, other):
        return self._expr() == other

    def __hash__(self):
        return self.index

    LB = property(lambda s: s.model.lb[s.index], lambda s, v: s.model.lb.__setitem__(s.index, float(v)))
    UB = property(lambda s: s.model.ub[s.index], lambda s, v: s.model.ub.__setitem__(s.index, float(v)))
    VarName = property(lambda s: s.model.col_name(s.index))

    @property
    def X(self):
        return self.model.solution[self.index]


def quicksum(terms):
    out = LinExpr()
    for t in terms:
        out._add(t)
    return out


class Params:
    TimeLimit, MIPGap, OutputFlag, Threads = INF, 1e-4, 1, 0


class Model:
    def __init__(self, name=""):
        self.ModelName, self.Params = name, Params()
        self.lb, self.ub, self.cost, self.integer, self._names, self.group = [], [], [], [], [], []
        self.lo, self.hi, self.row_names = [], [], []
        self.starts, self.idx, self.val = [0], [], []  # rows, one after the other
        self.offset, self.known = 0.0, None  # known: a complete solution to start from
        self.Status, self.solution, self.ObjVal, self.ObjBound = None, None, None, None
        self.conflict, self.conflict_minimal = [], False

    # ---------------------------------------------------------------- building
    def addVar(self, lb=0.0, ub=INF, vtype=GRB.CONTINUOUS, name="", group=None):
        """group: the class whose place decides this variable. A continuous variable without a group is
        a consequence of others: rows only push it up, and it takes the lowest value they allow."""
        integer = vtype != GRB.CONTINUOUS
        self.lb.append(float(lb))
        self.ub.append(min(1.0, float(ub)) if vtype == GRB.BINARY else float(ub))
        self.cost.append(0.0)
        self.integer.append(integer)
        self._names.append(name)
        self.group.append(group)
        return Var(self, len(self.lb) - 1)

    def addVars(self, *keys, lb=0.0, ub=INF, vtype=GRB.CONTINUOUS, name=""):
        sets = [range(k) if isinstance(k, int) else list(k) for k in keys]
        every = sets[0] if len(sets) == 1 else itertools.product(*sets)
        return {k: self.addVar(lb, ub, vtype, (name, k)) for k in every}

    def addConstr(self, row, name=""):
        expr, rhs = row.expr, -row.expr.const
        if len(set(expr.idx)) < len(expr.idx):  # a variable named twice counts with the sum
            both = {}
            for i, v in zip(expr.idx, expr.val):
                both[i] = both.get(i, 0.0) + v
            expr = LinExpr(0.0, list(both), list(both.values()))
        self.idx += expr.idx
        self.val += expr.val
        self.starts.append(len(self.idx))
        self.lo.append(-INF if row.sense == "<" else rhs)
        self.hi.append(INF if row.sense == ">" else rhs)
        self.row_names.append(name)

    def setObjective(self, expr, sense=GRB.MINIMIZE):
        if sense != GRB.MINIMIZE:
            raise ValueError("Only minimization is supported.")
        self.cost, self.offset = [0.0] * len(self.lb), 0.0
        expr = LinExpr() + expr
        self.offset = expr.const
        for i, v in zip(expr.idx, expr.val):
            self.cost[i] += v

    def col_name(self, i):
        name = self._names[i]
        return f"{name[0]}[{name[1]}]" if isinstance(name, tuple) else name

    NumVars = property(lambda s: len(s.lb))
    NumConstrs = property(lambda s: len(s.lo))
    NumNZs = property(lambda s: len(s.idx))
    IsMIP = property(lambda s: any(s.integer))
    SolCount = property(lambda s: int(s.solution is not None))

    @property
    def MIPGap(self):
        """|objective - bound| / |objective|, as solvers report it; infinite without a bound."""
        if self.ObjBound is None or self.ObjVal is None or not math.isfinite(self.ObjBound):
            return INF
        off = abs(self.ObjVal - self.ObjBound)
        return 0.0 if off <= 1e-9 else off / abs(self.ObjVal) if self.ObjVal else INF

    # ---------------------------------------------------------------- solving
    def lp(self, rows=None, relaxed=False):
        """The matrix as a HighsLp; rows: only these (a sorted list of row numbers)."""
        starts, idx, val = np.array(self.starts, np.int64), np.array(self.idx, np.int32), np.array(self.val, float)
        lo, hi = np.array(self.lo, float), np.array(self.hi, float)
        if rows is not None:
            rows = np.asarray(rows, np.int64)
            size = starts[rows + 1] - starts[rows]
            keep = np.repeat(starts[rows] - np.concatenate(([0], np.cumsum(size)[:-1])), size) + np.arange(size.sum())
            starts, idx, val = np.concatenate(([0], np.cumsum(size))), idx[keep], val[keep]
            lo, hi = lo[rows], hi[rows]
        lp = highspy.HighsLp()
        lp.num_col_, lp.num_row_ = len(self.lb), len(lo)
        lp.col_cost_, lp.col_lower_, lp.col_upper_ = np.array(self.cost, float), np.array(self.lb, float), np.array(self.ub, float)
        lp.row_lower_, lp.row_upper_, lp.offset_ = lo, hi, self.offset
        lp.a_matrix_.format_ = highspy.MatrixFormat.kRowwise
        lp.a_matrix_.start_, lp.a_matrix_.index_, lp.a_matrix_.value_ = starts.astype(np.int32), idx, val
        if self.IsMIP and not relaxed:
            kinds = highspy.HighsVarType
            lp.integrality_ = [kinds.kInteger if i else kinds.kContinuous for i in self.integer]
        return lp

    def solver(self, seconds, **options):
        h = highspy.Highs()
        h.setOptionValue("output_flag", False)
        if math.isfinite(seconds):
            h.setOptionValue("time_limit", max(0.0, seconds))
        if self.Params.Threads != _threads[0]:  # HiGHS keeps one set of threads and refuses another number
            highspy.Highs.resetGlobalScheduler(True)
            _threads[0] = self.Params.Threads
        h.setOptionValue("threads", int(self.Params.Threads))
        for k, v in options.items():
            h.setOptionValue(k, v)
        return h

    def optimize(self):
        t0, known = time.monotonic(), self.known
        while True:
            h = self.solver(INF, mip_rel_gap=self.Params.MIPGap, output_flag=bool(self.Params.OutputFlag))
            h.passModel(self.lp())
            if known is not None:
                h.setSolution(len(self.lb), np.arange(len(self.lb), dtype=np.int32), known)
            if math.isfinite(self.Params.TimeLimit):
                h.setOptionValue("time_limit", max(0.1, self.Params.TimeLimit - (time.monotonic() - t0)))
            h.run()
            self.read(h)
            # HiGHS 1.16.0 can report a wrong objective and bound (with a correct solution) when presolve
            # solves a model that was given a start. So the objective is always recomputed from the
            # solution; when it differs, neither the bound nor "optimal" is trusted and the model is
            # solved again without the start.
            if self.solution is None:
                return
            said, self.ObjVal = self.ObjVal, self.offset + math.fsum(c * v for c, v in zip(self.cost, self.solution))
            if abs(said - self.ObjVal) <= 1e-6 * max(1.0, abs(said)):
                return
            if known is None:  # still wrong: only the solution itself can be used
                self.ObjBound, self.Status = None, GRB.TIME_LIMIT
                return
            known = None

    def read(self, h):
        S, info, status = highspy.HighsModelStatus, h.getInfo(), h.getModelStatus()
        self.Status = {
            S.kOptimal: GRB.OPTIMAL, S.kModelEmpty: GRB.OPTIMAL, S.kInfeasible: GRB.INFEASIBLE,
            S.kUnboundedOrInfeasible: GRB.INF_OR_UNBD, S.kUnbounded: GRB.UNBOUNDED, S.kTimeLimit: GRB.TIME_LIMIT,
        }.get(status, GRB.NUMERIC)
        self.solution, self.ObjVal, self.ObjBound = None, None, None
        if status == S.kModelEmpty:
            self.solution, self.ObjVal, self.ObjBound = [], self.offset, self.offset
        elif info.primal_solution_status == 2 and self.Status not in (GRB.UNBOUNDED, GRB.INF_OR_UNBD):  # a feasible point
            self.solution, self.ObjVal = list(h.getSolution().col_value), info.objective_function_value
            self.ObjBound = info.mip_dual_bound if self.IsMIP else self.ObjVal if self.Status == GRB.OPTIMAL else None

    # ---------------------------------------------------------------- large models
    def neighbourhoods(self):
        """The matrix, prepared for Search (below)."""
        return Search(self)

    # ---------------------------------------------------------------- why there is no solution
    def impossible(self, rows, seconds):
        """Whether these rows alone have no solution: True, False, or None when the time ended."""
        h = self.solver(seconds, mip_max_improving_sols=1)
        lp = self.lp(rows)
        lp.col_cost_ = np.zeros(len(self.lb))
        h.passModel(lp)
        h.run()
        status = h.getModelStatus()
        if status in (highspy.HighsModelStatus.kInfeasible, highspy.HighsModelStatus.kUnboundedOrInfeasible):
            return True
        return False if h.getInfo().primal_solution_status == 2 else None

    def computeIIS(self):
        """Finds rows that conflict on their own: whole rules are dropped first (the text before "["),
        then ever smaller parts of what is left, while what remains still has no solution. The set in
        self.conflict is always proved impossible; conflict_minimal says whether every row is needed."""
        end = time.monotonic() + (self.Params.TimeLimit if math.isfinite(self.Params.TimeLimit) else 60.0)
        rows, sure = list(range(len(self.lo))), True

        def without(part):
            nonlocal rows, sure
            left = end - time.monotonic()
            if left <= 0.05:
                sure = False
                return False
            part = set(part)
            fewer = [r for r in rows if r not in part]
            answer = self.impossible(fewer, min(left, 20.0))
            sure &= answer is not None
            if answer:
                rows = fewer
            return bool(answer)

        rules = {}
        for r in rows:
            rules.setdefault(str(self.row_names[r]).split("[")[0], []).append(r)
        for part in sorted(rules.values(), key=len, reverse=True):
            without(part)
        size = max(1, len(rows) // 2)
        while True:
            at = 0
            while at < len(rows):
                if not without(rows[at:at + size]):
                    at += size
                if time.monotonic() >= end:
                    break
            if size == 1 or time.monotonic() >= end:
                break
            size = max(1, size // 2)
        self.conflict, self.conflict_minimal = [self.row_names[r] for r in rows], sure and size == 1
        return self.conflict


class Search:
    """Improves a complete solution of a model that is too large to solve in one piece: some groups are
    set free, the others keep their values, and HiGHS solves what is left with the current solution as
    its start. The result is therefore never worse, and every step obeys all rows of the model."""

    TOL = 1e-6

    def __init__(self, m):
        self.m = m
        self.lb, self.ub, self.cost = np.array(m.lb), np.array(m.ub), np.array(m.cost)
        self.integer = np.array(m.integer, bool)
        names = {g: i for i, g in enumerate(dict.fromkeys(g for g in m.group if g is not None))}
        self.groups = names
        self.group = np.array([-1 if g is None else names[g] for g in m.group], np.int64)
        self.lo, self.hi = np.array(m.lo), np.array(m.hi)
        self.starts, self.idx, self.val = np.array(m.starts, np.int64), np.array(m.idx, np.int64), np.array(m.val)
        self.row = np.repeat(np.arange(len(self.lo)), np.diff(self.starts))
        shared = self.group[self.idx] < 0
        # The entries that push a shared variable up: v >= ..., or ... - v <= ...
        self.push = np.flatnonzero(shared & ((self.val > 0) & np.isfinite(self.lo[self.row]) | (self.val < 0) & np.isfinite(self.hi[self.row])))
        self.shared = np.flatnonzero(self.group < 0)

    def activity(self, v):
        return np.bincount(self.row, self.val * v[self.idx], len(self.lo))

    def settle(self, v):
        """Gives every shared variable the lowest value its rows allow."""
        e = self.push
        col, a, row = self.idx[e], self.val[e], self.row[e]
        for _ in range(8):  # one may depend on another, a few steps deep
            rest = self.activity(v)[row] - a * v[col]
            need = np.where(a > 0, self.lo[row] - rest, self.hi[row] - rest) / a
            new = v.copy()
            new[self.shared] = self.lb[self.shared]
            np.maximum.at(new, col, need)
            if np.allclose(new, v, atol=1e-9):
                break
            v = new
        return v

    def complete(self, chosen):
        """All variables, from the integer ones that are 1; None when the rows do not allow it."""
        v = np.where(np.isfinite(self.lb), self.lb, 0.0)
        v[list(chosen)] = 1.0
        defined = np.flatnonzero((self.group >= 0) & ~self.integer)
        if len(defined):  # variables defined by an equation: the last one of its row, in the order of the rows
            m, wanted = self.m, set(defined.tolist())
            for r in np.flatnonzero(self.lo == self.hi).tolist():
                a, b = m.starts[r], m.starts[r + 1]
                own = [j for j in range(a, b) if m.idx[j] in wanted]
                if own:
                    j = max(own, key=lambda j: m.idx[j])
                    v[m.idx[j]] = (m.lo[r] - sum(m.val[i] * v[m.idx[i]] for i in range(a, b) if i != j)) / m.val[j]
                    wanted.discard(m.idx[j])
        v = self.settle(v)
        return v if self.feasible(v) else None

    def feasible(self, v):
        act = self.activity(v)
        return bool((act >= self.lo - self.TOL).all() and (act <= self.hi + self.TOL).all()
                    and (v >= self.lb - self.TOL).all() and (v <= self.ub + self.TOL).all())

    def value(self, v):
        return float(self.cost @ v) + self.m.offset

    def step(self, v, free, seconds, gap=1e-3):
        """Solves around v with these groups free: (solution, whether it is the best of this step)."""
        mask = np.zeros(len(self.groups) + 1, bool)
        mask[[self.groups[g] for g in free if g in self.groups]] = True
        live = mask[self.group] & (self.group >= 0)
        for _ in range(8):  # shared variables that a live one pushes
            touched = np.zeros(len(self.lo), bool)
            touched[self.row[live[self.idx]]] = True
            more = self.idx[self.push[touched[self.row[self.push]]]]
            if live[more].all():
                break
            live[more] = True
        entry = live[self.idx]
        rows = np.zeros(len(self.lo), bool)
        rows[self.row[entry]] = True
        fixed = ~entry & rows[self.row]
        base = np.bincount(self.row[fixed], self.val[fixed] * v[self.idx[fixed]], len(self.lo))
        cols, keep = np.flatnonzero(live), np.flatnonzero(rows)
        if not len(cols):
            return v, True
        new_col, new_row = np.cumsum(live) - 1, np.cumsum(rows) - 1
        lp = highspy.HighsLp()
        lp.num_col_, lp.num_row_ = len(cols), len(keep)
        lp.col_cost_, lp.col_lower_, lp.col_upper_ = self.cost[cols], self.lb[cols], self.ub[cols]
        lp.row_lower_, lp.row_upper_ = self.lo[keep] - base[keep], self.hi[keep] - base[keep]
        lp.a_matrix_.format_ = highspy.MatrixFormat.kRowwise
        lp.a_matrix_.start_ = np.concatenate(([0], np.cumsum(np.bincount(new_row[self.row[entry]], minlength=len(keep))))).astype(np.int32)
        lp.a_matrix_.index_, lp.a_matrix_.value_ = new_col[self.idx[entry]].astype(np.int32), self.val[entry]
        kinds = highspy.HighsVarType
        lp.integrality_ = [kinds.kInteger if i else kinds.kContinuous for i in self.integer[cols]]
        h = self.m.solver(seconds, mip_rel_gap=gap)
        h.passModel(lp)
        h.setSolution(len(cols), np.arange(len(cols), dtype=np.int32), v[cols])
        h.run()
        done = h.getModelStatus() == highspy.HighsModelStatus.kOptimal
        if h.getInfo().primal_solution_status != 2:
            return v, done
        new = v.copy()
        found = np.array(h.getSolution().col_value)
        # Every variable of a group is a whole number (a place, or a count that follows from places).
        new[cols] = np.where(self.group[cols] >= 0, np.round(found), found)
        new = self.settle(new)
        better = self.value(new) < self.value(v) - 1e-9
        return (new, done) if better and self.feasible(new) else (v, done)

    def run(self, v, pick, seconds, target=None, size=12, patience=INF):
        """Steps until the time is over, the objective reaches target, or `patience` steps in a row
        changed nothing. pick(v, size) names the groups to set free. The size of a step follows how
        long the last ones took."""
        end, idle, steps = time.monotonic() + seconds, 0, 0
        while (left := end - time.monotonic()) > 0.05 and idle < patience:
            if target is not None and self.value(v) <= target + 1e-9:
                break
            t0 = time.monotonic()
            limit = min(left, 6.0)
            new, done = self.step(v, pick(v, int(size)), limit)
            took = time.monotonic() - t0
            idle = 0 if new is not v else idle + 1
            v, steps = new, steps + 1
            size = max(4, size * 0.7) if not done else min(200, size * 1.15) if took < 1.5 else size
        self.steps = steps
        return v
