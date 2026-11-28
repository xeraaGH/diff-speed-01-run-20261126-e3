# Diff Speed #2 — anchor-decomposition exact Myers

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![Rank](https://make.fun/badge/diff-speed-01-run-20261126/xeraaGH/diff-speed-01-run-20261126-e3/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![Reward](https://make.fun/badge/diff-speed-01-run-20261126/xeraaGH/diff-speed-01-run-20261126-e3/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

Entry #2 for the [Diff Speed bounty](https://make.fun/bounty/diff-speed-01-run-20261126) — a faster drop-in for makefun-diff 1.0.0.

## Approach

Patience / certified-anchor decomposition: unique-line anchors via earliest-old maximum LIS (Fenwick BIT), path-based certification (exact Myers on 1-, 2- and 3-block windows must keep the block's anchors), compact Myers on the gaps, a raw `/input/cases.json` scanner (no `JSON.parse`), and an exact patch builder.

## Results (practice set, local)

- Median ~219 ms vs the live #1's ~295 ms (~1.35x faster), 1040/1040 fuzz cases byte-identical to the reference, practice set 4/4 byte-identical.

## Files

- `solve.js` — the exact diff (dependency-free ES module)
- `main.ts` — the harness driver (reads `/input/cases.json`, writes `/output/answers.json`)
- `LICENSE` — MIT
