# Long Tail (CoinGecko × Superteam) — HopPay submission packet

Submissions close **Wed 16 Dec 2026 07:59 WITA** (15 Dec 23:59 UTC).
Track: **AI Agents**. Submit from your own Superteam Earn account —
nothing here is auto-submitted.

## Tonight's checklist (~45 min)

1. **Claim the free Analyst key** via the form on
   https://superteam.fun/earn/hackathon/long-tail (Superteam Earn profile).
   Paste it into HopPay's Market data panel (stored only in your browser's
   localStorage). Never send the key in chat, and paste it before recording
   so it never appears on camera. If the claim window has closed, skip it —
   the panel works keyless on the public CoinGecko API.
2. **Record the demo** (≤3 min) following `DEMO-SCRIPT.md` — the CoinGecko
   shot is 0:08–0:30 (live SOL price, long-tail picker, USD value).
3. **Submit** on Superteam Earn, track **AI Agents**, with the text below +
   demo video link. Check the FAQ's prior-work rule while submitting:
   HopPay was built 11 Dec (inside the 1–15 Dec build window) for
   MultiHopper; the CoinGecko integration shipped 15 Dec for Long Tail.

## Submission text (EN, copy-paste, adjust as needed)

**Project:** HopPay — routed payouts for agent treasuries & creators
**Track:** AI Agents
**Repo:** https://github.com/Skymavis7/hoppay · **Live:** https://skymavis7.github.io/hoppay/

HopPay lets an AI agent treasury, creator, or payroll operator pay 1–20
recipients in one routed Solana payout instead of one public transfer per
person. Funds travel through programmable multi-hop routes and each
destination is paid from an on-chain commitment after the last hop. The
wallet signs everything; the app never sees a private key.

**Role of the CoinGecko API:** live SOL and long-tail Solana token prices
power the quote screen — every payout shows its USD value at quote time,
recipients see what they will actually receive, and the token picker
surfaces long-tail Solana tokens from CoinGecko market data
(`solana-ecosystem` category + search, mint/decimals resolved via
`detail_platforms`) so treasuries can pay in the token they hold, priced
transparently. Works keyless on the public API; an optional Analyst key
(pro host, with Demo fallback) raises rate limits and is stored only in
the user's browser.

**How it uses Solana:** non-custodial routed transfers on Solana (devnet
today, mainnet-ready), Phantom/Solflare signing, per-destination on-chain
commitments, live hop-by-hop status tracking.
