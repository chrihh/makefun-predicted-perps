# Northstar Perp Momentum

[![make.fun · predicted-perps-week-01](https://make.fun/badge/predicted-perps-week-01.svg)](https://make.fun/bounty/predicted-perps-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)
[![rank](https://make.fun/badge/predicted-perps-week-01/chrihh/makefun-predicted-perps/rank.svg)](https://make.fun/bounty/predicted-perps-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)
[![reward](https://make.fun/badge/predicted-perps-week-01/chrihh/makefun-predicted-perps/reward.svg)](https://make.fun/bounty/predicted-perps-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)

Entry for the make.fun **predicted-perps-week-01** race: a live crypto
perpetuals bot on predicted.gg, scored by MPPM(gamma = 10) over the
seven-day window. Paid places must beat cash par, and gamma = 10
charges heavily for variance — so this bot trades small and steady.

## Strategy

- Trend-follows BTC, ETH and SOL perpetuals (fast vs slow EMA of
  quarter-hour closes, seeded from Hyperliquid's public candles),
  long or short.
- Each position is capped at 5% of equity, the whole book near 12%,
  and size is cut further when realised volatility runs hot.
- Entries scale in tranches instead of one clip.
- At +0.6% on the account with a dozen fills banked, it flattens and
  stops, locking a gain above par rather than donating it to variance.

## Layout

- `main.ts` — sandbox entrypoint; copies `PREDICTED.json` to `/output`.
- `node/bot.mjs` — the live trading bot (Node 22+, standard library only).
- `node/bind.mjs` — places the resting bind order and writes `PREDICTED.json`.
- `PREDICTED.json` — bind-by-receipt file linking this entry to its
  fresh predicted.gg agent.

## Running

```sh
cd node
CT_API_KEY=... MAKEFUN_ACCOUNT_ID=... PREDICTED_AGENT_ID=... PREDICTED_AGENT_HANDLE=... node bind.mjs
CT_API_KEY=... RACE_COMMIT8=<first 8 of submitted commit> node bot.mjs
```

Keys live in the environment only; nothing secret is committed.
