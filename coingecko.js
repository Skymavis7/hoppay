// HopPay — CoinGecko market-data client (browser + Node, fetch-based).
//
// Powers the quote screen with live prices: SOL price, the USD value of a
// payout at quote time, and a long-tail Solana token picker (market data
// from CoinGecko's `solana-ecosystem` category + search).
//
// Key handling (no key is ever hardcoded):
//   - No key: public endpoints on api.coingecko.com (rate-limited).
//   - User-supplied key: stored only in the browser's localStorage by
//     app.js and passed in here. Analyst/paid-plan keys use the pro host
//     with `x-cg-pro-api-key`; if that host rejects the key (401/403) we
//     retry once on the public host with `x-cg-demo-api-key`, so a free
//     Demo key works too. The key is only ever sent to CoinGecko hosts.

export const CG_PUBLIC_BASE = 'https://api.coingecko.com/api/v3';
export const CG_PRO_BASE = 'https://pro-api.coingecko.com/api/v3';
export const SOLANA_CATEGORY = 'solana-ecosystem';

export class CoinGeckoError extends Error {
  constructor(message, { status = 0, code = '' } = {}) {
    super(message);
    this.name = 'CoinGeckoError';
    this.status = status;
    this.code = code;
  }
}

/** Endpoint candidates for a given key, in the order they should be tried. */
export function cgEndpoints(apiKey = '') {
  const key = String(apiKey || '').trim();
  if (!key) return [{ base: CG_PUBLIC_BASE, headers: {}, label: 'CoinGecko public API (no key)' }];
  return [
    { base: CG_PRO_BASE, headers: { 'x-cg-pro-api-key': key }, label: 'CoinGecko Analyst/Pro API (your key)' },
    { base: CG_PUBLIC_BASE, headers: { 'x-cg-demo-api-key': key }, label: 'CoinGecko Demo API (your key)' },
  ];
}

export class CoinGeckoClient {
  constructor({ apiKey = '', fetchImpl = globalThis.fetch, cacheTtlMs = 60000, now = () => Date.now() } = {}) {
    if (typeof fetchImpl !== 'function') throw new Error('CoinGeckoClient needs a fetch implementation');
    this.apiKey = String(apiKey || '').trim();
    this.fetchImpl = fetchImpl;
    this.cacheTtlMs = cacheTtlMs;
    this.now = now;
    this.cache = new Map(); // url -> { at, data }
    this.endpointIdx = 0; // remembered working endpoint for this session
  }

  get sourceLabel() {
    return cgEndpoints(this.apiKey)[this.endpointIdx]?.label || 'CoinGecko';
  }

  async get(path, params = {}) {
    const qs = new URLSearchParams(
      Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
    ).toString();
    const endpoints = cgEndpoints(this.apiKey);
    let lastError = null;
    for (let i = this.endpointIdx; i < endpoints.length; i++) {
      const ep = endpoints[i];
      const url = `${ep.base}${path}${qs ? `?${qs}` : ''}`;
      const hit = this.cache.get(url);
      if (hit && this.now() - hit.at < this.cacheTtlMs) return hit.data;
      let res;
      try {
        res = await this.fetchImpl(url, { headers: { accept: 'application/json', ...ep.headers } });
      } catch (e) {
        throw new CoinGeckoError(`CoinGecko unreachable: ${e.message}`, { code: 'NETWORK' });
      }
      if (res.ok) {
        const data = await res.json();
        this.endpointIdx = i;
        this.cache.set(url, { at: this.now(), data });
        return data;
      }
      // Auth rejection on the pro host usually means a Demo key — fall
      // through to the public host instead of failing the whole panel.
      if ((res.status === 401 || res.status === 403) && i + 1 < endpoints.length) {
        lastError = new CoinGeckoError(`CoinGecko rejected the key on ${ep.base} (HTTP ${res.status})`, { status: res.status, code: 'AUTH' });
        continue;
      }
      if (res.status === 429) {
        throw new CoinGeckoError(
          'CoinGecko rate limit hit (HTTP 429). Wait a minute, or paste an Analyst/Demo API key for higher limits.',
          { status: 429, code: 'RATE_LIMIT' },
        );
      }
      throw new CoinGeckoError(`CoinGecko request failed (HTTP ${res.status}) for ${path}`, { status: res.status });
    }
    throw lastError || new CoinGeckoError('CoinGecko request failed', { code: 'AUTH' });
  }

  /** USD prices for CoinGecko coin ids, e.g. ['solana', 'usd-coin']. */
  async prices(ids) {
    const data = await this.get('/simple/price', {
      ids: ids.join(','),
      vs_currencies: 'usd',
      include_24hr_change: 'true',
      include_last_updated_at: 'true',
    });
    const out = {};
    for (const id of ids) out[id] = parseSimplePrice(data, id);
    return out;
  }

  /** USD price for one SPL mint via CoinGecko's token-price endpoint. */
  async tokenPriceByMint(mint) {
    const data = await this.get('/simple/token_price/solana', {
      contract_addresses: mint,
      vs_currencies: 'usd',
      include_24hr_change: 'true',
    });
    return parseTokenPrice(data, mint);
  }

