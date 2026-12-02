// nonogram-solver-1201: one program answers a whole set of nonograms in a
// single run. The solver is built from three layers, each written here:
//
//   1. exact line solving — for one row or column, a forward/backward DP over
//      the clue's blocks finds every cell that all fitting placements agree
//      on, and reports a contradiction when no placement fits at all.
//   2. propagation — line solving is repeated over dirty rows and columns
//      until nothing moves, a line contradicts, or the grid is full.
//   3. probing, then depth-first search — when propagation stalls, single
//      cells are tried both ways on copies (a value that contradicts is
//      ruled out, cells both trials agree on are kept); what probing cannot
//      finish, search finishes by branching on the most constrained line's
//      first unknown cell, filled first.
//
// Determinism is by work, never by the clock: every line solve is counted
// and the whole set shares one fixed budget of them, split per puzzle by
// size, so two runs on the same set write the same bytes. No randomness,
// no wall clock, no network, Node built-ins only.
//
// Usage (as the grader runs it): node main.ts reads /input/<id>/puzzle.txt
// and writes /output/<id>/solution.txt ('#' filled, '.' empty, one line a
// row). Locally: MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out
// node main.ts
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// A whole set shares one budget of line solves; each puzzle may spend at
// most its own share on top of what earlier puzzles left unused.
const TOTAL_WORK = 600000;

// ---------------------------------------------------------------------------
// Puzzle input
// ---------------------------------------------------------------------------

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

function gridText(p, grid) {
  const out = [];
  for (let y = 0; y < p.height; y++) {
    let row = '';
    for (let x = 0; x < p.width; x++) row += grid[y * p.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Exact line solving
// ---------------------------------------------------------------------------
//
// Scratch tables are reused by every line solve (the solver never calls
// itself, so one shared set is safe) and grown when a longer line arrives.
let fwdTab = new Uint8Array(0);
let bwdTab = new Uint8Array(0);
let preEmpty = new Int32Array(0);
let preFilled = new Int32Array(0);
let fillMarks = new Int32Array(0);

function growScratch(k, L) {
  if (fwdTab.length < (k + 1) * (L + 1)) fwdTab = new Uint8Array((k + 1) * (L + 1) * 2);
  if (bwdTab.length < (k + 1) * (L + 2)) bwdTab = new Uint8Array((k + 1) * (L + 2) * 2);
  if (preEmpty.length < L + 1) {
    preEmpty = new Int32Array((L + 1) * 2);
    preFilled = new Int32Array((L + 1) * 2);
  }
  if (fillMarks.length < L + 1) fillMarks = new Int32Array((L + 1) * 2);
}

// Solves one line exactly: `line` holds UNKNOWN/FILLED/EMPTY cells, `clue`
// its block lengths, `out` receives the forced cells (UNKNOWN where a cell
// may be either). Returns false when no placement fits the clue at all.
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  growScratch(k, L);
  for (let i = 0; i < L; i++) {
    preEmpty[i + 1] = preEmpty[i] + (line[i] === EMPTY ? 1 : 0);
    preFilled[i + 1] = preFilled[i] + (line[i] === FILLED ? 1 : 0);
  }
  const spanEmpty = (a, b) => preEmpty[b] - preEmpty[a] === 0;
  const spanFilled = (a, b) => preFilled[b] - preFilled[a] === 0;

  // fwd[j * W1 + i]: the first j blocks fit inside the first i cells.
  const W1 = L + 1;
  for (let i = 0; i <= L; i++) fwdTab[i] = spanFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) fwdTab[j * W1] = 0; // no block fits in zero cells
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let ok = 0;
      if (fwdTab[base + i - 1] === 1 && line[i - 1] !== FILLED) ok = 1;
      else {
        const s = i - len;
        if (s >= 0 && spanEmpty(s, i)) {
          if (j === 1) ok = fwdTab[s] === 1 ? 1 : 0;
          else if (s >= 1 && line[s - 1] !== FILLED && fwdTab[prev + s - 1] === 1) ok = 1;
        }
      }
      fwdTab[base + i] = ok;
    }
  }
  if (fwdTab[k * W1 + L] !== 1) return false;

  // bwd[j * W2 + i]: blocks j..k-1 fit inside cells [i, L).
  const W2 = L + 2;
  for (let i = 0; i <= L; i++) bwdTab[k * W2 + i] = spanFilled(i, L) ? 1 : 0;
  for (let j = 0; j < k; j++) bwdTab[j * W2 + L] = 0; // a block left fits in no cells
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let ok = 0;
      if (line[i] !== FILLED && bwdTab[base + i + 1] === 1) ok = 1;
      else {
        const e = i + len;
        if (e <= L && spanEmpty(i, e)) {
          if (j === k - 1) ok = bwdTab[k * W2 + e] === 1 ? 1 : 0;
          else if (e < L && line[e] !== FILLED && bwdTab[next + e + 1] === 1) ok = 1;
        }
      }
      bwdTab[base + i] = ok;
    }
  }

  // Every viable placement of every block marks the cells it fills.
  for (let i = 0; i <= L; i++) fillMarks[i] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!spanEmpty(s, s + len)) continue;
      const left = j === 0
        ? fwdTab[s] === 1
        : s >= 1 && line[s - 1] !== FILLED && fwdTab[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1
        ? bwdTab[k * W2 + e] === 1
        : e < L && line[e] !== FILLED && bwdTab[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMarks[s]++;
      fillMarks[e]--;
    }
  }

  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMarks[c];
    const mayFill = run > 0;
    let mayEmpty = false;
    for (let j = 0; j <= k; j++) {
      if (fwdTab[j * W1 + c] === 1 && bwdTab[j * W2 + c + 1] === 1) { mayEmpty = true; break; }
    }
    if (!mayFill && !mayEmpty) return false;
    out[c] = mayFill && mayEmpty ? UNKNOWN : mayFill ? FILLED : EMPTY;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Propagation, probing, search
