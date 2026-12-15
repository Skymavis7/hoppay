# HopPay — demo video script (≤3 minutes, target ~1:50)

Record in the browser at https://skymavis7.github.io/hoppay/ (or locally).
Narrate in English. No real funds: use Devnet + Demo mode for the walkthrough,
and show the real API-key field empty until the key step.
**CoinGecko prices are live even in Demo mode** — say so on camera; it is the
Long Tail story. If you claimed a CoinGecko Analyst key, paste it *before*
recording (never show the key on camera).

## Shots

**0:00–0:08 — The problem (show the landing)**
> "Paying a team, creators, or an agent treasury on Solana is one transfer per
> person — slow, public, and manual. HopPay turns it into one routed payout,
> priced live by CoinGecko."

**0:08–0:30 — CoinGecko market data (screen: Market data panel)**
- Point at the live SOL/USD price + 24h change: "Live market data from the
  CoinGecko API — no key needed, Analyst key optional for higher limits."
- Scroll the long-tail Solana token list (CoinGecko `solana-ecosystem`
  market data beyond the large caps). Click one token, e.g. POPCAT:
  mint + decimals auto-fill in the builder below.
  > "A treasury can pay in the long-tail token it actually holds — CoinGecko
  > resolves the mint and decimals, and prices it transparently."
- (Optional, 5s) Search a token by name to show full CoinGecko search.

**0:30–0:50 — Build a payout (screen: builder)**
- Devnet badge visible. Click "Load demo payout": 0.5 SOL, 2 recipients, 5 hops,
  arrival 5 minutes.
- Point at the USD value under the amount updating from the CoinGecko price:
  "Recipients see what they will actually receive, in dollars, at quote time."
- Point at the recipients table: shares sum exactly to the total; validation
  runs before anything is created.

**0:50–1:05 — Estimate + quote (screen: estimate panel)**
- Click "Estimate fees": percent fee 50 bps, flat fee per hop, what each
  recipient receives, SOL needed up front — and the CoinGecko payout value +
  recipients-receive value in USD.
- Click "Create transfer": quote locks — transfer #id, status `quote`,
  expiry shown, USD value restated at quote time.

**1:05–1:30 — Deploy the route (screen: steps checklist)**
- Click "Prepare & sign": the checklist advances — keeper funding FIRST,
  then route/orchestrator/session init, confirm-broadcast twice.
- Narrate: "Your wallet signs everything. The app never sees a private key.
  MultiHopper's keeper network executes the hops after that."

**1:30–1:45 — Tracking (screen: tracking panel)**
- Status polling, hop timeline with scheduled/executed times, per-destination
  payout status. "Every destination is paid from an on-chain commitment
  after the last hop."

**1:45–1:55 — Close**
- History + usage panels (volume and the 0.25% integrator revenue share).
- "HopPay — routed payouts for agent treasuries and creators. MultiHopper
  routes it, CoinGecko prices it. Devnet today, mainnet with a live key."
- End card: live URL + GitHub repo URL.

## Notes for the recording

- Record Demo mode first (no MultiHopper key, no wallet needed) so the flow
  is smooth. Say on camera that the payout is the simulated walkthrough and
  the CoinGecko prices are live.
- Long-tail mints are mainnet mints: on devnet the picker is pricing/demo
  only — the app says this on screen when you pick one. Do not claim a
  devnet payout in a mainnet token.
- If you have a real `mh_test_` key by recording day, record a second,
  shorter take of a real devnet payout (0.1 SOL, 1 recipient) — that is the
  strongest evidence. Keep the demo-mode take as backup.
- Keep it under 3 minutes; one continuous screen recording, no edits
  except trimming the ends.