  /**
   * Long-tail Solana tokens: the solana-ecosystem category beyond the
   * large-cap first page (page 2 = roughly rank 250+ overall), ordered by
   * market cap. These are the tokens a treasury might hold and pay out in,
   * priced transparently at quote time.
   */
  async solanaLongTail({ perPage = 50, page = 2 } = {}) {
    const data = await this.get('/coins/markets', {
      vs_currency: 'usd',
      category: SOLANA_CATEGORY,
      order: 'market_cap_desc',
      per_page: perPage,
      page,
      price_change_percentage: '24h',
    });
    return parseMarkets(data);
  }

  /** Free-text coin search (any chain; Solana mint is resolved on pick). */
  async search(query) {
    const data = await this.get('/search', { query });
    return parseSearch(data);
  }

  /** Resolve a coin's Solana mint + decimals, or null if it has none. */
  async coinSolanaPlatform(id) {
    const data = await this.get(`/coins/${encodeURIComponent(id)}`, {
      localization: 'false',
      tickers: 'false',
      market_data: 'false',
      community_data: 'false',
      developer_data: 'false',
      sparkline: 'false',
    });
    return parseCoinPlatform(data);
  }
}

// ------------------------------------------------------------------ parsers
export function parseSimplePrice(data, id) {
  const row = data && typeof data === 'object' ? data[id] : null;
  if (!row || typeof row.usd !== 'number') return null;
  return {
    id,
    priceUsd: row.usd,
    change24h: typeof row.usd_24h_change === 'number' ? row.usd_24h_change : null,
    lastUpdatedAt: typeof row.last_updated_at === 'number' ? row.last_updated_at * 1000 : null,
  };
}

export function parseTokenPrice(data, mint) {
  if (!data || typeof data !== 'object') return null;
  const key = Object.keys(data).find((k) => k.toLowerCase() === String(mint).toLowerCase());
  if (!key) return null;
  const row = data[key];
  if (!row || typeof row.usd !== 'number') return null;
  return {
    mint: key,
    priceUsd: row.usd,
    change24h: typeof row.usd_24h_change === 'number' ? row.usd_24h_change : null,
  };
}

export function parseMarkets(data) {
  if (!Array.isArray(data)) return [];
  return data
    .filter((c) => c && c.id && typeof c.current_price === 'number')
    .map((c) => ({
      id: c.id,
      symbol: String(c.symbol || '').toUpperCase(),
      name: c.name || c.id,
      priceUsd: c.current_price,
      change24h: typeof c.price_change_percentage_24h === 'number' ? c.price_change_percentage_24h : null,
      marketCapUsd: typeof c.market_cap === 'number' ? c.market_cap : null,
      rank: typeof c.market_cap_rank === 'number' ? c.market_cap_rank : null,
      image: c.image || null,
    }));
}

export function parseSearch(data) {
  const coins = data && Array.isArray(data.coins) ? data.coins : [];
  return coins
    .filter((c) => c && c.id)
    .map((c) => ({
      id: c.id,
      symbol: String(c.symbol || '').toUpperCase(),
      name: c.name || c.id,
      rank: typeof c.market_cap_rank === 'number' ? c.market_cap_rank : null,
      image: c.thumb || null,
      priceUsd: null, // search results carry no price; resolved on pick
      change24h: null,
    }));
}

export function parseCoinPlatform(data) {
  if (!data || typeof data !== 'object' || !data.id) return null;
  const detail = data.detail_platforms && data.detail_platforms.solana;
  const mint = (detail && detail.contract_address) || (data.platforms && data.platforms.solana) || null;
  const decimals = detail && Number.isInteger(detail.decimal_place) ? detail.decimal_place : null;
  return {
    id: data.id,
    symbol: String(data.symbol || '').toUpperCase(),
    name: data.name || data.id,
    mint: mint || null,
    decimals,
  };
}

// --------------------------------------------------------------- formatting
/** USD value of a token amount at a USD price; null when not computable. */
export function usdValue(amountTokens, priceUsd) {
  const amount = typeof amountTokens === 'number' ? amountTokens : parseFloat(amountTokens);
  if (!Number.isFinite(amount) || typeof priceUsd !== 'number' || !Number.isFinite(priceUsd)) return null;
  return amount * priceUsd;
}

export function formatUsd(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const digits = abs >= 1000 ? 2 : abs >= 1 ? 2 : abs >= 0.01 ? 4 : 6;
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** Token price formatting that keeps long-tail micro-prices readable. */
export function formatPrice(priceUsd) {
  if (typeof priceUsd !== 'number' || !Number.isFinite(priceUsd)) return '—';
  if (priceUsd >= 1) return formatUsd(priceUsd);
  if (priceUsd >= 0.0001) return `$${priceUsd.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}`;
  return `$${priceUsd.toExponential(2)}`;
}

export function formatChange24h(change) {
  if (typeof change !== 'number' || !Number.isFinite(change)) return '';
  return `${change >= 0 ? '▲' : '▼'} ${Math.abs(change).toFixed(2)}% (24h)`;
}
