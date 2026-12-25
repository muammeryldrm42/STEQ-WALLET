# Security

STEQ Wallet keeps funds in a Soroban smart account (the vault) that only moves with an ML-DSA-87 signature. This page sums up how the wallet and its contracts are protected and how to report a problem. The full threat model, with what is and is not protected, is in the [README](README.md#️-threat-model).

## Reporting a vulnerability

Please do not open a public issue for a security problem.

- Report it privately through GitHub: **Security → Report a vulnerability** on this repository.
- If that is not available, contact the maintainer on X: @muammeryldrm42.

Include what is affected (contract, extension or website), the network, and the steps or transaction hashes that show the problem. STEQ is built by a single developer, so replies are best effort; a confirmed problem in the contracts or in signing is handled first.

**In scope:** the contracts in `contracts/`, the extension in `extension/`, the shared code in `core/`, and the website in `site/`. **Out of scope:** Stellar itself, the RPC providers, and third-party contracts the wallet calls (Soroswap, Aquarius, SushiSwap, Curve, oracles).

## Contracts

- **Vault:** `__check_auth` accepts only a valid ML-DSA-87 signature over the authorization payload. The payload carries the network id, a single-use nonce, an expiration about 5 minutes ahead and the full call tree, so a signature works for one call, once, on one network. Tests cover tampered payloads, changed amounts and recipients, wrong keys, wrong context and replays.
- **No admin:** no wallet, NFT, marketplace, directory or launchpad contract has an owner or a pause. `upgrade` and `rotate_key` on a vault need that vault's own ML-DSA-87 signature. The one contract with an admin is `test-oracle`, a fake price feed used only in tests and on testnet; the mainnet launchpad reads the Reflector oracle.
- **Launchpad and STEQ DEX:** pools have no withdraw function and graduation liquidity belongs to nobody, so it is locked forever; liquidity providers can take out only their own shares. Token info and logos are written once. Tickers of real assets are reserved.
- **Marketplace:** listed NFTs are held in escrow and sales pay the seller directly; the contract takes no fee and has no admin.
- **Reproducible builds:** CI rebuilds every contract on each push and fails if the committed wasm differs. The deployed code hashes match `wasm/` (see the README).

## Extension

- **Keys:** the seed phrase is encrypted with AES-256-GCM under an Argon2id key, with growing delays after wrong passwords. Keys and signing live only in the background service worker; UI pages only send requests, and web pages can only send the dApp methods.
- **While unlocked:** only the active account's seed is opened, kept in session memory encrypted under a non-exportable key and overwritten on lock. Auto-lock counts only what the user does. Revealed recovery words need the password, start blurred and hide after 60 seconds.
- **What you see is what you sign:** every review is decoded from the simulated authorization tree, which comes back from a network node. For everything the wallet does itself, STEQ checks right before signing that this is the very call it built, once, and that nothing is asked of the courier. For NFT sends, unlisted tokens, marketplace and launchpad actions, Aquarius pools and a key change it also knows what may happen inside that call and refuses to sign anything more, such as a hidden payment.
- **dApps:** each request opens an approval window that shows the origin reported by Chrome. Calls into the vault contract itself, calls needing the courier's own authorization and calls needing other signers are refused, both when the window opens and again on the exact transaction about to be signed, because a contract can behave differently the second time. A request is answered only by the account and network that were active when the site asked.
- **Fees:** every preview shows the maximum fee; the courier refuses a transaction that allows more, and a higher fee is asked for again before anything is sent.
- **Swaps:** minimum output is enforced on chain; on mainnet the pool price is checked against the median of Reflector, RedStone and Chainlink.
- **Spending permissions:** a request that lets someone take tokens or NFTs later is titled **Approve spending** and says who, how much and until when. Settings lists the open ones it knows of (signed in this browser, or given in about the last week) and takes them back.
- **Where money goes:** a send to a token's own contract, or to a contract STEQ knows is no wallet, is refused; any other contract that is not a wallet gets a warning. A payment without a memo to an address that looks like an exchange's is stopped before anything is signed.
- **Addresses and spam:** lookalike addresses and dust from unknown senders are flagged; suspected scam NFTs and marketplace listings are moved into collapsed spam sections; tokens STEQ does not list are shown apart, and one that borrows the name of a listed asset is marked.
- **Browser hardening:** Manifest V3 with a strict Content Security Policy, no remote code and narrow host permissions.

## What stays classic

Stellar transactions are submitted by an Ed25519 account (the courier), as the protocol requires. The courier only pays fees and keeps a few XLM; it has no power over the vault. If a quantum computer ever breaks Ed25519, the fee money on the courier is at risk, not the vault. One kind of payment passes through it: an exchange needs a memo, which a contract payment cannot carry, so the vault pays that amount to the courier and the courier pays it on a few seconds later.

## Audit status

> ⚠️ **STEQ Wallet's contracts and extension have not been audited by an independent security firm.** The protections above are backed by the test suite, on-chain checks on testnet and mainnet, and the open source code, not by an external audit. `@noble/post-quantum`, the library the extension signs with, has not been independently audited either. Keep amounts small on mainnet.
