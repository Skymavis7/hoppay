// HopPay — MultiHopper REST API client (works in browser + Node).
// Endpoints verified against dev-docs.multihopper.com (Quickstart, API
// Introduction, Create Transfer, Prepare, Confirm Broadcast, Agentic
// Integration, Multi-destination guides).
//
// Base URLs:
//   devnet (mh_test_ keys):     https://devnet.multihopper.com/api/v1
//   production (mh_live_ keys): https://multihopper.com/api/v1
// Auth: x-api-key header (or Authorization: Bearer). Every POST mutation
// requires an Idempotency-Key header (8-64 chars). Errors carry MH_XXX codes.

import { uuid } from './fees.js';

export const DEVNET_BASE = 'https://devnet.multihopper.com/api/v1';
export const MAINNET_BASE = 'https://multihopper.com/api/v1';
export const DEVNET_RPC = 'https://api.devnet.solana.com';
export const MAINNET_RPC = 'https://api.mainnet-beta.solana.com';

export class MultiHopperError extends Error {
  constructor(code, message, status) {
    super(message || code);
    this.name = 'MultiHopperError';
    this.code = code;
    this.status = status;
  }
}

export function envForApiKey(apiKey) {
  if (typeof apiKey !== 'string') throw new Error('API key must be a string');
  if (apiKey.startsWith('mh_test_')) return { env: 'devnet', baseUrl: DEVNET_BASE };
  if (apiKey.startsWith('mh_live_')) return { env: 'mainnet', baseUrl: MAINNET_BASE };
  throw new Error('API key must start with mh_test_ (devnet) or mh_live_ (mainnet)');
}

export class MultiHopperClient {
  /**
   * @param {object} opts
   * @param {string} opts.apiKey  mh_test_... or mh_live_...
   * @param {string} [opts.baseUrl] override (tests use a local mock server)
   * @param {function} [opts.fetchImpl] fetch implementation (defaults to global fetch)
   */
  constructor({ apiKey, baseUrl, fetchImpl } = {}) {
    if (!apiKey) throw new Error('MultiHopperClient needs an API key');
    const env = envForApiKey(apiKey);
    this.apiKey = apiKey;
    this.env = env.env;
    this.baseUrl = (baseUrl || env.baseUrl).replace(/\/$/, '');
    this.fetch = fetchImpl || globalThis.fetch.bind(globalThis);
  }

  async request(path, { method = 'GET', body, idempotencyKey } = {}) {
    const headers = {
      'x-api-key': this.apiKey,
      'Content-Type': 'application/json',
    };
    if (method === 'POST') headers['Idempotency-Key'] = idempotencyKey || uuid();
    let res;
    try {
      res = await this.fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw new MultiHopperError('NETWORK', `Could not reach ${this.baseUrl}: ${e.message}`, 0);
    }
    let data = null;
    const text = await res.text();
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    if (!res.ok) {
      const code = (data && (data.code || data.error?.code)) || `HTTP_${res.status}`;
      const message = (data && (data.message || data.error?.message)) || text || `HTTP ${res.status}`;
      throw new MultiHopperError(code, message, res.status);
    }
    return data;
  }

  /** POST /transfers/estimate — quote fees exactly as the chain will charge. */
  estimate({ tokenMint, amountRaw, tokenDecimals, hops, destinationCount, arrivalSeconds, route } = {}) {
    const body = { tokenMint, amountRaw, tokenDecimals, hops };
    if (destinationCount !== undefined) body.destinationCount = destinationCount;
    if (arrivalSeconds !== undefined) body.arrivalSeconds = arrivalSeconds;
    if (route !== undefined) body.route = route;
    return this.request('/transfers/estimate', { method: 'POST', body });
  }

  /** POST /transfers — create a quoted transfer. Exactly one of recipientWallet / destinations. */
  createTransfer(body) {
    return this.request('/transfers', { method: 'POST', body });
  }

  /** POST /transfers/:id/prepare — unsigned transaction bundle to sign. */
  prepare(transferId) {
    return this.request(`/transfers/${transferId}/prepare`, { method: 'POST', body: {} });
  }

