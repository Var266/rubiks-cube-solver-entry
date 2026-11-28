// Rubik's Cube solver for rubiks-cube-solver-01 (make.fun).
// Kociemba's two-phase algorithm, implemented from scratch: cubie model, phase-1/phase-2
// coordinates with move tables and BFS pruning tables generated at startup, then an
// improving search (phase-1 depth iterated upward, phase-2 bounded by the best total so
// far) plus the same search on the inverse cube. All budgets count search nodes, never
// the clock, so two runs write identical bytes.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cubie model
// Corners: URF UFL ULB UBR DFR DLF DBL DRB. Edges: UR UF UL UB DR DF DL DB FR FL BL BR.
// A move m (0..17) is face (m/3)|0 in U R F D L B order, power m%3 (0 = quarter clockwise,
// 1 = half, 2 = quarter counter-clockwise), the half-turn metric.
// Applying move table t to cube c: new.cp[to] = c.cp[t.cp[to]], new.co[to] = (c.co[t.cp[to]] + t.co[to]) % 3,
// and likewise for edges with % 2. The six quarter turns below are derived from the cube's geometry
// in this corner/edge naming.

const BASIC = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

function identity() {
  return {
    cp: new Int8Array([0, 1, 2, 3, 4, 5, 6, 7]),
    co: new Int8Array(8),
    ep: new Int8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    eo: new Int8Array(12),
  };
}

