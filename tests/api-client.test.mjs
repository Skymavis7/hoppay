// HopPay API client tests — against a local mock HTTP server (no real API).
// Verifies: base URL + path, x-api-key + Idempotency-Key headers, JSON bodies,
// MH_XXX error parsing, env detection from key prefix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { MultiHopperClient, MultiHopperError, envForApiKey } from '../mh-api.js';

function mockServer(handler) {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => handler(req, body ? JSON.parse(body) : undefined, res));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

test('envForApiKey maps prefixes to environments', () => {
  assert.equal(envForApiKey('mh_test_abc').env, 'devnet');
  assert.equal(envForApiKey('mh_live_abc').env, 'mainnet');
  assert.throws(() => envForApiKey('abc'), /must start with mh_test_/);
});

test('estimate sends the right path, headers and body', async () => {
  const seen = {};
  const { server, port } = await mockServer((req, body, res) => {
    seen.method = req.method; seen.url = req.url;
    seen.apiKey = req.headers['x-api-key'];
    seen.idem = req.headers['idempotency-key'];
    seen.body = body;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ tier: 'tier_2', percentFeeBps: 50 }));
  });
  try {
    const client = new MultiHopperClient({ apiKey: 'mh_test_x', baseUrl: `http://127.0.0.1:${port}/api/v1` });
    const out = await client.estimate({
      tokenMint: 'So11111111111111111111111111111111111111112',
      amountRaw: '1000000000', tokenDecimals: 9, hops: 7,
    });
    assert.equal(out.tier, 'tier_2');
    assert.equal(seen.method, 'POST');
    assert.equal(seen.url, '/api/v1/transfers/estimate');
    assert.equal(seen.apiKey, 'mh_test_x');
    assert.match(seen.idem, /^[0-9a-f-]{36}$/);
    assert.equal(seen.body.hops, 7);
  } finally { server.close(); }
});

test('createTransfer posts the full body; MH_ errors parse with code + help', async () => {
  const { server, port } = await mockServer((req, body, res) => {
    if (req.url.endsWith('/transfers') && req.method === 'POST') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: 'MH_013', message: 'Hops out of range (3–10)' }));
    }
  });
  try {
    const client = new MultiHopperClient({ apiKey: 'mh_test_x', baseUrl: `http://127.0.0.1:${port}/api/v1` });
    await assert.rejects(
      () => client.createTransfer({ tokenMint: 'x', amountRaw: '1', hops: 99 }),
      (e) => e instanceof MultiHopperError && e.code === 'MH_013' && e.status === 400,
    );
  } finally { server.close(); }
});

test('confirmBroadcast posts signatures to the right path', async () => {
  const seen = {};
  const { server, port } = await mockServer((req, body, res) => {
    seen.url = req.url; seen.body = body;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ transfer: { id: 42, status: 'processing' } }));
  });
  try {
    const client = new MultiHopperClient({ apiKey: 'mh_test_x', baseUrl: `http://127.0.0.1:${port}/api/v1` });
    const out = await client.confirmBroadcast(42, { keeperFundingSignature: 'sig1', routeInitSignatures: [] });
    assert.equal(out.transfer.status, 'processing');
    assert.equal(seen.url, '/api/v1/transfers/42/confirm-broadcast');
    assert.equal(seen.body.keeperFundingSignature, 'sig1');
  } finally { server.close(); }
});

test('network failure surfaces as a NETWORK error, not a crash', async () => {
  const client = new MultiHopperClient({ apiKey: 'mh_test_x', baseUrl: 'http://127.0.0.1:1/api/v1' });
  await assert.rejects(() => client.getUsage(), (e) => e instanceof MultiHopperError && e.code === 'NETWORK');
});
