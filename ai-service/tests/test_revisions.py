"""Unit testing after the final oral defense (panel comment, 2026-12-03):
AI-Based Anomaly Detection and Geofencing Module, Evaluate the Isolation Forest
Model (CASE-394). Runs the real evaluation (evaluate_model.py) on the live
location history (read-only): time-based split per child, the model trained
on the earlier 70%, tested on the later 30% plus validated unusual cases."""
import json
import os

import pytest

import evaluate_model

RESULTS = os.path.join(os.path.dirname(evaluate_model.__file__), "evaluation", "results.json")


@pytest.mark.skipif(not os.getenv("SUPABASE_SERVICE_KEY") and not os.path.exists(".env"), reason="needs the live history")
def test_case_394_isolation_forest_is_evaluated_on_held_out_validated_data(monkeypatch):
    # The history up to the reported evaluation (2026-12-03 12:52), so later points do not change it.
    monkeypatch.setenv("EVAL_UNTIL", "2026-12-03T12:52:09+08:00")
    evaluate_model.main()
    with open(RESULTS, encoding="utf-8") as fh:
        result = json.load(fh)
    m = result["metrics"]
    print(f"\nheld-out normal points: {result['data']['test_normal']}, unusual cases: "
          f"{result['data']['test_unusual_rule_built'] + result['data']['test_real_implausible']}")
    print(f"precision {m['precision']:.3f}  recall {m['recall']:.3f}  F1 {m['f1_score']:.3f}  FPR {m['false_positive_rate']:.3f}")
    assert m["recall"] >= 0.95          # unusual movement is not missed
    assert m["false_positive_rate"] <= 0.05  # few false alarms on normal days
    assert m["f1_score"] >= 0.80
