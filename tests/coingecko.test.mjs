// CoinGecko client tests — mock fetch only, no network, no real keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CoinGeckoClient, CoinGeckoError, cgEndpoints,
  parseSimplePrice, parseTokenPrice, parseMarkets, parseSearch, parseCoinPlatform,
  usdValue, formatUsd, formatPrice, formatChange24h,
  CG_PUBLIC_BASE, CG_PRO_BASE,
} from '../coingecko.js';

function mockFetch(handler) {
  const calls = [];
  const impl = async (url, opts = {}) => {
    calls.push({ url, headers: opts.headers || {} });
    const r = handler(url, opts);
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      json: async () => r.body,
    };
  };
  impl.calls = calls;
  return impl;
}

test('no key: public endpoint, no auth header, prices parse', async () => {
  const fetchImpl = mockFetch(() => ({
    status: 200,
    body: {
      solana: { usd: 55.66, usd_24h_change: -3.07, last_updated_at: 1765800000 },
      'usd-coin': { usd: 0.9997, usd_24h_change: -0.004 },
    },
  }));
  const cg = new CoinGeckoClient({ fetchImpl });
  const prices = await cg.prices(['solana', 'usd-coin']);
  assert.equal(prices.solana.priceUsd, 55.66);
  assert.equal(prices.solana.change24h, -3.07);
  assert.equal(prices.solana.lastUpdatedAt, 1765800000000);
  assert.equal(prices['usd-coin'].priceUsd, 0.9997);
  assert.equal(fetchImpl.calls.length, 1);
  assert.ok(fetchImpl.calls[0].url.startsWith(`${CG_PUBLIC_BASE}/simple/price?`));
  assert.ok(!('x-cg-pro-api-key' in fetchImpl.calls[0].headers));
  assert.ok(!('x-cg-demo-api-key' in fetchImpl.calls[0].headers));
});

test('user key: pro host + x-cg-pro-api-key header', async () => {
  const fetchImpl = mockFetch(() => ({ status: 200, body: { solana: { usd: 60 } } }));
  const cg = new CoinGeckoClient({ apiKey: 'test-key-not-real', fetchImpl });
  await cg.prices(['solana']);
  assert.ok(fetchImpl.calls[0].url.startsWith(`${CG_PRO_BASE}/simple/price?`));
  assert.equal(fetchImpl.calls[0].headers['x-cg-pro-api-key'], 'test-key-not-real');
});

test('demo key: pro auth rejection falls back to public host + demo header', async () => {
  const fetchImpl = mockFetch((url) => url.startsWith(CG_PRO_BASE)
    ? { status: 401, body: { status: { error_code: 10002 } } }
    : { status: 200, body: { solana: { usd: 61.5 } } });
  const cg = new CoinGeckoClient({ apiKey: 'demo-key-not-real', fetchImpl });
  const prices = await cg.prices(['solana']);
  assert.equal(prices.solana.priceUsd, 61.5);
  assert.equal(fetchImpl.calls.length, 2);
  assert.equal(fetchImpl.calls[1].headers['x-cg-demo-api-key'], 'demo-key-not-real');
  // Working endpoint is remembered: next call goes straight to public host.
  cg.cache.clear();
  await cg.prices(['solana']);
  assert.equal(fetchImpl.calls.length, 3);
  assert.ok(fetchImpl.calls[2].url.startsWith(CG_PUBLIC_BASE));
});

test('cache: repeat call within TTL does not refetch', async () => {
  let now = 1000000;
  const fetchImpl = mockFetch(() => ({ status: 200, body: { solana: { usd: 55 } } }));
  const cg = new CoinGeckoClient({ fetchImpl, cacheTtlMs: 60000, now: () => now });
  await cg.prices(['solana']);
  await cg.prices(['solana']);
  assert.equal(fetchImpl.calls.length, 1);
  now += 61000;
  await cg.prices(['solana']);
  assert.equal(fetchImpl.calls.length, 2);
});

test('429 surfaces as a RATE_LIMIT CoinGeckoError', async () => {
  const fetchImpl = mockFetch(() => ({ status: 429, body: {} }));
  const cg = new CoinGeckoClient({ fetchImpl });
  await assert.rejects(() => cg.prices(['solana']), (e) => {
    assert.ok(e instanceof CoinGeckoError);
    assert.equal(e.code, 'RATE_LIMIT');
    assert.equal(e.status, 429);
    return true;
  });
});

