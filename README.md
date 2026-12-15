# STEQ Wallet

**A post-quantum Stellar wallet for Chrome.** Your funds live in a Soroban smart account (the *vault*) that only moves when it sees an **ML-DSA-65** signature (NIST FIPS 204), verified on chain with the `verify_sig_ml_dsa_65` host function that Protocol 30 added.

Built for Stellar Hacks: Full Orbit.

## Why

Every classic Stellar account is controlled by an Ed25519 key. A large enough quantum computer breaks Ed25519, and every account that has ever signed a transaction has its public key on chain already. STEQ moves the money behind a lattice-based signature instead, today, with no protocol change.

## How it works

```
 Browser extension (one seed)                 Stellar network
 ┌──────────────────────────┐                ┌──────────────────────────────┐
 │ ML-DSA-65 key  ──────────┼── auth sig ───▶│ Vault (C...)                 │
 │ (controls the vault)     │                │  __check_auth verifies       │
 │                          │                │  ML-DSA-65, context steq/v1  │
 │ Courier key (Ed25519) ───┼── carries tx ─▶│                              │
 │ (pays fees, no power)    │                │ Factory: one vault per key,  │
 └──────────────────────────┘                │ deterministic address        │
                                             └──────────────────────────────┘
```

- **Vault** (`contracts/vault`): a custom account. Its only authority is the ML-DSA-65 public key stored at deployment. `__check_auth` verifies the signature over the authorization payload the host computes (network id + single-use nonce + expiration ledger + the full invocation tree). No admin, no pause, no backdoor. `rotate_key` and `upgrade` themselves require an ML-DSA signature.
- **Factory** (`contracts/factory`): deploys one vault per public key at `address = f(factory, sha256(public key))`, so a wallet restored from its seed finds its vault without any server.
- **Courier**: Stellar transaction envelopes are still signed with Ed25519 at the protocol level, so someone has to submit them and pay the fee. The courier is a plain account that does exactly that. It has no authority over the vault: if its key leaks or is broken, only the fee balance is at risk.
- **Domain separation**: every signature uses the ML-DSA context string `steq/v1`, so a signature made for another app with the same key cannot be replayed here.

## The vault, in detail

### Why we call it a vault

STEQ splits a wallet into two parts with very different jobs, like a bank vault and the courier who carries paperwork to it:

| | Vault | Courier |
| --- | --- | --- |
| Address | `C...` (Soroban contract) | `G...` (classic account) |
| Controlled by | ML-DSA-65 (post-quantum) | Ed25519 (classic) |
| Holds | your funds | a few XLM for fees |
| Can move your funds | yes, with an ML-DSA-65 signature | no |
| If its key is broken by a quantum computer | still safe: nothing to break | the attacker gets the fee XLM, nothing else |

The vault is where value lives. The courier only carries signed messages to the network and pays for the postage. That is why the wallet shows "Every spend from this vault needs a post-quantum ML-DSA-65 signature": it is a statement about where the money is, not about the whole wallet.

### Why this design

A Stellar `G...` account is an Ed25519 key at the protocol level, and every transaction must carry an Ed25519 signature from an account that pays its fee. There is no way to make a `G...` account obey ML-DSA. Protocol 30 added ML-DSA verification, but only inside Soroban contracts. So the only way to put funds behind a post-quantum signature today, without waiting for a protocol change, is a contract account. We looked at the alternatives:

- **Multisig on a G account:** every signer is still Ed25519. A quantum attacker breaks each one.
- **A contract with a `withdraw(signature)` function:** works for one token, but every token and every app would need its own integration.
- **A third-party relayer that pays fees:** removes the courier, but the wallet then depends on a server staying online and paying. Most exchanges also only withdraw to `G...` addresses, so a pure contract wallet could not receive from them.

STEQ uses a Soroban **custom account** instead. The vault implements `__check_auth`, so it is a first-class Soroban address: any contract that calls `vault.require_auth()` (every Stellar Asset Contract token, Soroswap, any future dApp) automatically asks the vault for an ML-DSA-65 signature. Nothing needs to be integrated on their side. The courier keeps the parts that are still Ed25519 by design (fees, exchange deposits) away from the money.

