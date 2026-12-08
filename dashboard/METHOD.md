# Token Radar — Method (radar-3, calibrated)

This file explains how the radar-3 model scores the board, how it is fitted to
real data, and how the ranks are validated. Everything here is computed from the
sealed snapshot at build time; no number comes from outside it.

## The model

One function scores every pre-token row, from the snapshot's own figures only:

```
implied = round( tvl_usd x base_multiple
  x (1 + clamp(change_7d, -60, 120) / 100 x 0.5)
  x (0.6 + min(age_days, 1095) / 1095 x 0.4)
  x (1 + 0.02 x min(chains, 15))
  x category_tilt )
```

- **TVL x base_multiple** — the size of the launch. The base multiple is no
  longer a guess: it is the median realized multiple (market cap / TVL) over
  the live-token set below.
- **Seven-day growth** — its direction, clamped to -60%..+120%, half-weighted.
- **Age** — how long the protocol has run with no token; an unlisted age uses
  365 days.
- **Chain breadth** — 2% per chain, capped at 15 chains.
- **Category tilt** — fitted per category (see Calibration), not hand-picked.

No protocol name is special-cased.

## Calibration

The model is fitted to the snapshot's own live-token set: token-native
protocols (Dexs, Lending, Derivatives, Yield, RWA, Prediction Market, Yield
Aggregator, CDP, Basis Trading, Leveraged Farming) that already trade, with a
real market cap above zero and a positive TVL. In this snapshot that set has
62 protocols.

- **Base multiple** = the median realized multiple (mcap / TVL) over that set:
  **0.2748**. The radar-2 guess was 0.25; the measured number is close, but now
  it is measured, not guessed.
- **Category tilt** = each category's own median realized multiple over the
  global median, clamped to [0.90, 1.25] so a thin category cannot run wild.
  Example: Dexs 1.2462 (11 live tokens, median multiple 0.3424), Lending 0.90
  (15 live tokens, median multiple 0.1324), RWA 1.00 (9 live tokens).
  A category with no live tokens to fit gets a neutral tilt of 1.00.

## Validation

The fit is measured against the same 62 live tokens, comparing the model's
implied value with the real market cap:

| Measure | radar-2 (uncalibrated) | radar-3 (calibrated) |
| --- | --- | --- |
| Spearman rank correlation, implied vs market cap | 0.4095 | 0.4458 |
| Median absolute error \|implied / mcap − 1\| | 0.837 | 0.7971 |

Spearman is rank-based, so it measures whether the model orders tokens the way
the market does. Calibration improves both measures. The fit is still far from
perfect: implied value is an estimate, not a price.

## Rank stability (bootstrap)

A rank is only as good as its robustness. Each board protocol's TVL is
perturbed by ±10% (seeded, deterministic) and the board is re-ranked, 50
times. A row's stability is how many of those 50 re-ranks keep it in the
top 10, shown as e.g. `50/50`. A rank that survives most perturbations is a
rank the model is sure about; a rank that drops out often is a rank a small
TVL move would overturn.

## Honest limits

- The snapshot is frozen at 14 Nov 2026: a protocol that launched a token
  after that date still shows here as pre-token.
- "No token" means no token on the snapshot's record, never proof that none
  exists.
- The calibration set is 62 live tokens; categories with one or two live
  tokens have noisy tilts, which is why the tilt is clamped to [0.90, 1.25].
- Implied value is an estimate from TVL, growth, age, chain breadth and
  category. It is not a price, not a prediction, and not a promise that any
  token launches or any airdrop pays.
