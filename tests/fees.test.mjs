// HopPay fee-math + validation tests.
// The fee example is from MultiHopper docs (Create Transfer):
//   1 SOL, 3 hops, 375,000 lamports/hop, 50 bps
//   -> percentFeeRaw 4,969,527, recipientReceivesRaw 993,905,472.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  quoteLocal, splitShares, validatePayout, lamportsToSol, solToLamports,
  tokensToRaw, rawToTokens, SOL_MINT,
} from '../fees.js';

const W1 = 'DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK';
const W2 = 'B1aLxPxaQpCZ7mR8k2fV9dWz6YqN4sTgH3jK8mE5pQr';
const W3 = '7vMsoZRygqLdV43xYt3M7dFhN9qA1bC2eD8fG6hJ5kL4';

test('quoteLocal reproduces the docs fee example (within 1 lamport)', () => {
  const q = quoteLocal(1000000000n, { hops: 3, flatFeePerHopLamports: 375000n, percentFeeBps: 50 });
  assert.equal(q.totalFlatFeeLamports, 1125000n);
  assert.equal(q.recipientReceivesRaw, 993905472n);
  assert.ok(q.percentFeeRaw >= 4969526n && q.percentFeeRaw <= 4969528n, `percentFeeRaw ${q.percentFeeRaw}`);
  assert.equal(q.integratorShareRaw, q.percentFeeRaw / 2n);
});

test('quoteLocal: bigger amount, more hops', () => {
  const q = quoteLocal(10000000000n, { hops: 7, flatFeePerHopLamports: 375000n, percentFeeBps: 50 });
  assert.equal(q.amountRaw, q.percentFeeRaw + q.totalFlatFeeLamports + q.recipientReceivesRaw);
  assert.ok(q.recipientReceivesRaw > 0n);
});

test('quoteLocal throws when the amount cannot cover flat fees', () => {
  assert.throws(() => quoteLocal(1000n, { hops: 10, flatFeePerHopLamports: 375000n }), /does not cover/);
});

test('splitShares sums exactly, largest remainder', () => {
  const shares = splitShares(1000000000n, [1n, 1n, 1n]);
  assert.equal(shares.reduce((a, b) => a + b, 0n), 1000000000n);
  assert.deepEqual(shares, [333333334n, 333333333n, 333333333n]);
  const uneven = splitShares(1000n, [3n, 1n]);
  assert.equal(uneven.reduce((a, b) => a + b, 0n), 1000n);
  assert.deepEqual(uneven, [750n, 250n]);
});

test('lamports/sol and raw/token conversions round-trip', () => {
  assert.equal(lamportsToSol(1500000000n), '1.5');
  assert.equal(lamportsToSol(1000000000n), '1');
  assert.equal(solToLamports('0.5'), 500000000n);
  assert.equal(solToLamports('1.000000001'), 1000000001n);
  assert.equal(tokensToRaw('1.5', 6), 1500000n);
  assert.equal(rawToTokens(1500000n, 6), '1.5');
  assert.equal(rawToTokens(1000000000n, 9), '1');
});

test('validatePayout accepts a good multi-destination payout', () => {
  const errors = validatePayout({
    tokenMint: SOL_MINT, amountRaw: '1000000000', sourceOwner: W1,
    destinations: [
      { wallet: W2, amountRaw: '600000000' },
      { wallet: W3, amountRaw: '400000000' },
    ],
    hops: 5, arrivalSeconds: 300, externalId: 'payroll-001',
  });
  assert.deepEqual(errors, []);
});

test('validatePayout rejects bad inputs', () => {
  const base = {
    tokenMint: SOL_MINT, amountRaw: '1000000000', sourceOwner: W1,
    recipientWallet: W2, hops: 5, arrivalSeconds: 300,
  };
  assert.ok(validatePayout({ ...base, hops: 2 }).some((e) => e.includes('hops')));
  assert.ok(validatePayout({ ...base, hops: 11 }).some((e) => e.includes('hops')));
  assert.ok(validatePayout({ ...base, arrivalSeconds: 30 }).some((e) => e.includes('arrivalSeconds')));
  assert.ok(validatePayout({ ...base, recipientWallet: 'not-an-address' }).some((e) => e.includes('recipientWallet')));
  assert.ok(validatePayout({ ...base, externalId: 'bad id!' }).some((e) => e.includes('externalId')));
  assert.ok(validatePayout({
    ...base, recipientWallet: undefined,
    destinations: [{ wallet: W2, amountRaw: '600000000' }, { wallet: W2, amountRaw: '400000000' }],
  }).some((e) => e.includes('duplicated')));
  assert.ok(validatePayout({
    ...base, recipientWallet: undefined,
    destinations: [{ wallet: W2, amountRaw: '600000000' }, { wallet: W3, amountRaw: '300000000' }],
  }).some((e) => e.includes('must be equal')));
  assert.ok(validatePayout({ ...base, amountRaw: '100' }).some((e) => e.includes('rent-exempt')));
});
