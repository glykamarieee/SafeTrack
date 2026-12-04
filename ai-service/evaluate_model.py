"""
Evaluates the SafeTrack Isolation Forest on held-out, labelled test data
(panel comment, 2026-12-03: "discuss the performance of the isolation forest
model using appropriate evaluation metrics, such as precision, recall,
F1-score, false-positive rate, based on independently validated test data").

Method (read-only: the deployed model and the database are not changed):

1. Real location history of every real child (unit-test children left out),
   thinned to one point per 3 minutes exactly as training and scoring do.
2. Time-based split per child: the first 70 % of each child's points train a
   fresh model with the production settings (150 trees, contamination 0.02,
   random_state 42); the last 30 % (later days the model never saw) form the
   test set and are labelled NORMAL (0).
3. Labelled UNUSUAL (1) test cases are made from real held-out points by
   fixed, model-independent rules (seeded, so the run is repeatable):
     A. sudden jump      - the point appears 5-30 km away at its real time
     B. vehicle speed    - 3-8 km away within its real interval (> 80 km/h)
     C. night travel     - moved 2-10 km and its time set to 22:00-03:59 PH
     D. far after a gap  - reappears 15-60 km away after 8-24 hours
   Each case is computed against the real previous point, so only the one
   unusual movement differs from the child's real routine.
4. Independent validation of the real labels: a held-out real point that is
   physically implausible for a child (faster than 150 km/h, or more than
   50 km from the previous point) is relabelled UNUSUAL. These rules do not
   use the model. Results are reported with these validated labels, and also
   with the raw labels (every real point counted as normal).
5. Metrics: confusion matrix, precision, recall, F1-score, false-positive
   rate, specificity, accuracy, ROC-AUC, recall per scenario, and the mean and
   spread over 5 seeds for the rule-built cases.

Run:  .venv\\Scripts\\python evaluate_model.py
Writes evaluation/results.json and evaluation/report.md.
"""

import json
import math
import os
import random
from datetime import datetime, timedelta

import numpy as np
from sklearn.ensemble import IsolationForest
from sklearn.metrics import confusion_matrix, roc_auc_score

from database import get_supabase
from detection.anomaly_detector import FEATURE_ORDER
from features.feature_engineering import LOCAL_TZ, extract_features
from train_model import get_location_data, thin_history

SEED = 42
TRAIN_SHARE = 0.70
ANOMALY_SHARE = 0.10          # unusual cases per normal test point
MIN_POINTS_PER_CHILD = 20     # fewer: the child goes to training only
# Physically implausible for a child between two points (validation rule).
IMPLAUSIBLE_SPEED_KMH = 150
IMPLAUSIBLE_JUMP_METERS = 50_000
SEEDS = [42, 7, 123, 2026, 99]
OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "evaluation")


def test_child_ids():
    # Every unit-test child ("UT Child One", "UT SOS Phone", ...).
    rows = get_supabase().table("persons").select("id").like("full_name", "UT %").execute().data
    return {row["id"] for row in rows}


def vector(feature):
    return [feature.get(name, 0) for name in FEATURE_ORDER]


def offset(lat, lon, meters, bearing_deg):
    """The point `meters` away from (lat, lon) in direction `bearing_deg`."""
    r = 6371000.0
    b = math.radians(bearing_deg)
    lat1, lon1 = math.radians(lat), math.radians(lon)
    d = meters / r
    lat2 = math.asin(math.sin(lat1) * math.cos(d) + math.cos(lat1) * math.sin(d) * math.cos(b))
    lon2 = lon1 + math.atan2(math.sin(b) * math.sin(d) * math.cos(lat1), math.cos(d) - math.sin(lat1) * math.sin(lat2))
    return math.degrees(lat2), math.degrees(lon2)


