# HopPay — demo video script (60–90 seconds)

Record in the browser at https://skymavis7.github.io/hoppay/ (or locally).
Narrate in English. No real funds: use Devnet + Demo mode for the walkthrough,
and show the real API-key field empty until the key step.

## Shots

**0:00–0:08 — The problem (show the landing)**
> "Paying a team, creators, or an agent treasury on Solana is one transfer per
> person — slow, public, and manual. HopPay turns it into one routed payout."

**0:08–0:25 — Build a payout (screen: builder)**
- Devnet badge visible. Click "Load demo payout": 0.5 SOL, 2 recipients, 5 hops,
  arrival 5 minutes.
- Point at the recipients table: shares sum exactly to the total; validation
  runs before anything is created.

**0:25–0:40 — Estimate + quote (screen: estimate panel)**
- Click "Estimate fees": percent fee 50 bps, flat fee per hop, what each
  recipient receives, SOL needed up front.
- Click "Create transfer": quote locks — transfer #id, status `quote`,
  expiry shown.

**0:40–1:05 — Deploy the route (screen: steps checklist)**
- Click "Prepare & sign": the checklist advances — keeper funding FIRST,
  then route/orchestrator/session init, confirm-broadcast twice.
- Narrate: "Your wallet signs everything. The app never sees a private key.
  MultiHopper's keeper network executes the hops after that."

**1:05–1:20 — Tracking (screen: tracking panel)**
- Status polling, hop timeline with scheduled/executed times, per-destination
  payout status. "Every destination is paid from an on-chain commitment
  after the last hop."

**1:20–1:30 — Close**
- History + usage panels (volume and the 0.25% integrator revenue share).
- "HopPay — routed payouts for agent treasuries and creators. Built on
  MultiHopper. Devnet today, mainnet with a live key."
- End card: live URL + GitHub repo URL.

## Notes for the recording

- Record Demo mode first (no key, no wallet needed) so the flow is smooth.
  Say on camera that it is the simulated walkthrough.
- If you have a real `mh_test_` key by recording day, record a second,
  shorter take of a real devnet payout (0.1 SOL, 1 recipient) — that is the
  strongest evidence. Keep the demo-mode take as backup.
- Keep it under 90 seconds; one continuous screen recording, no edits
  except trimming the ends.
