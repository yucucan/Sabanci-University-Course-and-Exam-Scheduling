"""
How big would the model be on a data folder, and how much do the two
reduction ideas help? Does not solve anything.

    python model_size.py --data scenario_full
"""
import argparse

import model


def main(data):
    model.set_data_dir(data)
    D = model.load()
    S, R = D["sections"], D["rooms"]
    n_slots = len(D["labels"])
    sessions = sum(len(sec["lengths"]) for sec in S.values())
    before = sessions * n_slots * len(R)
    after = sized = stage1 = no_opt = 0
    for section, sec in S.items():
        options = model.build_allowed({**D, "sections": {section: sec}}, False)
        reasonable_capacity = max(1.5 * sec["enroll"], sec["enroll"] + 20)
        for placements in options.values():
            after += len(placements)
            sized += sum(R[room]["cap"] <= reasonable_capacity for _, _, room in placements)
            stage1 += len({(day, start) for day, start, _ in placements})
            no_opt += not placements

    print(f"Data: {data} | {len(S)} sections, {sessions} sessions, {len(R)} rooms, {n_slots} slots\n")
    print(f"  x variables before filtering ({sessions} x {n_slots} x {len(R)}): {before:>12,}")
    denominator = before or 1
    print(f"  after filtering (rules applied before solving)      : {after:>12,}  ({100 * after / denominator:.1f}%)")
    print(f"  + keep only reasonably sized rooms                  : {sized:>12,}  ({100 * sized / denominator:.1f}%)")
    print(f"  two-stage model, stage 1 (time only, no rooms)      : {stage1:>12,}  ({100 * stage1 / denominator:.2f}%)")
    print(f"\n  Sessions with no allowed (slot, room) at all: {no_opt}")
    print(f"  Single-stage limit in model.py: {model.MAX_VARS:,} variables")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--data", default="data")
    main(p.parse_args().data)
