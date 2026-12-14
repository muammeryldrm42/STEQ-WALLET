# STEQ Wallet

**A post-quantum Stellar wallet.** Your funds live in a Soroban smart account (the *vault*) that only moves when it sees an **ML-DSA-65** signature (NIST FIPS 204), verified on chain with the `verify_sig_ml_dsa_65` host function that Protocol 30 added.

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
| Example vault | [`CCJV2DUH6FVMJ2P3JP4VM6VSRQONZIIVM6HFJJVAZYV6ITTI2PV5EAQW`](https://stellar.expert/explorer/testnet/contract/CCJV2DUH6FVMJ2P3JP4VM6VSRQONZIIVM6HFJJVAZYV6ITTI2PV5EAQW) |
| Vault deployed | [`994b0273…98ac`](https://stellar.expert/explorer/testnet/tx/994b0273a88bcd0f1caa713a23283e9b3e2ad5a10c21d7875ee66042704e98ac) |
| 10 XLM sent out of the vault with an ML-DSA-65 signature | [`72e9c85e…9102`](https://stellar.expert/explorer/testnet/tx/72e9c85e8fb6c322b12fe0f3fde7da77a88fa996eb1da459f76cc4e9b7dc9102) |

The same run replayed the signed authorization (refused: `Error(Auth, ExistingValue)`) and tried a transfer signed by a different ML-DSA key (refused: `Error(Auth, InvalidAction)`). Full record: `deployments/testnet-e2e.json`.

Mainnet deployment: not yet. It will be listed here with its transaction hashes.

## How to run

Requirements: Node.js 22.12+. Rust is only needed to rebuild the contracts.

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

## Tests

`cargo test` runs 25 tests:

- **Vault (20):** valid signatures pass; signatures from another key, over another payload, without the `steq/v1` context, or all zeros are refused; a signature produced by `@noble/post-quantum` (the library the extension uses) verifies in the Soroban host; real signed authorization entries move tokens out of the vault, and replays, changed amounts, changed recipients and forged keys are refused; `rotate_key` and `upgrade` require the vault's own signature; property tests check random payloads and every single-bit flip of a signature.
- **Factory (5):** deterministic addresses, one vault per key, no authorization needed to deploy, stored wasm hash.

Measured cost of `__check_auth`: about **2.57M CPU instructions** per signature, a small share of a transaction's budget.

## Repository layout

```
contracts/vault     ML-DSA-65 custom account (Rust, soroban-sdk 30)
contracts/factory   vault deployer
core/               signing and network code shared by scripts and the extension
scripts/            deploy, end-to-end test, test-vector generator
wasm/               built contracts (reproducible, checked by CI)
test-vectors/       ML-DSA-65 vectors from @noble/post-quantum
deployments/        contract ids and transaction hashes per network
```

## Status

Honest list of what exists today and what does not:

- [x] Vault and factory contracts, tested, deployed on testnet
- [x] ML-DSA-65 authorization signing in JavaScript (`core/steq-core.mjs`), proven end to end on testnet
- [ ] Chrome extension (side panel and full page): in progress
- [ ] Courier rotation and exchange deposit sweep in the extension
- [ ] Swaps through Soroban DEXes
- [ ] Mainnet deployment

## Security notes

- The contracts have **not been audited**. Use small amounts on mainnet.
- Network-level transaction signatures on Stellar are Ed25519 by protocol; STEQ cannot change that. It keeps every unit of value behind ML-DSA-65 and leaves only fee money in Ed25519 hands.
- Cryptography comes from audited libraries: `@noble/post-quantum` in JavaScript and the Soroban host's own FIPS 204 verifier on chain.

## License

MIT
