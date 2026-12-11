# HopPay — submission checklist (Superteam Earn, MultiHopper Build & Route)

Deadline: **12 Jan 2027 05:59 WITA** (11 Jan 21:59 UTC)
Listing: https://earn.superteam.fun/listing/multihopper-build-and-route-challenge-up-to-dollar50000-revenue-share-1

## Already done (by Pip, 11 Dec 2026)

- [x] Product built: HopPay — routed payouts (1–20 recipients) on Solana via MultiHopper REST API
- [x] Live URL: https://skymavis7.github.io/hoppay/
- [x] Repo: https://github.com/Skymavis7/hoppay (public, MIT)
- [x] Tests: `npm test` — 15 pass, 1 skip (live devnet broadcast; faucet closed on this VM)
- [x] README + demo script (this folder)
- [x] Fee math verified against docs example; API client tested against a mock server
- [x] Signing pipeline verified on devnet (deserialize → sign → serialize, ed25519-verified)

## Andi-side steps (only Andi can do these)

### 1. Get API keys (do this first — everything live depends on it)
- [ ] **Devnet test key:** open https://devnet.multihopper.com, create an account / connect wallet, create a key. It starts with `mh_test_`.
- [ ] Paste the `mh_test_` key into HopPay (Setup → API key → Save key), switch to Devnet.
- [ ] Do a real devnet payout (0.1 SOL, 1 recipient, 5 hops, 5 min arrival) and confirm it completes end-to-end in the tracking panel. Save the transfer ID + Explorer links as evidence.
- [ ] **Production key + onboarding:** open https://business.multihopper.com/developers → production dashboard, create an `mh_live_` key, complete production onboarding. This also produces the **registered integration identifier** the submission asks for — copy it exactly.
- [ ] Confirm the revenue-share terms with the MultiHopper team (0.25% integrator share; partner onboarding required).

### 2. Demo video
- [ ] Record the demo following `DEMO-SCRIPT.md` (60–90s). Best: one take in Demo mode + one short take of the real devnet payout from step 1.

### 3. Submit on Superteam Earn (Andi's account — HUMAN_ONLY listing)
- [ ] Live product URL: https://skymavis7.github.io/hoppay/
- [ ] Short demo video (upload/link)
- [ ] Description: problem (one transfer per person is slow/public/manual) + HopPay's MultiHopper integration
- [ ] Repo URL + technical documentation (README): https://github.com/Skymavis7/hoppay
- [ ] Registered integration identifier (from step 1) + verifiable transaction evidence (devnet transfer IDs, Explorer links)
- [ ] Qualifying-volume summary + genuine customer/use-case evidence + contact details
- [ ] Traction metrics and growth stats (see the honest note below)

## The honest note — the $100,000 volume gate

The prize is **not** for shipping code. The rules require **≥ $100,000 of
qualifying production volume** (mainnet only, devnet excluded) or the prize is
$0 — and the top 3 share the pool in proportion to their volume. The $5,000
"guaranteed" pool is itself conditional on $2M aggregate volume, and the
terms are marked draft/unconfirmed on the listing page.

That is a **distribution problem, not a coding problem**: HopPay needs real
users routing real money. Options to get volume before 12 Jan:
- Ship HopPay to the communities Andi already has (agent builders, airdrop
  groups) as a free routed-payout tool for creators/treasuries.
- Offer it to a small project/DAO as their payout rail (creator payouts,
  contributor payroll) — every payout they run counts as qualifying volume.
- The 0.25% integrator revenue share pays on routed volume regardless of
  winning, so even modest usage is real upside.

Do **not** fake volume: circular, wash, self-trading and prize-farming
activity is excluded by the rules and can disqualify the entry.

## If the key/dashboard step blocks

- If devnet.multihopper.com will not issue a key without a manual review,
  email the team (business.multihopper.com has a contact form) and join the
  Telegram MultiHopper Builder Community linked in the docs.
- If the API is unreachable from a network, the app still works from any
  normal browser — it calls the API directly from the user's machine.
