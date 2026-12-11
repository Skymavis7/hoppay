// HopPay — fee math + payout validation (pure functions, no dependencies).
// Fee model verified against MultiHopper docs (dev-docs.multihopper.com):
//   - percent fee: 50 bps (0.50%) on the post-flat-fee amount, split 50/50
//     integrator/platform. Docs example: 1 SOL, 3 hops, 375,000 lamports/hop
//     -> percentFeeRaw 4,969,527, recipientReceivesRaw 993,905,472.
//     Our formula reproduces recipientReceivesRaw exactly and the fee within
//     1 lamport (rounding). The API quote is always authoritative; this is
//     only a local estimate shown before a key is available.
//   - per-hop flat fee is tier-dependent and only known from the API quote
//     (docs example tier_2: 375,000 lamports/hop). Local estimate uses the
//     caller-supplied flatFeePerHopLamports (default 0 = percent fee only).

export const SOL_MINT = 'So11111111111111111111111111111111111111112';
// Devnet USDC (Circle). Verify on-chain before relying on it.
export const DEVNET_USDC_MINT = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
export const MAINNET_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

// Rent-exempt minimum for a new SOL system account (890,880 lamports).
export const SOL_RENT_EXEMPT_MIN = 890880n;

export const HOPS_MIN = 3;
export const HOPS_MAX = 10;
export const ARRIVAL_MIN_S = 60;
export const ARRIVAL_MAX_S = 2592000; // 30 days
export const DESTINATIONS_MAX = 20;

/** Local fee estimate. All amounts are BigInt lamports/base units. */
export function quoteLocal(amountRaw, { hops = 6, flatFeePerHopLamports = 0n, percentFeeBps = 50 } = {}) {
  const amount = BigInt(amountRaw);
  const flat = BigInt(flatFeePerHopLamports) * BigInt(hops);
  if (amount <= flat) throw new Error('Amount does not cover the flat hop fees');
  const afterFlat = amount - flat;
  // percent fee is bps of the amount the recipient receives:
  // receives = floor(afterFlat * 10000 / (10000 + bps)); fee = afterFlat - receives
  const receives = (afterFlat * 10000n) / BigInt(10000 + percentFeeBps);
  const percentFeeRaw = afterFlat - receives;
  return {
    amountRaw: amount,
    totalFlatFeeLamports: flat,
    percentFeeBps,
    percentFeeRaw,
    recipientReceivesRaw: receives,
    integratorShareRaw: percentFeeRaw / 2n, // 50/50 split, integrator half
  };
}

/**
 * Split amountRaw into integer shares by weights, summing exactly.
 * Largest-remainder method: every share is floor or ceil of the exact share,
 * and the total always equals amountRaw.
 */
export function splitShares(amountRaw, weights) {
  const total = BigInt(amountRaw);
  const w = weights.map((x) => BigInt(x));
  const wSum = w.reduce((a, b) => a + b, 0n);
  if (wSum <= 0n) throw new Error('Weights must sum to more than zero');
  const shares = w.map((wi) => (total * wi) / wSum);
  let remainder = total - shares.reduce((a, b) => a + b, 0n);
  // Distribute the leftover lamports one by one to the largest remainders.
  const order = w
    .map((wi, i) => ({ i, rem: (total * wi) % wSum }))
    .sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.i - b.i))
    .map((x) => x.i);
  let k = 0;
  while (remainder > 0n) {
    shares[order[k % order.length]] += 1n;
    remainder -= 1n;
    k += 1;
  }
  return shares;
}

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export function isPlausiblePubkey(s) {
  return typeof s === 'string' && BASE58_RE.test(s);
}

