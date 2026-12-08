// token-radar v2 — the radar-3 (calibrated) entrypoint.
//
// This program turns the sealed snapshot into the ranked board the judge
// reads. It runs on Node 22 with the standard library only: no network,
// no third-party packages, nothing beyond the snapshot on disk.
//
// Flow: read the snapshot, fit the calibration to its own live tokens,
// score every clean pre-token protocol, check the board against the gate,
// then write board.json, data.js, the dashboard, the screenshots and the
// dossier into the output directory. The dashboard is a static page; it
// reads data.js and needs no server.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|dir>

import * as fs from 'node:fs';
import * as path from 'node:path';
import { buildRadar, boardIssue, parseSnapshot, dataScript } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

/** Where this file lives, so dashboard/ and screenshots/ are found next to it. */
const here = decodeURIComponent(new URL('.', import.meta.url).pathname);

/** Caps the dossier enforces (reference/gate.json): text is capped, the rest refuse. */
const TEXT_CAP = 65_536;
const SHOT_CAP = { max: 4, max_bytes: 524_288 };
const SHOT_MIN = 3;
/** A screenshot name: letters, digits and . _ -, 1 to 128 characters. */
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** Read `--name value` or `--name=value` from the arguments, else the fallback. */
function flag(name: string, fallback: string): string {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === `--${name}` && i + 1 < argv.length) return argv[i + 1]!;
    if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  }
  return fallback;
}

/** Complain on stderr and stop with the given code. */
function fail(message: string, code: number): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(code);
}

/** Copy a directory's regular files into `to`, skipping dotfiles; returns the names copied. */
function copyDir(from: string, to: string): string[] {
  if (!fs.existsSync(from)) return [];
  fs.mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const name of fs.readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = path.join(from, name);
    if (!fs.statSync(src).isFile()) continue;
    fs.copyFileSync(src, path.join(to, name));
    names.push(name);
  }
  return names;
}

/** The whole run: read, score, gate, write, report. */
function main(): void {
  const inputArg = flag('input', '/input');
  const inputFile = inputArg.endsWith('.json') ? inputArg : path.join(inputArg, 'snapshot.json');
  if (!fs.existsSync(inputFile)) {
    fail(`no snapshot found at ${inputFile}; pass --input <snapshot.json|directory> or mount the sealed /input`, 2);
  }
  const out = flag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

  const snapshot = parseSnapshot(fs.readFileSync(inputFile, 'utf8'));
  const { board, radar } = buildRadar(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) fail(`the board the model wrote fails the gate: ${issue}`, 1);

  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  fs.writeFileSync(path.join(out, 'data.js'), dataScript(radar));

  const dashFiles = copyDir(path.join(here, 'dashboard'), path.join(out, 'dashboard'));
  const shots = copyDir(path.join(here, 'screenshots'), path.join(out, 'screenshots'));
  if (shots.length < SHOT_MIN) {
    fail(`screenshots/ holds only ${shots.length} image${shots.length === 1 ? '' : 's'} — hand in 3: the board, a detail view and a filtered view`, 1);
  }
  for (const name of shots) {
    if (!SHOT_NAME.test(name)) {
      fail(`screenshots/${name} is not a valid image name — use letters, digits and . _ -, 1 to 128 characters`, 1);
    }
  }

  const dossierOptions = {
    text_max_bytes: TEXT_CAP,
    screenshots: SHOT_CAP,
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  };
  fs.writeFileSync(path.join(out, 'dossier.json'), buildDossier(out, dossierOptions));

  const c = radar.calibration;
  process.stdout.write(
    `token radar: scored ${board.length} rows from ${snapshot.protocols.length} protocols (${snapshot.watchlist.length} on the watchlist, ${radar.early_size} early, ${radar.live_size} live set aside)\n` +
      `token radar: calibration on ${c.n_live} live tokens — base multiple ${c.median_multiple}, Spearman ${c.spearman_before} → ${c.spearman_after}, median error ${c.median_abs_error_before} → ${c.median_abs_error_after}, stability over ${radar.stability_iterations} re-ranks\n` +
      `token radar: wrote ${path.join(out, 'board.json')}, ${path.join(out, 'data.js')}, ${path.join(out, 'dashboard')} (${dashFiles.length} files), ${path.join(out, 'screenshots')} (${shots.length} images) and ${path.join(out, 'dossier.json')}\n`,
  );
}

main();
