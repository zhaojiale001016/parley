#!/usr/bin/env python3
"""Run oasdiff breaking against all cases, compare with expectations."""
import json, subprocess, sys

with open("cases/manifest.json") as f:
    manifest = json.load(f)

results = []
for case in manifest:
    name = case["name"]
    proc = subprocess.run(
        ["oasdiff", "breaking", "cases/base.json", f"cases/{name}.json", "--format", "json"],
        capture_output=True, text=True
    )
    out = proc.stdout.strip()
    # oasdiff breaking: exit 0 with empty output = no breaking; exit 1 or output entries = breaking found
    breaking_detected = False
    err_count = 0
    warn_count = 0
    if out:
        try:
            data = json.loads(out)
            entries = data if isinstance(data, list) else data.get("changes", []) if isinstance(data, dict) else []
            for e in entries:
                lvl = e.get("level", "")
                if lvl == 3 or lvl == "ERR": err_count += 1
                elif lvl == 2 or lvl == "WARN": warn_count += 1
            breaking_detected = err_count > 0 or len(entries) > 0
        except json.JSONDecodeError:
            breaking_detected = proc.returncode != 0
    expected = case["expect_breaking"]
    # 判定逻辑：ERR 级才算 breaking（WARN 单独记录）
    hit = (err_count > 0) == expected
    results.append({"name": name, "expected": expected, "err": err_count, "warn": warn_count,
                    "entries": len(entries) if out and isinstance(entries, list) else 0, "hit": hit, "note": case["note"]})

passed = sum(1 for r in results if r["hit"])
print(f"\n{'='*70}")
print(f"oasdiff 判定结果（ERR 级 = breaking）: {passed}/{len(results)} 符合预期\n")
for r in results:
    mark = "✅" if r["hit"] else "❌"
    exp = "BREAK" if r["expected"] else "ok"
    got = f"ERR×{r['err']} WARN×{r['warn']}"
    print(f"{mark} {r['name']:<34} 预期 {exp:<5} 实测 {got:<18} {r['note']}")
with open("oasdiff-results.json", "w") as f:
    json.dump(results, f, ensure_ascii=False, indent=2)
print(f"\n明细已存 oasdiff-results.json")
