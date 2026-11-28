# Rubik's Cube Solver — two-phase search

[![make.fun competition](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Var266/rubiks-cube-solver-entry/rank.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Var266/rubiks-cube-solver-entry/reward.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme)

Entry for the make.fun bounty [Build the best Rubik's Cube solver, 29 November 2026](https://make.fun/c/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme).

## Approach

A single `main.ts` (plain JavaScript, Node 22) implementing Herbert Kociemba's
two-phase algorithm from scratch:

- Cubie model (corner/edge permutation + orientation) with the six face turns
  derived from the cube's geometry.
- Phase-1 coordinates (corner twist, edge flip, UD-slice) and phase-2
  coordinates (corner permutation, UD-edge permutation, slice permutation),
  with move tables and BFS pruning tables generated at startup.
- Search: a quick first solution, then an improving pass that iterates the
  phase-1 depth upward and bounds phase 2 by the best total length found so
  far; the same search runs on the inverse cube and the shorter solution wins.
- Deterministic: budgets count search nodes, never the clock, so repeated
  runs write identical output.

## Run

```
node main.ts
```

Reads `/input/<id>/cube.txt` and writes `/output/<id>/solution.txt` for every
instance. `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` override the mounts for
local runs.

## License

MIT — see [LICENSE](LICENSE).