function multiply(c, t) {
  const cp = new Int8Array(8), co = new Int8Array(8), ep = new Int8Array(12), eo = new Int8Array(12);
  for (let to = 0; to < 8; to++) {
    const from = t.cp[to];
    cp[to] = c.cp[from];
    co[to] = (c.co[from] + t.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = t.ep[to];
    ep[to] = c.ep[from];
    eo[to] = (c.eo[from] + t.eo[to]) & 1;
  }
  return { cp, co, ep, eo };
}

// The 18 moves as cubie tables.
const MOVE18 = [];
for (let f = 0; f < 6; f++) {
  let cur = identity();
  for (let p = 0; p < 3; p++) {
    cur = multiply(cur, BASIC[f]);
    MOVE18.push(cur);
  }
}

function applyMoves(c, moves, count) {
  let cur = c;
  for (let i = 0; i < count; i++) cur = multiply(cur, MOVE18[moves[i]]);
  return cur;
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

function invertCubie(c) {
  const inv = identity();
  for (let i = 0; i < 8; i++) {
    inv.cp[c.cp[i]] = i;
    inv.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inv.ep[c.ep[i]] = i;
    inv.eo[c.ep[i]] = c.eo[i];
  }
  return inv;
}

// ------------------------------------------------------------ facelet parsing
// Facelet string: 54 letters, faces U R F D L B in order, nine each, row by row as seen
// from outside. Slot tables below give, per corner/edge position, its facelet indices
// (primary U/D or F/B slot first).

const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  const c = identity();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    const slot = CORNER_FACELET[i];
    let ori = 0;
    while (ori < 3 && s[slot[ori]] !== 'U' && s[slot[ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const key = s[slot[ori]] + s[slot[(ori + 1) % 3]] + s[slot[(ori + 2) % 3]];
    const j = CORNER_COLOR.indexOf(key);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.indexOf(a + b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.indexOf(b + a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------- coordinates
const C = [];
for (let n = 0; n <= 12; n++) {
  C.push(new Array(13).fill(0));
  C[n][0] = 1;
  for (let k = 1; k <= n; k++) C[n][k] = C[n - 1][k - 1] + C[n - 1][k];
}

function getTwist(c) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + c.co[i];
  return t;
}
function setTwist(c, t) {
  let sum = 0;
  for (let i = 0; i < 7; i++) { c.co[i] = t % 3; sum += c.co[i]; t = (t / 3) | 0; }
  c.co[7] = (3 - (sum % 3)) % 3;
}

function getFlip(c) {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + c.eo[i];
  return f;
}
function setFlip(c, f) {
  let sum = 0;
  for (let i = 0; i < 11; i++) { c.eo[i] = f & 1; sum += c.eo[i]; f >>= 1; }
  c.eo[11] = sum & 1;
}

// Slice coordinate: positions of the four slice edges (ep >= 8), encoded on reversed
// positions so that 0 means the slice edges sit in the slice positions 8..11 (the G1 state).
function getSlice(c) {
  const p = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) p.push(i);
  let idx = 0;
  for (let j = 0; j < 4; j++) idx += C[11 - p[3 - j]][j + 1];
  return idx;
}
function setSlice(c, idx) {
  const r = [0, 0, 0, 0];
  for (let k = 4; k >= 1; k--) {
    let q = k - 1;
    while (C[q + 1][k] <= idx) q++;
    r[k - 1] = q;
    idx -= C[q][k];
  }
  const pos = [11 - r[3], 11 - r[2], 11 - r[1], 11 - r[0]];
  let s = 8, u = 0;
  for (let i = 0; i < 12; i++) {
    if (i === pos[0] || i === pos[1] || i === pos[2] || i === pos[3]) c.ep[i] = s++;
    else c.ep[i] = u++;
  }
}

function permCoord(arr, n) {
  let coord = 0;
  for (let i = 0; i < n; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) cnt++;
    coord = coord * (n - i) + cnt;
  }
  return coord;
}
function setPerm(arr, n, coord, offset) {
  const cnt = new Array(n);
  for (let i = n - 1; i >= 0; i--) { cnt[i] = coord % (n - i); coord = (coord / (n - i)) | 0; }
  const avail = [];
  for (let v = 0; v < n; v++) avail.push(v + offset);
  for (let i = 0; i < n; i++) arr[i] = avail.splice(cnt[i], 1)[0];
}

function getCornerPerm(c) { return permCoord(c.cp, 8); }
function setCornerPerm(c, p) { setPerm(c.cp, 8, p, 0); }
function getUDEdgePerm(c) { return permCoord(c.ep.subarray(0, 8), 8); }
function setUDEdgePerm(c, p) { const a = new Int8Array(8); setPerm(a, 8, p, 0); c.ep.set(a, 0); }
function getSlicePerm(c) {
  const a = [c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8];
  return permCoord(a, 4);
}
function setSlicePerm(c, p) { const a = new Int8Array(4); setPerm(a, 4, p, 8); c.ep.set(a, 8); }

// ------------------------------------------------------------- move tables
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U U2 U' D D2 D' R2 F2 L2 B2
const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

function genMoveTable(size, setFn, getFn, moves) {
  const table = new Int32Array(size * moves.length);
  for (let v = 0; v < size; v++) {
    const c = identity();
    setFn(c, v);
    for (let mi = 0; mi < moves.length; mi++) {
      table[v * moves.length + mi] = getFn(multiply(c, MOVE18[moves[mi]]));
    }
  }
  return table;
}

let twistMove, flipMove, sliceMove, cornerMove2, udEdgeMove2, slicePermMove2;
let prunSliceTwist, prunSliceFlip, prunTwistFlip, prunCornerSlice, prunUDEdgeSlice;

function bfsPhase1(size, coordSize, moveA, moveB) {
  // Combined index = slice * coordSize + coord; moveA is sliceMove, moveB the coord's move table.
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  dist[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const idx = queue[head++];
    const d = dist[idx] + 1;
    const slice = (idx / coordSize) | 0;
    const coord = idx - slice * coordSize;
    const sBase = slice * 18, cBase = coord * 18;
    for (let m = 0; m < 18; m++) {
      const nIdx = moveA[sBase + m] * coordSize + moveB[cBase + m];
      if (dist[nIdx] === 255) { dist[nIdx] = d; queue[tail++] = nIdx; }
    }
  }
  return dist;
}

function bfsPhase2(permMove) {
  // Combined index = perm * 24 + slicePerm, over the 10 phase-2 moves.
  const size = 40320 * 24;
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  dist[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const idx = queue[head++];
    const d = dist[idx] + 1;
    const perm = (idx / 24) | 0;
    const sp = idx - perm * 24;
    const pBase = perm * 10, sBase = sp * 10;
    for (let mi = 0; mi < 10; mi++) {
      const nIdx = permMove[pBase + mi] * 24 + slicePermMove2[sBase + mi];
      if (dist[nIdx] === 255) { dist[nIdx] = d; queue[tail++] = nIdx; }
    }
  }
  return dist;
}

// Phase-2 meet-in-the-middle ball: exact distances from the solved state for every
// phase-2 state within BALL_DEPTH moves, in an open-addressing hash table.
const BALL_DEPTH = 7;
const BALL_SIZE = 1 << 21;
const BALL_MASK = BALL_SIZE - 1;
let ballKeys, ballDist;

function ballHash(key) {
  return Math.imul((key % 2147483647) | 0, 2654435761) & BALL_MASK;
}
function ballLookup(key) {
  let i = ballHash(key);
  while (ballDist[i] !== 255) {
    if (ballKeys[i] === key) return ballDist[i];
    i = (i + 1) & BALL_MASK;
  }
  return -1;
}
function buildBall() {
  ballKeys = new Float64Array(BALL_SIZE);
  ballDist = new Uint8Array(BALL_SIZE).fill(255);
  const insert = (key, d) => {
    let i = ballHash(key);
    while (ballDist[i] !== 255) {
      if (ballKeys[i] === key) return false;
      i = (i + 1) & BALL_MASK;
    }
    ballKeys[i] = key;
    ballDist[i] = d;
    return true;
  };
  insert(0, 0);
  let frontier = new Float64Array([0]);
  for (let d = 1; d <= BALL_DEPTH; d++) {
    const next = [];
    for (let fi = 0; fi < frontier.length; fi++) {
      const key = frontier[fi];
      const sp = key % 24;
      const tmp = (key / 24) | 0;
      const ue = tmp % 40320;
      const cp = (tmp / 40320) | 0;
      for (let mi = 0; mi < 10; mi++) {
        const nk = (cornerMove2[cp * 10 + mi] * 40320 + udEdgeMove2[ue * 10 + mi]) * 24 + slicePermMove2[sp * 10 + mi];
        if (insert(nk, d)) next.push(nk);
      }
    }
    frontier = Float64Array.from(next);
  }
}
function ballDistOf(corner, udEdge, slicePerm) {
  return ballLookup((corner * 40320 + udEdge) * 24 + slicePerm);
}

function initTables() {
  twistMove = genMoveTable(2187, setTwist, getTwist, ALL_MOVES);
  flipMove = genMoveTable(2048, setFlip, getFlip, ALL_MOVES);
  sliceMove = genMoveTable(495, setSlice, getSlice, ALL_MOVES);
  cornerMove2 = genMoveTable(40320, setCornerPerm, getCornerPerm, PHASE2_MOVES);
  udEdgeMove2 = genMoveTable(40320, setUDEdgePerm, getUDEdgePerm, PHASE2_MOVES);
  slicePermMove2 = genMoveTable(24, setSlicePerm, getSlicePerm, PHASE2_MOVES);
  prunSliceTwist = bfsPhase1(495 * 2187, 2187, sliceMove, twistMove);
  prunSliceFlip = bfsPhase1(495 * 2048, 2048, sliceMove, flipMove);
  prunTwistFlip = bfsPhase1(2187 * 2048, 2048, twistMove, flipMove);
  prunCornerSlice = bfsPhase2(cornerMove2);
  prunUDEdgeSlice = bfsPhase2(udEdgeMove2);
  buildBall();
}

function h1(twist, flip, slice) {
  const a = prunSliceTwist[slice * 2187 + twist];
  const b = prunSliceFlip[slice * 2048 + flip];
  const c = prunTwistFlip[twist * 2048 + flip];
  return Math.max(a, b, c);
}
function h2(corner, udEdge, slicePerm) {
  const a = prunCornerSlice[corner * 24 + slicePerm];
  const b = prunUDEdgeSlice[udEdge * 24 + slicePerm];
  return a > b ? a : b;
}

// ------------------------------------------------------------------- search
let nodes = 0;
let nodeBudget = Infinity;
let budgetHit = false;
const p1Moves = new Int8Array(32);
const p2Moves = new Int8Array(32);
let p2Len = 0;

// Phase-2 bounded DFS first solution with the given bound; returns true when solved.
function phase2First(corner, udEdge, slicePerm, depth, bound, prevFace) {
  nodes++;
  if (nodes > nodeBudget) { budgetHit = true; return false; }
  if (corner === 0 && udEdge === 0 && slicePerm === 0) { p2Len = depth; return true; }
  if (depth === bound) return false;
  if (depth + h2(corner, udEdge, slicePerm) > bound) return false;
  for (let mi = 0; mi < 10; mi++) {
    const m = PHASE2_MOVES[mi];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && face % 3 === prevFace % 3 && face < prevFace) continue;
    p2Moves[depth] = m;
    if (phase2First(cornerMove2[corner * 10 + mi], udEdgeMove2[udEdge * 10 + mi], slicePermMove2[slicePerm * 10 + mi], depth + 1, bound, face)) return true;
    if (budgetHit) return false;
  }
  return false;
}

// Phase-2 search with the meet-in-the-middle ball: DFS from the state, and whenever a
// state inside the ball is reached with its exact distance fitting the bound, finish
// with the plain bounded DFS. Much cheaper than plain DFS at small bounds.
function phase2Solve(corner, udEdge, slicePerm, depth, bound, prevFace) {
  nodes++;
  if (nodes > nodeBudget) { budgetHit = true; return false; }
  if (corner === 0 && udEdge === 0 && slicePerm === 0) { p2Len = depth; return true; }
  const bd = ballDistOf(corner, udEdge, slicePerm);
  if (bd >= 0) {
    if (depth + bd > bound) return false;
    return phase2First(corner, udEdge, slicePerm, depth, depth + bd, prevFace);
  }
  if (depth === bound) return false;
  if (depth + h2(corner, udEdge, slicePerm) > bound) return false;
  for (let mi = 0; mi < 10; mi++) {
    const m = PHASE2_MOVES[mi];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && face % 3 === prevFace % 3 && face < prevFace) continue;
    p2Moves[depth] = m;
    if (phase2Solve(cornerMove2[corner * 10 + mi], udEdgeMove2[udEdge * 10 + mi], slicePermMove2[slicePerm * 10 + mi], depth + 1, bound, face)) return true;
    if (budgetHit) return false;
  }
  return false;
}

// Phase-1 enumeration: calls onGoal(depth) for every G1 state reached at exactly `bound` moves.
function phase1Enum(twist, flip, slice, depth, bound, prevFace, onGoal) {
  if (budgetHit) return;
  nodes++;
  if (nodes > nodeBudget) { budgetHit = true; return; }
  if (twist === 0 && flip === 0 && slice === 0) {
    if (depth === bound) onGoal(depth);
    return;
  }
  if (depth === bound) return;
  if (depth + h1(twist, flip, slice) > bound) return;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && face % 3 === prevFace % 3 && face < prevFace) continue;
    p1Moves[depth] = m;
    phase1Enum(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], depth + 1, bound, face, onGoal);
    if (budgetHit) return;
  }
}

