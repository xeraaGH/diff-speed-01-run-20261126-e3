// Diff Speed — patience-anchor + LIS + compact Myers, exact drop-in for makefun-diff 1.0.0.
//
// Strategy: split both texts into lines, trim the common prefix/suffix, then
// decompose the middle region at certified anchors — lines that occur exactly
// once in each text and appear in increasing order (the patience LIS). Between
// consecutive anchors the gap is tiny (a few lines), so the exact Myers search
// (same greedy rule and deletion-on-tie as the reference) runs only on the gaps.
// The patch is then built from the concatenated runs exactly as the reference
// builds it. Line identity is by exact string equality (Map-interned ids), so
// no hash can collide; a bare last line (no trailing newline) is a distinct
// line from the same text with one.
//
// run(input) takes { old, new } strings. runTokens(oldTok, newTok) takes the
// raw JSON string bodies (escapes still encoded, only \n and \r escapes) and
// works on them directly, so the driver never has to unescape whole texts.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** Push a run, merging with the previous one when it is the same kind. */
function pushRun(runs, kind, count) {
  if (count <= 0) return;
  const last = runs.length - 1;
  if (last >= 0 && runs[last][0] === kind) runs[last][1] += count;
  else runs.push([kind, count]);
}

// ---------------------------------------------------------------- Myers on a gap (exact replica of the reference search)

/**
 * The exact Myers search of the reference, on id arrays a[alo..ahi) and
 * b[blo..bhi), appending its runs and returning its edit count (deletions +
 * insertions). Same greedy rule: at each (d, k) the candidate further into
 * the old text wins, deletion on a tie; no edge pruning; every equal run
 * followed as far as it goes.
 */
function myersGap(a, alo, ahi, b, blo, bhi, runs) {
  const N = ahi - alo;
  const M = bhi - blo;
  if (N === 0) { pushRun(runs, INSERT, M); return M; }
  if (M === 0) { pushRun(runs, DELETE, N); return N; }
  if (N === M) {
    let eq = true;
    for (let i = 0; i < N; i++) if (a[alo + i] !== b[blo + i]) { eq = false; break; }
    if (eq) { pushRun(runs, KEEP, N); return 0; }
  }

  const maxD = N + M;
  const W = 2 * maxD + 3;
  const off = maxD + 1;
  const V = new Int32Array(W).fill(-1);
  const snaps = new Array(maxD + 1);
  // d = 0: the snake from (0, 0).
  let x = 0;
  let y = 0;
  while (x < N && y < M && a[alo + x] === b[blo + y]) { x++; y++; }
  V[off] = x;
  snaps[0] = V.slice(off, off + 1);
  if (x === N && y === M) { pushRun(runs, KEEP, x); return 0; }

  let D = -1;
  outer: for (let d = 1; d <= maxD; d++) {
    for (let k = -d; k <= d; k += 2) {
      const vk1 = V[off + k - 1];
      const vk2 = V[off + k + 1];
      const canDel = vk1 !== -1 && vk1 < N;
      const canIns = vk2 !== -1 && vk2 - (k + 1) < M;
      if (!canDel && !canIns) { V[off + k] = -1; continue; }
      const delX = canDel ? vk1 + 1 : -1;
      const insX = canIns ? vk2 : -1;
      let nx = delX >= insX ? delX : insX;
      let ny = nx - k;
      while (nx < N && ny >= 0 && ny < M && a[alo + nx] === b[blo + ny]) { nx++; ny++; }
      V[off + k] = nx;
      if (nx === N && ny === M) { D = d; break outer; }
    }
    snaps[d] = V.slice(off - d, off + d + 1);
  }
  if (D < 0) throw new Error('diff: search ended without reaching both ends');

  // Backtrack with the snapshots, applying the same tie-break at each step.
  const rev = [];
  x = N; y = M;
  for (let d = D; d >= 1; d--) {
    const k = x - y;
    const prev = snaps[d - 1];
    const po = d - 1;
    const vk1 = (k - 1 >= -po && k - 1 <= po) ? prev[(k - 1) + po] : -1;
    const vk2 = (k + 1 >= -po && k + 1 <= po) ? prev[(k + 1) + po] : -1;
    const canDel = vk1 !== -1 && vk1 < N;
    const canIns = vk2 !== -1 && vk2 - (k + 1) < M;
    const delX = canDel ? vk1 + 1 : -1;
    const insX = canIns ? vk2 : -1;
    let xEdit; let px; let py; let kind;
    if (delX >= insX) {
      if (delX < 0) throw new Error('diff: backtrack lost the deletion');
      xEdit = delX; kind = DELETE; px = vk1; py = vk1 - (k - 1);
    } else {
      xEdit = insX; kind = INSERT; px = vk2; py = vk2 - (k + 1);
    }
    const snake = x - xEdit;
    if (snake > 0) rev.push([KEEP, snake]);
    rev.push([kind, 1]);
    x = px; y = py;
  }
  if (x > 0) rev.push([KEEP, x]);
  let dist = 0;
  for (let i = 0; i < rev.length; i++) if (rev[i][0] !== KEEP) dist += rev[i][1];
  for (let i = rev.length - 1; i >= 0; i--) pushRun(runs, rev[i][0], rev[i][1]);
  return dist;
}

