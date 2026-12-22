"""Print whether this computer can run the team model: {"ready": bool, "reason": "..."}."""

import json


def status():
    try:
        import gurobipy as gp
    except ImportError:
        return {"ready": False, "reason": "missing"}
    env = None
    try:
        env = gp.Env(params={"OutputFlag": 0})
        # The licence that comes with gurobipy stops at 2000 variables; a whole semester needs far more.
        with gp.Model(env=env) as model:
            model.addVars(2100)
            model.optimize()
        return {"ready": True, "reason": ""}
    except gp.GurobiError as error:
        limited = error.errno == gp.GRB.Error.SIZE_LIMIT_EXCEEDED
        return {"ready": False, "reason": "limited" if limited else "licence"}
    finally:
        if env is not None:
            env.dispose()


if __name__ == "__main__":
    print(json.dumps(status()))
