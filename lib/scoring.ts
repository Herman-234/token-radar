// Token Radar's scoring pipeline: the arithmetic that turns one protocol's
// snapshot figures into its implied value, written as small pure stages.
//
// Each stage is one named function with one job, and every stage takes its
// inputs as arguments instead of reading a shared global, so the pipeline
// can be read top to bottom and each step can be checked on its own:
//
//   age       — whole days since first listing (unknown age: 365 days)
//   growth    — seven-day change, clamped to [-60, +120]
//   maturity  — 0.6 + min(age, 1095) / 1095 x 0.4
//   chains    — 2% per chain, capped at 15 chains
//   category  — the calibration's fitted tilt, or the radar-2 rule
//   implied   — max(1, round(tvl x base x growth x maturity x chains x category))
//
// The arithmetic is the radar-3 (calibrated) model, unchanged: the same
// multiplications in the same order, the same clamps, the same rounding.
// Only the shape of the code moved — the numbers it produces did not.
//
// This module also holds the two statistics the calibration leans on
// (a median and a Spearman rank correlation) and the seeded PRNG the
// bootstrap re-ranks with, for the same reason: one job per function,
// inputs as arguments, no hidden state.

import type { ModelConstants, SnapshotProtocol } from './model.ts';

/** One protocol's score, broken into the stages that produced it. */
export interface ScoreBreakdown {
  implied: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  chainMult: number;
  categoryMult: number;
  age: number | null;
}

/** A finite number, else `fallback`. */
export function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Whole days in one day, in milliseconds. */
const DAY_MS = 86_400_000;

/**
 * Whole days from `listedAt` to `asOf`, clamped at zero; null when the
 * listing date is absent or either date does not parse.
 */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const start = Date.parse(`${asOf}T00:00:00Z`);
  const listed = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(listed)) return null;
  return Math.max(0, Math.floor((start - listed) / DAY_MS));
}

/**
 * The seven-day change, clamped into the model's growth window. A missing
 * change counts as no movement at all.
 */
export function clampedGrowth(change7d: number | null, model: ModelConstants): number {
  const raw = finiteOr(change7d, 0);
  return Math.min(model.growth_cap, Math.max(model.growth_floor, raw));
}

/** The growth multiplier: 1 plus the clamped change, weighted by the model. */
export function growthMultiplierFor(growthPct: number, model: ModelConstants): number {
  return 1 + (growthPct / 100) * model.growth_weight;
}

/**
 * The maturity multiplier: the longer a protocol has run with no token, the
 * closer a launch. An unknown age counts as one year of waiting.
 */
export function maturityMultiplierFor(age: number | null, model: ModelConstants): number {
  const waited = age ?? model.unknown_age_days;
  const capped = Math.min(Math.max(waited, 0), model.maturity_days);
  return model.maturity_floor + (capped / model.maturity_days) * model.maturity_range;
}

/** The chain-breadth multiplier: a fixed step per chain, capped. */
export function chainMultiplierFor(chainCount: number, model: ModelConstants): number {
  return 1 + model.chain_step * Math.min(chainCount, model.chain_cap);
}

/**
 * The category multiplier. When the calibration supplies fitted tilts, the
 * protocol's own category tilt applies and an unfitted category is neutral.
 * Without a calibration, the radar-2 rule applies: categories where a token
 * is the norm score the high tilt, everything else scores 1.00.
 */
export function categoryMultiplierFor(
  category: string | null,
  tilts: Map<string, number> | undefined,
  highCategories: ReadonlySet<string>,
  highTilt: number,
): number {
  if (tilts !== undefined) {
    const fitted = tilts.get(category ?? '');
    return fitted === undefined ? 1 : fitted;
  }
  return category !== null && highCategories.has(category) ? highTilt : 1;
}

/**
 * One protocol's score: every stage in order, combined in the model's own
 * order, so the number this returns is the number the old single-function
 * version returned. The base is TVL times the model's base multiple; the
 * implied value is at least 1 and rounded to whole dollars.
 */
export function scoreProtocol(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  tilts: Map<string, number> | undefined,
  highCategories: ReadonlySet<string>,
  highTilt: number,
): ScoreBreakdown {
  const age = ageDays(asOf, protocol.listed_at);
  const growthPct = clampedGrowth(protocol.change_7d, model);
  const growthMult = growthMultiplierFor(growthPct, model);
  const maturityMult = maturityMultiplierFor(age, model);
  const chainMult = chainMultiplierFor(protocol.chains.length, model);
  const categoryMult = categoryMultiplierFor(protocol.category, tilts, highCategories, highTilt);
  const base = protocol.tvl_usd * model.base_multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult * chainMult * categoryMult));
  return { implied, growthPct, growthMult, maturityMult, chainMult, categoryMult, age };
}

/**
 * The median of a list of numbers: the middle value once sorted, the upper
 * middle when the list has an even length.
 */
export function median(values: number[]): number {
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.floor(ordered.length / 2)]!;
}

/**
 * Spearman rank correlation between two lists: rank each list (ties share
 * the average of the ranks they span), then take the Pearson correlation of
 * the two rank lists. Zero when either list has no variance to rank.
 */
export function spearman(xs: number[], ys: number[]): number {
  const ranksOf = (values: number[]): number[] => {
    const order = values.map((value, index) => [value, index] as [number, number]);
    order.sort((a, b) => a[0] - b[0]);
    const ranks = new Array<number>(values.length);
    let i = 0;
    while (i < order.length) {
      let j = i;
      while (j + 1 < order.length && order[j + 1]![0] === order[i]![0]) j++;
      const shared = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) ranks[order[k]![1]!] = shared;
      i = j + 1;
    }
    return ranks;
  };
  const rx = ranksOf(xs);
  const ry = ranksOf(ys);
  const n = xs.length;
  const meanX = rx.reduce((a, b) => a + b, 0) / n;
  const meanY = ry.reduce((a, b) => a + b, 0) / n;
  let cross = 0;
  let spreadX = 0;
  let spreadY = 0;
  for (let i = 0; i < n; i++) {
    const dx = rx[i]! - meanX;
    const dy = ry[i]! - meanY;
    cross += dx * dy;
    spreadX += dx ** 2;
    spreadY += dy ** 2;
  }
  if (spreadX === 0 || spreadY === 0) return 0;
  return cross / Math.sqrt(spreadX * spreadY);
}

/** The mulberry32 increment: the constant the generator adds every draw. */
const MULBERRY_STEP = 0x6d2b79f5;

/**
 * A small seeded PRNG (mulberry32): the bootstrap is deterministic, same
 * seed, same ranks. The state advances by a fixed odd step, then the bits
 * are mixed twice; the result is a number in [0, 1).
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + MULBERRY_STEP) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}