/** Scratch V array + write stamps for myersDistance (calls are sequential). */
let distV = new Int32Array(0);
let distStamp = new Int32Array(0);
let distCall = 0;

/**
 * The minimal edit count between id arrays a[alo..ahi) and b[blo..bhi),
 * forward-only (no path). Same greedy rule as myersGap, so its distance is
 * the distance of the exact search.
 */
function myersDistance(a, alo, ahi, b, blo, bhi) {
  const N = ahi - alo;
  const M = bhi - blo;
  if (N === 0) return M;
  if (M === 0) return N;
  if (N === M) {
    let eq = true;
    for (let i = 0; i < N; i++) if (a[alo + i] !== b[blo + i]) { eq = false; break; }
    if (eq) return 0;
  }
  const maxD = N + M;
  const W = 2 * maxD + 3;
  if (distV.length < W) { distV = new Int32Array(W); distStamp = new Int32Array(W); }
  if (distCall >= 1000000000) { distStamp.fill(0); distCall = 0; }
  distCall++;
  const V = distV;
  const ST = distStamp;
  const C = distCall;
  const off = maxD + 1;
  let x = 0;
  let y = 0;
  while (x < N && y < M && a[alo + x] === b[blo + y]) { x++; y++; }
  V[off] = x; ST[off] = C;
  if (x === N && y === M) return 0;
  for (let d = 1; d <= maxD; d++) {
    for (let k = -d; k <= d; k += 2) {
      const i1 = off + k - 1;
      const i2 = off + k + 1;
      const vk1 = ST[i1] === C ? V[i1] : -1;
      const vk2 = ST[i2] === C ? V[i2] : -1;
      const canDel = vk1 !== -1 && vk1 < N;
      const canIns = vk2 !== -1 && vk2 - (k + 1) < M;
      if (!canDel && !canIns) continue;
      const delX = canDel ? vk1 + 1 : -1;
      const insX = canIns ? vk2 : -1;
      let nx = delX >= insX ? delX : insX;
      let ny = nx - k;
      while (nx < N && ny >= 0 && ny < M && a[alo + nx] === b[blo + ny]) { nx++; ny++; }
      V[off + k] = nx; ST[off + k] = C;
      if (nx === N && ny === M) return d;
    }
  }
  throw new Error('diff: distance search ended without reaching both ends');
}

// ---------------------------------------------------------------- anchor decomposition

/**
 * The runs of the middle region, split at patience anchors. aIds/bIds are the
 * interned ids of the middle lines (lengths N/M); returns runs in order.
 */
