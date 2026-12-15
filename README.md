# HopPay — Routed payouts for agent treasuries & creators

**Live demo:** https://skymavis7.github.io/hoppay/
**Built for:** [Superteam Earn — MultiHopper Build & Route Challenge](https://earn.superteam.fun/listing/multihopper-build-and-route-challenge-up-to-dollar50000-revenue-share-1)
(deadline 12 Jan 2027 05:59 WITA) and the
[Long Tail CoinGecko × Superteam hackathon](https://superteam.fun/earn/hackathon/long-tail)
(AI Agents track, submissions close 16 Dec 2026 07:59 WITA)

HopPay is a thin, non-custodial front end for the [MultiHopper](https://multihopper.com)
REST API. An agent treasury, creator, or payroll operator defines a payout —
token, amount, up to 20 recipients, hop count, arrival time — and HopPay routes
it through MultiHopper's programmable multi-hop transfers on Solana: the funds
travel through intermediate hops (observational privacy, no mixers, no
commingling) and each destination is paid from an on-chain commitment after
the last hop.

## What it does

- **Routed payouts (1–20 recipients)** — single `recipientWallet` or
  `destinations` Multi-Send from one route. Shares must sum exactly to the
  total; the app validates this client-side before anything is created.
- **Fee estimate** — `POST /transfers/estimate` (exact quote from the API)
  with a local estimate fallback (0.50% percent fee, 50/50 integrator split)
  when no key is set yet.
- **Full transfer lifecycle** — create (quote) → prepare → sign + broadcast
  in the documented order (`keeperFundingTx` FIRST, then `routeInitTxs`,
  `orchestratorInitTx`, `sessionInitTxs`, `dispersionInitTxs`) →
  `confirm-broadcast` twice (once after keeper funding, once after the rest)
  → keeper executes hops → live status polling with hop timeline and
  per-destination payouts.
- **History & usage** — `GET /transfers` list and `GET /usage` (volume +
  integrator revenue share).
- **CoinGecko market data** — live SOL price (with 24h change) at the top of
  the app, the payout's USD value shown as you type and restated on the fee
  estimate and quote, and a **long-tail Solana token picker**: CoinGecko
  `solana-ecosystem` market data beyond the large caps, plus full CoinGecko
  search. Clicking a token resolves its Solana mint and decimals from
  CoinGecko and fills the payout form, so a treasury can pay in the token it
  holds, priced transparently. No key required (public API); an optional
  Analyst/Demo key raises rate limits.
- **Demo mode** — walks the whole flow with clearly-labelled SIMULATED data
  and zero on-chain activity, so anyone can try the UX without a key.
  (CoinGecko prices stay live in demo mode — the payout is simulated, the
  market data is real.)
- **Resume support** — re-calling `/prepare` drops groups already on chain;
  the app skips `null`/empty groups and can recover from an interrupted
  broadcast.

## Architecture

Static site — no build step, no backend, no database.

```
index.html      page + import map (@solana/web3.js, bs58 via jsDelivr)
styles.css      dark UI
app.js          UI + wallet + full transfer lifecycle (browser)
mh-api.js       MultiHopper REST client (browser + Node, fetch-based)
coingecko.js    CoinGecko market-data client (browser + Node, fetch-based)
fees.js         fee math + payout validation (pure, dependency-free)
tests/          node:test suites
```

- **Wallet:** Phantom / Solflare via `window.solana`. The wallet signs the
  prepared transactions; the app never sees a private key. Server pre-signed
  ephemeral signatures on `routeInitTxs`/`sessionInitTxs` are preserved.
- **API key:** pasted in the UI, stored only in this browser's
  `localStorage`, sent only to `*.multihopper.com`. `mh_test_` = devnet,
  `mh_live_` = mainnet. Clear it any time.
- **CoinGecko API:** `simple/price` (SOL/USDC), `coins/markets` with
  `category=solana-ecosystem` (long-tail picker), `search`, `coins/{id}`
  (`detail_platforms.solana` for mint + decimals), and
  `simple/token_price/solana` (price by mint). Keyless by default on
  `api.coingecko.com`; a user-pasted Analyst key uses
  `pro-api.coingecko.com` (`x-cg-pro-api-key`) with automatic fallback to
  the Demo header on the public host, stored only in `localStorage`, sent
  only to CoinGecko. Responses are cached for ~1 minute and prices
  auto-refresh every 60s; a CoinGecko outage never blocks payouts.
- **MultiHopper API:** devnet `https://devnet.multihopper.com/api/v1`,
  production `https://multihopper.com/api/v1`. All POSTs carry an
  `Idempotency-Key`. Errors surface with their `MH_XXX` code plus a
  plain-language explanation.

## Fee model (from the docs)

- Percent fee 50 bps (0.50%) of the post-flat-fee amount, split 50/50
  integrator/platform — the integrator half is the product's revenue
  (0.25% of routed volume).
- Per-hop flat fee is tier-dependent and comes from the API quote
  (docs example, tier_2: 375,000 lamports/hop).
- Mainnet screening fee: 0.002 SOL per screened wallet (TRM Labs),
  non-refundable, quoted by `/estimate`.
- Docs example reproduced by `quoteLocal()` in `fees.js`:
  1 SOL, 3 hops → percent fee 4,969,527 lamports, recipient receives
  993,905,472 lamports (exact; fee within 1 lamport of rounding).

## Run it

```bash
# Local preview (any static server)
python3 -m http.server 4173
# open http://127.0.0.1:4173
```

1. Switch to **Devnet** (default).
2. Get a free test key at https://devnet.multihopper.com (dashboard) and paste
   it, **or** turn on **Demo mode** to walk through a simulated payout.
   CoinGecko prices load automatically with no key; optionally paste an
   Analyst/Demo CoinGecko key in the Market data panel for higher limits,
   and click a long-tail token there to pay out in it (mainnet mints — on
   devnet the picker is pricing/demo only).
3. Connect Phantom/Solflare (set the wallet to Solana Devnet).
4. Get free devnet SOL at https://faucet.solana.com and free devnet USDC at
   https://faucet.circle.com (Solana Devnet).
5. Build a payout → Estimate → Create → Prepare & sign → watch tracking.

## Tests

```bash
npm install
npm test   # 26 pass, 1 skip (live devnet broadcast needs faucet SOL)
```

- `tests/fees.test.mjs` — fee math vs the docs example, share splitting,
  validation rules, unit conversions.
- `tests/api-client.test.mjs` — REST client against a local mock server
  (paths, headers, idempotency, MH_ error parsing).
- `tests/coingecko.test.mjs` — CoinGecko client against a mock fetch
  (keyless public calls, Analyst pro-host header, Demo-key fallback,
  caching, 429 handling, long-tail/search/platform parsing, USD math).
- `tests/signing.test.mjs` — real devnet: base64 → deserialize (v0 + legacy)
  → sign → serialize round-trips with locally verified ed25519 signatures;
  live broadcast runs only if an airdrop succeeds (the public RPC faucet is
  closed — see the test's skip note).

## Known limits (honest)

- **No API key yet.** The live MultiHopper calls are implemented and
  unit-tested against a mock, but no end-to-end transfer has been executed
  against the real API from here: creating a key needs the dashboard signup,
  and this VM cannot reach `devnet.multihopper.com` / `multihopper.com`
  (TCP+TLS connects, HTTP never answers within 15s). The app runs in the
  user's browser, so it calls the API directly — that path is untested from
  here and must be verified with a real key.
- **Devnet hop library unavailable (MH_019).** Custom hop-library routes only
  work on mainnet; devnet uses hop-count (Easy) mode.
- **SPL multi-destination** needs a program version with SPL payout support
  on the cluster (`MH_017` otherwise). Devnet demo uses SOL for
  multi-destination; single-recipient USDC works.
- **The $100k volume gate.** The challenge only pays if the product generates
  ≥ $100,000 qualifying *production* volume (devnet excluded). Building the
  product is the easy part; distribution is the prize. See
  `SUBMISSION-CHECKLIST.md`.
- **CoinGecko public rate limits.** Keyless calls share a tight public
  limit; the panel caches and backs off, and an Analyst/Demo key fixes it.
  Prices are indicative at quote time, not a price guarantee.
- MultiHopper is in beta and pre-audit. Verify every transaction your wallet
  asks you to sign.

## Links

- MultiHopper docs: https://dev-docs.multihopper.com
- Quickstart: https://dev-docs.multihopper.com/quickstart
- API reference: https://dev-docs.multihopper.com/api-reference
- Developers: https://business.multihopper.com/developers
- Challenge: https://earn.superteam.fun/listing/multihopper-build-and-route-challenge-up-to-dollar50000-revenue-share-1
- CoinGecko API docs: https://docs.coingecko.com
- Long Tail hackathon: https://superteam.fun/earn/hackathon/long-tail

## License

MIT — see `LICENSE`.
