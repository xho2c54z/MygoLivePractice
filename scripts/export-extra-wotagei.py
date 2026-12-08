"""Extend the web motion library from reviewed labels and cached player tracks."""

import argparse
import json
from pathlib import Path
import sys

import numpy as np


SITE = Path(__file__).resolve().parents[1]
CORE = {"raisnake", "longmao", "muramasa", "romance"}
CORE_NAMES = {"雷蛇", "龙茅", "村正", "罗曼斯"}
TRACK_DIRS = ("label_batch/tracks", "new_review/tracks", "tracked_sources",
              "fresh_holdout/tracks", "more_holdout/tracks", "short_holdout/tracks")
MAX_GAP = 5
BAND = 8


def reviews(workspace, output):
    paths = [*workspace.glob("djtool-技连标注-*.json"),
             *output.glob("review_saves/*.json"), *output.glob("*/annotations.json")]
    decisions = {}
    for path in paths:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        for row in data.get("decisions", []):
            stamp = row.get("updated_at") or data.get("saved_at", "")
            previous = decisions.get(row["id"])
            if previous is None or stamp > previous[0]:
                decisions[row["id"]] = stamp, row
    rows = [row for _, row in decisions.values()
            if row.get("status") == "confirmed" and row.get("technique") not in CORE_NAMES | {"", "无", None}]
    # Some manual exports retain both a short proposal and its corrected full segment.
    return [row for row in rows if not any(
        other["technique"] == row["technique"] and other["video"] == row["video"]
        and abs(other["start_sec"] - row["start_sec"]) <= 1
        and other["end_sec"] >= row["end_sec"] + 1
        for other in rows
    )]


def quality(frames):
    visible = np.isfinite(frames).all(axis=2)
    gaps = []
    for joint in visible.T:
        observed = np.flatnonzero(joint)
        if not len(observed):
            return None
        gaps.append(int(np.diff(np.r_[-1, observed, len(joint)]).max() - 1))
    # Large jumps can be tracking switches. Score only consecutive observed triples.
    diff = np.linalg.norm(np.diff(frames, n=2, axis=0), axis=2)
    return dict(coverage=float(visible.mean()), wrists=float(visible[:, 4:6].all(axis=1).mean()),
                gap=max(gaps), jerk=float(np.nanquantile(diff, .9)))


def rating(item):
    q = item["quality"]
    return q["coverage"] + q["wrists"] * .25 - q["jerk"] * .12


def observations(rows, output, normalize):
    for row in rows:
        stem = Path(row["video"]).stem
        start, end = row["start_sec"], row["end_sec"]
        if end <= start:
            continue
        for folder in TRACK_DIRS:
            file = output / folder / (stem + ".npz")
            if not file.is_file():
                continue
            with np.load(file) as track:
                fps = float(track["fps"])
                pose = track["kp"]
                lo, hi = round(start * fps), round(end * fps)
                if lo < 0 or hi > len(pose) + 1:
                    continue
                frames = normalize(pose[lo:hi], fps)
            if frames is None:
                continue
            scores = quality(frames)
            if scores is not None:
                yield dict(label=row["technique"], id=row["id"], video=stem, start=start, end=end,
                           track=folder, quality=scores, frames=frames)


def interpolate_short_gaps(frames):
    result = frames.copy()
    time = np.arange(len(result))
    for joint in range(result.shape[1]):
        observed = np.isfinite(result[:, joint]).all(axis=1)
        for axis in range(2):
            result[:, joint, axis] = np.interp(time, time[observed], result[observed, joint, axis])
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, default=SITE.parent / "wotagei")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    sys.path.insert(0, str(args.workspace))
    from play_pose_alignment import action_cost, normalized_frames, phase_path, pose_features, resample

    output = args.workspace / "out_play"
    rows = reviews(args.workspace, output)
    labels = sorted({row["technique"] for row in rows})
    grouped = {label: [] for label in labels}
    for item in observations(rows, output, normalized_frames):
        grouped[item["label"]].append(item)

    asset = SITE / "assets" / "wotagei-poses.json"
    library = json.loads(asset.read_text(encoding="utf-8"))
    library["techniques"] = {key: entry for key, entry in library["techniques"].items() if key in CORE}
    report = {}
    for label, items in grouped.items():
        items.sort(key=rating, reverse=True)
        valid = [item for item in items if item["quality"]["gap"] <= MAX_GAP]
        if not valid:
            report[label] = {"available": len(items), "best": items[0]["quality"] if items else None}
            continue
        sample = valid[0]
        reference = next((item for item in valid if item["video"] != sample["video"]), sample)
        if reference is sample:
            warp = np.arange(len(sample["frames"]), dtype=float)
        else:
            warp = phase_path(action_cost(pose_features(reference["frames"]), pose_features(sample["frames"])), BAND)[1]
        aligned = resample(interpolate_short_gaps(sample["frames"]), warp)
        public_name = label.partition("（")[0]
        library["techniques"]["extra-" + public_name] = {"label": public_name, "frames": aligned.round(3).tolist()}
        report[label] = {**{k: v for k, v in sample.items() if k != "frames"},
                         "available": len(items), "reference": reference["id"],
                         "max_shift": float(np.abs(warp - np.arange(len(warp))).max())}

    if not args.dry_run:
        with asset.open("w", encoding="utf-8", newline="\n") as handle:
            json.dump(library, handle, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
            handle.write("\n")
        (output / "wotagei_web_export.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n",
                                                        encoding="utf-8")
    print(json.dumps(report, ensure_ascii=True))


if __name__ == "__main__":
    main()