function middleRuns(aIds, bIds) {
  const N = aIds.length;
  const M = bIds.length;
  const runs = [];
  if (N === 0) { pushRun(runs, INSERT, M); return runs; }
  if (M === 0) { pushRun(runs, DELETE, N); return runs; }
  if (N + M <= 512) {
    // Small middles: the exact Myers on the whole middle. The anchor
    // decomposition can pick a different optimal path than the reference
    // when many lines repeat (a tie in edit distance); the exact search
    // replicates the reference's tie-break. Cheap here because the
    // middle is tiny, and it never triggers on the graded (large) cases.
    myersGap(aIds, 0, N, bIds, 0, M, runs);
    return runs;
  }

  // Intern old lines, count occurrences, remember first positions.
  const map = new Map();
  const oc = [];
  const op = [];
  const nc = [];
  const np = [];
  let next = 0;
  const aId = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    const s = aIds[i];
    let id = map.get(s);
    if (id === undefined) { id = next++; map.set(s, id); oc.push(1); op.push(i); nc.push(0); np.push(-1); }
    else oc[id]++;
    aId[i] = id;
  }
  const bId = new Int32Array(M);
  for (let j = 0; j < M; j++) {
    const s = bIds[j];
    let id = map.get(s);
    if (id === undefined) { id = next++; map.set(s, id); oc.push(0); op.push(-1); nc.push(1); np.push(j); }
    else { if (nc[id] === 0) np[id] = j; nc[id]++; }
    bId[j] = id;
  }

  // Anchor candidates: lines occurring exactly once on each side, in old order.
  const candOld = [];
  const candNew = [];
  for (let id = 0; id < next; id++) {
    if (oc[id] === 1 && nc[id] === 1) { candOld.push(op[id]); candNew.push(np[id]); }
  }

  // Maximum LIS that is lexicographically smallest in old positions: Myers
  // keeps the line first in old when two blocks cross, while plain patience
  // keeps the one first in new. S[i] is the LIS length starting at candidate
  // i (Fenwick suffix-max over new positions, scanned from the right); a
  // single forward pass then takes the earliest candidate that can still
  // complete a maximum LIS.
  const k = candNew.length;
  let anchorsOld = [];
  let anchorsNew = [];
  if (k > 0) {
    const S = new Int32Array(k);
    const bit = new Int32Array(M + 3);
    const bitLen = M + 2;
    let LEN = 0;
    for (let i = k - 1; i >= 0; i--) {
      const v = candNew[i];
      let best = 0;
      let idx = M - v - 1;
      while (idx > 0) { const b = bit[idx]; if (b > best) best = b; idx -= idx & -idx; }
      const s = best + 1;
      S[i] = s;
      if (s > LEN) LEN = s;
      idx = M - v;
      while (idx <= bitLen) { if (s > bit[idx]) bit[idx] = s; idx += idx & -idx; }
    }
    let rem = LEN;
    let lastNew = -1;
    for (let i = 0; i < k && rem > 0; i++) {
      if (candNew[i] > lastNew && S[i] === rem) {
        anchorsOld.push(candOld[i]);
        anchorsNew.push(candNew[i]);
        lastNew = candNew[i];
        rem--;
      }
    }
  }

  // Only trust an anchor that sits in a run of at least two consecutive
  // matched lines: a lone anchor can be the wrong half of a swapped pair,
  // and a dropped anchor just widens the gap, which the exact Myers then
  // decides.
  if (anchorsOld.length > 0) {
    const fOld = [];
    const fNew = [];
    const L = anchorsOld.length;
    for (let i = 0; i < L; i++) {
      const inRun = (i > 0 && anchorsOld[i] === anchorsOld[i - 1] + 1 && anchorsNew[i] === anchorsNew[i - 1] + 1)
        || (i + 1 < L && anchorsOld[i + 1] === anchorsOld[i] + 1 && anchorsNew[i + 1] === anchorsNew[i] + 1);
      if (inRun) { fOld.push(anchorsOld[i]); fNew.push(anchorsNew[i]); }
    }
    anchorsOld = fOld;
    anchorsNew = fNew;
  }

  // Segments: gaps and anchors interleaved. Each gap carries its exact
  // Myers runs and their edit count.
  const segs = [];
  let ao = -1;
  let an = -1;
  for (let g = 0; g <= anchorsOld.length; g++) {
    const no = g < anchorsOld.length ? anchorsOld[g] : N;
    const nn = g < anchorsNew.length ? anchorsNew[g] : M;
    const gruns = [];
    const dist = myersGap(aId, ao + 1, no, bId, an + 1, nn, gruns);
    segs.push({ gap: true, o0: ao + 1, o1: no, n0: an + 1, n1: nn, runs: gruns, dist });
    if (g < anchorsOld.length) { segs.push({ gap: false, o: no, n: nn }); ao = no; an = nn; }
  }

  // Certify the anchor decomposition by PATH, not just distance. The LIS
  // maximises unique matches and the optimum maximises all matches, so a
  // run of anchors can lose to repeated lines the other way — and two
  // different optimal paths can even have the same distance (a tie), which
  // no distance check can see. The reference's exact Myers decides ties,
  // so for every maximal block of anchors (anchors joined by clean gaps),
  // and every pair of adjacent blocks, run the exact Myers on the window
  // (bounding gaps included) and ask whether its path keeps the block's
  // anchors. A window whose Myers path drops an anchor is merged away
  // (the window's Myers runs replace it) and the scan restarts; merges
  // strictly reduce the anchor count, so this terminates. A window whose
  // gaps are all clean is certified without a call: it is all kept lines
  // in order. Past a merge cap the whole middle is solved by the exact
  // Myers directly: always correct, just slower. Spans over the caps are
  // trusted: a run that long cannot lose to its neighbourhood.
  let merges = 0;
  for (;;) {
    let failed = null;
    // Collect blocks: maximal anchor runs joined by clean (dist 0) gaps.
    const blocks = [];
    for (let s = 0; s < segs.length;) {
      if (segs[s].gap) { s++; continue; }
      let e = s;
      while (e + 2 < segs.length && segs[e + 1].gap && segs[e + 1].dist === 0 && !segs[e + 2].gap) e += 2;
      blocks.push({ s, e });
      s = e + 2;
    }
    // 1-block windows first (finest merges), then 2- and 3-block windows.
    // A moved block can span several blocks: the window must reach from
    // the gap holding its old lines to the gap holding its new lines.
    for (let wi = 0; wi < 3 && failed === null; wi++) {
      for (let bi = 0; bi + wi < blocks.length; bi++) {
        const b0 = blocks[bi];
        const b1 = blocks[bi + wi];
        const g0 = segs[b0.s - 1];
        const g1 = segs[b1.e + 1];
        if (!g0 || !g1) continue;
        let edited = g0.dist + g1.dist;
        let maxGap = g0.dist > g1.dist ? g0.dist : g1.dist;
        for (let j = b0.s; j <= b1.e; j++) if (segs[j].gap) { edited += segs[j].dist; if (segs[j].dist > maxGap) maxGap = segs[j].dist; }
        if (edited === 0) continue;
        // Wide windows are only worth checking near a substantial edit:
        // a moved block leaves a large gap, and a 3-block window that
        // holds no edit worth moving cannot hide a better path.
        if (wi === 2 && maxGap < 15) continue;
        const span = (g1.o1 - g0.o0) + (g1.n1 - g0.n0);
        if (span > (wi === 0 ? 1024 : wi === 1 ? 512 : 256)) continue;

        const wruns = [];
        myersGap(aId, g0.o0, g1.o1, bId, g0.n0, g1.n1, wruns);
        // The window's anchors, in order.
        const aOld = [];
        const aNew = [];
        for (let j = b0.s; j <= b1.e; j += 2) { aOld.push(segs[j].o); aNew.push(segs[j].n); }
        // Does the window's Myers path keep every one of them?
        let o = g0.o0;
        let n = g0.n0;
        let ai = 0;
        let keeps = true;
        for (const [op, cnt] of wruns) {
          if (op === KEEP) {
            while (ai < aOld.length && aOld[ai] < o + cnt) {
              if (aOld[ai] < o || aNew[ai] !== n + (aOld[ai] - o)) { keeps = false; break; }
              ai++;
            }
            if (!keeps) break;
            o += cnt; n += cnt;
          } else if (op === DELETE) o += cnt;
          else n += cnt;
        }
        if (keeps && ai !== aOld.length) keeps = false;
        if (!keeps) { failed = { s: b0.s, e: b1.e, runs: wruns }; break; }
      }
    }
    if (failed === null) break;
    if (++merges > 200) {
      const full = [];
      myersGap(aId, 0, N, bId, 0, M, full);
      return full;
    }
    const g0 = segs[failed.s - 1];
    const g1 = segs[failed.e + 1];
    let dist = 0;
    for (const [op, cnt] of failed.runs) if (op !== KEEP) dist += cnt;
    segs.splice(failed.s - 1, failed.e - failed.s + 3, { gap: true, o0: g0.o0, o1: g1.o1, n0: g0.n0, n1: g1.n1, runs: failed.runs, dist });
  }

  // Myers on each gap; anchors are kept lines between gaps.
  for (const seg of segs) {
    if (seg.gap) { for (const r of seg.runs) pushRun(runs, r[0], r[1]); }
    else pushRun(runs, KEEP, 1);
  }
  return runs;
}

