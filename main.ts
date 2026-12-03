// A nonogram solver: exact line solving by prefix/suffix dynamic programming,
// constraint propagation over rows and columns, probing (each unknown cell
// tried both ways, contradictions ruled out and agreed cells kept), and
// deterministic depth-first search with work budgets (no clock reads, so two
// runs are byte-identical).
// Input: /input/<id>/puzzle.txt ("W H", then H row clues, then W column clues,
// an empty clue written as 0). Output: /output/<id>/solution.txt, one line a
// row of '#' and '.', in the stated format.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Cells: 0 unknown, 1 filled, 2 empty.

// Solve one line exactly: st holds the current cells (length n), clue the
// block lengths. out receives st with every forced cell filled in.
// Returns 1 when consistent, 0 on contradiction. p and s are scratch
// tables of (n+1)*(m+1) bytes, ep/fp prefix counts and fm a difference
// array of n+1 ints, all reused by the caller.
function lineSolve(st, n, clue, out, p, s, ep, fp, fm) {
  const m = clue.length, W = m + 1;
  ep[0] = 0; fp[0] = 0;
  for (let i = 0; i < n; i++) {
    ep[i + 1] = ep[i] + (st[i] === 2 ? 1 : 0);
    fp[i + 1] = fp[i] + (st[i] === 1 ? 1 : 0);
  }
  const noEmpty = (a, b) => ep[b] - ep[a] === 0;
  // pref: p[i*W+j] = first j blocks fit in the first i cells.
  p[0] = 1;
  for (let j = 1; j <= m; j++) p[j] = 0;
  for (let i = 1; i <= n; i++) {
    p[i * W] = (p[(i - 1) * W] && st[i - 1] !== 1) ? 1 : 0;
    for (let j = 1; j <= m; j++) {
      let v = (p[(i - 1) * W + j] && st[i - 1] !== 1) ? 1 : 0;
      const L = clue[j - 1];
      if (!v && i >= L && noEmpty(i - L, i)) {
        const g = i - L - 1;
        if (g < 0) v = j - 1 === 0 ? 1 : 0;
        else v = (st[g] !== 1 && p[g * W + (j - 1)]) ? 1 : 0;
      }
      p[i * W + j] = v;
    }
  }
  if (!p[n * W + m]) return 0;
  // suff: s[i*W+j] = blocks j.. fit in cells [i..n).
  for (let j = 0; j < m; j++) s[n * W + j] = 0;
  s[n * W + m] = 1;
  for (let i = n - 1; i >= 0; i--) {
    s[i * W + m] = (s[(i + 1) * W + m] && st[i] !== 1) ? 1 : 0;
    for (let j = m - 1; j >= 0; j--) {
      let v = (s[(i + 1) * W + j] && st[i] !== 1) ? 1 : 0;
      const L = clue[j];
      if (!v && i + L <= n && noEmpty(i, i + L)) {
        const a = i + L;
        if (a >= n) v = j + 1 === m ? 1 : 0;
        else v = (st[a] !== 1 && s[(a + 1) * W + (j + 1)]) ? 1 : 0;
      }
      s[i * W + j] = v;
    }
  }
  // Cells some feasible placement of some block covers, by difference
  // array over the feasible starts of every block.
  for (let i = 0; i <= n; i++) fm[i] = 0;
  for (let j = 0; j < m; j++) {
    const L = clue[j];
    for (let t = 0; t + L <= n; t++) {
      if (!noEmpty(t, t + L)) continue;
      let left;
      if (t === 0) left = j === 0;
      else left = st[t - 1] !== 1 && p[(t - 1) * W + j] === 1;
      if (!left) continue;
      const a = t + L;
      let right;
      if (a >= n) right = j + 1 === m;
      else right = st[a] !== 1 && s[(a + 1) * W + (j + 1)] === 1;
      if (!right) continue;
      fm[t]++;
      fm[a]--;
    }
  }
  let run = 0;
  for (let c = 0; c < n; c++) {
    run += fm[c];
    const f = run > 0;
    out[c] = st[c];
    if (st[c] === 1) {
      if (!f) return 0;
    } else if (st[c] === 2) {
      let e = false;
      for (let j = 0; j <= m; j++) {
        if (p[c * W + j] && s[(c + 1) * W + j]) { e = true; break; }
      }
      if (!e) return 0;
    } else {
      let e = false;
      for (let j = 0; j <= m; j++) {
        if (p[c * W + j] && s[(c + 1) * W + j]) { e = true; break; }
      }
      if (f && !e) out[c] = 1;
      else if (!f && e) out[c] = 2;
      else if (!f && !e) return 0;
    }
  }
  return 1;
}