// ---------------------------------------------------------------------------

// Whether a full grid satisfies every clue.
function verify(p, grid) {
  const clueOf = (cells) => {
    const out = [];
    let run = 0;
    for (const c of cells) {
      if (c === FILLED) run++;
      else if (run > 0) { out.push(run); run = 0; }
    }
    if (run > 0) out.push(run);
    return out;
  };
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < p.height; y++) {
    if (!same(clueOf(grid.subarray(y * p.width, (y + 1) * p.width)), p.rows[y])) return false;
  }
  for (let x = 0; x < p.width; x++) {
    const col = [];
    for (let y = 0; y < p.height; y++) col.push(grid[y * p.width + x]);
    if (!same(clueOf(col), p.cols[x])) return false;
  }
  return true;
}

// Line solving to a fixed point on `grid` (changed in place). `seedRows` /
// `seedCols`, when given, are the only lines dirty at the start — the rest
// of the grid is already at a fixed point, so a trial that changed one cell
// only re-solves that cell's row and column and whatever they cascade into.
// With neither given, every line starts dirty.
// 'solved' | 'stuck' | 'contradiction' | 'budget'
function propagate(p, grid, work, seedRows, seedCols) {
  const { width: W, height: H, rows, cols } = p;
  const rowDirty = seedRows ? seedRows.slice() : new Uint8Array(H).fill(1);
  const colDirty = seedCols ? seedCols.slice() : new Uint8Array(W).fill(1);
  const lineBuf = new Int8Array(Math.max(W, H));
  const outBuf = new Int8Array(Math.max(W, H));
  let changed = true;
  while (changed) {
    changed = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        lineBuf[x] = grid[y * W + x];
        if (lineBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work.used > work.limit) return 'budget';
      if (!solveLine(lineBuf.subarray(0, W), rows[y], outBuf.subarray(0, W))) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (outBuf[x] !== UNKNOWN && outBuf[x] !== lineBuf[x]) {
          grid[y * W + x] = outBuf[x];
          colDirty[x] = 1;
          changed = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        lineBuf[y] = grid[y * W + x];
        if (lineBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work.used > work.limit) return 'budget';
      if (!solveLine(lineBuf.subarray(0, H), cols[x], outBuf.subarray(0, H))) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (outBuf[y] !== UNKNOWN && outBuf[y] !== lineBuf[y]) {
          grid[y * W + x] = outBuf[y];
          rowDirty[y] = 1;
          changed = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(p, grid) ? 'solved' : 'contradiction';
}

// One probing pass: every unknown cell tried filled and empty on copies.
// A value that contradicts is ruled out; cells both trials agree on are
// kept. Repeats while a pass moves anything (at most 3 passes).
// 'solved' | 'stuck' | 'contradiction' | 'budget'
function probe(p, grid, work) {
  let status = propagate(p, grid, work);
  if (status !== 'stuck') return status;
  // Probing is only worth its cost while the unknown core is small: on a
  // 60+ grid with thousands of unknowns, a single cell almost never
  // contradicts, so passes burn the budget for a cell or two. The search
  // below gets the share instead.
  let unknown = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) unknown++;
  if (unknown > 2000) return 'stuck';
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const cy = (cell / p.width) | 0;
      const cx = cell % p.width;
      const seedR = new Uint8Array(p.height);
      const seedC = new Uint8Array(p.width);
      seedR[cy] = 1;
      seedC[cx] = 1;
      const trialFilled = grid.slice();
      trialFilled[cell] = FILLED;
      const a = propagate(p, trialFilled, work, seedR, seedC);
      if (a === 'budget') return 'budget';
      if (a === 'solved') { grid.set(trialFilled); return 'solved'; }
      const trialEmpty = grid.slice();
      trialEmpty[cell] = EMPTY;
      const b = propagate(p, trialEmpty, work, seedR, seedC);
      if (b === 'budget') return 'budget';
      if (b === 'solved') { grid.set(trialEmpty); return 'solved'; }
      if (a === 'contradiction' && b === 'contradiction') return 'contradiction';
      if (a === 'contradiction') { grid.set(trialEmpty); moved = true; continue; }
      if (b === 'contradiction') { grid.set(trialFilled); moved = true; continue; }
      let agreed = false;
      const touchR = new Uint8Array(p.height);
      const touchC = new Uint8Array(p.width);
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] === UNKNOWN && trialFilled[i] !== UNKNOWN && trialFilled[i] === trialEmpty[i]) {
          grid[i] = trialFilled[i];
          touchR[(i / p.width) | 0] = 1;
          touchC[i % p.width] = 1;
          agreed = true;
        }
      }
      if (agreed) {
        moved = true;
        status = propagate(p, grid, work, touchR, touchC);
        if (status !== 'stuck') return status;
      }
    }
    if (!moved) break;
    status = propagate(p, grid, work);
    if (status !== 'stuck') return status;
  }
  return 'stuck';
}