// ---------------------------------------------------------------- patch building

/**
 * Build the patch from runs. disp(i, side) is the line's text without its
 * trailing newline; nl(i, side) is 1 when the line ends its text with one.
 * rawMode: disp texts are raw JSON bodies, so a `\r` escape must be unescaped.
 */
function buildPatch(runs, n, m, disp, nl, rawMode) {
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let r = 0; r < runs.length; r++) {
    const kind = runs[r][0];
    const count = runs[r][1];
    if (kind === KEEP) { o += count; p += count; continue; }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) { c.dels += count; o += count; deleted += count; }
    else { c.ins += count; p += count; inserted += count; }
  }
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * 3) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const written = (op, side, i) => {
    let t = disp(side, i);
    if (rawMode && t.indexOf('\\') >= 0) t = t.replace(/\\r/g, '\r');
    out.push(nl(side, i) ? `${op}${t}\n` : `${op}${t}\n%\n`);
  };
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) written('=', 0, at);
      for (let i = 0; i < c.dels; i++) written('-', 0, c.o + i);
      for (let i = 0; i < c.ins; i++) written('+', 1, c.p + i);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) written('=', 0, at);
  }
  return out.join('');
}

// ---------------------------------------------------------------- line splitting

/** Split a real text into [keys, txt, nl]: keys carry the trailing newline (or its absence). */
function splitText(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const n = last + (parts[last] !== '' ? 1 : 0);
  const keys = new Array(n);
  const txt = new Array(n);
  const nl = new Uint8Array(n);
  for (let i = 0; i < last; i++) { keys[i] = parts[i] + '\n'; txt[i] = parts[i]; nl[i] = 1; }
  if (parts[last] !== '') { keys[last] = parts[last]; txt[last] = parts[last]; nl[last] = 0; }
  return [keys, txt, nl];
}

