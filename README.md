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

## Live on testnet

| What | Value |
| --- | --- |
| Factory | [`CB4EIOBXB2XUJ67QLRA2XDRHK36CNIAYTDWRDEXRPITGPNNDP6FZYHJR`](https://stellar.expert/explorer/testnet/contract/CB4EIOBXB2XUJ67QLRA2XDRHK36CNIAYTDWRDEXRPITGPNNDP6FZYHJR) |
| Vault wasm hash | `ab4ae28465785c606e2bcda07e5e4ed0ca6b97e03ec52d2296099abdf8d73b15` |
| Factory wasm hash | `eaf8ed484d762af14b9e3b97493b4c95a9a2f7282efd36e70a33b1df652ac8eb` |
| Example vault (e2e script) | [`CAPAHWDPLEO75YUKHIQFHNCPNAJHLBJMFNMWFUWEX323SGGQLPAWWFLQ`](https://stellar.expert/explorer/testnet/contract/CAPAHWDPLEO75YUKHIQFHNCPNAJHLBJMFNMWFUWEX323SGGQLPAWWFLQ) |
| Vault deployed | [`8d9410cc…000e`](https://stellar.expert/explorer/testnet/tx/8d9410cc8e94737f31d23d1b1a7dcc9448c5db2b928db0a511c6e15e8481000e) |
| 10 XLM sent out of the vault with an ML-DSA-65 signature | [`81e6faf1…4786`](https://stellar.expert/explorer/testnet/tx/81e6faf170331ec7d094fbb0842940f7987cfe19928b570446f61b64a7824786) |
| 7.25 XLM sent from the extension's Send screen | [`a9ac4238…8935`](https://stellar.expert/explorer/testnet/tx/a9ac4238c04bb3cc1757eec7d51e29e82a9fa45f2f79cb65c366981e9ec28935) |

The same run replayed the signed authorization (refused: `Error(Auth, ExistingValue)`) and tried a transfer signed by a different ML-DSA key (refused: `Error(Auth, InvalidAction)`). Full record: `deployments/testnet-e2e.json`.

Mainnet deployment: not yet. It will be listed here with its transaction hashes.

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

### The protocol, from the command line

```bash
npm ci
npm run e2e:testnet
```

That one command runs the whole flow above against the live testnet factory with fresh keys: derive an ML-DSA-65 key, deploy a vault, fund it, move XLM out with an ML-DSA signature, then check that a replay and a forged signature are both refused. No secrets or environment variables are needed.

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
```

The deployer secret is written to `.env`, which is git-ignored. See `.env.example`.

## The extension

- **Side panel and full page.** Manifest V3; one React app with a narrow and a wide layout.
- **Keys never reach the UI.** Signing happens only in the background service worker. UI pages send requests ("prepare this transfer", "confirm it") and get results back. Messages from anything other than STEQ's own pages are refused.
- **Seed phrase:** 24 BIP39 words. The vault key is ML-DSA-65 derived with HKDF-SHA256; courier keys follow SEP-0005 (`m/44'/148'/n'`), so a courier also opens in any SEP-0005 Stellar wallet.
- **At rest:** the phrase is encrypted with AES-256-GCM under an Argon2id key (19 MiB, t=2). While unlocked it sits only in `chrome.storage.session` (memory). Auto-lock after 15 minutes by default; growing delays after 5 wrong passwords.
- **What you see is what you sign:** the review screen is generated from the simulated authorization tree, not from the form.
- **Address poisoning:** the first and last 6 characters are highlighted, and a first-time recipient gets a warning.
- **Exchange deposits:** exchanges withdraw to G addresses, so the Receive screen offers the courier address and STEQ moves arrivals into the vault in one click. USDC needs a one-time courier trustline (Security tab).
- **Courier rotation:** one click derives the next courier and moves its XLM over. The vault address never changes.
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
- [ ] Swaps through Soroban DEXes (the button says "soon")
- [ ] Mainnet deployment: the network switch shows mainnet as not deployed until it is
- [ ] Chrome Web Store listing
- [ ] Incoming transfers in the Activity tab (today it lists what this wallet sent; incoming funds show in the balance)

## Security notes

- The contracts have **not been audited**. Use small amounts on mainnet.
- Network-level transaction signatures on Stellar are Ed25519 by protocol; STEQ cannot change that. It keeps every unit of value behind ML-DSA-65 and leaves only fee money in Ed25519 hands.
- Cryptography comes from audited libraries: `@noble/post-quantum` in JavaScript and the Soroban host's own FIPS 204 verifier on chain.

## License

MIT