// The branch cell: the first unknown cell of the row or column holding the
// fewest unknown cells — the most constrained line still open.
function branchCell(p, grid) {
  const { width: W, height: H } = p;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  return best;
}

// Depth-first search: propagate, then branch. Returns the solved grid, or
// null when the tree is exhausted, contradicts everywhere, or the budget
// runs out (the caller's partial grid is then the answer). `seedRow` /
// `seedCol` name the one changed cell, so propagation re-solves only its
// lines and their cascade. Near the top of the tree (depth below
// PROBE_DEPTH) the node is probed instead of merely propagated: after a
// guess, probing is what makes the cascade bite.
const PROBE_DEPTH = 2;

function search(p, grid, work, seedRow, seedCol, depth) {
  const status = depth <= PROBE_DEPTH
    ? probe(p, grid, work)
    : seedRow === undefined
      ? propagate(p, grid, work)
      : propagate(p, grid, work, seedRow, seedCol);
  if (status === 'solved') return grid;
  if (status !== 'stuck') return null;
  const cell = branchCell(p, grid);
  if (cell < 0) return null;
  for (const value of [FILLED, EMPTY]) {
    const next = grid.slice();
    next[cell] = value;
    const seedR = new Uint8Array(p.height);
    const seedC = new Uint8Array(p.width);
    seedR[(cell / p.width) | 0] = 1;
    seedC[cell % p.width] = 1;
    const found = search(p, next, work, seedR, seedC, depth + 1);
    if (found) return found;
    if (work.used > work.limit) return null;
  }
  return null;
}

// One puzzle: propagate, probe, then search. The returned grid may still
// hold unknowns (written as empty) when the budget runs out — a valid
// answer in the stated format, worth no points, but never a missing file.
function solvePuzzle(p, work) {
  const grid = new Int8Array(p.width * p.height);
  const unknowns = () => { let n = 0; for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) n++; return n; };
  let status = propagate(p, grid, work);
  if (process.env.MAKEFUN_DEBUG === '2') process.stderr.write(`  propagate: ${status} unknown=${unknowns()} work=${work.used}\n`);
  if (status === 'solved') return { grid, status };
  if (status !== 'stuck') return { grid, status };
  status = probe(p, grid, work);
  if (process.env.MAKEFUN_DEBUG === '2') process.stderr.write(`  probe: ${status} unknown=${unknowns()} work=${work.used}\n`);
  if (status === 'solved') return { grid, status };
  if (status !== 'stuck') return { grid, status };
  const found = search(p, grid, work, undefined, undefined, 0);
  if (process.env.MAKEFUN_DEBUG === '2') process.stderr.write(`  search: ${found ? 'solved' : 'failed'} unknown=${unknowns()} work=${work.used}\n`);
  if (found) return { grid: found, status: 'solved' };
  return { grid, status: work.used > work.limit ? 'budget' : 'stuck' };
}

// ---------------------------------------------------------------------------
// Whole set
// ---------------------------------------------------------------------------

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const work = { used: 0, limit: TOTAL_WORK };
const ids = readdirSync(I).sort();
for (const id of ids) {
  const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  // This puzzle's share grows with its size class; what it does not spend
  // stays in the shared budget for the puzzles after it. Small puzzles
  // need almost nothing, mid-size ones get room for probing and search,
  // and the 60+ tier gets a bounded share — exact search cannot crack
  // those within any affordable budget, so they must not eat the set.
  const cells = puzzle.width * puzzle.height;
  const share = cells < 1000 ? 30000 : cells < 2500 ? 120000 : 90000;
  work.limit = Math.min(TOTAL_WORK, work.used + share);
  const { grid, status } = solvePuzzle(puzzle, work);
  if (process.env.MAKEFUN_DEBUG) {
    process.stderr.write(`${id}: ${puzzle.width}x${puzzle.height} ${status} work=${work.used}\n`);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}