// Merge adjacent same-face moves (also at the phase boundary) until stable.
function mergeMoves(moves) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0, power = m % 3;
    if (out.length > 0) {
      const last = out[out.length - 1];
      if (((last / 3) | 0) === face) {
        const total = (last % 3) + 1 + power + 1;
        out.pop();
        if (total % 4 !== 0) out.push(face * 3 + (total % 4) - 1);
        continue;
      }
    }
    out.push(m);
  }
  return out;
}

// Search with a total-length cap: iterate the phase-1 depth upward; at each depth collect
// every G1 endpoint, order them by depth + phase-2 heuristic (most promising first), and
// try phase 2 with bound (bestLen - depth - 1) and a per-attempt node cap, so one bad
// endpoint cannot eat the whole budget. Returns the best solution found with length
// < capTotal, or null when the budget runs out first.
function solveBudgeted(cubie, budget, capTotal, attemptCap) {
  nodes = 0;
  nodeBudget = budget;
  budgetHit = false;
  let best = null;
  let bestLen = capTotal;
  const t0 = getTwist(cubie), f0 = getFlip(cubie), s0 = getSlice(cubie);
  const lb1 = h1(t0, f0, s0);
  for (let d1 = lb1; d1 < bestLen && !budgetHit; d1++) {
    const endpoints = [];
    // Cap enumeration per depth so one depth cannot eat the whole budget; the endpoints
    // collected so far are still attempted (ordered by estimate) before moving deeper.
    const savedBudget = nodeBudget;
    nodeBudget = Math.min(savedBudget, nodes + ENUM_CAP);
    phase1Enum(t0, f0, s0, 0, d1, -1, (depth) => {
      const mid = applyMoves(cubie, p1Moves, depth);
      const c2 = getCornerPerm(mid), u2 = getUDEdgePerm(mid), s2 = getSlicePerm(mid);
      const bd = ballDistOf(c2, u2, s2);
      endpoints.push({
        moves: Array.from(p1Moves.subarray(0, depth)),
        c2, u2, s2,
        est: depth + (bd >= 0 ? bd : h2(c2, u2, s2)),
      });
    });
    nodeBudget = savedBudget;
    if (budgetHit && nodes <= savedBudget) budgetHit = false; // enumeration cap, not the global budget
    endpoints.sort((a, b) => a.est - b.est);
    for (const ep of endpoints) {
      if (budgetHit || ep.est >= bestLen) break;
      const prevFace = ep.moves.length > 0 ? (ep.moves[ep.moves.length - 1] / 3) | 0 : -1;
      const savedBudget = nodeBudget;
      nodeBudget = Math.min(savedBudget, nodes + attemptCap);
      const ok = phase2Solve(ep.c2, ep.u2, ep.s2, 0, bestLen - ep.moves.length - 1, prevFace);
      nodeBudget = savedBudget;
      if (budgetHit && nodes <= savedBudget) budgetHit = false; // attempt cap, not the global budget
      if (ok) {
        const cand = mergeMoves(ep.moves.concat(Array.from(p2Moves.subarray(0, p2Len))));
        if (cand.length < bestLen) { best = cand; bestLen = cand.length; }
      }
      if (bestLen <= 14) break;
    }
    if (bestLen <= 14) break;
  }
  nodeBudget = Infinity;
  budgetHit = false;
  return best;
}

