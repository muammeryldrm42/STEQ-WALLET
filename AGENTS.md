# AGENTS.md

> **🧩 Try it now: [STEQ Wallet on the Chrome Web Store](https://chromewebstore.google.com/detail/coihgecnnlccfahoaheggkbjhjhmgnkn)** · 🎬 [Demo video (5 min)](https://youtu.be/QlAfvT8e6Pg)
>
> **📦 Without the store: [steq-wallet-0.5.42.zip](https://github.com/muammeryldrm42/STEQ-WALLET/releases/download/v0.5.42/steq-wallet-0.5.42.zip)**, the same files that `npm run ext:build` makes. Unpack it, then `chrome://extensions` → Developer mode → **Load unpacked** → the folder that has `manifest.json` in it.
>
> The extension is published, and the store version is the same as this repository (0.5.42). Install it and you can test everything from there, with nothing to build. It works on **both testnet and mainnet**; switch the network inside the wallet:
>
> - **Testnet:** create a wallet, fund it with friendbot, create the ML-DSA-87 vault, then send, swap, receive, connect to dApps, mint, buy and list NFTs, launch, trade and graduate tokens on the launchpad and STEQ DEX, and add liquidity to Aquarius pools (**DeFi** tab in the full page view).
> - **Mainnet:** the same features on the live mainnet contracts listed below. A small amount of XLM on the courier covers the vault and the fees.
>
> **⚠️ If testnet is busy, test on mainnet.** Testnet is shared by everyone and now and then it is crowded: fees jump, public nodes answer slowly, and a transaction can stay pending or never be taken. When a payment is not taken, STEQ says so; nothing has moved and no fee was paid, so just send it again. If it keeps happening, switch STEQ to **mainnet**, where every feature works the same way. Creating a vault costs about 0.46 XLM and a payment about 0.002 XLM, so 5 XLM on the courier is enough for a round of tests. It is real money and the contracts are not audited, so keep the amounts small.
>
> To build and run from source instead, see below.

Guide for coding agents and reviewers who want to build, run and verify STEQ without reading the whole README first.

## What this is

STEQ is a post-quantum Stellar wallet (Chrome extension). Funds live in a **vault**: a Soroban custom account (`contracts/vault`) whose `__check_auth` accepts only ML-DSA-87 signatures (Protocol 30 host function `ml_dsa_87_verify`, signing context `steq/v1`). A normal Ed25519 account, the **courier**, only pays network fees. The extension sends, swaps (Soroswap, Aquarius, SushiSwap v3, Curve), receives, and lets websites request signatures through SEP-43 (`window.steq`). Its full page view adds an NFT marketplace, a token launchpad whose tokens graduate to the STEQ DEX, and a DeFi tab for liquidity in Aquarius pools.

## Requirements

- Node.js 22.13 or newer, npm
- Chrome 116 or newer (for the extension)
- Optional: Rust 1.97 and Stellar CLI 30.0.1, only to rebuild the contracts

No API keys, secrets or environment variables are needed for anything below except the mainnet smoke tests.

## Verify from the command line

```bash
npm ci
npm test               # 227 JS tests: website requests in words, nothing signed that a node made up, vault directory signatures, what became of a transaction, testnet's fee rules, payments with a memo, exchange addresses, spending permissions, keys, finding the courier in use, SEP-0005 vectors, ML-DSA-87 derivation, encrypted key store, marketplace auth check, fee policy, launchpad math, chart candles, Aquarius pools
npm run e2e:testnet    # live testnet: deploy a vault, ML-DSA-87 transfer, replay and forged-key refusals, Soroswap swap
npm run e2e:dapp       # live testnet: SEP-43 signTransaction, signAuthEntry, signMessage and the refusals
npm run e2e:nft        # live testnet: free-mint STEQ Genesis NFTs into a vault (ML-DSA-87), read, discover, send one
npm run e2e:market     # live testnet: two vaults list, reprice, buy and cancel on the NFT marketplace
npm run e2e:rotate     # live testnet: rotate a vault to a new ML-DSA-87 key; the old key is refused, the new one spends; directory lookup
npm run e2e:courier    # live testnet: rotate the fee payer three times, then find it again from the words alone, with a late payment on an old one
npm run e2e:launchpad  # live testnet: launch, trade, claim and redirect dev fees, reconcile the books. The USDT0, EURC and graduation steps need the test asset issuer's key (not in the repo) and are skipped without it; their transactions are in deployments/testnet-launchpad-e2e.json
npm run e2e:aquarius   # live testnet: a vault adds liquidity to Aquarius' pools (also between two prices), takes it out, claims AQUA and trading fees
npm run ext:build      # builds the extension into extension/dist
npm run typecheck      # checks the TypeScript types: the extension, and that every core/*.d.mts still fits its module
npm run lint           # ESLint
```

The `e2e` scripts create fresh keys, fund them with friendbot and print explorer links for every transaction. Results are written to `deployments/testnet-*.json`.

When testnet holds more data than its target, its fees jump: on 22 December 2026 a new vault took more than a thousand test XLM, on 23 December it was back to normal. The wallet and the scripts get what they need from friendbot by themselves; mainnet was not affected. See [Live on testnet](README.md#-live-on-testnet).

Contracts (optional):

```bash
stellar contract build
cargo test             # 81 tests (vault 20, factory 5, NFT 5, marketplace 11, directory 8, launchpad 28, launch token 4)
```

The committed `wasm/` files are byte-identical to a fresh build; CI checks the hashes.

## Run the extension

1. `npm ci && npm run ext:build`, or unpack the zip linked at the top of this file
2. `chrome://extensions` → Developer mode → **Load unpacked** → `extension/dist` (or the unpacked folder)
3. Open STEQ from the toolbar. It starts on testnet: create a wallet, **Fund with friendbot**, **Create vault**, then Send, Swap or Receive.

## Run the dApp demo

Live: https://steqwallet.vercel.app/demo (needs the extension installed). To run it locally:

```bash
cd site && npm ci && npm run build && npx serve out   # or: npm run dev
```

Open `/demo` (on `http://localhost` the extension injects `window.steq` too). Connect through Stellar Wallets Kit, sign a message (verified in the page against the vault's on-chain `public_key()`), and send XLM from the vault. Each request opens STEQ's approval window.

## Where things are

| Path | What |
| --- | --- |
| `contracts/vault/src/lib.rs` | ML-DSA-87 custom account: `__check_auth`, `public_key`, `rotate_key`, `upgrade` |
| `contracts/factory/src/lib.rs` | deterministic vault deployer (one vault per public key) |
| `contracts/demo-nft/src/lib.rs` | NFT contract with on-chain artwork (STEQ Genesis free mint, STEQ Lattice) |
| `contracts/marketplace/src/lib.rs` | fee-free NFT marketplace with escrow |
| `contracts/directory/src/lib.rs` | vault directory: finds a vault by its current key after a key change; the key itself signs the entry |
| `contracts/launchpad/src/lib.rs` | token launchpad and STEQ DEX: curve, graduation, locked liquidity, pairs, dev fees |
| `contracts/launch-token/src/lib.rs` | the fixed-supply token every launch creates |
| `core/steq-core.mjs` | key derivation, auth-entry signing, SEP-53 messages, preimage signing |
| `core/wallet.mjs` | balances, transfers, swaps (Soroswap, Aquarius, SushiSwap v3, Curve), oracles, dApp call preparation |
| `core/aquarius.mjs`, `core/pool-math.mjs`, `core/range-math.mjs` | liquidity in Aquarius pools: reading pools, positions, price ranges and rewards, the calls and the exact authorization they need |
| `core/pool-history.mjs`, `core/chart-math.mjs` | the charts of a pool: its last 7 days from its events, a concentrated pool's liquidity by price from its storage |
| `core/network.mjs`, `core/paging.mjs` | public nodes: retries, fallbacks, a second node for slow reads; page numbers under long lists |
| `core/exchange.mjs` | payments with a memo (vault to courier, courier to exchange) and spotting addresses that need one |
| `core/testnet.mjs` | testnet only: free XLM from friendbot when testnet is overfull and its fees are high |
| `core/recipients.mjs` | what a contract address is before anything is sent there: wallet, token or something else |
| `core/approvals.mjs` | spending permissions: found in a site's request, listed from events, taken back |
| `core/site-request.mjs` | a website's request in words: its text kept apart from STEQ's, what can leave the vault, why it cannot be signed |
| `extension/src/background/index.ts` | service worker: the only place that holds keys; all request handlers |
| `extension/src/background/defi.ts` | the DeFi tab's data and what a deposit, withdrawal or claim signs |
| `extension/src/dapp/` | `content.ts` (bridge) and `inpage.ts` (`window.steq`) |
| `extension/src/ui/` | React UI (side panel, popup, full page, `approve.tsx` for dApp approvals) |
| `site/lib/steq-module.ts` | Stellar Wallets Kit module for STEQ |
| `deployments/*.json` | contract ids and the transaction hashes quoted in the README |

## Live contracts

| Network | Factory | Launchpad and STEQ DEX |
| --- | --- | --- |
| Testnet | `CBUSH3J3KWDZ3ZT54C2X3OC2T5BPK7VLN7SKGQOTLE3W2I76VJW6Z4CP` | `CBABWCK6QHI7EKXZ7E64IPCAWUZW7XMBHYVUDW3FC2VEJUFIDJO4JT2V` |
| Mainnet | `CC6L5TTRBTRTW3MZ4UDE7HSGZSIER7GWZJMGMWKXUWKFGTOZOYQFIUSA` | `CB3NZHYFSDHB7NBXFVNQLU52SEQB222GSFX4ZY62HJWKCRT4E3N4M2TD` |

Mainnet evidence (vault deploys, ML-DSA-87 transfers, swaps on all four protocols, NFT buys and listings, token launches, trades and dev fee claims, a deposit with a memo that an exchange credited, liquidity added to a volatile and a concentrated Aquarius pool, AQUA and trading fees claimed and everything taken out again) is in `deployments/mainnet-*.json` and the README tables. No token has graduated on mainnet yet; graduation is shown on testnet with the same launchpad code (same wasm hash).

## Mainnet smoke tests (optional, costs a few cents)

```bash
cp .env.example .env    # put a funded mainnet secret in SMOKE_COURIER_SECRET_MAINNET (about 10 XLM)
npm run smoke:aquarius
npm run smoke:sushi
npm run smoke:curve
npm run smoke:crypto
npm run smoke:nft
npm run smoke:migrate
npm run smoke:market
npm run smoke:rotate
npm run smoke:launchpad
```

Each smoke test writes its throwaway vault seed to `.smoke-seeds/` (gitignored) before any money goes in. If a run stops halfway, empty its vault with `node scripts/smoke-recover.mjs .smoke-seeds/<file>.hex <vault C...>`.

## Rules for changes

- Code under `core/` also runs in the extension's service worker, which has no Node `Buffer`. Use `Uint8Array` and `@noble/hashes/utils` (`bytesToHex`, `hexToBytes`) instead.
- Keys and signing stay in the background service worker. UI pages and web pages only send requests.
- Never sign anything for a website without the approval window, never let a website obtain the courier's authorization, and never let it call the vault contract itself.
- The review screen must be generated from the simulated authorization tree, not from form input.
- No secrets in the repository: `.env` is git-ignored.
- The modules in `core/` are plain JavaScript, so that Node runs them without a build. Their types are in a file next to each one (`wallet.mjs`, `wallet.d.mts`): change both.
- After changing `core/` or `extension/`, run `npm run typecheck`, `npm run lint`, `npm test` and `npm run ext:build`; after changing contracts, `cargo test`.