// Number of placements of a line consistent with its known cells, capped
// at 64: the count that decides which line to branch on.
function countPlacements(st, n, clue, C) {
  const m = clue.length, W = m + 1, CAP = 64;
  C[0] = 1;
  for (let j = 1; j <= m; j++) C[j] = 0;
  for (let i = 1; i <= n; i++) {
    C[i * W] = st[i - 1] !== 1 ? C[(i - 1) * W] : 0;
    for (let j = 1; j <= m; j++) {
      let v = st[i - 1] !== 1 ? C[(i - 1) * W + j] : 0;
      const L = clue[j - 1];
      if (i >= L) {
        let ok = 1;
        for (let k = i - L; k < i; k++) if (st[k] === 2) { ok = 0; break; }
        const g = i - L - 1;
        if (ok) {
          let add;
          if (g < 0) add = j - 1 === 0 ? 1 : 0;
          else add = st[g] !== 1 ? C[g * W + (j - 1)] : 0;
          v += add;
          if (v > CAP) v = CAP;
        }
      }
      C[i * W + j] = v;
    }
  }
  return C[n * W + m];
}

// Enumerate up to cap placements of a line consistent with its known
// cells. A placement is an Int8Array of 0 (empty) / 1 (filled).
function enumPlacements(st, n, clue, cap) {
  const res = [];
  const cur = new Int8Array(n);
  function rec(j, pos) {
    if (res.length >= cap) return;
    if (j === clue.length) {
      for (let k = pos; k < n; k++) if (st[k] === 1) return;
      res.push(cur.slice());
      return;
    }
    const L = clue[j];
    let rem = 0;
    for (let k = j + 1; k < clue.length; k++) rem += clue[k] + 1;
    for (let t = pos; t + L + rem <= n; t++) {
      let ok = 1;
      for (let k = pos; k < t; k++) if (st[k] === 1) { ok = 0; break; }
      if (!ok) break;
      for (let k = t; k < t + L; k++) if (st[k] === 2) { ok = 0; break; }
      if (!ok) continue;
      if (t + L < n && st[t + L] === 1) continue;
      for (let k = t; k < t + L; k++) cur[k] = 1;
      rec(j + 1, t + L + 1);
      for (let k = t; k < t + L; k++) cur[k] = 0;
      if (res.length >= cap) return;
    }
  }
  rec(0, 0);
  return res;
}

// ---- propagation + search for one puzzle ----

// Search nodes and probe trials budgeted per puzzle, sized by the
// puzzle's tier: the big tier is empirically out of reach of this
// method, so it gets a small budget and the time goes to the tiers
// that can be solved. Work, never the clock, so two executions
// answer identically.
let nodesUsed = 0;
let probesUsed = 0;