function invertMoves(moves) {
  const out = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i], face = (m / 3) | 0, power = m % 3;
    out.push(face * 3 + (power === 1 ? 1 : 2 - power));
  }
  return out;
}

// Whole-cube rotations about the x and z axes, as cubie tables derived from the cube's
// geometry. Conjugating a cube by one (R^-1 * C * R) gives the same physical cube in a
// rotated frame — a valid cubie state whose two-phase subgroup is a different axis.
// Solving the conjugated cube and mapping each move's face through the inverse face
// permutation gives a solution of the original cube.
const ROT_X = { cp: [4, 5, 1, 0, 7, 6, 2, 3], co: [2, 1, 2, 1, 1, 2, 1, 2], ep: [8, 5, 9, 1, 11, 7, 10, 3, 4, 6, 2, 0], eo: [0, 1, 0, 1, 0, 1, 0, 1, 0, 0, 0, 0] };
const ROT_Z = { cp: [1, 5, 6, 2, 0, 4, 7, 3], co: [1, 2, 1, 2, 2, 1, 2, 1], ep: [2, 9, 6, 10, 0, 8, 4, 11, 1, 5, 7, 3], eo: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1] };
// Where each face goes under the rotation (U R F D L B order); moves map back through the inverse.
const FACE_ROT_X = [5, 1, 0, 2, 4, 3];
const FACE_ROT_Z = [1, 3, 2, 4, 0, 5];
const invFaceMap = (fm) => { const inv = []; fm.forEach((v, i) => { inv[v] = i; }); return inv; };
const asCubie = (t) => ({ cp: Int8Array.from(t.cp), co: Int8Array.from(t.co), ep: Int8Array.from(t.ep), eo: Int8Array.from(t.eo) });
const AXES = [
  { rot: asCubie(ROT_X), inv: invertCubie(asCubie(ROT_X)), back: invFaceMap(FACE_ROT_X) },
  { rot: asCubie(ROT_Z), inv: invertCubie(asCubie(ROT_Z)), back: invFaceMap(FACE_ROT_Z) },
];

