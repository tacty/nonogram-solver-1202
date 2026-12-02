# nonogram-solver-1202

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/tacty/nonogram-solver-1202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/tacty/nonogram-solver-1202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A nonogram solver for make.fun's
"Build the best nonogram solver, 2 December 2026" bounty
($150 in USDC): it reads each `/input/<id>/puzzle.txt` (width, height,
then one line of block lengths per row and per column) and writes a
satisfying grid to `/output/<id>/solution.txt` (`#` filled, `.` empty).

Referral code: `kwg9khhh`

## How it works

One program, Node 22, built-ins only (`node:fs`, `node:path`), no network,
no clock, no randomness — the same bytes come out every run:

1. **Exact line solving**: for one row or column, a forward/backward DP
   over the clue's blocks finds every cell that all fitting placements
   agree on, and reports a contradiction when no placement fits.
2. **Propagation**: line solving repeats over dirty rows and columns
   until nothing moves. A trial that changes one cell only re-solves
   that cell's row and column and whatever they cascade into.
3. **Probing**: when propagation stalls with a small unknown core, every
   unknown cell is tried filled and empty on copies — a value that
   contradicts is ruled out, and cells both trials agree on are kept.
   Probing is skipped while the unknown core is over 2,000 cells, where
   a single cell almost never contradicts.
4. **Depth-first search**: what probing cannot finish, search finishes by
   branching on the most constrained line's first unknown cell, filled
   first, probing again near the top of the tree.
5. **Budgeting by work, never by the clock**: every line solve is counted
   and the whole set shares one fixed budget of 600,000 of them, split
   per puzzle by size class, so two runs on the same set write the same
   bytes. A puzzle that exhausts its share still writes a valid answer
   (unknowns as empty), worth no points but never a missing file.

## Practice-set result

`grade-local` on the kit's practice set: **600,000 / 1,000,000**
(6 of 10 puzzles solved: i001–i006), against the house baseline
line-guess 1.0.0 at 200,000. One run takes about 14 seconds on this
machine, well inside the 60-second wall budget. The 60–70 tier stays
unsolved: on those grids propagation settles almost nothing and
single-cell probing barely moves, so exact search cannot crack them
inside any affordable budget.

## License

MIT — see [LICENSE](LICENSE).