/** Validate a payout request. Returns an array of error strings (empty = valid). */
export function validatePayout(p) {
  const errors = [];
  if (!isPlausiblePubkey(p.tokenMint)) errors.push('tokenMint is not a plausible Solana mint address');
  let amount;
  try {
    amount = BigInt(p.amountRaw);
    if (amount <= 0n) errors.push('amountRaw must be greater than zero');
  } catch {
    errors.push('amountRaw must be an integer string');
  }
  if (!isPlausiblePubkey(p.sourceOwner)) errors.push('sourceOwner is not a plausible Solana wallet address');
  if (!Number.isInteger(p.hops) || p.hops < HOPS_MIN || p.hops > HOPS_MAX) {
    errors.push(`hops must be an integer between ${HOPS_MIN} and ${HOPS_MAX}`);
  }
  if (!Number.isInteger(p.arrivalSeconds) || p.arrivalSeconds < ARRIVAL_MIN_S || p.arrivalSeconds > ARRIVAL_MAX_S) {
    errors.push(`arrivalSeconds must be between ${ARRIVAL_MIN_S} and ${ARRIVAL_MAX_S} (30 days max)`);
  }
  if (p.externalId !== undefined && p.externalId !== '' && !/^[a-zA-Z0-9._-]+$/.test(p.externalId)) {
    errors.push('externalId may only contain letters, digits, ".", "_" and "-"');
  }
  const dests = p.destinations || [];
  const single = !!p.recipientWallet;
  if (single && dests.length > 0) errors.push('Provide exactly one of recipientWallet or destinations, not both');
  if (!single && dests.length === 0) errors.push('Provide a recipientWallet or at least one destination');
  if (dests.length > DESTINATIONS_MAX) errors.push(`At most ${DESTINATIONS_MAX} destinations per transfer`);
  const seen = new Set();
  let shareSum = 0n;
  for (const d of dests) {
    if (!isPlausiblePubkey(d.wallet)) errors.push(`destination ${d.wallet} is not a plausible Solana wallet address`);
    if (seen.has(d.wallet)) errors.push(`destination wallet ${d.wallet} is duplicated`);
    seen.add(d.wallet);
    try {
      const s = BigInt(d.amountRaw);
      if (s <= 0n) errors.push(`destination ${d.wallet} share must be greater than zero`);
      shareSum += s;
    } catch {
      errors.push(`destination ${d.wallet} share must be an integer string`);
    }
  }
  if (dests.length > 0 && amount !== undefined && shareSum !== amount) {
    errors.push(`destination shares sum to ${shareSum}, but amountRaw is ${amount} — they must be equal`);
  }
  if (single && !isPlausiblePubkey(p.recipientWallet)) {
    errors.push('recipientWallet is not a plausible Solana wallet address');
  }
  // SOL rent-exempt floor: a payout that creates a new account must leave the
  // destination at least the rent-exempt minimum after fees.
  if (p.tokenMint === SOL_MINT && amount !== undefined) {
    let quote;
    try {
      quote = quoteLocal(amount, { hops: p.hops || 6, flatFeePerHopLamports: p.flatFeePerHopLamports || 0n });
    } catch {
      quote = null;
    }
    if (quote) {
      if (single && quote.recipientReceivesRaw < SOL_RENT_EXEMPT_MIN) {
        errors.push(`recipient would receive ${quote.recipientReceivesRaw} lamports after fees, below the ${SOL_RENT_EXEMPT_MIN} rent-exempt minimum`);
      }
      if (dests.length > 0) {
        for (const d of dests) {
          let share;
          try {
            share = (BigInt(d.amountRaw) * quote.recipientReceivesRaw) / amount;
          } catch {
            continue;
          }
          if (share < SOL_RENT_EXEMPT_MIN) {
            errors.push(`destination ${d.wallet} would receive ${share} lamports after fees, below the ${SOL_RENT_EXEMPT_MIN} rent-exempt minimum`);
          }
        }
      }
    }
  }
  return errors;
}

/** Human formatting helpers. */
export function lamportsToSol(lamports) {
  const v = BigInt(lamports);
  const whole = v / 1000000000n;
  const frac = (v % 1000000000n).toString().padStart(9, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

export function solToLamports(sol) {
  const [w, f = ''] = String(sol).trim().split('.');
  if (!/^\d+$/.test(w) || !/^\d{0,9}$/.test(f)) throw new Error(`Invalid SOL amount: ${sol}`);
  return BigInt(w) * 1000000000n + BigInt((f + '000000000').slice(0, 9));
}

export function tokensToRaw(amountTokens, decimals) {
  const [w, f = ''] = String(amountTokens).trim().split('.');
  if (!/^\d+$/.test(w) || !/^\d{0,18}$/.test(f)) throw new Error(`Invalid token amount: ${amountTokens}`);
  const d = BigInt(decimals);
  return BigInt(w) * 10n ** d + BigInt((f + '0'.repeat(Number(d))).slice(0, Number(d)) || '0');
}

export function rawToTokens(amountRaw, decimals) {
  const v = BigInt(amountRaw);
  const d = BigInt(decimals);
  const whole = v / 10n ** d;
  const frac = (v % 10n ** d).toString().padStart(Number(d), '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

export function uuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}