test('long-tail markets: solana-ecosystem category page 2, rows parsed', async () => {
  const fetchImpl = mockFetch(() => ({
    status: 200,
    body: [
      { id: 'popcat', symbol: 'popcat', name: 'Popcat', current_price: 0.0226, price_change_percentage_24h: 4.2, market_cap: 22000000, market_cap_rank: 644, image: 'x.png' },
      { id: 'broken', symbol: 'brk', name: 'Broken', current_price: null },
    ],
  }));
  const cg = new CoinGeckoClient({ fetchImpl });
  const rows = await cg.solanaLongTail();
  assert.equal(rows.length, 1); // priceless row filtered out
  assert.deepEqual(rows[0], {
    id: 'popcat', symbol: 'POPCAT', name: 'Popcat', priceUsd: 0.0226,
    change24h: 4.2, marketCapUsd: 22000000, rank: 644, image: 'x.png',
  });
  const url = new URL(fetchImpl.calls[0].url);
  assert.equal(url.pathname, '/api/v3/coins/markets');
  assert.equal(url.searchParams.get('category'), 'solana-ecosystem');
  assert.equal(url.searchParams.get('page'), '2');
});

test('search + coin platform resolve Solana mint and decimals', async () => {
  const fetchImpl = mockFetch((url) => url.includes('/search')
    ? { status: 200, body: { coins: [{ id: 'jupiter-exchange-solana', symbol: 'JUP', name: 'Jupiter', market_cap_rank: 90, thumb: 't.png' }] } }
    : {
        status: 200,
        body: {
          id: 'jupiter-exchange-solana', symbol: 'jup', name: 'Jupiter',
          platforms: { solana: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' },
          detail_platforms: { solana: { decimal_place: 6, contract_address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' } },
        },
      });
  const cg = new CoinGeckoClient({ fetchImpl });
  const found = await cg.search('jupiter');
  assert.equal(found[0].id, 'jupiter-exchange-solana');
  assert.equal(found[0].symbol, 'JUP');
  const platform = await cg.coinSolanaPlatform('jupiter-exchange-solana');
  assert.equal(platform.mint, 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN');
  assert.equal(platform.decimals, 6);
  assert.equal(platform.symbol, 'JUP');
});

test('coin without a Solana platform returns mint null (not a crash)', () => {
  const p = parseCoinPlatform({ id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', platforms: { '': '' } });
  assert.equal(p.mint, null);
  assert.equal(p.decimals, null);
  assert.equal(parseCoinPlatform(null), null);
});

test('token price by mint is case-insensitive on the response key', async () => {
  const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const fetchImpl = mockFetch(() => ({ status: 200, body: { [mint]: { usd: 0.9997, usd_24h_change: -0.01 } } }));
  const cg = new CoinGeckoClient({ fetchImpl });
  const row = await cg.tokenPriceByMint(mint);
  assert.equal(row.priceUsd, 0.9997);
  assert.equal(parseTokenPrice({}, mint), null);
  assert.equal(parseSimplePrice({}, 'solana'), null);
  assert.deepEqual(parseMarkets({}), []);
  assert.deepEqual(parseSearch({}), []);
});

test('usdValue + formatting helpers', () => {
  assert.equal(usdValue('0.5', 55.66), 27.83);
  assert.equal(usdValue('nope', 55.66), null);
  assert.equal(usdValue(10, null), null);
  assert.equal(formatUsd(27.83), '$27.83');
  assert.equal(formatUsd(1502.5), '$1,502.50');
  assert.equal(formatUsd(null), '—');
  assert.equal(formatPrice(55.66), '$55.66');
  assert.equal(formatPrice(0.022612), '$0.022612');
  assert.equal(formatPrice(0.0000123), '$1.23e-5');
  assert.equal(formatChange24h(-3.066), '▼ 3.07% (24h)');
  assert.equal(formatChange24h(4.2), '▲ 4.20% (24h)');
  assert.equal(formatChange24h(null), '');
});

test('cgEndpoints: keyless is public-only; keyed tries pro then demo', () => {
  assert.equal(cgEndpoints('').length, 1);
  assert.equal(cgEndpoints('  ').length, 1);
  const keyed = cgEndpoints('some-key');
  assert.equal(keyed.length, 2);
  assert.equal(keyed[0].base, CG_PRO_BASE);
  assert.equal(keyed[1].base, CG_PUBLIC_BASE);
});
