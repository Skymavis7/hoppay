// HopPay — browser app.
// Routed payouts for agent treasuries & creators on Solana, via MultiHopper.
// Static site: no build step, no backend. Your MultiHopper API key lives
// only in this browser's localStorage; your wallet key never leaves your
// wallet. All transfers are signed by you, in your wallet.
//
// Flow (per MultiHopper docs): estimate -> create (quote) -> prepare ->
// sign + broadcast keeperFundingTx FIRST -> confirm-broadcast #1 ->
// sign + broadcast routeInit/orchestrator/session/dispersion in order ->
// confirm-broadcast #2 -> keeper executes hops -> poll status.
//
// Demo mode (no key): walks the same screens with clearly-labelled
// SIMULATED data and no on-chain activity.

import { Connection, PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import {
  MultiHopperClient, MultiHopperError, envForApiKey, helpFor,
  DEVNET_RPC, MAINNET_RPC,
} from './mh-api.js';
import {
  quoteLocal, splitShares, validatePayout, lamportsToSol, solToLamports,
  tokensToRaw, rawToTokens, SOL_MINT, DEVNET_USDC_MINT, MAINNET_USDC_MINT,
  SOL_RENT_EXEMPT_MIN, uuid,
} from './fees.js';
import {
  CoinGeckoClient, formatUsd, formatPrice, formatChange24h, usdValue,
} from './coingecko.js';

const $ = (id) => document.getElementById(id);
const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');

const state = {
  env: 'devnet', // 'devnet' | 'mainnet'
  apiKey: localStorage.getItem('hoppay_api_key') || '',
  demoMode: false,
  wallet: null, // { provider, publicKey: PublicKey }
  connection: null,
  client: null,
  cgKey: localStorage.getItem('hoppay_cg_key') || '',
  cg: null, // CoinGeckoClient
  cgPrices: {}, // { solana: {priceUsd, change24h}, 'usd-coin': {...} }
  cgPicked: null, // long-tail token picked from CoinGecko {id,symbol,name,mint,decimals,priceUsd}
  cgCustomPrice: null, // { mint, priceUsd } for a manually entered mint
  cgListById: {}, // last rendered picker rows, by coin id
  quote: null, // transfer object from create
  prepared: null,
  transferId: null,
  pollTimer: null,
  form: null, // last validated payout request
};

// ---------------------------------------------------------------- log
function log(kind, msg, data) {
  const el = $('debug-log');
  const time = new Date().toLocaleTimeString();
  const line = document.createElement('div');
  line.className = 'log-line';
  line.innerHTML = `<span class="log-time">${time}</span> <span class="log-kind ${kind}">${kind}</span> ${escapeHtml(msg)}`;
  if (data !== undefined) {
    const pre = document.createElement('pre');
    pre.textContent = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
    line.appendChild(pre);
  }
  el.prepend(line);
  while (el.children.length > 200) el.lastChild.remove();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showError(msg, code) {
  const box = $('error-box');
  box.style.display = 'block';
  box.innerHTML = `<strong>Error${code ? ` (${escapeHtml(code)})` : ''}:</strong> ${escapeHtml(msg)}` +
    (code && helpFor(code) ? `<br><span class="muted">${escapeHtml(helpFor(code))}</span>` : '');
  log('error', msg, code ? { code } : undefined);
}

function clearError() { $('error-box').style.display = 'none'; $('error-box').innerHTML = ''; }

function setStep(id, status, note) {
  const li = $(`step-${id}`);
  if (!li) return;
  li.className = `step ${status}`;
  li.querySelector('.step-note').textContent = note || '';
}

// ---------------------------------------------------------------- env / client
function refreshEnvUI() {
  $('env-badge').textContent = state.env === 'devnet' ? 'DEVNET — test only' : 'MAINNET — real funds';
  $('env-badge').className = `badge ${state.env}`;
  $('mainnet-warning').style.display = state.env === 'mainnet' ? 'block' : 'none';
  $('route-custom-note').textContent = state.env === 'devnet'
    ? 'Custom hop-library routes are NOT available on devnet (MH_019). Easy mode only.'
    : 'Custom routes: load the hop library (GET /hop-library) and pick bundles.';
  $('btn-env-devnet').classList.toggle('active', state.env === 'devnet');
  $('btn-env-mainnet').classList.toggle('active', state.env === 'mainnet');
  state.connection = new Connection(state.env === 'devnet' ? DEVNET_RPC : MAINNET_RPC, 'confirmed');
  state.client = null;
  if (state.apiKey) {
    try {
      const env = envForApiKey(state.apiKey);
      if (env.env !== state.env) {
        log('warn', `Key is a ${env.env} key but the app is on ${state.env}. Switch environment or paste the matching key.`);
      } else {
        state.client = new MultiHopperClient({ apiKey: state.apiKey });
        log('info', `API client ready (${env.env}).`);
      }
    } catch (e) { log('error', e.message); }
  }
  $('api-key-status').textContent = state.client ? '✓ key set' : (state.apiKey ? 'key set, but environment mismatch' : 'no key — demo mode only');
}

function getClientOrDemo() {
  if (state.demoMode) return new DemoClient();
  if (!state.client) throw new Error('No API key set. Paste your mh_test_ key (devnet) or switch on Demo mode to walk through a simulated payout.');
  return state.client;
}

// ---------------------------------------------------------------- wallet
function getProvider() {
  if (window.solana && window.solana.isPhantom) return window.solana;
  if (window.solana) return window.solana; // Solflare also injects window.solana
  return null;
}

async function connectWallet() {
  clearError();
  const provider = getProvider();
  if (!provider) {
    showError('No Solana wallet found. Install Phantom (phantom.app) or Solflare, then reload this page.');
    return;
  }
  try {
    const resp = await provider.connect();
    const pk = new PublicKey(resp.publicKey.toString());
    state.wallet = { provider, publicKey: pk };
    $('wallet-address').textContent = pk.toString();
    $('btn-connect').textContent = 'Connected ✓';
    $('btn-connect').disabled = true;
    log('info', `Wallet connected: ${pk.toString()}`);
    await refreshBalance();
  } catch (e) {
    showError(`Wallet connection failed: ${e.message}`);
  }
}

async function refreshBalance() {
  if (!state.wallet) return;
  try {
    const lamports = await state.connection.getBalance(state.wallet.publicKey);
    $('wallet-balance').textContent = `${lamportsToSol(lamports)} SOL`;
    log('info', `Balance: ${lamportsToSol(lamports)} SOL (devnet)`);
  } catch (e) {
    log('error', `Balance check failed: ${e.message}`);
  }
}

async function tokenBalance(mint, decimals) {
  if (!state.wallet) return null;
  if (mint === SOL_MINT) {
    const lamports = await state.connection.getBalance(state.wallet.publicKey);
    return { raw: BigInt(lamports), ui: lamportsToSol(lamports) };
  }
  const accounts = await state.connection.getTokenAccountsByOwner(state.wallet.publicKey, { mint: new PublicKey(mint) });
  let total = 0n;
  for (const { account } of accounts.value) {
    const data = account.data; // Buffer/Uint8Array, SPL account layout: amount at bytes 64..72 (u64 LE)
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    let amount = 0n;
    for (let i = 0; i < 8; i++) amount |= BigInt(bytes[64 + i]) << BigInt(8 * i);
    total += amount;
  }
  return { raw: total, ui: rawToTokens(total, decimals) };
}


// ---------------------------------------------------------------- CoinGecko market data
// Live prices from CoinGecko power the quote screen: SOL price, the USD
// value of the payout, and the long-tail Solana token picker. No key is
// required (public API); an optional Analyst/Demo key lives only in this
// browser's localStorage and is sent only to CoinGecko. Prices are live
// even in Demo mode (the payout is simulated, the market data is real);
// a CoinGecko outage never blocks the payout flow.
function cgClient() {
  if (!state.cg) state.cg = new CoinGeckoClient({ apiKey: state.cgKey, cacheTtlMs: 55000 });
  return state.cg;
}

function cgKeyStatus() {
  $('cg-key-status').textContent = state.cgKey
    ? `key set — ${cgClient().sourceLabel}`
    : 'no key — public CoinGecko API';
}

async function refreshCoinGecko() {
  try {
    const prices = await cgClient().prices(['solana', 'usd-coin']);
    state.cgPrices = prices;
    const sol = prices.solana;
    if (sol) {
      $('cg-sol-price').textContent = formatPrice(sol.priceUsd);
      const chg = $('cg-sol-change');
      chg.textContent = formatChange24h(sol.change24h);
      chg.className = sol.change24h == null ? 'muted' : (sol.change24h >= 0 ? 'pos' : 'neg');
    }
    $('cg-updated').textContent =
      `Updated ${new Date().toLocaleTimeString()} · ${cgClient().sourceLabel} · auto-refreshes every 60s`;
    cgKeyStatus();
    log('info', `CoinGecko: SOL ${sol ? formatPrice(sol.priceUsd) : '—'} (${cgClient().sourceLabel})`);
  } catch (e) {
    $('cg-updated').textContent = `CoinGecko unavailable right now: ${e.message} Prices will retry automatically; payouts are unaffected.`;
    log('warn', `CoinGecko price fetch failed: ${e.message}`);
  }
  updatePayoutUsd();
}

function renderCgTokenList(rows, heading) {
  state.cgListById = {};
  if (!rows.length) {
    $('cg-token-list').innerHTML = '<p class="muted">No tokens returned by CoinGecko for that search.</p>';
    return;
  }
  for (const r of rows) state.cgListById[r.id] = r;
  $('cg-token-list').innerHTML =
    (heading ? `<p class="muted">${escapeHtml(heading)}</p>` : '') +
    rows.map((r) => `<button class="token-row" type="button" data-cg-id="${escapeHtml(r.id)}">
      <span><span class="t-name">${escapeHtml(r.symbol)}</span> ${escapeHtml(r.name)}
      <span class="t-meta">${r.rank ? `#${r.rank}` : ''}</span></span>
      <span class="t-price">${r.priceUsd != null ? formatPrice(r.priceUsd) : 'price on pick'}
      ${r.change24h != null ? `<span class="${r.change24h >= 0 ? 'pos' : 'neg'}">${escapeHtml(formatChange24h(r.change24h))}</span>` : ''}</span>
    </button>`).join('');
  for (const b of document.querySelectorAll('[data-cg-id]')) {
    b.onclick = () => pickCgToken(b.dataset.cgId);
  }
}

async function loadLongTail() {
  try {
    const rows = await cgClient().solanaLongTail({ perPage: 50, page: 2 });
    renderCgTokenList(rows, 'Long-tail Solana tokens (CoinGecko solana-ecosystem, beyond the large caps) — click to pay out in one:');
    log('info', `CoinGecko long-tail list loaded: ${rows.length} Solana tokens`);
  } catch (e) {
    $('cg-token-list').innerHTML = `<p class="muted">CoinGecko token list unavailable: ${escapeHtml(e.message)}</p>`;
    log('warn', `CoinGecko long-tail fetch failed: ${e.message}`);
  }
}

async function searchCgTokens() {
  const q = $('cg-search').value.trim();
  if (!q) { await loadLongTail(); return; }
  try {
    const rows = await cgClient().search(q);
    renderCgTokenList(rows.slice(0, 25), `CoinGecko search results for "${q}" — click to resolve its Solana mint:`);
  } catch (e) {
    $('cg-token-list').innerHTML = `<p class="muted">CoinGecko search failed: ${escapeHtml(e.message)}</p>`;
    log('warn', `CoinGecko search failed: ${e.message}`);
  }
}

async function pickCgToken(id) {
  const known = state.cgListById[id] || {};
  $('cg-picked').textContent = `Resolving ${known.symbol || id} on Solana via CoinGecko…`;
  try {
    const platform = await cgClient().coinSolanaPlatform(id);
    if (!platform || !platform.mint) {
      $('cg-picked').textContent = `${known.name || id} has no Solana mint on CoinGecko, so it cannot be a payout token here. Pick a Solana token from the long-tail list.`;
      log('warn', `CoinGecko: ${id} has no Solana platform`);
      return;
    }
    let priceUsd = typeof known.priceUsd === 'number' ? known.priceUsd : null;
    if (priceUsd == null) {
      try { priceUsd = (await cgClient().tokenPriceByMint(platform.mint))?.priceUsd ?? null; } catch { /* price optional */ }
    }
    state.cgPicked = { ...platform, priceUsd };
    $('token-select').value = 'custom';
    $('custom-token').style.display = 'block';
    $('custom-mint').value = platform.mint;
    if (platform.decimals != null) $('custom-decimals').value = platform.decimals;
    $('custom-symbol').value = platform.symbol;
    $('cg-picked').textContent =
      `Picked ${platform.symbol} (${platform.name}) — mint ${platform.mint}, decimals ${platform.decimals ?? '?'}` +
      `${priceUsd != null ? `, CoinGecko price ${formatPrice(priceUsd)}` : ''}. Payout token set in the builder below.` +
      (state.env === 'devnet' ? ' This is a mainnet mint: on devnet it is pricing/demo only — switch to Mainnet to pay out in it for real.' : '');
    log('info', `CoinGecko token picked: ${platform.symbol} mint ${platform.mint} decimals ${platform.decimals} price ${priceUsd}`);
    updatePayoutUsd();
  } catch (e) {
    $('cg-picked').textContent = `Could not resolve that token via CoinGecko: ${e.message}`;
    log('warn', `CoinGecko pick failed for ${id}: ${e.message}`);
  }
}

/** Current CoinGecko USD price for the builder/form token, or null. */
function currentTokenPrice(form) {
  let mint, symbol;
  if (form) { mint = form.tokenMint; symbol = form.tokenSymbol; }
  else {
    const t = $('token-select').value;
    if (t === 'SOL') { mint = SOL_MINT; symbol = 'SOL'; }
    else if (t.startsWith('USDC')) { mint = MAINNET_USDC_MINT; symbol = 'USDC'; }
    else { mint = $('custom-mint').value.trim(); symbol = $('custom-symbol').value.trim() || 'TOKEN'; }
  }
  if (mint === SOL_MINT || symbol === 'SOL') {
    const p = state.cgPrices.solana?.priceUsd;
    return typeof p === 'number' ? { priceUsd: p, symbol: 'SOL' } : null;
  }
  if (symbol === 'USDC') {
    const p = state.cgPrices['usd-coin']?.priceUsd;
    return typeof p === 'number' ? { priceUsd: p, symbol: 'USDC' } : null;
  }
  if (state.cgPicked && mint === state.cgPicked.mint && typeof state.cgPicked.priceUsd === 'number') {
    return { priceUsd: state.cgPicked.priceUsd, symbol: state.cgPicked.symbol };
  }
  if (state.cgCustomPrice && mint === state.cgCustomPrice.mint) {
    return { priceUsd: state.cgCustomPrice.priceUsd, symbol };
  }
  return null;
}

function updatePayoutUsd() {
  const el = $('payout-usd');
  if (!el) return;
  const price = currentTokenPrice();
  const amount = $('total-amount').value.trim();
  if (!price) {
    el.textContent = 'USD value (CoinGecko): price unavailable for this token yet — pick it from the CoinGecko list above.';
    return;
  }
  const value = usdValue(amount, price.priceUsd);
  el.textContent = value != null && amount
    ? `USD value (CoinGecko): ≈ ${formatUsd(value)}  (${amount} ${price.symbol} × ${formatPrice(price.priceUsd)})`
    : `USD value (CoinGecko): 1 ${price.symbol} = ${formatPrice(price.priceUsd)} — enter an amount`;
}

async function priceCustomMint() {
  const mint = $('custom-mint').value.trim();
  if (!isPlausibleMint(mint)) return;
  if (state.cgPicked && mint === state.cgPicked.mint) { updatePayoutUsd(); return; }
  try {
    const row = await cgClient().tokenPriceByMint(mint);
    if (row) {
      state.cgCustomPrice = { mint, priceUsd: row.priceUsd };
      log('info', `CoinGecko price for custom mint ${mint.slice(0, 8)}…: ${formatPrice(row.priceUsd)}`);
    }
  } catch (e) {
    log('warn', `CoinGecko custom-mint price failed: ${e.message}`);
  }
  updatePayoutUsd();
}

function isPlausibleMint(s) { return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s || ''); }

// ---------------------------------------------------------------- recipients editor
function readRecipients() {
  const rows = [...document.querySelectorAll('#recipients-body tr')];
  return rows.map((tr) => ({
    wallet: tr.querySelector('.rcpt-wallet').value.trim(),
    amount: tr.querySelector('.rcpt-amount').value.trim(),
  })).filter((r) => r.wallet || r.amount);
}

function addRecipientRow(wallet = '', amount = '') {
  const tr = document.createElement('tr');
  tr.innerHTML = `<td><input class="rcpt-wallet" placeholder="Solana wallet address" value="${escapeHtml(wallet)}"></td>
    <td><input class="rcpt-amount" type="text" inputmode="decimal" placeholder="0.0" value="${escapeHtml(amount)}"></td>
    <td class="rcpt-share">—</td>
    <td><button class="btn small danger rcpt-remove" type="button">✕</button></td>`;
  tr.querySelector('.rcpt-remove').onclick = () => { tr.remove(); updateShares(); };
  tr.querySelector('.rcpt-amount').oninput = updateShares;
  $('recipients-body').appendChild(tr);
}

function readForm() {
  const token = $('token-select').value;
  let mint, decimals, symbol;
  if (token === 'SOL') { mint = SOL_MINT; decimals = 9; symbol = 'SOL'; }
  else if (token === 'USDC-devnet') { mint = DEVNET_USDC_MINT; decimals = 6; symbol = 'USDC'; }
  else if (token === 'USDC-mainnet') { mint = MAINNET_USDC_MINT; decimals = 6; symbol = 'USDC'; }
  else { mint = $('custom-mint').value.trim(); decimals = parseInt($('custom-decimals').value, 10) || 6; symbol = $('custom-symbol').value.trim() || 'TOKEN'; }
  const totalTokens = $('total-amount').value.trim();
  const amountRaw = tokensToRaw(totalTokens, decimals);
  const rows = readRecipients();
  // Recipient amounts are entered in token units; convert to raw shares.
  const destinations = rows.map((r) => ({ wallet: r.wallet, amountRaw: tokensToRaw(r.amount, decimals).toString() }));
  return {
    tokenMint: mint, amountRaw: amountRaw.toString(), amountTokens: totalTokens,
    tokenDecimals: decimals, tokenSymbol: symbol,
    sourceOwner: state.wallet ? state.wallet.publicKey.toString() : '',
    destinations,
    hops: parseInt($('hops').value, 10),
    arrivalSeconds: parseInt($('arrival-minutes').value, 10) * 60,
    externalId: $('external-id').value.trim() || `hoppay-${Date.now()}`,
    routeMode: document.querySelector('input[name="route-mode"]:checked').value,
  };
}

function updateShares() {
  const total = parseFloat($('total-amount').value) || 0;
  for (const tr of document.querySelectorAll('#recipients-body tr')) {
    const amt = parseFloat(tr.querySelector('.rcpt-amount').value) || 0;
    tr.querySelector('.rcpt-share').textContent = total > 0 ? `${((amt / total) * 100).toFixed(1)}%` : '—';
  }
  const sum = readRecipients().reduce((a, r) => a + (parseFloat(r.amount) || 0), 0);
  $('recipients-sum').textContent = `Sum of shares: ${sum} (total: ${total || 0})`;
  $('recipients-sum').style.color = Math.abs(sum - total) < 1e-9 ? 'var(--ok)' : 'var(--warn)';
  updatePayoutUsd();
}

// ---------------------------------------------------------------- estimate + create
async function onEstimate() {
  clearError();
  if (!state.wallet) { showError('Connect your wallet first.'); return; }
  let form;
  try { form = readForm(); } catch (e) { showError(e.message); return; }
  const errors = validatePayout({ ...form, flatFeePerHopLamports: 0n });
  if (errors.length) { showError(errors.join(' ')); return; }
  state.form = form;
  $('estimate-panel').style.display = 'block';
  $('estimate-body').innerHTML = '<p class="muted">Estimating…</p>';
  log('info', 'Estimating fees', { token: form.tokenSymbol, amount: form.amountTokens, hops: form.hops, destinations: form.destinations.length });
  // Local estimate first (always available).
  let local;
  try { local = quoteLocal(form.amountRaw, { hops: form.hops, flatFeePerHopLamports: 0n }); } catch (e) { local = null; }
  let api = null;
  try {
    const client = getClientOrDemo();
    api = await client.estimate({
      tokenMint: form.tokenMint, amountRaw: form.amountRaw, tokenDecimals: form.tokenDecimals,
      hops: form.hops, destinationCount: form.destinations.length, arrivalSeconds: form.arrivalSeconds,
    });
    log('info', 'API estimate received', api);
  } catch (e) {
    log('warn', `API estimate failed: ${e.message}`);
    if (!(e instanceof MultiHopperError) || e.code === 'NETWORK') showError(`API estimate failed: ${e.message}`);
  }
  renderEstimate(form, local, api);
}

function renderEstimate(form, local, api) {
  const rows = [];
  if (api) {
    rows.push(['Fee tier', api.tier || '—']);
    rows.push(['Percent fee', `${api.percentFeeBps ?? 50} bps (${rawToTokens(api.percentFeeRaw ?? '0', form.tokenDecimals)} ${form.tokenSymbol})`]);
    rows.push(['Flat fee / hop', `${api.flatFeeLamportsPerHop ?? '—'} lamports`]);
    rows.push(['Total flat fee', `${api.totalFlatFeeLamports ?? '—'} lamports`]);
    rows.push(['Recipient receives', `${rawToTokens(api.recipientReceivesRaw ?? '0', form.tokenDecimals)} ${form.tokenSymbol}`]);
    rows.push(['SOL needed up front', api.sol ? `${lamportsToSol(api.sol.requiredSolUpFrontLamports ?? 0)} SOL` : '—']);
    if (!state.demoMode) rows.push(['USD equivalent (MultiHopper)', api.usdEquivalent != null ? `$${api.usdEquivalent}` : '—']);
    if (api.sol?.breakdown) rows.push(['Fee breakdown (lamports)', JSON.stringify(api.sol.breakdown)]);
  } else if (local) {
    rows.push(['Percent fee (local estimate)', `50 bps ≈ ${rawToTokens(local.percentFeeRaw, form.tokenDecimals)} ${form.tokenSymbol}`]);
    rows.push(['Integrator share (0.25%)', `${rawToTokens(local.integratorShareRaw, form.tokenDecimals)} ${form.tokenSymbol}`]);
    rows.push(['Recipient receives (local estimate)', `${rawToTokens(local.recipientReceivesRaw, form.tokenDecimals)} ${form.tokenSymbol}`]);
    rows.push(['Note', 'Local estimate only — flat per-hop fee is set by the API quote. Add your API key for an exact quote.']);
  }
  const cgPrice = currentTokenPrice(form);
  if (cgPrice) {
    rows.push(['Payout value (CoinGecko)', `≈ ${formatUsd(usdValue(form.amountTokens, cgPrice.priceUsd))} (${form.amountTokens} ${form.tokenSymbol} × ${formatPrice(cgPrice.priceUsd)})`]);
    const receivesRaw = api?.recipientReceivesRaw ?? local?.recipientReceivesRaw;
    if (receivesRaw != null) {
      const receivesTokens = rawToTokens(receivesRaw, form.tokenDecimals);
      rows.push(['Recipients receive (CoinGecko)', `≈ ${formatUsd(usdValue(receivesTokens, cgPrice.priceUsd))} (${receivesTokens} ${form.tokenSymbol} after fees)`]);
    }
  }
  rows.push(['Hops', String(form.hops)]);
  rows.push(['Arrival', `${form.arrivalSeconds / 60} minutes from now`]);
  rows.push(['Destinations', String(form.destinations.length)]);
  $('estimate-body').innerHTML = `<table class="kv">${rows.map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`).join('')}</table>
    <button id="btn-create" class="btn primary">Create transfer (get quote)</button>`;
  $('btn-create').onclick = onCreate;
}

async function onCreate() {
  clearError();
  const form = state.form;
  if (!form) return;
  try {
    const client = getClientOrDemo();
    const body = {
      tokenMint: form.tokenMint, amountRaw: form.amountRaw, amountTokens: form.amountTokens,
      tokenDecimals: form.tokenDecimals, tokenSymbol: form.tokenSymbol,
      sourceOwner: form.sourceOwner, hops: form.hops, arrivalSeconds: form.arrivalSeconds,
      externalId: form.externalId,
    };
    if (form.destinations.length === 1) body.recipientWallet = form.destinations[0].wallet;
    else body.destinations = form.destinations;
    log('info', 'Creating transfer', body);
    const transfer = await client.createTransfer(body);
    state.quote = transfer;
    state.transferId = transfer.id;
    log('info', 'Quote received', transfer);
    renderQuote(transfer, form);
    setStep('create', 'done', `Transfer #${transfer.id} — status: ${transfer.status}`);
  } catch (e) {
    if (e instanceof MultiHopperError) showError(e.message, e.code);
    else showError(e.message);
  }
}

function renderQuote(t, form) {
  $('quote-panel').style.display = 'block';
  const destLines = (t.destinations || []).map((d) => `${d.wallet.slice(0, 8)}…${d.wallet.slice(-4)} → ${rawToTokens(d.amountRaw, form.tokenDecimals)} ${form.tokenSymbol}`).join('<br>');
  $('quote-body').innerHTML = `<table class="kv">
    <tr><th>Transfer ID</th><td>${t.id} (${escapeHtml(t.supportBundleId || '')})</td></tr>
    <tr><th>Status</th><td>${escapeHtml(t.status)}</td></tr>
    <tr><th>Amount</th><td>${rawToTokens(t.amountRaw, form.tokenDecimals)} ${form.tokenSymbol}</td></tr>
    ${(() => { const p = currentTokenPrice(form); return p ? `<tr><th>Payout value (CoinGecko)</th><td>≈ ${formatUsd(usdValue(rawToTokens(t.amountRaw, form.tokenDecimals), p.priceUsd))} at quote time (1 ${form.tokenSymbol} = ${formatPrice(p.priceUsd)})</td></tr>` : ''; })()}
    <tr><th>Recipient receives</th><td>${rawToTokens(t.recipientReceivesRaw, form.tokenDecimals)} ${form.tokenSymbol}</td></tr>
    <tr><th>Percent fee</th><td>${t.percentFeeBps} bps (${rawToTokens(t.percentFeeRaw, form.tokenDecimals)} ${form.tokenSymbol})</td></tr>
    <tr><th>Flat fee</th><td>${t.totalFlatFeeLamports} lamports (${t.flatFeeLamportsPerHop}/hop × ${t.hops})</td></tr>
    <tr><th>Expires</th><td>${escapeHtml(t.expiresAt || '—')}</td></tr>
    ${destLines ? `<tr><th>Destinations</th><td>${destLines}</td></tr>` : ''}
    </table>
    <p class="muted">Quote is locked until ${escapeHtml(t.expiresAt || 'expiry')}. Preparing the transfer re-checks the fee tier — if it shifted you get MH_040 and must create a new transfer.</p>
    <button id="btn-prepare" class="btn primary">Prepare &amp; sign (deploy route)</button>
    <button id="btn-resume" class="btn">Resume / re-prepare</button>`;
  $('btn-prepare').onclick = onPrepareAndSign;
  $('btn-resume').onclick = onPrepareAndSign;
  setStep('quote', 'done', `Quote #${t.id} locked`);
}

// ---------------------------------------------------------------- signing helpers
function b64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function deserializeTx(b64) {
  const bytes = b64ToBytes(b64);
  try {
    return { tx: VersionedTransaction.deserialize(bytes), kind: 'v0' };
  } catch {
    return { tx: Transaction.from(bytes), kind: 'legacy' };
  }
}

function signerIndex(tx, kind, ownerPubkey) {
  if (kind === 'v0') {
    return tx.message.staticAccountKeys.findIndex((k) => k.equals(ownerPubkey));
  }
  return tx.signatures.findIndex((s) => s.publicKey.equals(ownerPubkey));
}

function signatureOf(tx, kind, ownerPubkey) {
  if (kind === 'v0') {
    const idx = signerIndex(tx, kind, ownerPubkey);
    const sig = tx.signatures[idx];
    if (!sig) throw new Error('Wallet signature missing after signing (v0)');
    return bs58.encode(sig);
  }
  const entry = tx.signatures.find((s) => s.publicKey.equals(ownerPubkey));
  if (!entry || !entry.signature) throw new Error('Wallet signature missing after signing (legacy)');
  return bs58.encode(entry.signature);
}

async function signAndBroadcast(b64, ownerPubkey, label) {
  if (state.demoMode) {
    log('info', `[DEMO] ${label}: simulated sign + broadcast (no on-chain activity)`);
    await new Promise((r) => setTimeout(r, 600));
    return `SIMULATED_${label}_${Math.random().toString(36).slice(2, 10)}`;
  }
  const { tx, kind } = deserializeTx(b64);
  const signed = await state.wallet.provider.signTransaction(tx);
  const raw = signed.serialize();
  const sig = await state.connection.sendRawTransaction(raw, { skipPreflight: false, preflightCommitment: 'confirmed' });
  await state.connection.confirmTransaction(sig, 'confirmed');
  log('info', `${label} broadcast + confirmed: ${sig}`);
  // The returned signature should equal the wallet's signature on the tx.
  return sig;
}

// ---------------------------------------------------------------- execute lifecycle
async function onPrepareAndSign() {
  clearError();
  if (!state.transferId) { showError('No transfer to prepare — create one first.'); return; }
  if (!state.wallet && !state.demoMode) { showError('Connect your wallet first.'); return; }
  const owner = state.wallet ? state.wallet.publicKey : new PublicKey('11111111111111111111111111111111');
  try {
    const client = getClientOrDemo();
    setStep('prepare', 'active', 'Requesting prepared transactions…');
    log('info', `Preparing transfer #${state.transferId}`);
    const res = await client.prepare(state.transferId);
    state.prepared = res.preparedTxs || res;
    log('info', 'Prepared bundle received', state.prepared);
    if (state.prepared.resume?.nothingToDo) {
      setStep('prepare', 'done', 'Nothing left to sign — already on chain.');
      await finishConfirm();
      return;
    }
    setStep('prepare', 'done', `Bundle ready (blockhash valid ~60s — sign fast)`);
    const p = state.prepared;
    const sigs = { routeInitSignatures: [], sessionInitSignatures: [], dispersionInitSignatures: [] };

    // 1. Keeper funding FIRST.
    if (p.keeperFundingTx) {
      setStep('funding', 'active', 'Signing + broadcasting keeper funding…');
      const sig = await signAndBroadcast(p.keeperFundingTx, owner, 'keeperFundingTx');
      sigs.keeperFundingSignature = sig;
      setStep('funding', 'done', sig.slice(0, 20) + '…');
      // Confirm #1 immediately.
      setStep('confirm1', 'active', 'Recording keeper funding…');
      await client.confirmBroadcast(state.transferId, { keeperFundingSignature: sig, routeInitSignatures: [] });
      setStep('confirm1', 'done', 'Keeper funding recorded');
      log('info', 'Confirm-broadcast #1 done');
    } else {
      setStep('funding', 'done', 'Keeper already funded (resumed).');
      setStep('confirm1', 'done', 'Skipped (already funded).');
    }

    // 2. Route init txs (v0, server pre-signed — preserve existing sigs).
    for (let i = 0; i < (p.routeInitTxs || []).length; i++) {
      setStep('route', 'active', `Signing route init ${i + 1}/${p.routeInitTxs.length}…`);
      const sig = await signAndBroadcast(p.routeInitTxs[i].base64, owner, `routeInitTx[${i}]`);
      sigs.routeInitSignatures.push(sig);
    }
    setStep('route', 'done', `${(p.routeInitTxs || []).length} tx(s)`);

    // 3. Orchestrator init (legacy).
    if (p.orchestratorInitTx) {
      setStep('orchestrator', 'active', 'Signing orchestrator init…');
      const sig = await signAndBroadcast(p.orchestratorInitTx, owner, 'orchestratorInitTx');
      sigs.orchestratorInitSignature = sig;
      setStep('orchestrator', 'done', sig.slice(0, 20) + '…');
    } else setStep('orchestrator', 'done', 'Already initialized.');

    // 4. Session init txs.
    for (let i = 0; i < (p.sessionInitTxs || []).length; i++) {
      setStep('session', 'active', `Signing session init ${i + 1}/${p.sessionInitTxs.length}…`);
      const sig = await signAndBroadcast(p.sessionInitTxs[i], owner, `sessionInitTx[${i}]`);
      sigs.sessionInitSignatures.push(sig);
    }
    setStep('session', 'done', `${(p.sessionInitTxs || []).length} tx(s)`);

    // 5. Dispersion init txs (multi-destination only).
    for (let i = 0; i < (p.dispersionInitTxs || []).length; i++) {
      setStep('dispersion', 'active', `Signing dispersion init ${i + 1}/${p.dispersionInitTxs.length}…`);
      const sig = await signAndBroadcast(p.dispersionInitTxs[i], owner, `dispersionInitTx[${i}]`);
      sigs.dispersionInitSignatures.push(sig);
    }
    setStep('dispersion', 'done', `${(p.dispersionInitTxs || []).length} tx(s)`);

    // 6. Confirm #2 — only after everything confirmed on-chain.
    setStep('confirm2', 'active', 'Recording all signatures…');
    await client.confirmBroadcast(state.transferId, sigs);
    setStep('confirm2', 'done', 'Transfer is processing — keeper takes over');
    log('info', 'Confirm-broadcast #2 done — transfer processing');
    await finishConfirm();
  } catch (e) {
    if (e instanceof MultiHopperError && e.code === 'MH_040') {
      showError('Quote went stale (fee tier shifted). Create a new transfer to re-quote.', 'MH_040');
      setStep('prepare', 'error', 'MH_040 — re-create the transfer');
    } else if (e instanceof MultiHopperError && e.code === 'MH_041') {
      showError('Destinations not yet bound on chain. Press "Resume / re-prepare" to broadcast what is still missing, then confirm again.', 'MH_041');
    } else if (e instanceof MultiHopperError) {
      showError(e.message, e.code);
    } else {
      showError(`Signing/broadcast failed: ${e.message}. Nothing was lost — press "Resume / re-prepare" to continue from on-chain state.`);
    }
  }
}

async function finishConfirm() {
  $('tracking-panel').style.display = 'block';
  await pollStatus();
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = setInterval(pollStatus, 10000);
}

async function pollStatus() {
  if (!state.transferId) return;
  try {
    const client = getClientOrDemo();
    const t = await client.getTransfer(state.transferId);
    renderTracking(t);
    if (['completed', 'refunded', 'expired', 'failed'].includes(t.status)) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
      log('info', `Transfer finished: ${t.status}`);
    }
  } catch (e) {
    log('warn', `Status poll failed: ${e.message}`);
  }
}

function renderTracking(t) {
  const form = state.form;
  const decimals = form ? form.tokenDecimals : 9;
  const symbol = form ? form.tokenSymbol : 'SOL';
  let html = `<table class="kv">
    <tr><th>Status</th><td><strong>${escapeHtml(t.status)}</strong></td></tr>
    <tr><th>Transfer</th><td>#${t.id} (${escapeHtml(t.supportBundleId || '')})</td></tr>`;
  if (t.destinations) {
    html += `<tr><th>Payouts</th><td>${t.destinations.map((d) => `${d.wallet.slice(0, 8)}… → ${d.status}${d.payoutSignature ? ` (<a target="_blank" rel="noopener" href="https://explorer.solana.com/tx/${d.payoutSignature}${state.env === 'devnet' ? '?cluster=devnet' : ''}">tx</a>)` : ''}`).join('<br>')}</td></tr>`;
  }
  html += '</table>';
  const hops = t.route?.hops || [];
  if (hops.length) {
    html += '<h4>Route hops</h4><ol class="hops">' + hops.map((h) => `<li>
      <strong>${h.label || h.address?.slice(0, 8) + '…' || `Hop ${h.index}`}</strong>
      ${h.category ? `<span class="muted">(${escapeHtml(h.category)})</span>` : ''}
      <br><span class="muted">scheduled: ${escapeHtml(h.scheduledAt || '—')} · executed: ${escapeHtml(h.executedAt || '—')}</span>
      ${h.txSignature ? `<br><a target="_blank" rel="noopener" href="https://explorer.solana.com/tx/${h.txSignature}${state.env === 'devnet' ? '?cluster=devnet' : ''}">view tx</a>` : ''}
    </li>`).join('') + '</ol>';
  }
  $('tracking-body').innerHTML = html;
}

// ---------------------------------------------------------------- history + usage
async function onRefreshHistory() {
  clearError();
  try {
    const client = getClientOrDemo();
    const list = await client.listTransfers({ take: 20 });
    const items = list.items || list.transfers || list || [];
    $('history-body').innerHTML = items.length ? `<table class="kv">${items.map((t) => `<tr><th>#${t.id}</th><td>${escapeHtml(t.status)} · ${rawToTokens(t.amountRaw || '0', 9)} SOL · ${escapeHtml(t.createdAt || '')} <button class="btn small" data-track="${t.id}">Track</button></td></tr>`).join('')}</table>` : '<p class="muted">No transfers yet.</p>';
    for (const b of document.querySelectorAll('[data-track]')) {
      b.onclick = () => { state.transferId = Number(b.dataset.track); $('tracking-panel').style.display = 'block'; pollStatus(); };
    }
  } catch (e) {
    showError(e instanceof MultiHopperError ? e.message : e.message, e.code);
  }
}

async function onRefreshUsage() {
  clearError();
  try {
    const client = getClientOrDemo();
    const u = await client.getUsage();
    $('usage-body').innerHTML = `<pre>${escapeHtml(JSON.stringify(u, null, 2))}</pre>`;
    log('info', 'Usage fetched', u);
  } catch (e) {
    showError(e instanceof MultiHopperError ? e.message : e.message, e.code);
  }
}

// ---------------------------------------------------------------- demo client (simulated, no network, no chain)
class DemoClient {
  constructor() { this._id = 4242; }
  async estimate(p) {
    await new Promise((r) => setTimeout(r, 500));
    const local = quoteLocal(p.amountRaw, { hops: p.hops, flatFeePerHopLamports: 375000n });
    return {
      tier: 'tier_2 (simulated)', percentFeeBps: 50,
      percentFeeRaw: local.percentFeeRaw.toString(),
      flatFeeLamportsPerHop: 375000,
      totalFlatFeeLamports: local.totalFlatFeeLamports.toString(),
      recipientReceivesRaw: local.recipientReceivesRaw.toString(),
      usdEquivalent: 1502.50,
      sol: { requiredSolUpFrontLamports: '2500000', breakdown: { screeningFeeLamports: 0, dispersionRentLamports: 0 } },
    };
  }
  async createTransfer(body) {
    await new Promise((r) => setTimeout(r, 500));
    const local = quoteLocal(body.amountRaw, { hops: body.hops, flatFeePerHopLamports: 375000n });
    return {
      id: this._id, externalId: body.externalId, supportBundleId: 'MH-demo-4242',
      tokenMint: body.tokenMint, amountRaw: body.amountRaw, amountTokens: body.amountTokens,
      sourceOwner: body.sourceOwner, recipientWallet: body.recipientWallet || null,
      destinations: body.destinations ? body.destinations.map((d) => ({ ...d, status: 'pending', payoutSignature: null, paidAt: null })) : null,
      fundingStrategy: 'direct_orchestration', hops: body.hops, arrivalSeconds: body.arrivalSeconds,
      pricingTier: 'tier_2 (simulated)', percentFeeBps: 50, percentFeeRaw: local.percentFeeRaw.toString(),
      flatFeeLamportsPerHop: 375000, totalFlatFeeLamports: local.totalFlatFeeLamports.toString(),
      recipientReceivesRaw: local.recipientReceivesRaw.toString(), status: 'quote', isTest: true,
      quotedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 30 * 60000).toISOString(),
      createdAt: new Date().toISOString(),
    };
  }
  async prepare() {
    await new Promise((r) => setTimeout(r, 500));
    return {
      transfer: { id: this._id, status: 'awaiting_signature' },
      preparedTxs: {
        keeperFundingTx: 'SIMULATED', routeInitTxs: [{ base64: 'SIMULATED' }],
        orchestratorInitTx: null, sessionInitTxs: ['SIMULATED'], dispersionInitTxs: [],
        recentBlockhash: 'SIMULATED', lastValidBlockHeight: 0,
        resume: { nothingToDo: false },
      },
    };
  }
  async confirmBroadcast() {
    await new Promise((r) => setTimeout(r, 400));
    return { transfer: { id: this._id, status: 'processing' } };
  }
  async getTransfer() {
    await new Promise((r) => setTimeout(r, 300));
    const now = Date.now();
    return {
      id: this._id, supportBundleId: 'MH-demo-4242', status: 'processing',
      route: { hops: Array.from({ length: state.form?.hops || 5 }, (_, i) => ({
        index: i, address: 'SIMULATED', label: i === 0 ? 'USDC contract' : `Hop wallet ${i + 1}`,
        category: 'cex', scheduledAt: new Date(now + i * 60000).toISOString(), executedAt: i === 0 ? new Date(now).toISOString() : null,
        txSignature: i === 0 ? 'SIMULATED_TX_SIG' : null,
      })) },
      destinations: state.form?.destinations.map((d) => ({ ...d, status: 'pending', payoutSignature: null, paidAt: null })) || null,
    };
  }
  async listTransfers() { return { items: [{ id: this._id, status: 'processing', amountRaw: state.form?.amountRaw || '0', createdAt: new Date().toISOString() }] }; }
  async getUsage() { return { volumeUsd: 0, transfers: 1, revenueShareUsd: 0, note: 'SIMULATED — demo mode, no real volume.' }; }
  async getHopLibrary() { throw new MultiHopperError('MH_019', 'The hop library is not available in this environment (devnet).', 400); }
}

// ---------------------------------------------------------------- wiring
function init() {
  refreshEnvUI();
  if (state.apiKey) $('api-key').value = state.apiKey;
  $('btn-env-devnet').onclick = () => { state.env = 'devnet'; refreshEnvUI(); };
  $('btn-env-mainnet').onclick = () => {
    if (!confirm('MAINNET uses real funds and a live (mh_live_) API key. Continue?')) return;
    state.env = 'mainnet'; refreshEnvUI();
  };
  $('btn-save-key').onclick = () => {
    const key = $('api-key').value.trim();
    if (key && !key.startsWith('mh_test_') && !key.startsWith('mh_live_')) { showError('API key must start with mh_test_ or mh_live_.'); return; }
    state.apiKey = key;
    localStorage.setItem('hoppay_api_key', key);
    clearError();
    refreshEnvUI();
    log('info', key ? 'API key saved to this browser only (localStorage).' : 'API key cleared.');
  };
  $('btn-clear-key').onclick = () => { state.apiKey = ''; localStorage.removeItem('hoppay_api_key'); $('api-key').value = ''; refreshEnvUI(); };
  $('btn-demo').onclick = () => {
    state.demoMode = !state.demoMode;
    $('btn-demo').textContent = state.demoMode ? 'Demo mode: ON (simulated)' : 'Demo mode: OFF';
    $('btn-demo').classList.toggle('active', state.demoMode);
    $('demo-banner').style.display = state.demoMode ? 'block' : 'none';
    log('info', state.demoMode ? 'Demo mode ON — all API calls are simulated, nothing touches the chain.' : 'Demo mode OFF.');
  };
  $('btn-connect').onclick = connectWallet;
  $('token-select').onchange = () => {
    const v = $('token-select').value;
    $('custom-token').style.display = v === 'custom' ? 'block' : 'none';
    updatePayoutUsd();
  };
  $('btn-add-recipient').onclick = () => addRecipientRow();
  $('btn-split-evenly').onclick = () => {
    const rows = [...document.querySelectorAll('#recipients-body tr')];
    const total = parseFloat($('total-amount').value) || 0;
    if (!rows.length || total <= 0) { showError('Add recipients and a total amount first.'); return; }
    const each = (total / rows.length).toFixed(6);
    for (const tr of rows) tr.querySelector('.rcpt-amount').value = each;
    updateShares();
  };
  $('btn-load-demo-payout').onclick = () => {
    $('token-select').value = 'SOL';
    $('total-amount').value = '0.5';
    $('hops').value = 5;
    $('arrival-minutes').value = 5;
    $('recipients-body').innerHTML = '';
    addRecipientRow('DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK', '0.3');
    addRecipientRow('B1aLxPxaQpCZ7mR8k2fV9dWz6YqN4sTgH3jK8mE5pQr', '0.2');
    $('custom-token').style.display = 'none';
    updateShares();
    log('info', 'Demo payout loaded (sample wallets — replace with real recipients).');
  };
  $('total-amount').oninput = updateShares;
  $('hops').oninput = () => { $('hops-value').textContent = $('hops').value; };
  $('btn-estimate').onclick = onEstimate;
  if (state.cgKey) $('cg-api-key').value = state.cgKey;
  cgKeyStatus();
  $('btn-cg-save-key').onclick = async () => {
    state.cgKey = $('cg-api-key').value.trim();
    if (state.cgKey) localStorage.setItem('hoppay_cg_key', state.cgKey);
    else localStorage.removeItem('hoppay_cg_key');
    state.cg = null; // new client picks up the key + endpoint fallback
    cgKeyStatus();
    log('info', state.cgKey ? 'CoinGecko key saved to this browser only (localStorage).' : 'CoinGecko key cleared — public API.');
    await refreshCoinGecko();
    await loadLongTail();
  };
  $('btn-cg-clear-key').onclick = async () => {
    state.cgKey = '';
    localStorage.removeItem('hoppay_cg_key');
    $('cg-api-key').value = '';
    state.cg = null;
    cgKeyStatus();
    await refreshCoinGecko();
  };
  $('btn-cg-refresh').onclick = async () => { state.cg?.cache.clear(); await refreshCoinGecko(); };
  $('btn-cg-longtail').onclick = loadLongTail;
  $('btn-cg-search').onclick = searchCgTokens;
  $('cg-search').onkeydown = (e) => { if (e.key === 'Enter') searchCgTokens(); };
  $('custom-mint').onchange = priceCustomMint;
  $('custom-symbol').oninput = updatePayoutUsd;
  $('btn-history').onclick = onRefreshHistory;
  $('btn-usage').onclick = onRefreshUsage;
  addRecipientRow();
  addRecipientRow();
  updateShares();
  log('info', 'HopPay loaded. Devnet by default — paste an mh_test_ key or switch on Demo mode.');
  // CoinGecko prices + long-tail list load automatically (public API, no
  // key needed); sequential to stay friendly with the public rate limit.
  refreshCoinGecko().then(() => loadLongTail());
  setInterval(refreshCoinGecko, 60000);
}

document.addEventListener('DOMContentLoaded', init);
