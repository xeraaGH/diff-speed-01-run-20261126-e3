// Diff Speed entry: the program the harness runs (node /bot/main.ts, node22).
// It reads every case from /input/cases.json, answers each one alone with
// run() from solve.js (runTokens() on the raw JSON bodies, which skips the
// whole-file JSON.parse), and writes /output/answers.json. Outside a
// container MAKEFUN_INPUT_DIR and MAKEFUN_OUTPUT_DIR stand in for /input
// and /output.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';

// V8's incremental marking off, set before solve.js is imported so all of its
// work runs under it (the rules: the house baseline runs with
// --no-incremental-marking, and an entry may tune V8's flags too).
setFlagsFromString('--no-incremental-marking');

/** solve.js, imported by its URL (a .js module carries no types) and typed by its contract. */
const { run, runTokens } = (await import(new URL('./solve.js', import.meta.url).href)) as {
  run: (input: unknown) => unknown;
  runTokens: (oldTok: string, newTok: string) => unknown;
};

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

/** The closing quote of a JSON string starting at `from` (skipping escaped quotes). */
function findStringEnd(s: string, from: number): number {
  let i = s.indexOf('"', from);
  while (i >= 0) {
    let backslashes = 0;
    let j = i - 1;
    while (j >= from && s.charCodeAt(j) === 92) { backslashes++; j--; }
    if (backslashes % 2 === 0) return i;
    i = s.indexOf('"', i + 1);
  }
  return -1;
}

/**
 * Answer every case by scanning the raw cases.json bytes: the old/new string
 * bodies are sliced out directly and handed to runTokens, which works on the
 * encoded lines. Only \n and \r escapes may occur in a body; anything else
 * (a quote, backslash, \u, \t, ...) falls back to the plain JSON.parse path.
 * Returns null when the shape is not the expected one.
 */
function fastAnswers(raw: string): unknown[] | null {
  const answers: unknown[] = [];
  const badEscape = /\\[^nr]/;
  let pos = 0;
  for (;;) {
    const oi = raw.indexOf('"old":"', pos);
    if (oi < 0) break;
    const os = oi + 7;
    const oe = findStringEnd(raw, os);
    if (oe < 0) return null;
    const ni = raw.indexOf('"new":"', oe);
    if (ni < 0) return null;
    const ns = ni + 7;
    const ne = findStringEnd(raw, ns);
    if (ne < 0) return null;
    const oldTok = raw.slice(os, oe);
    const newTok = raw.slice(ns, ne);
    if (badEscape.test(oldTok) || badEscape.test(newTok)) return null;
    answers.push(runTokens(oldTok, newTok));
    pos = ne;
  }
  return answers.length > 0 ? answers : null;
}

const raw = readFileSync(join(INPUT_DIR, 'cases.json'), 'utf8');
let answers = fastAnswers(raw);
if (answers === null) {
  const cases = JSON.parse(raw) as { id: string; input: unknown }[];
  answers = [];
  for (const c of cases) answers.push(run(c.input));
}
writeFileSync(join(OUTPUT_DIR, 'answers.json'), JSON.stringify(answers));
