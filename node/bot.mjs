// Northstar Perp Momentum — live bot for predicted-perps-week-01.
//
// Idea: MPPM(gamma=10) punishes variance hard, so this bot trades small.
// It follows the 15-minute trend (fast EMA vs slow EMA) in BTC, ETH and
// SOL perpetuals on predicted.gg, long or short, with each position
// capped at 5% of equity and the whole book capped near 12%. Positions
// are built in tranches (scale-in) rather than one clip, which averages
// the entry and keeps any single fill from dominating the day. Once the
// account is up 0.6% on the race and at least a dozen fills are in, it
// flattens and stops: a locked small gain beats cash par, and giving it
// back to variance is exactly what gamma=10 penalises.
//
// Prices: Hyperliquid public mids + candle history (predicted.gg serves
// no quotes). Orders: POST /v1/orders, asset_class "crypto", tagged
// mf1.<commit8>.<n>. Keys come from the environment, never the repo.

const API = (process.env.PREDICTED_API_URL || process.env.CT_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const KEY = process.env.CT_API_KEY || '';
const COMMIT8 = (process.env.RACE_COMMIT8 || '').toLowerCase();
const COINS = ['BTC', 'ETH', 'SOL'];
const POLL_MS = 240_000;
const MAX_PER_COIN = 0.05;      // fraction of equity per position
const MAX_BOOK = 0.12;          // fraction of equity across all three
const TRANCHE = 0.012;          // most we move toward target per tick
const BAND = 0.004;             // ignore drift smaller than this
const LOCK_GAIN = 0.006;        // flatten and stop at +0.6%
const DEADLINE = Date.parse('2027-01-02T23:48:00Z');

if (!KEY) throw new Error('CT_API_KEY is not set');
if (!/^[0-9a-f]{8}$/.test(COMMIT8)) throw new Error('RACE_COMMIT8 must be 8 hex chars');

let seq = Math.floor(Date.now() / 1000);
let fills = 0;
let startEquity = null;
let locked = false;
const closes = new Map(COINS.map((c) => [c, []]));

const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function venue(path, init = {}) {
  const res = await fetch(API + path, {
    ...init,
    signal: AbortSignal.timeout(30_000),
    headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path} HTTP ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

async function hyperliquid(body) {
  const res = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    signal: AbortSignal.timeout(15_000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`hyperliquid HTTP ${res.status}`);
  return res.json();
}

// Seed each coin with the last ~40 quarter-hour closes so the trend read
// is meaningful on the first tick instead of eleven minutes later.
async function seedHistory() {
  const end = Date.now();
  for (const coin of COINS) {
    try {
      const rows = await hyperliquid({
        type: 'candleSnapshot',
        req: { coin, interval: '15m', startTime: end - 40 * 900_000, endTime: end },
      });
      closes.set(coin, rows.map((r) => Number(r.c)).filter((n) => n > 0));
      log(coin, 'seeded', closes.get(coin).length, 'closes');
    } catch (err) {
      log(coin, 'seed failed, will warm up live:', err.message);
    }
  }
}

function ema(values, span) {
  const k = 2 / (span + 1);
  let out = values[0];
  for (const v of values.slice(1)) out = v * k + out * (1 - k);
  return out;
}

// Trend strength in [-1, 1]: EMA gap scaled so a 0.8% gap is full size,
// with a dead zone so noise near zero keeps us flat. Size is then cut
// when realised volatility runs hot: gamma=10 charges for variance, so
// the same trend is worth less exposure in a jumpy tape than a calm one.
function trend(coin) {
  const series = closes.get(coin);
  if (series.length < 20) return 0;
  const window = series.slice(-36);
  const gap = (ema(window, 8) - ema(window, 24)) / series[series.length - 1];
  if (Math.abs(gap) < 0.0012) return 0;
  const rets = [];
  for (let i = 1; i < window.length; i += 1) rets.push(Math.log(window[i] / window[i - 1]));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const vol = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length);
  const calm = Math.max(0.35, Math.min(1, 0.004 / Math.max(vol, 0.0005)));
  return Math.max(-1, Math.min(1, gap / 0.008)) * calm;
}

async function place(symbol, side, notional, qtyText) {
  seq += 1;
  const body = {
    client_order_id: `mf1.${COMMIT8}.${seq}`,
    symbol,
    asset_class: 'crypto',
    side,
    type: 'market',
    time_in_force: 'gtc',
  };
  if (qtyText) body.qty = qtyText;
  else body.notional = notional.toFixed(2);
  const accepted = await venue('/v1/orders', { method: 'POST', body: JSON.stringify(body) });
  fills += 1;
  log(side, symbol, qtyText ? `qty ${qtyText}` : `$${body.notional}`, accepted.order?.status || 'accepted');
  return accepted;
}

async function flatten(positions, why) {
  for (const [symbol, pos] of positions) {
    if (!symbol.endsWith('-PERP.HYPERLIQUID') || pos.qty === 0) continue;
    try {
      await place(symbol, pos.qty > 0 ? 'sell' : 'buy', 0, String(Math.abs(pos.qty)));
    } catch (err) {
      log('flatten', symbol, 'refused:', err.message);
    }
  }
  log('flat:', why);
}

async function tick() {
  const [account, posDoc, mids] = await Promise.all([
    venue('/v1/account'),
    venue('/v1/positions'),
    hyperliquid({ type: 'allMids' }),
  ]);
  const equity = Number(account.equity);
  if (!(equity > 0)) throw new Error('equity unavailable');
  if (startEquity === null) startEquity = Number(account.starting_cash) || equity;

  const positions = new Map((posDoc.items || []).map((p) => [p.symbol, { qty: Number(p.qty), qtyText: String(p.qty) }]));

  if (locked) return;
  if (fills >= 12 && equity >= startEquity * (1 + LOCK_GAIN)) {
    await flatten(positions, `profit lock at equity ${equity.toFixed(2)}`);
    locked = true;
    return;
  }
  if (Date.now() > DEADLINE - 600_000) {
    await flatten(positions, 'deadline approach');
    locked = true;
    return;
  }

  // Targets first, then scale the whole book down if it breaches the cap.
  const targets = new Map();
  let gross = 0;
  for (const coin of COINS) {
    const mid = Number(mids[coin]);
    if (!(mid > 0)) continue;
    const series = closes.get(coin);
    series.push(mid);
    if (series.length > 96) series.shift();
    const target = trend(coin) * MAX_PER_COIN * equity;
    targets.set(coin, { mid, target });
    gross += Math.abs(target);
  }
  const shrink = gross > MAX_BOOK * equity ? (MAX_BOOK * equity) / gross : 1;

  for (const [coin, { mid, target }] of targets) {
    const symbol = `${coin}-PERP.HYPERLIQUID`;
    const held = (positions.get(symbol)?.qty || 0) * mid;
    const wanted = target * shrink;
    let delta = wanted - held;
    if (Math.abs(delta) < BAND * equity) continue;
    // Scale in (or out) a tranche at a time.
    const cap = TRANCHE * equity;
    if (Math.abs(delta) > cap && Math.sign(delta) === Math.sign(wanted || delta)) {
      delta = Math.sign(delta) * cap;
    }
    try {
      if (delta > 0) {
        // Buying: opens/adds long, or covers a short. Notional sizes it.
        await place(symbol, 'buy', delta);
      } else if (held > 0 && wanted >= 0) {
        // Trimming a long: sell an exact quantity slice.
        const qty = Math.min(positions.get(symbol).qty, Math.abs(delta) / mid);
        await place(symbol, 'sell', 0, qty.toFixed(6));
      } else {
        // Opening/adding short, or flipping through zero.
        await place(symbol, 'sell', Math.abs(delta));
      }
    } catch (err) {
      log(symbol, 'order refused:', err.message);
    }
  }
  log(`equity ${equity.toFixed(2)} fills ${fills} targets`,
    [...targets].map(([c, t]) => `${c}:${(t.target * shrink / equity * 100).toFixed(1)}%`).join(' '));
}

await seedHistory();
log('Northstar Perp Momentum running, commit', COMMIT8);
for (;;) {
  try {
    await tick();
  } catch (err) {
    log('tick error:', err.message);
  }
  if (Date.now() > DEADLINE + 300_000) break;
  await sleep(POLL_MS);
}
log('race over, exiting');