  /**
   * POST /transfers/:id/confirm-broadcast — record signatures.
   * Call 1 (right after keeperFundingTx): { keeperFundingSignature, routeInitSignatures: [] }
   * Call 2 (after everything confirmed): all signature groups.
   */
  confirmBroadcast(transferId, sigs) {
    return this.request(`/transfers/${transferId}/confirm-broadcast`, { method: 'POST', body: sigs });
  }

  /** GET /transfers/:id — status, phase, hops, per-destination payouts. */
  getTransfer(transferId) {
    return this.request(`/transfers/${transferId}`);
  }

  /** GET /transfers?status=&from=&to= — list transfers. */
  listTransfers(params = {}) {
    const q = new URLSearchParams(params).toString();
    return this.request(`/transfers${q ? `?${q}` : ''}`);
  }

  /** GET /transfers/by-external-id/:externalId */
  getTransferByExternalId(externalId) {
    return this.request(`/transfers/by-external-id/${encodeURIComponent(externalId)}`);
  }

  /** GET /usage — fee and volume summary for the integration. */
  getUsage() {
    return this.request('/usage');
  }

  /** GET /hop-library — vetted wallets a custom route can use. NOTE: not available on devnet (MH_019). */
  getHopLibrary() {
    return this.request('/hop-library');
  }

  /** Route templates: save a custom route under a name, reuse with routeTemplateId. */
  listRouteTemplates() {
    return this.request('/route-templates');
  }
  createRouteTemplate(body) {
    return this.request('/route-templates', { method: 'POST', body });
  }
  getRouteTemplate(id) {
    return this.request(`/route-templates/${id}`);
  }
}

/**
 * Describe an MH_XXX error code in plain language (from the API docs).
 * Returns null for unknown codes.
 */
export const ERROR_HELP = {
  MH_001: 'Invalid or missing API key — check the key and the environment (mh_test_ = devnet, mh_live_ = mainnet).',
  MH_002: 'API key revoked — create a new key in the dashboard.',
  MH_003: 'Integration suspended — contact MultiHopper.',
  MH_004: 'Rate limit exceeded — wait for the Retry-After window.',
  MH_010: 'Unsupported token mint or missing pricing context.',
  MH_011: 'Invalid wallet address.',
  MH_012: 'Amount below minimum.',
  MH_013: 'Hops out of range (3–10).',
  MH_014: 'Arrival time below minimum for hop count.',
  MH_015: 'Invalid external ID format.',
  MH_016: 'Amount does not cover the fee (hop amount would be 0 or less).',
  MH_017: 'Destinations cannot be paid (share below what a destination can receive, or SPL multi-destination unsupported on this cluster).',
  MH_018: 'Invalid custom route — the message lists every problem per hop.',
  MH_019: 'The hop library is not available in this environment (devnet). Use hop-count mode instead.',
  MH_020: 'The hop library cannot supply a bundle hop (no wallet of the bundle is left for this route).',
  MH_021: 'Route template not found in your integration.',
  MH_030: 'Transfer not found.',
  MH_031: 'Route creation failed (server).',
  MH_032: 'Funding not completed within timeout.',
  MH_033: 'Transfer already exists (duplicate externalId) — the existing transfer is returned.',
  MH_034: 'Transfer expired.',
  MH_035: 'Transfer not in a state that allows this operation (e.g. prepare on a finished transfer).',
  MH_036: 'Broadcast signature not found on chain.',
  MH_037: 'Broadcast transaction failed on chain.',
  MH_038: 'Broadcast transaction did not invoke the MultiHopper program.',
  MH_039: 'Keeper funding signature required but not provided.',
  MH_040: 'Quote stale: the on-chain fee tier shifted since the quote — create a new transfer.',
  MH_041: 'Destinations not yet bound on chain — broadcast dispersionInitTxs, then confirm again.',
  MH_050: 'Webhook URL unreachable.',
  MH_060: 'Below minimum claim threshold.',
  MH_061: 'Rewards wallet not set.',
  MH_090: 'Internal server error.',
  MH_091: 'Service temporarily unavailable.',
};

export function helpFor(code) {
  return ERROR_HELP[code] || null;
}