def parse(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def make_case(previous, current, scenario, rng):
    """One labelled unusual point built from a real (previous, current) pair."""
    case = dict(current)
    prev_time = parse(previous["recorded_at"])
    cur_time = parse(current["recorded_at"])
    bearing = rng.uniform(0, 360)

    if scenario == "A_sudden_jump":
        lat, lon = offset(previous["latitude"], previous["longitude"], rng.uniform(5000, 30000), bearing)
    elif scenario == "B_vehicle_speed":
        lat, lon = offset(previous["latitude"], previous["longitude"], rng.uniform(3000, 8000), bearing)
        # Keep the real interval but at most 3 minutes, so the speed is > 80 km/h.
        cur_time = prev_time + timedelta(seconds=min(max((cur_time - prev_time).total_seconds(), 60), 180))
    elif scenario == "C_night_travel":
        lat, lon = offset(previous["latitude"], previous["longitude"], rng.uniform(2000, 10000), bearing)
        local = cur_time.astimezone(LOCAL_TZ)
        night_hour = rng.choice([22, 23, 0, 1, 2, 3])
        local = local.replace(hour=night_hour, minute=rng.randint(0, 59))
        if local <= prev_time.astimezone(LOCAL_TZ):
            local += timedelta(days=1)
        cur_time = local
        # The previous point moves with it, keeping the real gap (at most 30 min).
        gap = min(max((parse(current["recorded_at"]) - prev_time).total_seconds(), 180), 1800)
        previous = dict(previous, recorded_at=(cur_time - timedelta(seconds=gap)).isoformat())
    elif scenario == "E_night_short":
        # Subtle: out of the house at night, but only 300 m - 1 km away.
        lat, lon = offset(previous["latitude"], previous["longitude"], rng.uniform(300, 1000), bearing)
        local = cur_time.astimezone(LOCAL_TZ).replace(hour=rng.choice([1, 2, 3]), minute=rng.randint(0, 59))
        if local <= prev_time.astimezone(LOCAL_TZ):
            local += timedelta(days=1)
        cur_time = local
        previous = dict(previous, recorded_at=(cur_time - timedelta(seconds=180)).isoformat())
    elif scenario == "F_city_car":
        # Subtle: taken by car at city speed, 2-3 km in 3 minutes (40-60 km/h).
        lat, lon = offset(previous["latitude"], previous["longitude"], rng.uniform(2000, 3000), bearing)
        cur_time = prev_time + timedelta(seconds=180)
    elif scenario == "D_far_after_gap":
        lat, lon = offset(previous["latitude"], previous["longitude"], rng.uniform(15000, 60000), bearing)
        cur_time = prev_time + timedelta(hours=rng.uniform(8, 24))
    else:
        raise ValueError(scenario)

    case.update(latitude=lat, longitude=lon, recorded_at=cur_time.isoformat())
    return extract_features([previous, case])[1]


def metrics(y_true, y_pred, scores):
    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    return {
        "true_positive": int(tp),
        "false_positive": int(fp),
        "true_negative": int(tn),
        "false_negative": int(fn),
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1_score": round(f1, 4),
        "false_positive_rate": round(fp / (fp + tn) if fp + tn else 0.0, 4),
        "specificity": round(tn / (tn + fp) if tn + fp else 0.0, 4),
        "accuracy": round((tp + tn) / len(y_true), 4),
        "roc_auc": round(float(roc_auc_score(y_true, scores)), 4),
    }


def main():
    print("Loading location history (read-only)...")
    records = get_location_data()
    # EVAL_UNTIL (ISO time): use only the history recorded up to then, so a
    # reported evaluation can be reproduced exactly later (new points keep arriving).
    until = os.getenv("EVAL_UNTIL")
    if until:
        limit = parse(until)
        records = [r for r in records if r.get("recorded_at") and parse(r["recorded_at"]) <= limit]
        print(f"Using history recorded up to {until}")
    skip = test_child_ids()

    by_child = {}
    for record in records:
        if record["child_id"] in skip or record.get("latitude") is None or record.get("longitude") is None:
            continue
        by_child.setdefault(record["child_id"], []).append(record)

    train_features, test_normal, test_pairs = [], [], []
    children_tested = 0
    first_test_day, last_test_day = None, None

    for rows in by_child.values():
        thinned = thin_history(sorted(rows, key=lambda r: r["recorded_at"]))
        if len(thinned) < MIN_POINTS_PER_CHILD:
            train_features.extend(extract_features(thinned))
            continue
        cut = int(len(thinned) * TRAIN_SHARE)
        train_features.extend(extract_features(thinned[:cut]))
        # The first test point is measured from the last training point.
        test_rows = thinned[cut - 1:]
        feats = extract_features(test_rows)[1:]
        test_normal.extend(feats)
        test_pairs.extend(zip(test_rows[:-1], test_rows[1:]))
        children_tested += 1
        day0, day1 = test_rows[1]["recorded_at"][:10], test_rows[-1]["recorded_at"][:10]
        first_test_day = min(first_test_day or day0, day0)
        last_test_day = max(last_test_day or day1, day1)

    scenarios = ["A_sudden_jump", "B_vehicle_speed", "C_night_travel", "D_far_after_gap"]

    # Independent validation of the real held-out points.
    def implausible(feature):
        return feature["speed_kmh"] > IMPLAUSIBLE_SPEED_KMH or feature["distance_meters"] > IMPLAUSIBLE_JUMP_METERS

    validated = [1 if implausible(f) else 0 for f in test_normal]
    print(f"Validation: {sum(validated)} of {len(test_normal)} real held-out points are physically implausible (GPS errors)")

    model = IsolationForest(n_estimators=150, contamination=0.02, random_state=SEED)
    model.fit(np.array([vector(f) for f in train_features]))

    subtle = ["E_night_short", "F_city_car"]

    def run(seed, kinds_list=scenarios):
        local = random.Random(seed)
        n_cases = max(len(scenarios), round(len(test_normal) * ANOMALY_SHARE))
        picks = local.sample(test_pairs, min(n_cases, len(test_pairs)))
        unusual, kinds = [], []
        for index, (previous, current) in enumerate(picks):
            kind = kinds_list[index % len(kinds_list)]
            unusual.append(make_case(previous, current, kind, local))
            kinds.append(kind)
        x = np.array([vector(f) for f in test_normal + unusual])
        pred = (model.predict(x) == -1).astype(int)
        scores = -model.score_samples(x)
        y_raw = np.array([0] * len(test_normal) + [1] * len(unusual))
        y_val = np.array(validated + [1] * len(unusual))
        per = {}
        for kind in kinds_list:
            idx = [len(test_normal) + i for i, k in enumerate(kinds) if k == kind]
            caught = int(sum(pred[i] for i in idx))
            per[kind] = {"cases": len(idx), "detected": caught, "recall": round(caught / len(idx), 4) if idx else 0.0}
        return metrics(y_val, pred, scores), metrics(y_raw, pred, scores), per, len(unusual), pred

    main_val, main_raw, per_scenario, n_unusual, y_pred = run(SEED)
    subtle_val, _, subtle_per, n_subtle, _ = run(SEED, subtle)
    subtle_runs = [run(seed, subtle)[0] for seed in SEEDS]
    runs = [run(seed)[0] for seed in SEEDS]
    spread = {
        key: {"mean": round(float(np.mean([r[key] for r in runs])), 4), "std": round(float(np.std([r[key] for r in runs])), 4)}
        for key in ["precision", "recall", "f1_score", "false_positive_rate", "accuracy", "roc_auc"]
    }

    print(f"Children: {len(by_child)} (tested: {children_tested}); "
          f"train samples {len(train_features)}; test normal {len(test_normal)}; test unusual {n_unusual}")

    # Real points still flagged after validation: the remaining false positives, for review.
    fp_examples = []
    for i, feat in enumerate(test_normal):
        if y_pred[i] == 1 and validated[i] == 0 and len(fp_examples) < 15:
            fp_examples.append({k: round(v, 1) if isinstance(v, float) else v for k, v in feat.items()})
    # Real held-out vehicle-speed points (> 20 km/h, plausible): how many were flagged.
    vehicle_idx = [i for i, f in enumerate(test_normal) if 20 < f["speed_kmh"] <= IMPLAUSIBLE_SPEED_KMH and validated[i] == 0]
    real_vehicle = {"points": len(vehicle_idx), "flagged": int(sum(y_pred[i] for i in vehicle_idx))}
    night_idx = [i for i, f in enumerate(test_normal) if f["hour"] in (22, 23, 0, 1, 2, 3, 4) and validated[i] == 0]
    real_night = {"points": len(night_idx), "flagged": int(sum(y_pred[i] for i in night_idx))}
    low_accuracy_fp = sum(
        1 for i, feat in enumerate(test_normal) if y_pred[i] == 1 and validated[i] == 0 and feat["accuracy"] > 100
    )

    result = {
        "generated_at": datetime.now(LOCAL_TZ).isoformat(timespec="seconds"),
        "method": {
            "split": f"time-based per child: first {int(TRAIN_SHARE * 100)}% train, last {100 - int(TRAIN_SHARE * 100)}% test",
            "model": "IsolationForest(n_estimators=150, contamination=0.02, random_state=42), trained on the training split only",
            "normal_label": "held-out real location points (later days)",
            "validation": f"real points faster than {IMPLAUSIBLE_SPEED_KMH} km/h or more than {IMPLAUSIBLE_JUMP_METERS // 1000} km from the previous point relabelled unusual",
            "unusual_label": "rule-built cases from held-out points: " + ", ".join(scenarios),
            "seeds": SEEDS,
            "test_days": [first_test_day, last_test_day],
        },
        "data": {
            "children": len(by_child),
            "children_tested": children_tested,
            "train_samples": len(train_features),
            "test_normal": len(test_normal),
            "test_real_implausible": sum(validated),
            "test_unusual_rule_built": n_unusual,
        },
        "metrics": main_val,
        "metrics_raw_labels": main_raw,
        "metrics_over_seeds": spread,
        "subtle_cases": {
            "scenarios": subtle,
            "cases": n_subtle,
            "metrics": subtle_val,
            "per_scenario": subtle_per,
            "recall_over_seeds": {
                "mean": round(float(np.mean([r["recall"] for r in subtle_runs])), 4),
                "std": round(float(np.std([r["recall"] for r in subtle_runs])), 4),
            },
        },
        "per_scenario": per_scenario,
        "remaining_false_positives_low_accuracy": low_accuracy_fp,
        "real_vehicle_points": real_vehicle,
        "real_night_points": real_night,
        "false_positive_examples": fp_examples,
    }

    os.makedirs(OUT_DIR, exist_ok=True)
    with open(os.path.join(OUT_DIR, "results.json"), "w", encoding="utf-8") as fh:
        json.dump(result, fh, indent=2)
    print(json.dumps({k: result[k] for k in ["data", "metrics", "metrics_raw_labels", "metrics_over_seeds", "per_scenario", "subtle_cases", "remaining_false_positives_low_accuracy", "real_vehicle_points", "real_night_points"]}, indent=2))


if __name__ == "__main__":
    main()