// Node budgets (deterministic; calibrated so the whole set stays well inside the 60 s wall).
const BUDGET_MAIN = 7000000;
const BUDGET_INV = 4000000;
const BUDGET_AXIS = 4000000;
const BUDGET_FALLBACK = 12000000;
const ATTEMPT_CAP = 600000;
const ENUM_CAP = 1500000;

function solve(cubie) {
  if (isSolved(cubie)) return [];
  let best = solveBudgeted(cubie, BUDGET_MAIN, 23, ATTEMPT_CAP);
  if (best === null) best = solveBudgeted(cubie, BUDGET_FALLBACK, 30, BUDGET_FALLBACK);
  if (best !== null && best.length > 16) {
    const inv = invertCubie(cubie);
    let bestInv = solveBudgeted(inv, BUDGET_INV, 23, ATTEMPT_CAP);
    if (bestInv === null) bestInv = solveBudgeted(inv, BUDGET_FALLBACK, 30, BUDGET_FALLBACK);
    if (bestInv !== null) {
      const cand = invertMoves(bestInv);
      if (cand.length < best.length) best = cand;
    }
  }
  if (best !== null) {
    for (const axis of AXES) {
      if (best.length <= 16) break;
      const rc = multiply(multiply(axis.inv, cubie), axis.rot);
      const rs = solveBudgeted(rc, BUDGET_AXIS, 23, ATTEMPT_CAP);
      if (rs !== null) {
        const cand = mergeMoves(rs.map((m) => axis.back[(m / 3) | 0] * 3 + (m % 3)));
        if (cand.length < best.length) best = cand;
      }
    }
  }
  return best ?? [];
}

// ----------------------------------------------------------------------- IO
const FACES = 'URFDLB';
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  const cubie = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  const moves = cubie === null ? [] : solve(cubie);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
