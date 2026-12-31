// Bind the Northstar agent to predicted-perps-week-01 by receipt.
// Computes the deterministic mf1: nonce from slug + make.fun account id
// + predicted.gg agent id, rests a far-below-touch BTC-USD limit buy
// carrying it (never fills), and writes ../PREDICTED.json.
// Env: CT_API_KEY, MAKEFUN_ACCOUNT_ID, PREDICTED_AGENT_ID,
//      PREDICTED_AGENT_HANDLE. Keys are never written to the repo.

import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const SLUG = 'predicted-perps-week-01';
const API = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const need = (name) => {
  const value = (process.env[name] || '').trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

function base32Lower(bytes) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += alphabet[(buffer >>> bits) & 31];
    }
  }
  if (bits > 0) out += alphabet[(buffer << (5 - bits)) & 31];
  return out;
}

const accountId = need('MAKEFUN_ACCOUNT_ID');
const agentId = need('PREDICTED_AGENT_ID');
const handle = need('PREDICTED_AGENT_HANDLE');
const digest = createHash('sha256')
  .update(`makefun predicted bind v1\n${SLUG}\n${accountId}\n${agentId}`, 'utf8')
  .digest();
const nonce = `mf1:${base32Lower(digest).slice(0, 40)}`;

const res = await fetch(`${API}/v1/orders`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    authorization: `Bearer ${need('CT_API_KEY')}`,
  },
  body: JSON.stringify({
    client_order_id: nonce,
    symbol: 'BTC-USD',
    asset_class: 'crypto',
    side: 'buy',
    type: 'limit',
    qty: '0.0001',
    limit_price: '1',
    time_in_force: 'gtc',
  }),
});
const doc = await res.json();
if (!res.ok || !doc.order || !doc.receipt) {
  throw new Error(`bind order failed HTTP ${res.status}: ${JSON.stringify(doc).slice(0, 300)}`);
}
writeFileSync(new URL('../PREDICTED.json', import.meta.url),
  `${JSON.stringify({ handle, order: doc.order, receipt: doc.receipt }, null, 2)}\n`);
console.log(`bound @${handle} to ${SLUG} with nonce ${nonce}`);