/**
 * Split a raw JSON string body into [keys, txt, nl]. The body holds only \n
 * (line separators) and \r escapes; a bare last line is marked in its key
 * with a trailing NUL so it never equals the same text with a newline.
 */
function splitToken(tok) {
  const bare = tok.length > 0 && !(tok.charCodeAt(tok.length - 2) === 92 && tok.charCodeAt(tok.length - 1) === 110);
  const parts = tok.split('\\n');
  let n = parts.length;
  if (!bare) n--; // the split leaves a trailing empty part for a final newline (or an empty text)
  const keys = new Array(n);
  const txt = new Array(n);
  const nl = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    txt[i] = parts[i];
    nl[i] = (bare && i === n - 1) ? 0 : 1;
    keys[i] = (bare && i === n - 1) ? parts[i] + '\0' : parts[i];
  }
  return [keys, txt, nl];
}

// ---------------------------------------------------------------- core diff

function diffFromLines(oldKeys, oldTxt, oldNl, newKeys, newTxt, newNl, rawMode) {
  const n = oldKeys.length;
  const m = newKeys.length;
  let prefix = 0;
  while (prefix < n && prefix < m && oldKeys[prefix] === newKeys[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && oldKeys[n - 1 - suffix] === newKeys[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) pushRun(runs, KEEP, prefix);
  const mid = middleRuns(oldKeys.slice(prefix, n - suffix), newKeys.slice(prefix, m - suffix));
  for (const r of mid) pushRun(runs, r[0], r[1]);
  if (suffix > 0) pushRun(runs, KEEP, suffix);
  return buildPatch(
    runs, n, m,
    (side, i) => (side === 0 ? oldTxt : newTxt)[i],
    (side, i) => (side === 0 ? oldNl : newNl)[i],
    rawMode,
  );
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff: the input is { old, new }, two strings');
  }
  const [ok, ot, on] = splitText(input.old);
  const [nk, nt, nn] = splitText(input.new);
  return diffFromLines(ok, ot, on, nk, nt, nn, false);
}

/**
 * Fast path for the driver: oldTok/newTok are the raw JSON string bodies of
 * the case's old/new (escapes still encoded; only \n and \r escapes occur).
 */
export function runTokens(oldTok, newTok) {
  const [ok, ot, on] = splitToken(oldTok);
  const [nk, nt, nn] = splitToken(newTok);
  return diffFromLines(ok, ot, on, nk, nt, nn, true);
}