### What exactly the vault signs

When the vault spends, the Soroban host builds an authorization payload and the vault verifies the ML-DSA-65 signature over its SHA-256 hash. The payload contains:

- the **network id**, so a testnet signature is useless on mainnet and the other way round;
- a **single-use nonce**, so the same signature can never be submitted twice (tested on testnet and on mainnet: the replay fails with `Error(Auth, ExistingValue)`);
- an **expiration ledger** about 5 minutes ahead (60 ledgers);
- the **full invocation tree**: which contract, which function, which arguments, and every sub-call that needs the vault's approval.

The courier submits the transaction, but it cannot change any of this. A different amount, recipient, token, swap route or minimum output produces a different payload, and the signature no longer verifies. Tests in `contracts/vault/src/test.rs` check exactly these cases (tampered payload, changed amount, changed recipient, wrong key, wrong context, replay). The extension shows the decoded tree before you sign, so what you see is what the vault authorizes.

### Quantum-resistant swaps

Swaps go through the [Soroswap](https://soroswap.finance) router directly from the vault, and the vault signs them with ML-DSA-65 like any other spend:

```
 Vault signs (ML-DSA-65) ─▶ Soroswap router: swap_exact_tokens_for_tokens(
                               amount_in, amount_out_min, path, to = vault, deadline)
                               └─▶ XLM token: transfer(vault → pool, amount_in)
                                   └─▶ vault.__check_auth  ✔ same signature covers this
 Pool pays the output token ─▶ straight into the vault
```

- The signature covers the router call **and** the token transfer into the pool, with the exact amount, path, minimum output, recipient and deadline. The courier cannot redirect the output, swap a different amount or loosen the slippage.
- The output is paid to the vault itself. It never passes through the Ed25519 courier.
- The minimum output (your slippage, 0.5% by default, at most 5%) is enforced on chain by the router: if the price moves too far, the swap fails instead of filling at a bad price.
- On mainnet the pool price is also compared with the median of three oracles (Reflector, RedStone and Chainlink) before you sign.
- ML-DSA-65 verification costs about 2.57 million CPU instructions per signature, which fits comfortably inside a swap transaction. On mainnet the fee for the ML-DSA-65 signed swap was 0.040 XLM, paid by the courier.

Proven on mainnet (see the smoke test table below): 0.5 XLM swapped to USDC and back from a vault, each step signed with ML-DSA-65.

### What stays classic, honestly

- The courier is Ed25519. Keep only fee money there and use **Move funds** to put exchange deposits into the vault.
- The vault works with Soroban contracts and Stellar Asset Contract tokens. Classic-only features that need a `G...` source account (for example SDEX path payments) are not available from the vault.
- ML-DSA-65 signatures are 3,309 bytes, so vault transactions cost more than a plain Ed25519 payment. On mainnet an ML-DSA-65 signed transfer cost 0.0018 XLM in fees and a swap 0.040 XLM.
- The contracts are not audited yet.
- **Long inactivity (state archival).** Soroban archives contract state that is not used for a long time; archived state is not deleted. The vault extends its own lifetime to the network maximum on every signature check, and the token contract extends the vault's balance entry by about 30 days on every transfer. Since Protocol 23, an archived entry is restored automatically inside the next transaction when simulation puts it in the restore list, and the wallet simulates every transaction before sending it.
  - Tested: on a local network we pushed the ledger past the balance entry's lifetime, confirmed the vault's XLM balance entry was archived, then sent 5 XLM from the vault with the wallet's normal code path. The entry was restored inside the same transaction and the balance was intact (100 XLM before, 95 after).
  - Not tested end to end: the vault contract itself being archived (after roughly six months without use). Stellar's documentation says the same automatic restore covers contract instances and contract code, but we have not run that case.

## Live on testnet

| What | Value |
| --- | --- |
| Factory | [`CB4EIOBXB2XUJ67QLRA2XDRHK36CNIAYTDWRDEXRPITGPNNDP6FZYHJR`](https://stellar.expert/explorer/testnet/contract/CB4EIOBXB2XUJ67QLRA2XDRHK36CNIAYTDWRDEXRPITGPNNDP6FZYHJR) |
| Vault wasm hash | `ab4ae28465785c606e2bcda07e5e4ed0ca6b97e03ec52d2296099abdf8d73b15` |
| Factory wasm hash | `eaf8ed484d762af14b9e3b97493b4c95a9a2f7282efd36e70a33b1df652ac8eb` |
| Example vault (e2e script) | [`CDDA7MN6O5RKKZWDC5WTB4JWGHZ7LUIGLNW2H7QDFHRRPIT4SFJYVHIE`](https://stellar.expert/explorer/testnet/contract/CDDA7MN6O5RKKZWDC5WTB4JWGHZ7LUIGLNW2H7QDFHRRPIT4SFJYVHIE) |
| Vault deployed | [`bc56362b…3743`](https://stellar.expert/explorer/testnet/tx/bc56362beb2b514b9246edc46fcde016fcfdd95462ffcc7af20dbeebade33743) |
| 10 XLM sent out of the vault with an ML-DSA-65 signature | [`dd06b7dd…33d7`](https://stellar.expert/explorer/testnet/tx/dd06b7dd8712369a8d3f665cea3b47bed304b331b775f12ac80b33a2c5c333d7) |
| 5 XLM swapped to USDC on Soroswap from the vault, ML-DSA-65 signed (e2e script) | [`7826d181…13ba`](https://stellar.expert/explorer/testnet/tx/7826d1814c4779f57569da978fae921458b1d85f2cf58a7d90cf5536df1013ba) |
| 7.25 XLM sent from the extension's Send screen | [`a9ac4238…8935`](https://stellar.expert/explorer/testnet/tx/a9ac4238c04bb3cc1757eec7d51e29e82a9fa45f2f79cb65c366981e9ec28935) |
| 250 XLM swapped to USDC from the extension's Swap screen | [`f357c57d…d8f6`](https://stellar.expert/explorer/testnet/tx/f357c57da822efc7197946b782941ee0d01b96cd6a427f196c70df2e96b9d8f6) |
| 5 USDC swapped back to XLM from the extension | [`a9b3ab87…d471`](https://stellar.expert/explorer/testnet/tx/a9b3ab87ec1a05d97685ca324e0d87d205643391a1c145a2545d6814cafad471) |

The same run replayed the signed authorization (refused: `Error(Auth, ExistingValue)`) and tried a transfer signed by a different ML-DSA key (refused: `Error(Auth, InvalidAction)`). Full record: `deployments/testnet-e2e.json`.

## Live on mainnet

| What | Value |
| --- | --- |
| Factory | [`CAWBADD2BOGOIUPXXAF34ESOGBFEFRP6VP64JYUTH7DT4D3MCEHRLJC7`](https://stellar.expert/explorer/public/contract/CAWBADD2BOGOIUPXXAF34ESOGBFEFRP6VP64JYUTH7DT4D3MCEHRLJC7) |
| Vault wasm hash | `ab4ae28465785c606e2bcda07e5e4ed0ca6b97e03ec52d2296099abdf8d73b15` (same as testnet and as `wasm/`) |
| Factory wasm hash | `eaf8ed484d762af14b9e3b97493b4c95a9a2f7282efd36e70a33b1df652ac8eb` |
| Vault code uploaded | [`a3a6151e…946a`](https://stellar.expert/explorer/public/tx/a3a6151e7246eedeadae04d510f6e43c17b48f58188d13e28059d78c994e946a) |
| Factory code uploaded | [`35afd3d7…9b65`](https://stellar.expert/explorer/public/tx/35afd3d7a232d430683eadf8854a2e92b157abcda35fbfc38f1d89f9857f9b65) |
| Factory created | [`693406a6…d832`](https://stellar.expert/explorer/public/tx/693406a6f005f0ba1ccc4199076fdd6229e99fad070a69f4069739017fc5d832) |

Smoke test with small amounts (`npm run smoke:mainnet`, record in `deployments/mainnet-smoke.json`), vault [`CDNSZ7SY…NEIB`](https://stellar.expert/explorer/public/contract/CDNSZ7SYYCXI3LXJHSQGPAES5REB2IQCHTXQVENYQ7RI4WZYB4UPNEIB):

| Step | Transaction |
| --- | --- |
| Vault deployed through the factory | [`06580262…7710`](https://stellar.expert/explorer/public/tx/0658026212b699a7426efc46a7f71efaed3144bdd63d497a16d36591e4157710) |
| 3 XLM deposited into the vault | [`d00e6311…9d2a`](https://stellar.expert/explorer/public/tx/d00e6311321a0b6c6c1b16033480e908e1b88d9911c723cbaa7b0ba4e8cb9d2a) |
| 1 XLM sent out with an ML-DSA-65 signature | [`354b001f…b5f8`](https://stellar.expert/explorer/public/tx/354b001f5fba4b9af7e331a4e518c02a105c3c769b791257a05034b5d961b5f8) |
| Replay of that authorization | refused: `Error(Auth, ExistingValue)` |
| 0.5 XLM swapped to USDC on Soroswap, ML-DSA-65 signed | [`a5eb267d…f8ab`](https://stellar.expert/explorer/public/tx/a5eb267de2459c2d903e9d586e9680c0cca1c7225cccdea0119c93f32be2f8ab) |
| USDC swapped back to XLM | [`59720d06…9c10`](https://stellar.expert/explorer/public/tx/59720d0617966351e96fd3630a7453dcd2f5aa1fdfae2f20c41f5665eaee9c10) |
| Vault emptied with an ML-DSA-65 signature | [`6e184977…9c1f`](https://stellar.expert/explorer/public/tx/6e18497766c9aa1785ead30d1ccd303855f5a58368a32b7a5ee031c7dba69c1f) |

## How to run

Requirements: Node.js 22.12+ and Chrome 116+. Rust is only needed to rebuild the contracts.

### The wallet (Chrome extension)

```bash
npm ci
npm run ext:build
```

1. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the `extension/dist` folder.
2. Click the STEQ icon in the toolbar: the wallet opens in the side panel. The arrow icon opens it as a full page.
3. It starts on **testnet**: create a wallet, write down the 24 words, pass the 3-word check, set a password.
4. **Fund with friendbot**, then **Create vault**. Friendbot's XLM lands on the courier, so a banner offers **Move to vault**.
5. **Send** some XLM anywhere. The review screen shows exactly what the vault authorizes, decoded from the transaction it is about to sign.
6. **Swap** XLM to USDC (or back). Pick a max slippage, get a quote, check the review and sign.

### The protocol, from the command line

```bash
npm ci
npm run e2e:testnet
```

That one command runs the whole flow above against the live testnet factory with fresh keys: derive an ML-DSA-65 key, deploy a vault, fund it, move XLM out with an ML-DSA signature, then check that a replay and a forged signature are both refused, and finally swap 5 XLM to USDC on Soroswap from the vault. No secrets or environment variables are needed.

### Rebuild and test the contracts

Requires Rust 1.97 (pinned in `rust-toolchain.toml`) and Stellar CLI 30.0.1.

```bash
stellar contract build
cargo test
```

The committed `wasm/` files are byte-identical to a fresh build: CI rebuilds them on every push and fails if the hashes differ.

### Deploy your own

```bash
npm run deploy:testnet    # creates and funds a deployer key, writes deployments/testnet.json
npm run deploy:mainnet    # prints a deployer address and waits until you fund it
npm run smoke:mainnet     # small-amount check with the deployer as courier: vault, ML-DSA transfer, replay, swaps
```

The deployer secret is written to `.env`, which is git-ignored. See `.env.example`.

## Website

`site/` is the project's landing page (Next.js, static export). It has nothing to do with the wallet's keys: it only describes STEQ and links to the code and the mainnet contracts.

```bash
cd site
npm ci
npm run dev      # http://localhost:3000
npm run build    # static files in site/out
```

On Vercel: import the repository, set **Root Directory** to `site`, keep the Next.js defaults.

## The extension

- **Side panel and full page.** Manifest V3; one React app with a narrow and a wide layout.
- **Keys never reach the UI.** Signing happens only in the background service worker. UI pages send requests ("prepare this transfer", "confirm it") and get results back. Messages from anything other than STEQ's own pages are refused.
- **Seed phrase:** 24 BIP39 words. The vault key is ML-DSA-65 derived with HKDF-SHA256; courier keys follow SEP-0005 (`m/44'/148'/n'`), so a courier also opens in any SEP-0005 Stellar wallet.
- **Accounts:** like Phantom or OKX, one wallet holds several accounts. **Create a new account** derives it from the same 24 words: ML-DSA-65 key `n` (HKDF info `steq/ml-dsa-65/n`), its own vault, and couriers starting at SEP-0005 index `n × 1000`, so accounts are not linked on chain through a shared fee payer. **Import a seed phrase** adds another 24-word wallet, encrypted with the same password. A new account's courier can be funded from another account in one step. Restoring the 24 words brings back Account 1; adding accounts again brings back the same vaults in order.
- **Total or vault view:** the balance card and asset list show vault + courier by default. The **Vault** button switches to the vault only, the part protected by ML-DSA-65.
- **At rest:** the phrase is encrypted with AES-256-GCM under an Argon2id key (19 MiB, t=2). While unlocked it sits only in `chrome.storage.session` (memory). Auto-lock after 15 minutes by default; growing delays after 5 wrong passwords.
- **What you see is what you sign:** the review screen is generated from the simulated authorization tree, not from the form.
- **Address poisoning:** the first and last 6 characters are highlighted, and a first-time recipient gets a warning.
- **Exchange deposits:** exchanges withdraw to G addresses, so the Receive screen offers the courier address. **Move funds** then moves a chosen amount from the courier into the vault (the courier always keeps its reserve plus 1.5 XLM for fees), or a chosen amount from the vault back to the courier, for example to top up fees. The vault-to-courier direction is an ML-DSA-65 signed transfer with the same decoded review as Send. USDC needs a one-time courier trustline (Security tab).
- **Never stuck without fees:** courier rotation is refused when the current courier cannot fund the new one. If the courier is empty anyway, the warning offers **Use an earlier courier** (switches back to the courier from the same seed that still holds XLM) and, on testnet, **Fund with friendbot**.
- **Courier rotation:** one click derives the next courier and moves its XLM over. The vault address never changes.
- **Settings (gear icon):** seed phrase reveal (password), auto-lock, network, courier rotation and USDC receiving, contract addresses and version, and a wallet reset that needs the password plus typing RESET.
- **Swaps:** through the [Soroswap](https://soroswap.finance) router (`swap_exact_tokens_for_tokens`), straight from the vault. The vault signs one ML-DSA-65 authorization that covers the router call and the single token transfer into the pool; the review screen shows both, decoded.
  - Max slippage: 0.1%, 0.5% (default) or 1%, or a custom value up to 5%. Above 1% the wallet warns. The last choice is remembered. The minimum output is enforced on chain by the router, so a worse price fails instead of filling.
  - A quote is valid for 30 seconds, then the button turns into **Refresh quote**. The signed authorization itself expires after about 5 minutes (60 ledgers) and the router call carries a 5 minute deadline.
  - Price impact is measured against a quote for 1/1000 of the amount. Above 1% it is flagged; above 5% you must tick a confirmation box.
  - **Price guard (mainnet):** the pool price is checked against the median of Reflector, RedStone and Chainlink. Each feed has a freshness limit (Reflector 30 minutes; RedStone and Chainlink 26 hours, because their stablecoin feeds only update on a 0.5% move or once a day); stale feeds are dropped and shown crossed out. More than 2% below the median, or oracles disagreeing with each other by more than 2%, needs a confirmation tick. Fewer than two fresh feeds for a token is called out. A token without any oracle feed (AQUA) is swapped without the check, and the review says so. Testnet has no oracles.
  - **Tokens and routes:** mainnet XLM, USDC, EURC and AQUA; testnet XLM, USDC and Soroswap's test tokens EURC, XTAR and XRP. Each was checked for a live Soroswap pool before it was added. USDT0, PYUSD and USDe have no Soroswap pool yet, so they are not offered. The quote tries the direct pool and one hop through XLM or USDC and takes the route that pays most; the review shows the route (for example `EURC → XLM → XTAR`).
- **Strict CSP:** no remote code, fonts bundled locally, network access limited to the Stellar RPC and friendbot hosts.
- **Prices:** USD values come from the Reflector oracle on mainnet. Testnet tokens are labelled "test asset" instead of showing a made-up price.

## Tests

`npm test` runs 10 JavaScript tests: BIP39 phrases, SEP-0005 courier keys against the official test vectors, deterministic ML-DSA-65 vault keys, the `steq/v1` context, and the encrypted key store (wrong password, tampering, short passwords).

`cargo test` runs 25 tests:

- **Vault (20):** valid signatures pass; signatures from another key, over another payload, without the `steq/v1` context, or all zeros are refused; a signature produced by `@noble/post-quantum` (the library the extension uses) verifies in the Soroban host; real signed authorization entries move tokens out of the vault, and replays, changed amounts, changed recipients and forged keys are refused; `rotate_key` and `upgrade` require the vault's own signature; property tests check random payloads and every single-bit flip of a signature.
- **Factory (5):** deterministic addresses, one vault per key, no authorization needed to deploy, stored wasm hash.

Measured cost of `__check_auth`: about **2.57M CPU instructions** per signature, a small share of a transaction's budget.

## Repository layout

```
contracts/vault     ML-DSA-65 custom account (Rust, soroban-sdk 30)
contracts/factory   vault deployer
core/               keys, encryption, signing and wallet operations shared by scripts and the extension
extension/          Chrome extension (Manifest V3, React, Tailwind)
scripts/            deploy, end-to-end test, test-vector generator
wasm/               built contracts (reproducible, checked by CI)
test-vectors/       ML-DSA-65 vectors from @noble/post-quantum
deployments/        contract ids and transaction hashes per network
```

## Status

Honest list of what exists today and what does not:

- [x] Vault and factory contracts, tested, deployed on testnet
- [x] ML-DSA-65 authorization signing in JavaScript (`core/steq-core.mjs`), proven end to end on testnet
- [x] Chrome extension: create or restore a wallet, lock and unlock, deploy the vault, receive, send, exchange deposits, courier rotation, seed reveal, side panel and full page. Driven end to end in Chrome against testnet.
- [x] Swaps through Soroswap from the vault, with slippage control, price impact and quote expiry. Tested on testnet from the extension (including two-hop routes) and from `npm run e2e:testnet`, and on mainnet with `npm run smoke:mainnet` (XLM and USDC). The mainnet oracle reads and route quotes for EURC and AQUA were checked; a mainnet swap of those tokens has not been run yet.
- [x] Mainnet deployment: factory live, vault deploy, ML-DSA-65 transfer, replay refusal and Soroswap swaps verified on mainnet with small amounts
- [ ] Chrome Web Store listing
- [x] Incoming transfers in the Activity tab, read from token transfer events (Protocol 23 makes classic payments emit them too, so exchange deposits to the courier appear). Public RPCs keep about 7 days of events and refuse large ranges, so the wallet scans in small chunks, starts about a day back on first use and caches what it found per vault.
- [x] Address-poisoning warnings: an incoming transfer from an address that starts and ends like one you have used (same first and last 4 characters) is flagged, and so is dust from unknown senders. Sending to such a lookalike shows a red warning on the review screen. This was found on our own mainnet courier: seconds after the deployer funded it, a 0.0001 XLM transfer arrived from `GDEQMF2Q…F6Y4`, imitating the deployer `GDEQDBAW…F6Y4` ([tx](https://stellar.expert/explorer/public/tx/e6b8661247c2413f7761c64732e01724c6e5eae50840b47e87a593ee13d1980a)).

## Security notes

- The contracts have **not been audited**. Use small amounts on mainnet.
- Network-level transaction signatures on Stellar are Ed25519 by protocol; STEQ cannot change that. It keeps every unit of value behind ML-DSA-65 and leaves only fee money in Ed25519 hands.
- Cryptography comes from audited libraries: `@noble/post-quantum` in JavaScript and the Soroban host's own FIPS 204 verifier on chain.

## License

MIT