function solvePuzzle(W, H, rows, cols) {
  const G = new Int8Array(W * H);
  let unknown = W * H;
  const maxN = Math.max(W, H);
  let maxM = 0;
  for (const cl of rows) maxM = Math.max(maxM, cl.length);
  for (const cl of cols) maxM = Math.max(maxM, cl.length);
  const P = new Uint8Array((maxN + 1) * (maxM + 1));
  const S = new Uint8Array((maxN + 1) * (maxM + 1));
  const C = new Uint8Array((maxN + 1) * (maxM + 1));
  const EP = new Int32Array(maxN + 1);
  const FP = new Int32Array(maxN + 1);
  const FM = new Int32Array(maxN + 1);
  nodesUsed = 0;
  probesUsed = 0;
  // Tier-sized work budgets: small puzzles settle almost at once, the
  // middle tier gets the budget it needs, the big tier gets a small one.
  const side = Math.max(W, H);
  const nodeBudget = side <= 30 ? 1000 : side <= 50 ? 8000 : 150;
  const probeBudget = side <= 30 ? 5000 : side <= 50 ? 60000 : 4000;
  const lineSt = new Int8Array(maxN);
  const lineOut = new Int8Array(maxN);
  const inQ = new Uint8Array(H + W);
  let budgetHit = false;

  // Propagate line solving to a fixed point, starting from the seeded
  // lines (null seeds every line). Returns 1 when consistent.
  function propagate(seed) {
    const q = [];
    inQ.fill(0);
    if (seed) {
      for (const id of seed) { inQ[id] = 1; q.push(id); }
    } else {
      for (let i = 0; i < H + W; i++) { inQ[i] = 1; q.push(i); }
    }
    let qh = 0;
    while (qh < q.length) {
      const id = q[qh++];
      inQ[id] = 0;
      let n, clue;
      if (id < H) {
        n = W; clue = rows[id];
        for (let c = 0; c < W; c++) lineSt[c] = G[id * W + c];
      } else {
        const c = id - H;
        n = H; clue = cols[c];
        for (let r = 0; r < H; r++) lineSt[r] = G[r * W + c];
      }
      if (!lineSolve(lineSt, n, clue, lineOut, P, S, EP, FP, FM)) return 0;
      for (let k = 0; k < n; k++) {
        const v = lineOut[k];
        if (v !== 0 && v !== lineSt[k]) {
          if (id < H) {
            G[id * W + k] = v;
            const cid = H + k;
            if (!inQ[cid]) { inQ[cid] = 1; q.push(cid); }
          } else {
            G[k * W + (id - H)] = v;
            if (!inQ[k]) { inQ[k] = 1; q.push(k); }
          }
          unknown--;
        }
      }
    }
    return 1;
  }

  // Probing: full passes over the unknown cells; each cell is tried
  // filled and empty, on a copy, with propagation. A value that
  // contradicts is ruled out (the other trial's whole grid is kept);
  // cells both trials agree on are forced. Passes repeat while any pass
  // moves a cell. Returns 1 when it forced a cell, 0 when a full pass
  // moved nothing, -1 on contradiction.
  function probe() {
    let anyMoved = false;
    for (let moved = true; moved; ) {
      moved = false;
      for (let cell = 0; cell < W * H; cell++) {
        if (G[cell] !== 0) continue;
        if (probesUsed >= probeBudget) return anyMoved ? 1 : 0;
        const r = (cell / W) | 0, c = cell % W;
        const save = G.slice();
        const saveUnknown = unknown;
        G[cell] = 1; unknown--;
        const okA = propagate([r, H + c]);
        probesUsed++;
        const gridA = okA ? G.slice() : null;
        const unkA = unknown;
        G.set(save); unknown = saveUnknown;
        G[cell] = 2; unknown--;
        const okB = propagate([r, H + c]);
        probesUsed++;
        const gridB = okB ? G.slice() : null;
        const unkB = unknown;
        G.set(save); unknown = saveUnknown;
        if (!okA && !okB) return -1;
        if (!okA) { G.set(gridB); unknown = unkB; moved = true; anyMoved = true; continue; }
        if (!okB) { G.set(gridA); unknown = unkA; moved = true; anyMoved = true; continue; }
        if (unkA === 0) { G.set(gridA); unknown = 0; return 1; }
        if (unkB === 0) { G.set(gridB); unknown = 0; return 1; }
        let changed = false;
        const dirty = [];
        for (let i = 0; i < W * H; i++) {
          if (G[i] === 0 && gridA[i] !== 0 && gridA[i] === gridB[i]) {
            G[i] = gridA[i];
            unknown--;
            changed = true;
            const rr = (i / W) | 0, cc = i % W;
            if (!inQ[rr]) { inQ[rr] = 1; dirty.push(rr); }
            if (!inQ[H + cc]) { inQ[H + cc] = 1; dirty.push(H + cc); }
          }
        }
        if (changed) {
          if (!propagate(dirty)) return -1;
          moved = true; anyMoved = true;
        }
      }
    }
    return anyMoved ? 1 : 0;
  }

  // Line probing: take the tightest line, try each of its placements
  // with full propagation, keep the intersection of the survivors.
  // Returns 1 on progress, 0 on none, -1 on contradiction.
  function lineProbe() {
    let bRow = true, bIdx = 0, bestCnt = 65;
    for (let id = 0; id < H + W; id++) {
      let n, clue, unk = 0, c0 = -1;
      if (id < H) {
        n = W; clue = rows[id];
        for (let c = 0; c < W; c++) {
          lineSt[c] = G[id * W + c];
          if (!lineSt[c]) unk++;
        }
      } else {
        c0 = id - H;
        n = H; clue = cols[c0];
        for (let r = 0; r < H; r++) {
          lineSt[r] = G[r * W + c0];
          if (!lineSt[r]) unk++;
        }
      }
      if (!unk) continue;
      const cnt = countPlacements(lineSt, n, clue, C);
      if (cnt < bestCnt) {
        bestCnt = cnt; bRow = id < H; bIdx = id < H ? id : c0;
        if (cnt <= 2) break;
      }
    }
    // bestCnt is capped at 64 by countPlacements: only an exact count
    // below the cap may be trusted, or the intersection over a partial
    // enumeration would force cells other placements disagree with.
    if (bestCnt >= 64 || bestCnt < 2) return 0;
    const n = bRow ? W : H;
    const clue = bRow ? rows[bIdx] : cols[bIdx];
    for (let k = 0; k < n; k++) lineSt[k] = bRow ? G[bIdx * W + k] : G[k * W + bIdx];
    const pls = enumPlacements(lineSt, n, clue, 64);
    if (pls.length < 2 || probesUsed + pls.length > probeBudget) return 0;
    const save = G.slice();
    const saveUnknown = unknown;
    const survivors = [];
    for (const pl of pls) {
      G.set(save); unknown = saveUnknown;
      if (bRow) {
        for (let k = 0; k < n; k++) {
          const i = bIdx * W + k;
          if (G[i] === 0) { G[i] = pl[k] ? 1 : 2; unknown--; }
        }
      } else {
        for (let k = 0; k < n; k++) {
          const i = k * W + bIdx;
          if (G[i] === 0) { G[i] = pl[k] ? 1 : 2; unknown--; }
        }
      }
      probesUsed++;
      if (!propagate(null)) continue;
      if (unknown === 0) return 1;
      survivors.push({ g: G.slice(), u: unknown });
    }
    if (survivors.length === 0) { G.set(save); unknown = saveUnknown; return -1; }
    if (survivors.length === 1) { G.set(survivors[0].g); unknown = survivors[0].u; return 1; }
    G.set(save); unknown = saveUnknown;
    let changed = false;
    const dirty = [];
    for (let i = 0; i < W * H; i++) {
      if (G[i] !== 0) continue;
      const v = survivors[0].g[i];
      if (v === 0) continue;
      let agree = true;
      for (let q = 1; q < survivors.length; q++) if (survivors[q].g[i] !== v) { agree = false; break; }
      if (agree) {
        G[i] = v; unknown--; changed = true;
        const rr = (i / W) | 0, cc = i % W;
        if (!inQ[rr]) { inQ[rr] = 1; dirty.push(rr); }
        if (!inQ[H + cc]) { inQ[H + cc] = 1; dirty.push(H + cc); }
      }
    }
    if (!changed) return 0;
    if (!propagate(dirty)) return -1;
    return 1;
  }

  // Propagate, then probe to a fixed point. Returns 1 when consistent.
  function settle(seed) {
    if (!propagate(seed)) return 0;
    for (;;) {
      if (unknown === 0) return 1;
      const p = probe();
      if (p < 0) return 0;
      if (p > 0) continue;
      const lp = lineProbe();
      if (lp < 0) return 0;
      if (lp === 0) return 1;
    }
  }

  // Depth-first search. Probing runs only at the root: deeper nodes
  // settle by propagation alone, so branching children stay cheap.
  function dfs(seed, depth) {
    if (depth === 0) {
      if (!settle(seed)) return false;
    } else if (!propagate(seed)) return false;
    if (unknown === 0) return true;
    if (++nodesUsed > nodeBudget) { budgetHit = true; return false; }
    // Cheapest scan first: the line with the fewest unknowns. Count
    // placements for that one line only: a full placement-count scan
    // over every line costs ~15 ms a node on the big puzzles.
    let bRow = true, bIdx = 0, bestUnk = 1e9, first = -1;
    for (let r = 0; r < H; r++) {
      let n = 0, f = -1;
      for (let c = 0; c < W; c++) if (G[r * W + c] === 0) { n++; if (f < 0) f = c; }
      if (n > 0 && n < bestUnk) { bestUnk = n; bRow = true; bIdx = r; first = f; if (n === 1) break; }
    }
    if (bestUnk > 1) {
      for (let c = 0; c < W; c++) {
        let n = 0, f = -1;
        for (let r = 0; r < H; r++) if (G[r * W + c] === 0) { n++; if (f < 0) f = r; }
        if (n > 0 && n < bestUnk) { bestUnk = n; bRow = false; bIdx = c; first = f; if (n === 1) break; }
      }
    }
    const save = G.slice();
    const saveUnknown = unknown;
    const ln = bRow ? W : H;
    const lclue = bRow ? rows[bIdx] : cols[bIdx];
    for (let k = 0; k < ln; k++) lineSt[k] = bRow ? G[bIdx * W + k] : G[k * W + bIdx];
    const bestCnt = countPlacements(lineSt, ln, lclue, C);
    if (bestCnt >= 2 && bestCnt <= 24) {
      // Branch over the whole line's placements at once: each branch
      // fixes an entire line, so propagation cascades hard.
      const pls = enumPlacements(lineSt, ln, lclue, 24);
      for (const pl of pls) {
        G.set(save); unknown = saveUnknown;
        if (bRow) {
          for (let k = 0; k < ln; k++) {
            const i = bIdx * W + k;
            if (G[i] === 0) { G[i] = pl[k] ? 1 : 2; unknown--; }
          }
        } else {
          for (let k = 0; k < ln; k++) {
            const i = k * W + bIdx;
            if (G[i] === 0) { G[i] = pl[k] ? 1 : 2; unknown--; }
          }
        }
        if (dfs(null, depth + 1)) return true;
        if (budgetHit) return false;
      }
      G.set(save); unknown = saveUnknown;
      return false;
    }
    // Otherwise branch on a single cell: the first unknown cell of that
    // line, filled first.
    const br = bRow ? bIdx : first, bc = bRow ? first : bIdx;
    const best = br * W + bc;
    G[best] = 1; unknown--;
    if (dfs([br, H + bc], depth + 1)) return true;
    if (budgetHit) return false;
    G.set(save); unknown = saveUnknown;
    G[best] = 2; unknown--;
    if (dfs([br, H + bc], depth + 1)) return true;
    if (budgetHit) return false;
    G.set(save); unknown = saveUnknown;
    return false;
  }

  dfs(null, 0);
  return G;
}

// ---- driver ----

function parseClue(s) {
  s = s.trim();
  return s === '0' ? [] : s.split(' ').map(Number);
}

for (const id of readdirSync(I).sort()) {
  const txt = readFileSync(join(I, id, 'puzzle.txt'), 'utf8').trim().split('\n');
  const [W, H] = txt[0].split(' ').map(Number);
  const rows = txt.slice(1, 1 + H).map(parseClue);
  const cols = txt.slice(1 + H, 1 + H + W).map(parseClue);
  const G = solvePuzzle(W, H, rows, cols);
  const lines = [];
  for (let r = 0; r < H; r++) {
    let s = '';
    for (let c = 0; c < W; c++) s += G[r * W + c] === 1 ? '#' : '.';
    lines.push(s);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), lines.join('\n') + '\n');
}
