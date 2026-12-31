# STEQ Wallet

[![build](https://github.com/muammeryldrm42/STEQ-WALLET/actions/workflows/build.yml/badge.svg)](https://github.com/muammeryldrm42/STEQ-WALLET/actions/workflows/build.yml) [![CodeQL](https://github.com/muammeryldrm42/STEQ-WALLET/actions/workflows/codeql.yml/badge.svg)](https://github.com/muammeryldrm42/STEQ-WALLET/actions/workflows/codeql.yml) [![contract tests](https://img.shields.io/badge/contract_tests-81_passing-2ea44f)](#-tests) [![js tests](https://img.shields.io/badge/js_tests-227_passing-2ea44f)](#-tests) [![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**A post-quantum Stellar wallet for Chrome.** Your funds live in a Soroban smart account (the *vault*) that only moves when it sees an **ML-DSA-87** signature (NIST FIPS 204), verified on chain with the ML-DSA-87 host function that Protocol 30 added (NIST security level 5).

**Non-custodial:** your keys never leave your browser, and there is no STEQ server and no admin key.

🏆 Built for Stellar Hacks: Full Orbit.

🔐 ML-DSA-87 vault · 🔑 change the vault key without moving funds · 🔁 bring your Freighter (now Varial) or any Stellar wallet with a seed phrase · 🔄 swaps on 4 AMMs · 🎨 NFTs with on-chain art · 🛒 NFT marketplace with no fees · 🪙 token launchpad and STEQ DEX · 🌊 liquidity in Aquarius pools · 🔌 SEP-43 dApp connection · 🚀 live on mainnet

<a href="https://youtu.be/QlAfvT8e6Pg"><img src="store/images/demo-video.jpg" width="720" alt="Watch the STEQ Wallet demo video on YouTube (5:31)"></a>

🎬 **Demo video:** [youtu.be/QlAfvT8e6Pg](https://youtu.be/QlAfvT8e6Pg) · 🧩 **Install:** [Chrome Web Store](https://chromewebstore.google.com/detail/coihgecnnlccfahoaheggkbjhjhmgnkn) · 📦 **Without the store:** [steq-wallet-0.5.43.zip](https://github.com/muammeryldrm42/STEQ-WALLET/releases/download/v0.5.43/steq-wallet-0.5.43.zip) · 📱 **Android app (beta):** [steq-wallet-android-3.apk](https://github.com/muammeryldrm42/STEQ-WALLET/releases/download/android-beta-1/steq-wallet-android-3.apk) · 🌐 **Website:** [steqwallet.vercel.app](https://steqwallet.vercel.app) · 📖 **Docs:** [steqwallet.vercel.app/docs](https://steqwallet.vercel.app/docs) · 🧪 **dApp demo:** [steqwallet.vercel.app/demo](https://steqwallet.vercel.app/demo) · 🛠 **Build it yourself:** [How to run](#-how-to-run) · 📜 **What was built when:** [CHANGELOG.md](CHANGELOG.md) · 🛡️ **Security:** [SECURITY.md](SECURITY.md)

> 📖 **Short on purpose.** Every section says its main points first. Open **FULL DETAILS** under it for the design, the tests and the transactions.

## 💡 Why

Every classic Stellar account is controlled by an Ed25519 key. A large enough quantum computer breaks Ed25519, and on Stellar the `G...` address itself is the public key, so every classic account is exposed from the day it is created, even if it has never signed anything. STEQ moves the money behind a lattice-based signature instead, today, with no protocol change.

The signature is **ML-DSA-87**, the largest of the three sizes NIST standardized (security category 5).

<details>
<summary><b>📖 FULL DETAILS</b>: why the largest size, and what it costs</summary>

### 🛡️ Why ML-DSA-87

ML-DSA comes in three sizes. STEQ uses the largest, **ML-DSA-87**: NIST security category 5, the same target as AES-256, while ML-DSA-65 is category 3. A wallet key guards money for years and its public key sits on chain the whole time, so we take the strongest parameter set Protocol 30 offers. The price is size and more work per check: a 2,592-byte public key and a 4,627-byte signature (against 1,952 and 3,309 for ML-DSA-65), and about 1.5 times the CPU instructions ([5.03 million](https://stellar.expert/explorer/testnet/tx/2c0c12356cebac3c2847b856d3a3009e47f28703ab93cd705b48cc9476b4b4b4) against [3.37 million](https://stellar.expert/explorer/testnet/tx/91e27fb8e7844a81b5492b12f1befa775e258bc674814640fccb62e54fb7efdb) for the same transfer on testnet). On mainnet that made a vault transfer cost 0.0021 XLM instead of 0.0018 (see [What post-quantum costs](#-what-post-quantum-costs)).

</details>

## 👥 Who it is for

STEQ is a wallet for every day, not only for the day Ed25519 breaks. You send, receive, swap and use DeFi the way you know, and a post-quantum signature guards your money from the first transaction. When that day comes, nothing in your vault has to move.

- 🛡️ **You use your wallet every day and want it safe.** The review shows exactly what you sign, read from the transaction itself. STEQ warns you about lookalike addresses and a forgotten exchange memo, checks swap prices against up to three oracles, and lets you take back what a site may still spend. Swaps, Aquarius pools, NFTs and the launchpad run straight from the vault.
- 💰 **You keep XLM, USDC or EURC for years.** Your key has to hold for all of that time, and Ed25519 already has an end date: NIST's standards deprecate its signature family (EdDSA) after 2030 and no longer allow it after 2035 ([NIST IR 8547](https://csrc.nist.gov/pubs/ir/8547/final), October 2026).
- 🔁 **You already have a Stellar wallet.** Enter the 12 or 24 words of Freighter (now Varial), or of any other Stellar wallet that has them, and **Move everything** brings the tokens STEQ lists and the spare XLM into the vault. A send from there costs about 0.002 XLM.
- 💻 **You build on Stellar.** Any contract that calls `require_auth()` works with the vault as it is, and a site connects through SEP-43. The vault contract, the JavaScript signing code and the test vectors are MIT licensed, so you can use them in your own app.

**Not for you yet** if you want to store large amounts (the contracts are not audited), or if you need an iPhone app or a hardware wallet: STEQ is a browser extension and an Android beta.

## 🔧 How it works

```
 Browser extension (one seed)                 Stellar network
 ┌──────────────────────────┐                ┌──────────────────────────────┐
 │ ML-DSA-87 key  ──────────┼── auth sig ───▶│ Vault (C...)                 │
 │ (controls the vault)     │                │  __check_auth verifies       │
 │                          │                │  ML-DSA-87, context steq/v1  │
 │ Courier key (Ed25519) ───┼── carries tx ─▶│                              │
 │ (pays fees, no power)    │                │ Factory: one vault per key,  │
 └──────────────────────────┘                │ deterministic address        │
                                             └──────────────────────────────┘
```

- **Vault** (`contracts/vault`): a custom account. Its only authority is the ML-DSA-87 public key stored at deployment. `__check_auth` verifies the signature over the authorization payload the host computes (network id + single-use nonce + expiration ledger + the full invocation tree). No admin, no pause, no backdoor. `rotate_key` and `upgrade` themselves require an ML-DSA signature.
- **Factory** (`contracts/factory`): deploys one vault per public key at `address = f(factory, sha256(public key))`, so a wallet restored from its seed finds its vault without any server.
- **Courier**: Stellar transaction envelopes are still signed with Ed25519 at the protocol level, so someone has to submit them and pay the fee. The courier is a plain account that does exactly that. It has no authority over the vault: if its key leaks or is broken, only the fee balance is at risk.
- **Domain separation**: every signature uses the ML-DSA context string `steq/v1`, so a signature made for another app with the same key cannot be replayed here.

## 🔐 The vault, in detail

- 🏦 **Two parts.** The vault (`C...`) holds your funds and obeys only ML-DSA-87. The courier (`G...`) is an ordinary Ed25519 account that submits the transactions and pays the fees, with no power over the vault.
- 🔍 **A signature is good for one exact call.** It covers the network, a single-use nonce, an expiration about 5 minutes ahead, and every call with its arguments. A replay or a changed amount is refused.
- 🔄 **Swaps go straight from the vault** through Soroswap, Aquarius, SushiSwap v3 or Curve, whichever pays most, and the output lands in the vault.
- 🧭 **What stays classic:** the courier's key is still Ed25519, and a payment with a memo passes through the courier for a few seconds.

<details>
<summary><b>📖 FULL DETAILS</b>: why we call it a vault, why this design, what exactly is signed, how swaps work, what stays classic</summary>

### 🏦 Why we call it a vault

STEQ splits a wallet into two parts with very different jobs, like a bank vault and the courier who carries paperwork to it:

| | Vault | Courier |
| --- | --- | --- |
| Address | `C...` (Soroban contract) | `G...` (classic account) |
| Controlled by | ML-DSA-87 (post-quantum) | Ed25519 (classic) |
| Holds | your funds | a few XLM for fees |
| Can move your funds | yes, with an ML-DSA-87 signature | no |
| If its key is broken by a quantum computer | still safe: nothing to break | the attacker gets the fee XLM, nothing else |

The vault is where value lives. The courier only carries signed messages to the network and pays for the postage. That is why the wallet shows "Every spend from this vault needs a post-quantum ML-DSA-87 signature": it is a statement about where the money is, not about the whole wallet.

### 🧩 Why this design

A Stellar `G...` account is an Ed25519 key at the protocol level, and every transaction must carry an Ed25519 signature from an account that pays its fee. There is no way to make a `G...` account obey ML-DSA. Protocol 30 added ML-DSA verification, but only inside Soroban contracts. So the only way to put funds behind a post-quantum signature today, without waiting for a protocol change, is a contract account. We looked at the alternatives:

- **Multisig on a G account:** every signer is still Ed25519. A quantum attacker breaks each one.
- **A contract with a `withdraw(signature)` function:** works for one token, but every token and every app would need its own integration.
- **A third-party relayer that pays fees:** removes the courier, but the wallet then depends on a server staying online and paying. Most exchanges also only withdraw to `G...` addresses, so a pure contract wallet could not receive from them.

STEQ uses a Soroban **custom account** instead. The vault implements `__check_auth`, so it is a first-class Soroban address: any contract that calls `vault.require_auth()` (every Stellar Asset Contract token, Soroswap, any future dApp) automatically asks the vault for an ML-DSA-87 signature. Nothing needs to be integrated on their side. The courier keeps the parts that are still Ed25519 by design (fees, exchange deposits) away from the money.

### 🔍 What exactly the vault signs

When the vault spends, the Soroban host builds an authorization payload and the vault verifies the ML-DSA-87 signature over its SHA-256 hash. The payload contains:

- the **network id**, so a testnet signature is useless on mainnet and the other way round;
- a **single-use nonce**, so the same signature can never be submitted twice (tested on testnet and on mainnet: the replay fails with `Error(Auth, ExistingValue)`);
- an **expiration ledger** about 5 minutes ahead (60 ledgers);
- the **full invocation tree**: which contract, which function, which arguments, and every sub-call that needs the vault's approval.

The courier submits the transaction, but it cannot change any of this. A different amount, recipient, token, swap route or minimum output produces a different payload, and the signature no longer verifies. Tests in `contracts/vault/src/test.rs` check exactly these cases (tampered payload, changed amount, changed recipient, wrong key, wrong context, replay). The extension shows the decoded tree before you sign, so what you see is what the vault authorizes.

### 🔄 Quantum-resistant swaps

Swaps go through an AMM router directly from the vault, and the vault signs them with ML-DSA-87 like any other spend. STEQ talks to four protocols itself, with no aggregator API and no server in between: [Soroswap](https://soroswap.finance) and [Aquarius](https://aqua.network) (testnet and mainnet), [SushiSwap v3](https://www.sushi.com) and [Curve](https://stellar.curve.finance) (mainnet). Every quote asks all of them and uses whichever pays most. A Soroswap swap looks like this:

```
 Vault signs (ML-DSA-87) ─▶ Soroswap router: swap_exact_tokens_for_tokens(
                               amount_in, amount_out_min, path, to = vault, deadline)
                               └─▶ XLM token: transfer(vault → pool, amount_in)
                                   └─▶ vault.__check_auth  ✔ same signature covers this
 Pool pays the output token ─▶ straight into the vault
```

An Aquarius swap has the same shape, with `swap_chained(user = vault, hops, token_in, amount_in, out_min)` on the Aquarius router (`CBQDHNBF…C6QUK`) at the root. Each hop names the pair, the pool id and the token out, so the signature pins the exact pools too. A SushiSwap v3 swap is `swap_exact_input({ sender = vault, recipient = vault, path, fees, amount_in, amount_out_minimum, deadline })` on the Sushi router (`CDMIM23W…ZCHL`); STEQ quotes every fee tier that has a pool (0.01%, 0.05%, 0.3%, 1%) through the router's `quote_exact_input` and signs the best one, so the signature pins the fee tiers and the minimum output. A Curve swap has no router: the vault calls the StableSwap pool's own `exchange(caller = vault, i, j, dx, min_dy, receiver = vault)`. STEQ reads every pool from the Curve factory (`CC2DWZ5R…KYS5`), quotes each one that holds both tokens with `get_dy`, and only for direct pairs, since Curve's Stellar pools hold stablecoins.

- The signature covers the router call **and** the token transfer into the pool, with the exact amount, path, minimum output, recipient and deadline. The courier cannot redirect the output, swap a different amount or loosen the slippage.
- The output is paid to the vault itself. It never passes through the Ed25519 courier.
- The minimum output (your slippage, 0.5% by default, at most 5%) is enforced on chain by the router: if the price moves too far, the swap fails instead of filling at a bad price.
- On mainnet the pool price is also compared with the median of three oracles (Reflector, RedStone and Chainlink) before you sign.
- ML-DSA-87 verification adds about 4.8 million CPU instructions per signature check, which fits comfortably inside a swap transaction. On mainnet the first ML-DSA-87 signed swap into a token cost about 0.041 XLM in fees and later ones 0.003 to 0.006 XLM, paid by the courier.
- SushiSwap v3 pools pass a per-minute oracle slot into their own swap call, inside what the vault authorizes, so an authorization recorded in one minute is refused in the next. Right before signing a Sushi swap, STEQ waits until the clock is safely inside a minute, simulates again and signs the fresh authorization, but only if every top-level call (router, amounts, minimum output, path, deadline) is exactly what you reviewed; otherwise it asks you to review again.

Proven on mainnet (see the smoke test table below): 0.5 XLM swapped to USDC and back from a vault, each step signed with ML-DSA-87.

### 🧭 What stays classic, honestly

- The courier is Ed25519. Keep only fee money there and use **Move funds** to put exchange deposits into the vault.
- The vault works with Soroban contracts and Stellar Asset Contract tokens. Classic-only features that need a `G...` source account (for example SDEX path payments) are not available from the vault.
- **A payment with a memo passes through the courier.** Exchanges tell deposits apart by a memo, and a contract payment cannot carry one. So the vault pays the courier with an ML-DSA-87 signature, and the courier pays it on with the memo a few seconds later, signed with Ed25519. For those seconds that one amount is protected like any classic account's money; everything else stays in the vault.
- ML-DSA-87 signatures are 4,627 bytes, so vault transactions cost more than a plain Ed25519 payment. On mainnet an ML-DSA-87 signed transfer cost 0.0021 XLM in fees and the first swap into a token about 0.041 XLM (later ones 0.003 to 0.006).
- The contracts are not audited yet.
- **Between a key change and its directory entry.** After a key change the new words find the vault on another computer once the vault directory lists it. STEQ writes that entry seconds after the change, or later by itself if no node answered. If the browser is lost before that, the funds still belong to the new words, but STEQ on another computer does not show the vault.
- **Long inactivity (state archival).** Soroban archives contract state that is not used for a long time; archived state is not deleted. On every signature check the vault tops its own lifetime back up to the network maximum once it has fallen below half of it, and the token contract extends the vault's balance entry by about 30 days on every transfer. Since Protocol 23, an archived entry is restored automatically inside the next transaction when simulation puts it in the restore list, and the wallet simulates every transaction before sending it.
  - Tested: on a local network we pushed the ledger past the balance entry's lifetime, confirmed the vault's XLM balance entry was archived, then sent 5 XLM from the vault with the wallet's normal code path. The entry was restored inside the same transaction and the balance was intact (100 XLM before, 95 after).
  - Tested on testnet: an NFT contract whose instance and code had both been archived. A vault minted from it with the wallet's normal code path, and the network restored both inside that same transaction ([`b8382cb3…856c`](https://stellar.expert/explorer/testnet/tx/b8382cb3511616010ea0fd7a75b8764ad03e7933e3078a9fd8eefd6d3eb7856c)).
  - Not tested end to end: the vault contract itself being archived. That takes between three and six months without a signature, and none of our vaults is that old yet.

</details>

## 🔁 Bring your Freighter (now Varial) wallet, or any other

Any Stellar wallet that gave you 12 or 24 words works: Freighter (now Varial) and every other wallet that follows SEP-0005, the standard for them. Enter the words: your old `G...` address becomes the courier, the same words also give you a new ML-DSA-87 vault key, and **Move everything** brings the tokens STEQ lists and the spare XLM into the vault.

<details>
<summary><b>📖 FULL DETAILS</b>: step by step, what stays on the old address, the mainnet run</summary>

Already on Stellar? You don't need to start over. Enter the 12 or 24 words of Freighter (now Varial) or any other SEP-0005 wallet when you restore, and:

1. 🔑 **Your old G address becomes the courier.** STEQ derives couriers at the SEP-0005 path `m/44'/148'/0'`, the same one those wallets use, so the same words give the same account (checked against the SEP-0005 test vector in `core/keys.test.mjs`).
2. 🛡️ **The same words also give you a new ML-DSA-87 vault key**, through a separate HKDF derivation. Nothing quantum-weak is reused for the vault.
3. 📦 **One tap moves it into the vault.** The home screen shows what is sitting on the courier with a **Move everything** button: every token STEQ lists, launchpad tokens, then the spare XLM. The courier keeps up to 4 XLM (more while testnet is overfull) so it can keep paying fees. Soroban allows one contract call per transaction, so each asset is its own transaction, all sent in one go.
4. 👛 **More than one account?** The first one stays the courier. The home screen offers the others that hold XLM or listed tokens, and any of them can become the courier.
5. 🏷️ **Anything else is named, not hidden.** An older wallet can hold classic assets STEQ does not list. The home screen says which ones; they stay on the same G address, still yours, and the same words open them in Freighter. NFTs on the address appear in the NFTs tab under **On your courier** and move with one click each.

After that, everything in the vault needs an ML-DSA-87 signature to move. The old Ed25519 key can only spend what is left on the courier.

`npm run smoke:migrate` runs this on mainnet with an ordinary G account standing in for a Freighter wallet (record: `deployments/mainnet-migrate-smoke.json`). The account [`GDW5XLKA…6SUJ`](https://stellar.expert/explorer/public/account/GDW5XLKAARS4DJA6ZT323ZFWCBOZJP7YF3T7IAOQQRWLJVVCZUPC6SUJ) held XLM and USDC, got the vault [`CD5OOHIB…KYDT`](https://stellar.expert/explorer/public/contract/CD5OOHIB65DNCNI6GFVLI3WFZFCPUBFUZAEEQXPIIZPVBWP2JKLJKYDT), and one sweep moved 0.1158549 USDC and 14.0817134 XLM into it:

| Step | Transaction |
|---|---|
| The old wallet opens a USDC trustline and buys a little USDC | [`cf668932…aa31`](https://stellar.expert/explorer/public/tx/cf668932f0e7bf26a620faeec5ae1a23247d5a1d3362eac77af2ed6898fdaa31) · [`6011b3a4…a503`](https://stellar.expert/explorer/public/tx/6011b3a4794d1a0c42bf529e40f3eab56e6a5bed038026a147840a9db3aea503) |
| Its quantum-safe vault is deployed | [`065c6b3b…da65`](https://stellar.expert/explorer/public/tx/065c6b3b9294722c7fce69bf1e60f6244ee11338cf981a51c57efc9ea234da65) |
| Move everything: USDC into the vault | [`939f7452…6ea8`](https://stellar.expert/explorer/public/tx/939f7452d1dbb36cf418c46e08d3fb1e3c8b18f0e28f824d8bb4725d1fe76ea8) |
| Move everything: spare XLM into the vault | [`cb8339ab…939b`](https://stellar.expert/explorer/public/tx/cb8339ab3681165d007e70e4a0030c5b5c0888eaffa3bcb20f8e09879ec3939b) |
| Test cleanup: USDC back out of the vault, ML-DSA-87 signed | [`56a21acb…4812`](https://stellar.expert/explorer/public/tx/56a21acb990418a23181f058cd5c0e8654b469544f15a31083ed1f02013d4812) |
| Test cleanup: XLM back out of the vault, ML-DSA-87 signed | [`f5df5451…f1e6`](https://stellar.expert/explorer/public/tx/f5df54510e52f6e3b10326a8e2651e3383c29cce679f652fadaaa341f97df1e6) |

Wallets that only have a secret key (`S...`) and no seed phrase cannot be imported this way.

</details>

## 🔑 Change the vault key (same address)

Seed phrase exposed? **Settings → Change vault key** moves the vault to 24 new words. The address, balances, NFTs and listings stay where they are, and an on-chain vault directory lets the new words find the vault again. The old couriers are emptied and closed; if something has to stay on one, STEQ says so before you sign. With an ordinary wallet you would have to move every asset to a new address, racing whoever has the old words.

<details>
<summary><b>📖 FULL DETAILS</b>: interruptions, which paper to keep, how the vault directory works, mainnet and testnet transactions</summary>

Seed phrase exposed? **Settings → Change vault key** (it asks for the wallet password first) moves the vault to 24 new words without moving any funds. The current ML-DSA-87 key signs the vault's own `rotate_key`, and from that ledger on only the new words can sign for the vault:

- 🏠 **Same vault, nothing moves.** The address, balances, NFTs and marketplace listings stay where they are. With an ordinary wallet the only answer to a leaked seed is to move every asset to a new address, one transaction each, racing whoever has the old words.
- 🔐 **The change itself is post-quantum.** `rotate_key` needs a signature from the current key, so a quantum computer that breaks Ed25519 still cannot hijack the vault this way. The new words are written down and checked before anything is signed.
- ✋ **Stopped halfway, nothing changes, and STEQ says so.** Closing the window after the new words were shown asks first. If it was closed anyway, or the wallet locked, the next start says that the change was not finished: the current words stay valid, and the paper with the new ones should be thrown away.
- 🧭 **The new words alone find the vault again.** A vault's address comes from the key it was created with, so after a change the new words would not lead back to it. STEQ records the vault in an on-chain **vault directory** ([`contracts/directory`](contracts/directory/src/lib.rs), mainnet `CBCRH5YM…6LPD`, testnet `CBVPWLEC…YVPF`), and a wallet restored from the new words looks it up there. Nothing to write down besides the words. The directory is asked first, because after a change the new public key is on the ledger and anyone can have the factory open an empty vault for it. That costs them about 0.5 XLM and gives them no power over anything, and STEQ does not take that vault for yours.
- 📌 **A missing entry is written by itself.** If the entry could not be written at the end of the change (a node that did not answer, or a courier without XLM), STEQ tries again while it is open, and the home screen says that the words alone do not find the vault yet and that STEQ should stay in this browser until then. Vaults whose key was changed with an older version are recorded the same way, the first time they are opened with 0.5.34. An entry costs about 0.03 XLM from the courier.
- 🧾 **Spending permissions end with the old key.** A permission that the old key gave (a website's, or one that somebody with the old words gave away) would still work after the change. The review lists the ones that are open, and right after the change STEQ takes them back, signed with the new key, so the old words cannot give them again. It looks once more after the change, so one given at the last moment is found too, and the last screen names what could not be taken back. On mainnet two were given with the old key ([`0979c5b4…b6ff`](https://stellar.expert/explorer/public/tx/0979c5b4813536e2f65e7a81667d54806c363102bd23a735f60b18f40adeb6ff), [`d67925bc…5c16`](https://stellar.expert/explorer/public/tx/d67925bc70a3f3ec63c2c7284f72f163944894a1ff581329b659989a39b95c16)), the key was changed ([`3fdefe9d…411b`](https://stellar.expert/explorer/public/tx/3fdefe9d4ca031d61ad69366c390f94ab14b2544c38b4dfe9221a583c43d411b)), and both were taken back with the new one ([`91d74b87…0b7d`](https://stellar.expert/explorer/public/tx/91d74b871d2bee8c67a5375e724807992e04b9e40ca93f9f35007d5357820b7d), [`375291b1…d72b`](https://stellar.expert/explorer/public/tx/375291b13bad17e837eb6bb4b69d1e9ed906028b267dd8c50d8ad17ed4e8d72b)). STEQ sees the permissions of about the last week and the ones signed in this browser since 0.5.19, because public nodes remember no more. Of permissions on contracts STEQ does not know it answers at most five, because anyone can publish a contract that claims to hold one.
- 🚚 **The courier moves too, and the old ones are closed.** Its XLM goes to a courier from the new words; STEQ then removes the empty trustlines of the assets it lists and closes the old courier (account merge), its account reserve included. Couriers you had rotated away from before are emptied and closed in the same run (listed tokens and NFTs found on them go into the vault), so the reserve of about 1 XLM on each comes along. The review screen names them with their amounts. If one cannot be closed (assets STEQ does not list, or other trustlines), it warns before you sign, and the last screen says exactly what is left.
- 📮 **The courier gets a new address.** The vault keeps its own, but an exchange or a friend who saved the old courier address (`G…`) needs the new one. The review and the last screen say so, with a button that copies it.
- ⏱️ **It can take one to two minutes**, which the screen says while it runs (26 to 136 seconds in our mainnet runs). The window can be closed meanwhile: STEQ finishes by itself, and the home screen shows that the key is changing and when it is done.
- 🚨 **Old words are recognised.** A wallet that still has the old words (another browser, for example) sees that the vault answers to a different key: it says so, stops sending and swapping, and moves nothing into that vault. After several changes this holds for the words of every change in between too, also when somebody who has seen them lists a vault of their own under them.
- 📄 **Which paper to keep.** Other accounts made from the same words, and a vault on the other network, stay with the old words. The review screen and the last screen name them, with vaults that are not in this browser's account list too (STEQ looks at the first ten accounts of the words, and in the vault directory for vaults whose key was changed to them), and XLM that the words still hold on couriers without a vault. Only when it found nothing of the kind does the last screen speak of throwing the old paper away. Accounts added from then on come from the new words; entering the old words again brings back an account that was removed.
- 🔌 **Safe to interrupt.** The new words are sealed with the wallet password before the change is sent. If the browser is closed or the nodes stop answering in the middle, STEQ looks at the ledger the next time it is unlocked and either finishes the change or, when the network never took it, keeps the old words and says so. Tried in Chrome on testnet with the browser closed before the change was sent, while it was on its way (once it got in, once it never did) and halfway through finishing, and with nodes that stopped answering. On mainnet the same was done with small test wallets, except for the nodes that stopped answering (see [Live on mainnet](#-live-on-mainnet)).

**Why the directory can be trusted without trusting it.** It has no admin, no fees, no upgrade and holds no funds, and it only accepts entries it can check on chain:
- the key an entry is filed under has to sign for it: an ML-DSA-87 signature over this network, this directory and the vault's address, with a signing context of its own (`steq-directory/v1`). The directory verifies it itself, so a key's list holds only what the owner of that key put there, and the signature is good for nothing else;
- the address must run the official vault code: the directory reads the contract's Wasm hash with `Address::executable()` and compares it with the vault hash fixed at deployment (`7a025b2a…`), so a look-alike contract that answers `public_key()` cannot be listed (on mainnet, registering a non-vault contract fails with `NotAVault`);
- the key is read from the vault (`public_key()`), never taken from the caller.

The wallet still checks `public_key()` again before using an entry. An entry lives for about 120 days on mainnet and 180 days on testnet. After that it is archived, not deleted: it can still be looked up, and if a node wants it restored first, the wallet does that. Websites cannot ask for `rotate_key` or a directory entry: STEQ refuses any dApp request that reaches the vault contract or the directory. STEQ never asks for a vault address: a vault is shown only when the words or the directory lead to it, and what the directory says comes first. When no vault is found, the restore screen says what to do. Before STEQ creates a vault it asks the directory once more, and a node that does not answer is not taken for an empty list, so words that the directory knows do not open a second, empty vault.

`cargo test` covers the directory (8 tests: a real vault is recorded with the signature of its key, the vault's own authorization does not replace that signature, a signature is good for one vault, one directory and one purpose, look-alike contracts, accounts and token contracts are refused, after a key change the vault is found from the new key and not the old one, duplicates and the per-key cap, and keeping an entry alive changes nothing else). `npm run e2e:rotate` (testnet) and `npm run smoke:rotate` (mainnet) run the whole protocol. On mainnet (record: `deployments/mainnet-rotate.json`):

| Step (mainnet) | Transaction |
| --- | --- |
| Vault directory deployed (`npm run deploy:directory -- mainnet`) | [`f4c2a1ca…e4e9`](https://stellar.expert/explorer/public/tx/f4c2a1cab382d39099fb3e6b81fffdd5b87062e288ede493d2c10be90a53e4e9) · [`bc69d5a7…fe95`](https://stellar.expert/explorer/public/tx/bc69d5a75d488ff700d9e5c4cab62677582235fbf1bde553acd0d8b5de0afe95) |
| Vault deployed with key A, 0.5 XLM deposited | [`4e030694…3e05`](https://stellar.expert/explorer/public/tx/4e030694d853418d6c7396d650de6e1d2ad150bbd6036e63293a5d1942cf3e05) · [`32b3922d…0759`](https://stellar.expert/explorer/public/tx/32b3922df8d9276aad0b273a4003c1c310f366a12fc08e9b55d1cc15a5130759) |
| Key A signs `rotate_key`: the vault now obeys key B (same address, same balance) | [`a0ea3087…30a3`](https://stellar.expert/explorer/public/tx/a0ea30879acda33fe3e3fd7837062b0b6fae5ce9a993ae844709be96c29230a3) |
| A transfer signed with the old key A | refused: `Error(Auth, InvalidAction)` |
| 0.1 XLM sent out, signed with key B | [`fea9c632…4fb4`](https://stellar.expert/explorer/public/tx/fea9c632fb784f1006a9c69db14f633ca80091b305a285c932d2b46d2f904fb4) |
| The vault is recorded in the directory with a signature by key B; a lookup by key B returns it, by key A nothing | [`9e5947e1…f706`](https://stellar.expert/explorer/public/tx/9e5947e1c485a514646eccacf9163bb41bf1e0cdb29ffd0b3aecbb09c332f706) |
| Vault emptied with key B | [`bdabfde7…bd43`](https://stellar.expert/explorer/public/tx/bdabfde7043ff1e7d840da45d0f83db96ec0d0be7f76782b80598c942b9fbd43) |

On testnet: [`858c68ac…ffd7`](https://stellar.expert/explorer/testnet/tx/858c68ac71355bbdb694f139565b3b9437917af69635f7169c5afa0dd449ffd7) (rotate) and [`75d73bc1…b9b7`](https://stellar.expert/explorer/testnet/tx/75d73bc150c68adc27683b919d746a73cb1ae3907ff78cb72e7ff7a7e072b9b7) (directory).

The same in the extension: version 0.5.34 in Chrome on mainnet, with a small test wallet (record: `deployments/mainnet-directory-chrome.json`). The change took 30 seconds from the signature to the last screen:

| Step (extension, mainnet) | Transaction |
| --- | --- |
| Vault created, 1 XLM moved into it | [`65277558…06b3`](https://stellar.expert/explorer/public/tx/6527755873b9c87bb01225b44eb599985fca204bf84879add098daf0de0206b3) · [`2e8b5007…b5b8`](https://stellar.expert/explorer/public/tx/2e8b50075efa56b9a4061adc39b39deff13e40f7392cdd65379022b4d6b7b5b8) |
| Key changed to 24 new words, same vault address | [`6a2e1da5…5ac2`](https://stellar.expert/explorer/public/tx/6a2e1da50ecbc8e34fc1a13f8d425fc436813b0b7edc28e13d126387aec25ac2) |
| The vault is recorded in the directory with a signature by the new key | [`1b88b059…38ae`](https://stellar.expert/explorer/public/tx/1b88b059100c22f64d8245d5a279615cf8c3b6b3238a0acaf3314cf0760838ae) |
| The old courier emptied into the new one, then closed | [`a87827f1…4c74`](https://stellar.expert/explorer/public/tx/a87827f1b6429b3e4f46b84f9aa44aca276c90790816b648ca888200ec824c74) · [`f1aa3c89…eb20`](https://stellar.expert/explorer/public/tx/f1aa3c899a290f666e7cda616e083d83d507822bd5a3485453c21eef51f9eb20) |
| A second browser profile, given **only the new words**, finds the vault and sends its 1 XLM | [`8bab3666…4f64`](https://stellar.expert/explorer/public/tx/8bab36665db9f337a364e41ab4ef39ab4e12e528bc0077aee0911f3f57464f64) |
| A third one, given the old words | says that the vault answers to other words now |

On testnet we also drove it in Chrome when things go wrong. With the entry held back, STEQ said so on the last screen and on the home screen, and wrote it by itself about two minutes later. With the directory or the vault's key unreadable, the new words did not open a second, empty vault. And a vault whose key had been changed with 0.5.33 was recorded 6 seconds after it was first unlocked with 0.5.34.

</details>

## 🔌 Connect to dApps (SEP-43)

Websites connect through `window.steq` or the ready [Stellar Wallets Kit module](site/lib/steq-module.ts). Connecting and every signature open STEQ's own window, which decodes the calls and shows what can leave your vault. A site that asks to spend later gets a warning (who, how much, for how long), and you can take the permission back in Settings.

Try it on the [demo page](https://steqwallet.vercel.app/demo). It has not been tried with third-party dApps yet.

<details>
<summary><b>📖 FULL DETAILS</b>: the methods, what a site gets and what is refused, testnet transactions, honest limits</summary>

Websites can use STEQ like any Stellar wallet. The extension injects `window.steq` into https pages (and `http://localhost`), with the [SEP-43](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0043.md) methods `getAddress`, `getNetwork`, `signTransaction`, `signAuthEntry`, `signMessage` and `disconnect`, plus `getPublicKey` (the vault's ML-DSA-87 key) and `getCourier` (the G account that pays the vault's fees, already public on chain). For [Stellar Wallets Kit](https://stellarwalletskit.dev) there is a ready module: [`site/lib/steq-module.ts`](site/lib/steq-module.ts).

```ts
import { StellarWalletsKit } from '@creit.tech/stellar-wallets-kit';
import { SteqModule } from './steq-module';
StellarWalletsKit.init({ modules: [new SteqModule(), /* other wallets */] });
const { address } = await StellarWalletsKit.authModal(); // the vault, C...
```

What a site gets, and what it cannot get:

- **Connect:** the first `getAddress` opens a STEQ window asking to connect the site. The address is the **vault** (a `C...` contract), the account that holds the funds. Connected sites are listed in Settings and can be disconnected there.
- **Every signature opens a STEQ approval window** that shows the site's origin (taken from Chrome, never from the page), the network and the decoded calls the vault would authorize. Closing the window rejects the request.
- **What can leave your vault** is shown on its own above the calls, added up per token by STEQ. Everything inside a call is chosen by the site, so text from it stays on one line, in quotes, with invisible and direction-changing characters spelled out and long text cut, and the window says that STEQ did not write it (`core/site-request.mjs`).
- **One no is enough.** A site that was told no, or whose window was closed, gets its next window only after the user has really clicked or typed on its page again. Until then it gets error `-4` at once. Connect requests made at the same time share one window.
- **`signTransaction`:** STEQ keeps only the transaction's single contract call and simulates it again with its courier as source and fee payer, so the site cannot choose the fee, the source or the authorizations. The vault's entries are signed with ML-DSA-87 and the site gets back a transaction that is ready to submit (its source is the courier, not what the site built).
- **`signAuthEntry`:** for sites that pay the fee themselves. STEQ returns the raw ML-DSA-87 signature (4627 bytes, base64); the site puts it in the entry's credentials as `bytes`, exactly like STEQ does for its own entries.
- **`signMessage` (SEP-53):** ML-DSA-87 over `sha256("Stellar Signed Message:\n" + message)` with the `steq/v1` context. Anyone can check it against the key the vault contract returns from `public_key()`.
- **Refused before anything is signed:** any call into the vault contract itself (`rotate_key`, `upgrade`), any call that needs the courier's own authorization, and any call that needs another account's signature. The call is simulated once more right before signing: if the contract now asks for any authorization the window did not show, nothing is signed. A request made for the other network (Mainnet or Testnet) is recognised before the Sign button is offered, and the window says why in plain words. A page cannot reach any other wallet function: the content script forwards only the dApp methods.

The same flows were also run by hand from the built extension and the `/demo` page in Chrome (connect, a SEP-53 message signature checked against the vault's 2,592-byte key, 0.1 XLM to the courier, a STEQ Genesis mint, and a rejected request). Try it: the website has a small dApp at **[`/demo`](https://steqwallet.vercel.app/demo)** that connects through Stellar Wallets Kit, signs a message and verifies it in the browser against the vault's on-chain key, sends XLM from the vault with `signTransaction` (to your courier by default, showing both balances before and after), and free-mints a STEQ Genesis NFT into the vault, showing the on-chain artwork. From the command line, `npm run e2e:dapp` runs the same flows on testnet with fresh keys:

| Step (testnet) | Transaction |
| --- | --- |
| `signTransaction`: 2 XLM out of the vault, source and fee replaced by the courier, submitted by the "dApp" | [`08a515c7…4605`](https://stellar.expert/explorer/testnet/tx/08a515c70d177d2efb4e192d3ddb59c84f97045ef0f2f0105ab99df4d5cd4605) |
| `signAuthEntry`: 1 XLM out of the vault with a detached ML-DSA-87 signature, fee paid by the "dApp" | [`2be957af…eb75`](https://stellar.expert/explorer/testnet/tx/2be957af8ea5569a6ff570aeb8892be58d99743e23f3bfe73dce44c43bedeb75) |

The same run checks a SEP-53 signature against `public_key()` (and that a changed message fails) and confirms the two refusals. Record: `deployments/testnet-dapp.json`.

Honest limits: many dApps still assume a `G...` account (they load the account from Horizon or use it as the transaction source). Those will not work with a contract wallet until they support smart accounts; dApps that build Soroban contract calls and accept `C...` addresses do.

</details>

## 📱 On a phone too

STEQ is also made for phone browsers that take extensions from the Chrome Web Store. Tried in Yandex Browser on Android: the wallet opens and connects to the [dApp demo](https://steqwallet.vercel.app/demo). Swaps, payments and the rest work there as on a computer.

### 🤖 Android app (beta)

STEQ is also an Android app, with the same screens, the same vault and the same recovery words as the extension, on mainnet and testnet. Every spend from the vault is signed with ML-DSA-87 on the phone itself.

**Install:** download [steq-wallet-android-3.apk](https://github.com/muammeryldrm42/STEQ-WALLET/releases/download/android-beta-1/steq-wallet-android-3.apk) on the phone and open it. Android asks once if your browser may install apps. It needs Android 8 or later.

**Works:** send, receive, swap, NFTs and the marketplace, the launchpad and STEQ DEX, Aquarius pools, changing the vault key. **Not yet:** connecting to websites (dApps).

<details>
<summary><b>📖 FULL DETAILS</b>: using it next to the extension, how it is built, how it keeps your words safe, what was tested, honest limits</summary>

### 🤝 Next to the extension

- 🔑 **One wallet, two places.** Restore the app with the words of your extension, or the other way round, and both open the same vault.
- 🔁 **After a vault key change** the new words count everywhere. Restore the other one with the new words. Until then it shows the vault but cannot spend from it, and says why.
- 📱 **Made to be held in a hand.** The screens fit the width of a phone, turning it sideways works too, and the phone's back button goes back one step at a time.

### 🧱 How it is built

- The app is a small native shell (Capacitor) around one web view. Every file is inside the APK, and no code is loaded from a website.
- The screens and the wallet service are the extension's own source files, unchanged. So the review screen, the checks before signing and the ML-DSA-87 code are the same ones, and an improvement in the extension reaches the app with the next build.
- There is no STEQ server here either. The app talks to the same Stellar nodes as the extension.
- The code and the steps to build it yourself are in [`android-app`](android-app/README.md).

### 🛡️ How it keeps your words safe

- 🔐 **Sealed on the phone.** The words are saved only encrypted with your password (Argon2id, AES-256-GCM), in the app's private folder. The app is left out of Android's backups.
- 🙈 **No screenshots, no screen recording,** and no picture of the wallet in the list of open apps.
- 🪟 **No other app can draw over the wallet** on Android 12 and later. Before that, a touch through such a window does nothing.
- ⏱️ **The auto-lock also works when the app is not in front.** Android stops the timers of such an app, so STEQ sets one of Android's own alarms. It rings when the lock is due or some minutes later. If the wallet does not answer it, the app ends itself, which takes the words out of the memory.
- 📋 **Copied words do not stay on the clipboard.** They are marked as sensitive and taken off again after 30 seconds, or some minutes later when the app is not in front.
- 🌐 **Internet is the only permission that reaches outside the phone.** The app has no access to your contacts, camera, files or location.

### 🧪 What was tested

- The app's own files were run at phone size on testnet: creating a wallet and a vault, sending, swapping, minting, listing and buying NFTs, launching and trading a token, graduation and STEQ DEX liquidity, Aquarius pools of two kinds, and a vault key change with the new words opening the same vault in a second app.
- Locking, a restart, a phone with no storage left, no internet in the middle and wrong passwords were tried as well: nothing was lost or half saved, and guessing the password is slowed down as in the extension.
- On Android 15, a screenshot of the wallet comes out black, and the alarm ends an app that does not answer.
- It was installed and used on an Android phone and on an emulated Pixel 7, there also with a vault on mainnet.

### 🧭 Honest limits

- It is a beta and has not been audited, like the contracts. Use small amounts.
- It cannot connect to dApps yet.
- It is not in the Play Store, so it does not update by itself. New versions come out under [Releases](https://github.com/muammeryldrm42/STEQ-WALLET/releases). Install them over the old one and your wallet stays.
- It needs Android System WebView 138 or later. If the one on the phone is older, STEQ asks you to update it first.
- There is no iPhone app.

</details>

## 🎨 NFTs

The vault holds SEP-50 style NFTs and sends them with an ML-DSA-87 signature. Anyone can mint a free **STEQ Genesis** NFT: the contract draws the picture itself, takes no payment and has no owner, so no website or server is needed to show it.

<details>
<summary><b>📖 FULL DETAILS</b>: why a free mint, how the artwork works, mainnet and testnet transactions</summary>

The NFTs tab shows what the vault holds in any SEP-50 style collection and sends it with an ML-DSA-87 signature. So it can be tried without an outside project, the repository ships its own NFT contract, [`contracts/demo-nft`](contracts/demo-nft/src/lib.rs), and every wallet's NFTs tab and the [dApp demo page](https://steqwallet.vercel.app/demo) have a **Free test mint** button for **STEQ Genesis** (mainnet `CC3SNEOJ…CDFC`, testnet `CCX74JYC…7QSX`): the STEQ logo as an NFT, labelled ML-DSA-87 in its artwork and metadata, free apart from the network fee, with no limit per vault and no supply cap. The recipient authorizes each mint, so a mint into a vault is itself ML-DSA-87 signed. Earlier Genesis contracts still show in the NFTs tab if you hold their tokens: the unlimited collection from the ML-DSA-65 era (mainnet `CBIF63BH…XQLU`, testnet `CAIH47QJ…JCYM`, its art says ML-DSA-65) and the first contracts (mainnet `CANH5ON2…NHWR`, testnet `CB4VWOKL…TP3`), which allowed 3 per vault. Their text and limits are fixed in the contracts and nobody can change them (there is no admin), so each change is a new deployment.

The collection is fully on chain: `token_uri` draws the artwork (SVG) and builds the metadata inside the contract and returns both as a `data:` URI, so no website or server is involved. The same wasm also has a second style, a lattice generated from the token id, used by the earlier testnet collection STEQ Lattice (`CDMIZSNB…KRHAK`).

### 🤔 Why a free NFT mint?

- 🧾 **To prove NFT support end to end.** Reading a collection, showing the artwork, discovering new tokens from events and sending one out are all exercised by a real collection anyone can mint, on testnet and on mainnet, instead of only by unit tests.
- 🔐 **To show NFTs can live in a quantum-safe vault.** A STEQ Genesis token minted from the wallet sits in the ML-DSA-87 vault, not in an Ed25519 account. The mint is authorized by the vault's ML-DSA-87 signature, and the token can only leave the vault with another one. A quantum computer that breaks Ed25519 keys cannot move it.
- ⛓️ **To show fully on-chain artwork.** The contract draws the image and writes the metadata itself, so the NFT does not depend on our website, IPFS or any server staying online.
- 🙅 **Not for revenue.** The mint is free: `mint(to)` takes no payment, has no price and moves no tokens, and the contract has no admin, no owner and no withdraw function, so there is nothing for anyone to collect. The only cost is the Stellar network fee, paid by the minter's own courier to the network, not to us. Checked on the mainnet mints below: a mint charged **0.048 XLM** in network fees (including the storage rent for the new token) and emitted a single `mint` event, with no token transfer. The one-time costs were paid by the project: about 14.75 XLM to upload the current wasm and create the current collection (earlier: about 14.7 XLM for the first contract and 0.06 XLM for the ML-DSA-65 era unlimited one).
- ♾️ **No limit, nothing to farm.** Mint as many as you like. The tokens have no price and the contract pays nothing out, so minting more only costs the minter network fees.

On mainnet, `npm run smoke:nft` deploys a fresh vault, free-mints one STEQ Genesis NFT into it with an ML-DSA-87 authorization, decodes the on-chain artwork (saved as `deployments/mainnet-nft-sample.svg`) and sends the NFT out of the vault (record: `deployments/mainnet-nft-smoke.json`):

| Step (mainnet) | Transaction |
| --- | --- |
| Current STEQ Genesis: wasm uploaded and collection created (`npm run deploy:demo-nft -- mainnet genesis-open`) | [`fb99ecff…c561`](https://stellar.expert/explorer/public/tx/fb99ecff997ae310e63990b4e4caf2aaff0a2002fac3e749d392779780afc561) · [`2f0b9789…dc6e`](https://stellar.expert/explorer/public/tx/2f0b9789c80d1fd9696ff8ed975e7fdd3d5518e06fc10e3744cefe78345cdc6e) |
| Vault deployed | [`2d7d16ee…06ec`](https://stellar.expert/explorer/public/tx/2d7d16eee388714d3dfec08ba45a55ef80eea6a6f85f9f93f9671dee4ccf06ec) |
| STEQ Genesis #0 minted into the vault, ML-DSA-87 authorized | [`2fcc626a…41a0`](https://stellar.expert/explorer/public/tx/2fcc626ae41caff55f92ac3836861c39ede554ce14134b5690224ddd426641a0) |
| NFT sent out of the vault, signed with ML-DSA-87 | [`e7f05ff6…90dd`](https://stellar.expert/explorer/public/tx/e7f05ff6b753bbe6ccd7e823ae2a9211a3a1d4b3947489cd67a008070eff90dd) |

On testnet:

`npm run e2e:nft` runs the whole flow with fresh keys (record: `deployments/testnet-nft.json`):

| Step (testnet) | Transaction |
| --- | --- |
| Current STEQ Genesis: wasm uploaded and collection created (`npm run deploy:demo-nft -- testnet genesis-open`) | [`a10791df…84ef`](https://stellar.expert/explorer/testnet/tx/a10791df703c563f7e47f2b0490bd4fbc96383238dbca9754a51c114601184ef) · [`26a7db04…bf76`](https://stellar.expert/explorer/testnet/tx/26a7db044453fe98bb3eae85bbc851e7bf8aed23be6951a1c3e7f69b820ebf76) |
| Vault deployed | [`fc47e20f…c6d5`](https://stellar.expert/explorer/testnet/tx/fc47e20fbe6b926a7b3d18ec5ca13a9d8b52f60221e23f6d1326d4769c55c6d5) |
| Three free STEQ Genesis NFTs minted into the vault, each mint authorized with ML-DSA-87 | [`7aef2e01…53ce`](https://stellar.expert/explorer/testnet/tx/7aef2e0131e196031162b44403a4ff91ca5b32c8ff98e30f253c55365fde53ce) · [`b846a700…0e31`](https://stellar.expert/explorer/testnet/tx/b846a700d19e7e8d1104bd52983cfcb471dbd68ff11daff51023b81efd0b0e31) · [`fc05e625…8aa0`](https://stellar.expert/explorer/testnet/tx/fc05e6250d02489f31de6c7d109c358f57ebc295d1a72b536651cc1e356c8aa0) |
| NFT sent out of the vault, signed with ML-DSA-87 | [`dc175bcd…f14e`](https://stellar.expert/explorer/testnet/tx/dc175bcd99bdf8c71ef73152b7968acb39987c646c6d15476d3b26a07a3df14e) |

The same run reads the collection through `get_owner_token_id` and `token_uri`, decodes the on-chain metadata and SVG (a sample is saved as `deployments/testnet-nft-sample.svg`), and finds the collection again from mint events alone.

</details>

## 🛒 NFT marketplace

Buy and list NFTs for XLM or USDC in the full page view. A listed NFT waits in escrow in the contract, the seller receives the full price, and STEQ refuses to sign anything beyond the price you accepted. There is no marketplace fee, no owner and no upgrade.

<details>
<summary><b>📖 FULL DETAILS</b>: how listing and buying work, tests, mainnet and testnet transactions</summary>

The full page view has an **NFT Marketplace** tab (the side panel's NFTs tab links to it): explore collections with floor price, listings, sales and volume, buy what is listed, and list the NFTs in your vault for XLM or USDC. It runs on our own contract, [`contracts/marketplace`](contracts/marketplace/src/lib.rs) (mainnet `CCVEFCI7…NZCM`, testnet `CC4ZPSRA…PCAI`):

- 🔐 **Every action is a vault call signed with ML-DSA-87.** Listing, buying, repricing and cancelling are authorized by the vault's post-quantum signature, so both the buyer's money and the seller's NFT stay behind ML-DSA-87 the whole way.
- 🧾 **Fixed price, escrow, one transaction.** `list` moves the NFT from the vault into the contract and records the price; `buy` pays the seller and hands the NFT to the buyer in the same transaction; `cancel` gives it back. The buyer names the exact price and token they agreed to, so a seller cannot raise the price under a pending purchase (`PriceChanged`), and the review screen shows the decoded calls before the vault signs.
- 🙅 **No fees, no admin.** The seller receives the full price. The contract has no owner, no fee, no upgrade and no withdraw function: nobody but the seller can move a listed NFT, except a buyer who pays the listed price.
- 📚 **No server, no cap, spam-resistant.** Active listings are kept in contract storage, in pages of 100 ids, once for the whole market (`listings`) and once per collection (`listings_of`). There is no limit on the number of listings, so nobody can fill the market and block new ones, and a flood of listings in one collection cannot push another collection's listings out of its own index. The wallet always reads the collections STEQ ships from their own index (up to 1,000 listings each) and shows them by default; **All collections** shows the rest (up to 500 listings at a time). It reads 25 listings per call, since a transaction can only touch about 100 ledger entries. No indexer is needed (Stellar RPCs only keep events for about a week). Sales count and volume per collection are kept by the contract too (`stats`).
- ⚠️ Works with any SEP-50 style NFT contract that has `transfer` and `owner_of`. Anyone can create an NFT contract with any name, so collections STEQ does not ship are marked and the wallet asks you to check the contract before buying.

`cargo test` runs 11 marketplace tests: escrow and payment, the seller's single signature covering the escrow transfer, price and token mismatches, cancel and reprice by the seller only, nothing moving without a signature, bad prices, own listings, paging, 320 junk listings that neither block a new listing nor hide it from its collection's index, and removals across index pages that keep every listing exactly once. `npm run e2e:market` (testnet) and `npm run smoke:market` (mainnet) run the whole flow with two vaults. On mainnet (record: `deployments/mainnet-market.json`):

| Step (mainnet) | Transaction |
| --- | --- |
| Marketplace wasm uploaded and contract created (`npm run deploy:marketplace -- mainnet`) | [`84e6a03a…894b`](https://stellar.expert/explorer/public/tx/84e6a03a06508e57a1ffbe2aa97a3886c3f4ae5a12cd1aba807b2df4ac58894b) · [`3a755186…ff1e`](https://stellar.expert/explorer/public/tx/3a7551862da49d2bb2f2377a75bf0a8430f1288f9b074b2ad8685d646569ff1e) |
| Seller vault and buyer vault deployed | [`eda36206…a4da`](https://stellar.expert/explorer/public/tx/eda36206444821555d4e0675c0538bcc000ba06c79a386fe0e34d895dc1ea4da) · [`bd20aa8f…63f1`](https://stellar.expert/explorer/public/tx/bd20aa8f28e08569017cc9398f2a5da95bff0e70e898bbb62ea35f01507d63f1) |
| Seller free-mints a STEQ Genesis NFT | [`6e44c29f…b5e1`](https://stellar.expert/explorer/public/tx/6e44c29f5cfc211c3f3d3fa76598a2ed0aa220d32d3a675cf680516c3035b5e1) |
| Seller lists it for 0.6 XLM; the NFT moves into escrow in the same ML-DSA-87 signed call | [`82800cec…147f`](https://stellar.expert/explorer/public/tx/82800cec7a1faa8fd0edb9126aa29e8d01e7d17555817bde91eaafd98bb4147f) |
| Seller lowers the price to 0.5 XLM (a purchase at 0.6 is then refused) | [`54a8c5dd…6ed0`](https://stellar.expert/explorer/public/tx/54a8c5dd3f382058ae631724bbb2bc3f2034d1eb5404c49df2152f9c527b6ed0) |
| Buyer buys it: the seller's vault receives exactly 0.5 XLM, the NFT lands in the buyer's vault | [`7c2daa4c…d42f`](https://stellar.expert/explorer/public/tx/7c2daa4c6e9e5e597d9fc96399b00ed8dae7869a2f641b063bb43359b850d42f) |
| Buyer relists it and cancels; the NFT comes back | [`a63b9aec…09b9`](https://stellar.expert/explorer/public/tx/a63b9aecc8f835ba726214f099730a8d4bbfb307425291ac60901e91d4f809b9) · [`0dc78066…db9c`](https://stellar.expert/explorer/public/tx/0dc78066b4d71fc986ec1faddfca57f2ea3d8a942c947859cf9e50623e82db9c) |

On testnet the same run is [`11f3d712…1913`](https://stellar.expert/explorer/testnet/tx/11f3d712b4a397360d243710536b17d962d447c3c5034fb069a67ac087ff1913) (list), [`c79d9ef1…8406`](https://stellar.expert/explorer/testnet/tx/c79d9ef147668a7d2b1fbfc37bf2d09a1d2cd15d51e5af0c9d7a128c5e6a8406) (buy) and [`e8c69643…f8c0`](https://stellar.expert/explorer/testnet/tx/e8c696438d11a13fd3e7c244bd7acf9008a13eef1ae67fd1e5be438acf41f8c0) (cancel), and the extension itself was driven in Chrome: it bought a STEQ Genesis listed by another vault for 2 XLM and listed one of its own for 3 XLM from the Sell tab. A few STEQ Genesis listings are left open on the testnet marketplace so it can be tried.

The first version of this contract (mainnet `CCAUW2WX…4V43`, records in `deployments/marketplace-v1/`) kept a single index capped at 300 active listings, which junk listings could have filled. It was replaced while it held no open listing (only the test run above, listed and cancelled).

</details>

## 🪙 Launchpad and STEQ DEX

- 🚀 **Launch in one transaction:** a fixed supply of 1,000,000,000 with no mint and no admin, logo and links stored on chain. Every token starts at a $3,200 market value.
- 🎓 **Graduation:** at three times its virtual reserve in real money (about $9,600) a token moves to the **STEQ DEX** inside the same trade. The price carries over, the leftover tokens are burned, and that liquidity is locked forever. After that, anyone can add liquidity.
- 💰 **Fees:** the launchpad takes nothing. The 0.3% pool fee stays in the pool, and the dev fee (0 to 1%) is fixed at launch.
- 🧭 No token has graduated on mainnet yet. It was run on testnet, on a contract with the same code.

<details>
<summary><b>📖 FULL DETAILS</b>: launching, trading, graduation, safety, tests, mainnet and testnet transactions</summary>

The full page view has a **Launchpad** tab: anyone can launch a token in one transaction, trade it on a bonding curve, and once it is popular enough it moves into its own pool on the **STEQ DEX**, where anyone can provide liquidity. Both run in one contract, [`contracts/launchpad`](contracts/launchpad/src/lib.rs) (mainnet [`CB3NZHYF…M2TD`](https://stellar.expert/explorer/public/contract/CB3NZHYFSDHB7NBXFVNQLU52SEQB222GSFX4ZY62HJWKCRT4E3N4M2TD), testnet `CBABWCK6…JT2V`), with tokens from [`contracts/launch-token`](contracts/launch-token/src/lib.rs).

```
 launch ──▶ bonding curve (x·y=k, virtual reserve) ──▶ 3x real liquidity ──▶ STEQ DEX pair (real reserves)
 $3,200 start                anyone buys and sells       graduation, same trade     locked base + open liquidity
```

**Launching**
- 🧾 **One transaction:** the vault deploys a SEP-41 token with a fixed supply of 1,000,000,000 (no mint, no admin, no freeze), opens its pool, stores a logo, description and links (website, X, Telegram, one more) on chain and can make the dev's first buy, all in one ML-DSA-87 signed call. Nobody can buy before the dev.
- 💵 **Every token starts at a $3,200 market value**, whatever it trades against: XLM, USDC, EURC or USDT0, chosen at launch. The curve's virtual reserve is priced by the [Reflector](https://reflector.network) oracle at launch; a stale price (over 15 minutes) stops the launch.
- 🔤 **One token per ticker.** Symbols are A-Z and 0-9 only, each can be launched once, and the tickers of real assets (XLM, USDC, EURC, USDT, BTC, ETH and others) are reserved, so no launch can pose as them. The wallet warns while you type.
- 🐳 **The dev's first buy is capped at 5%** of the supply.
- 🖼️ **Logo on chain:** the wallet turns any image into a 96×96 WebP of about 2.5 KB. It is written once and can never be replaced, and the same goes for the description and links, so a token cannot swap its identity after it gains traction.

**Trading and fees**
- 🔁 Anyone can trade, not only STEQ vaults. Every trade pays a **0.3% pool fee that stays in the pool**; the launchpad itself takes nothing.
- 💰 **Dev fee from 0% to 1%**, chosen at launch and fixed forever, paid in the quote asset (never in the token). The dev claims it whenever they like, or **redirects it once, for good**, to another wallet: from then on every dev fee goes there, nobody can change it back (this closes the "redirect, then take it back" trick), and anyone can press claim because the money can only go to that wallet. The wallet refuses a redirect to an account that could not receive the asset.

**Graduation to the STEQ DEX**
- 🎓 When a curve holds **three times its virtual reserve in real money** (about $9,600; the price is then 16 times the start), the token graduates **inside the same buy**. The buy that crosses the line is cut exactly at the line and the rest of the buyer's money is never taken, so the price cannot jump past it.
- 📈 **The price carries over:** the pair gets all the curve's real money and just enough tokens to keep the curve's last price; the tokens left over are burned (about 6.25% of the supply).
- 🔒 **The graduation liquidity is locked forever.** Its liquidity shares belong to nobody, so no one, the dev included, can pull it.
- 🤝 **Open liquidity afterwards:** anyone can add liquidity at the pair's ratio and take out only their own share, with the fees it earned. The 0.3% pool fee goes to the liquidity; the dev fee keeps going to the dev. Anyone can also open more pairs for a graduated token against another allowed asset, with `MIN_LIQUIDITY` shares locked so a pair can never be emptied.
- ⚡ No admin, no bot, no waiting: trades after graduation go to the pair through the same Buy and Sell buttons, with a slippage choice of 0.5%, 1%, 3% or a custom value.

**In the wallet:** Explore (search, sort by newest, near graduation, market value or volume, spam toggle), Launch a token, Your tokens, Dev tokens (the tokens you launched, with their fees to claim) and STEQ DEX pools (every pool, and **Your liquidity** for your positions). Each token page has its chart (market value or price, as a line by default or as candles from 1m to 1D, with price and time axes and a crosshair readout, remembered per browser), a bonded bar, 25/50/75/100% buttons on buy and sell, a Holders tab with the top 100 holders (found from the token's transfer events, balances read from the ledger), trades, holdings, and panels to trade, send, add or remove liquidity, claim or redirect dev fees. Launch tokens appear in the wallet's assets and can be sent like any token. They can also be swapped from the wallet's **Swap** screen: the ones the vault holds are listed (marked Launchpad) and any other comes up by searching its ticker; a launch token trades only against its own quote asset, on its curve or its STEQ DEX pair, with the same checks and review as on the token page.

**Safety:** every launchpad action is a vault call signed with ML-DSA-87, and the wallet only signs when the authorization tree matches exactly what the review screen shows: the call, its arguments and every token transfer. A buy that graduates a token is signed for the exact amount it will spend, and the review says how much stays in the vault. Each pool and pair keeps its own books, and the contract checks that none can ever pay out more than it holds.

`cargo test` runs 28 launchpad tests (and 4 for the token): curve math, slippage, fees and dev claims, symbol rules, logo and info rules, the 5% first-buy cap, a stale oracle, every quote asset starting at $3,200, graduation at the line with the price kept and the surplus burned, the locked base, liquidity in and out, extra pairs, fee redirection, signatures, and a 300-step random run of trades and liquidity through graduation that checks after every step that the contract holds exactly what its books say. `npm run e2e:launchpad` runs it all on testnet and `npm run smoke:launchpad` on mainnet.

Mainnet (record: `deployments/mainnet-launchpad.json`, `deployments/mainnet-launchpad-e2e.json`):

| Step (mainnet) | Transaction |
| --- | --- |
| Launchpad code uploaded and contract created, with Reflector and XLM, USDC, EURC, USDT0 | [`7bb21ff2…a39a`](https://stellar.expert/explorer/public/tx/7bb21ff2b2e222b69a0fea590d1b9c2641ffbae9878a77a694a27f3661b1a39a) · [`f78130c4…876d`](https://stellar.expert/explorer/public/tx/f78130c4c79b41b0b766acd0989efcfd1f0f66dc6c8557dc8719ec12a4d8876d) |
| Token launched from a vault with a logo, description, links, a 1% dev fee and a first buy | [`0a2d80e5…6998`](https://stellar.expert/explorer/public/tx/0a2d80e5a5982127edc04a3474514c2f4bde76f41569c25397e8f17e08596998) |
| Another vault buys; the dev claims exactly the fees booked | [`3f7fcfad…2048`](https://stellar.expert/explorer/public/tx/3f7fcfadf9a37fe27f6a2da63db74d3d6ad94d099bade773fb6d1e7a4ba42048) · [`2095f58c…4932`](https://stellar.expert/explorer/public/tx/2095f58c2e726e9e41fbf2d06f8ebbf079ad3ac423ffefa409dd25dbce644932) |
| Everyone sells everything back; the launchpad's XLM equals the sum of its books | [`57e3de78…aced`](https://stellar.expert/explorer/public/tx/57e3de788cf76bc95cec252f6af6994fa97ef25a27dd4942d396645e703daced) · [`e98f0449…bb56`](https://stellar.expert/explorer/public/tx/e98f0449545c46ce1026209b0b407b1f835c835afa7344d8538a29f96886bb56) |
| Dev fees redirected for good; the new wallet claims with no signature at all | [`31d8456c…f8b1`](https://stellar.expert/explorer/public/tx/31d8456c3184e3739df8b502125a87258aad8da80b745d71322ea1ed5fcef8b1) · [`8855b0be…c481`](https://stellar.expert/explorer/public/tx/8855b0bea55213fd1c1319b2c0a844bcc042c43e1dc96ec3be3f25a31e88c481) |
| USDC and EURC pools launched; both start at exactly $3,200.00 at Reflector prices | [`a0de2300…ebf2`](https://stellar.expert/explorer/public/tx/a0de2300eae06f607288483653e826e5da024bd3d0a1a18e95929dab554febf2) · [`51e040d4…7e83`](https://stellar.expert/explorer/public/tx/51e040d494b445e777ce6131a2af2055382b24ded5713b3e62c1bac6bee67e83) |

Graduation needs about $9,600 of real money in one pool, so it was not run on mainnet. It ran on testnet (record: `deployments/testnet-launchpad-e2e.json`), on a contract running the **same code**: both contracts' wasm hash is `280027b8…df88`, the same as `wasm/steq_launchpad.wasm`.

| Step (testnet) | Transaction |
| --- | --- |
| USDC-quoted token launched with a 1% dev fee | [`aa9fef7c…84e6`](https://stellar.expert/explorer/testnet/tx/aa9fef7c0ac6aa8ce77d7c5b70ae660b410b52a33f5fbe378ebfb3d0510d84e6) |
| A 12,000 USDC buy graduates it: only 9,691 USDC is taken (enough to reach the line, plus the 0.3% pool fee and the 1% dev fee; 9,594 USDC goes into the pair), the pool moves into its STEQ DEX pair at the same price, 62.6M tokens are burned, every graduation share is locked | [`99116463…bfe3`](https://stellar.expert/explorer/testnet/tx/9911646308741386ec221229bd97b465c20d1472dda5a0cf6a8f40dcd60abfe3) |
| Another vault adds liquidity, sells on the pair, buys through `swap` | [`578da48b…a7bf`](https://stellar.expert/explorer/testnet/tx/578da48bf3cba704783a0adcf0b6b46911126c477d39d3ef1971f6f90388a7bf) · [`46d7e2b8…92ce`](https://stellar.expert/explorer/testnet/tx/46d7e2b8780d102c09dd1143a52a2b1f77edb43d1301dac2a7deb3ba6ec292ce) · [`1e6d0eca…e38c`](https://stellar.expert/explorer/testnet/tx/1e6d0eca65b7789eebd56825b80682a4aaf5c6c57643367fb543f02d686de38c) |
| It takes out all of its shares (and only those); the locked base stays | [`308219bc…1480`](https://stellar.expert/explorer/testnet/tx/308219bc48e8f97a219627192bdafab5587356b47c227e418a5c48f690331480) |
| The dev redirects its fees; the new wallet claims curve and pair fees with no signature | [`5a822c2c…fbd7`](https://stellar.expert/explorer/testnet/tx/5a822c2c26555f94051d9c7eaca488057e81a2efdd04f34031de56d8015ffbd7) · [`446e84d0…df38`](https://stellar.expert/explorer/testnet/tx/446e84d0256c2ddf3cdb47721ce0f55650833991f8c98c80c4974119d02edf38) |

The extension was driven through all of it in Chrome on testnet: launching with a logo, the graduating buy, adding and removing liquidity, trading on the pair, redirecting and claiming fees.

Honest notes: logos and token info stay live for about 31 days at a time; anyone can extend them (`bump_logo`), and an expired one is archived, not deleted, and comes back the same. Trade history for the charts comes from contract events, which public RPCs keep for about a week, so older tokens show a partial chart. The three test tokens from the mainnet run (named Smoke Test) stay listed on mainnet.

</details>

## 🌊 DeFi: liquidity in Aquarius pools

The **DeFi** tab puts two tokens from the vault into an [Aquarius](https://aqua.network) pool and takes them out whenever you want, with no STEQ contract in between. It covers stable, volatile and concentrated pools with price ranges, draws price, volume and liquidity charts from the ledger, and claims trading fees and AQUA rewards into the vault. STEQ refuses to sign anything other than what you reviewed.

<details>
<summary><b>📖 FULL DETAILS</b>: the exact calls, price ranges, charts and how they were checked, testnet and mainnet transactions</summary>

The full page view's **DeFi** tab puts two tokens from the vault into a liquidity pool of [Aquarius](https://aqua.network) and takes them out again. Every trade in a pool pays a fee, and part of it goes to whoever is in the pool. STEQ puts no contract of its own in between: the vault calls the Aquarius router itself (mainnet `CBQDHNBF…C6QUK`, testnet `CBCFTQSP…5A6GD`), signed with ML-DSA-87:

```
 Vault signs (ML-DSA-87) ─▶ Aquarius router: deposit(user = vault, tokens, pool id, amounts, min_shares)
                               └─▶ pool: deposit(vault, amounts, min_shares)
                                   ├─▶ XLM token: transfer(vault → pool, amount)
                                   └─▶ USDC token: transfer(vault → pool, amount)
 What does not fit the pool's ratio ─▶ back into the vault, in the same transaction
```

In a **concentrated** pool a deposit works only between two prices that you choose. There the vault calls the pool itself:

```
 Vault signs (ML-DSA-87) ─▶ pool: deposit_position(vault, lowest tick, highest tick, amounts, min_liquidity)
                               ├─▶ XLM token: transfer(vault → pool, amount)
                               └─▶ USDC token: transfer(vault → pool, amount)
```

- 🗂️ **All, Stable, Volatile, Concentrated.** Buttons above the list show the pools of one kind, or all of them, ten on a page with the largest first.
- 📋 **What is in every pool, and what it earns.** The list shows what each pool holds, its fee, what was traded in the last 24 hours, and what fees and AQUA rewards come to in a year at that pace. A reward that somebody adds to a pool is shown with the day it ends. All of it is read from the ledger and from the pools' own events (`core/aquarius.mjs`), with no API and no server.
- 📈 **Charts for every pool, without a server.** Price (line or candles), volume and liquidity over the last 7 days, drawn from the pool's own events: Aquarius' pools report every trade and what they hold after it, and public nodes keep those events for 7 days. That is also why the charts stop there. Concentrated pools get a fourth one, how their liquidity is spread over the prices, read from the ticks in the pool's storage (`core/pool-history.mjs`). Checked on mainnet on 22 December 2026: in all 22 concentrated pools for listed tokens, the liquidity this adds up to at the current price was exactly the one the pool reports. Against the figures Aquarius itself publishes, all 1,128 price steps of the 16 concentrated pools on the list were the same, and what was traded in a week differed by 0.2% in the median. In three pools with VELO it differed by 14 to 16%: its price fell by more than 90% within half an hour on 17 December and came back, and what a trade was worth at such a moment can be counted in more than one way. The hourly XLM price was within 0.05% (median) of the one on Stellar's own exchange.
- ✍️ **The vault signs exactly what was reviewed.** STEQ knows which calls a deposit, a withdrawal or a claim has to make (router, pool, price range, both amounts, the minimum) and refuses to sign if simulation returns anything else. The pool enforces the minimum on chain: if it moved by more than your slippage (0.5% by default), the call fails and no tokens move.
- 🏦 **Pool shares and price ranges belong to the vault.** Taking the tokens out needs another ML-DSA-87 signature, and changing the vault key changes nothing about them, because the vault keeps its address. The home screen shows what is in pools, apart from the balance.
- 🎯 **Price ranges.** In a concentrated pool you choose ±10%, ±25% or ±50% around the price (±1%, ±2% or ±5% for two tokens worth about the same), the full range, or type two prices. The narrower the range, the larger the part of the fees while the price is inside; once it leaves, the range earns nothing and all of it has turned into one of the two tokens. The page shows what a range would earn at the last day's pace, marks the ones the price has left, and says before you sign when a range starts outside the price. A vault can have several ranges in one pool and take any of them out alone.
- 💧 **Trading fees** make a share grow by themselves in stable and volatile pools. In concentrated ones they wait apart, and the page claims them per range; taking a range out pays them too.
- 🎁 **AQUA rewards** add up while the liquidity is in a pool and are claimed into the vault, even after everything else was taken out.
- 🚫 **Left out on purpose:** pools of more than two tokens, empty pools, and "stable" pools of two tokens that are not worth the same. Anyone can open one of those (mainnet has one for BTC and XLM), and traders drain whoever adds to it.

`npm run e2e:aquarius` runs all of it on testnet, against Aquarius' own contracts there, from a fresh vault ([`CCM4LNCN…ZA4R`](https://stellar.expert/explorer/testnet/contract/CCM4LNCN6R3AAWRPDXBPAQ556X3L6HLCV6AHAQXV3XO7VBL73PUJZA4R)). After every step it compares the pool's answer with the vault's balances (record: `deployments/testnet-aquarius.json`):

| Step (testnet) | Transaction |
| --- | --- |
| USDC and 100 XLM added to an ordinary pool; the vault paid exactly what the pool reports | [`5a298cce…489a`](https://stellar.expert/explorer/testnet/tx/5a298ccebf7b2de74a4e5424e09cc2fd05f4ca1f7f6be99b6a415f3072a4489a) |
| Again with three times the USDC the ratio needs: the rest comes back in the same transaction | [`9d892171…630d`](https://stellar.expert/explorer/testnet/tx/9d8921714596df5a6d5736fcef23cfe1efdfeef02a51998f2c171621d7a3630d) |
| A deposit with an impossible minimum | refused by the pool (`Error(Contract, #2006)`), nothing sent |
| Half taken out, then the rest | [`34e64488…fb22`](https://stellar.expert/explorer/testnet/tx/34e6448824c15bbdf4339657e64b7173c97914b8dd3bb681b391efd250ebfb22) · [`7f88a9ce…1d3a`](https://stellar.expert/explorer/testnet/tx/7f88a9ce4d4b9cf7160a18a0a9db75993c530b451437b07e9ee08c120c7a1d3a) |
| A stable pool: added and taken out | [`09d6f59c…bd0a`](https://stellar.expert/explorer/testnet/tx/09d6f59c4213e1821b9db592eb05b17a529bbd30567cee273bb7fb7a9419bd0a) · [`a5a79729…ce84`](https://stellar.expert/explorer/testnet/tx/a5a79729accd8bfa5a55845054b16fce1de34c1a1a4a68f0adcf0ef8d7b4ce84) |
| A pool that pays AQUA: added, AQUA claimed, everything taken out, the last AQUA claimed after leaving | [`e6811c7d…0e47`](https://stellar.expert/explorer/testnet/tx/e6811c7d71f54acac181549653591e992e942750ed2c64db980524a8bdd50e47) · [`04aec9c5…cc76`](https://stellar.expert/explorer/testnet/tx/04aec9c5254da56c9987dbc05359548f739f94c353cf52f69eb0291c7937cc76) · [`f44a3179…dad1`](https://stellar.expert/explorer/testnet/tx/f44a3179fb43556b48b35b865958ad714c00eb4b364f14071f9e6e8d59d8dad1) · [`94cde4fb…b0fb`](https://stellar.expert/explorer/testnet/tx/94cde4fbb6257ccbb932c63eb8a8dfd17c6d4289e67ff5847534eef5d2adb0fb) |
| A concentrated pool: USDC and 100 XLM added between two prices, a trade in that pool, and the trading fees it paid claimed | [`9fcf5a12…21eb`](https://stellar.expert/explorer/testnet/tx/9fcf5a12d70bd8329abff362ac24df39e7ae007e1d2e57eecb628533768221eb) · [`f638b64b…7e65`](https://stellar.expert/explorer/testnet/tx/f638b64bcbe6d5ce04734b4c0167adb3fce306d6ebfdc046dd149a85ffd57e65) · [`38e0914b…7766`](https://stellar.expert/explorer/testnet/tx/38e0914b1f4a1950479be9d3a2d5579d881584e4cdb9b8e188a0474a4ad37766) |
| Half of that range taken out, then the rest with its fees | [`ac2e3639…80a1`](https://stellar.expert/explorer/testnet/tx/ac2e363987172332d6e06ea8a709e13409b5a337f7a84566db72ed033d1480a1) · [`fa645d48…edcd`](https://stellar.expert/explorer/testnet/tx/fa645d483df49894c3c30febe659cde4f01d6caf3a32912b9dc493240ae2edcd) |
| A range outside the price, which takes XLM only: added and taken out | [`a56f6bdd…ba01`](https://stellar.expert/explorer/testnet/tx/a56f6bddf3ea7f30108246ed2bcc7af905f33a518ba26d29adb5a1a2f56cba01) · [`a767f622…6b41`](https://stellar.expert/explorer/testnet/tx/a767f62213a6c4bafceeb572036f74f88882221e418b27ce8b1a5e8a15e46b41) |

The extension was driven through adding, taking out a part or everything, and claiming in Chrome on testnet: in an ordinary pool, a stable one, one that pays AQUA, and a concentrated one with three ranges at the same time. The testnet pools for the tokens STEQ lists have no AQUA and none of them is stable, so those two were driven with a test build that also listed Aquarius' own test tokens.

On mainnet the same was done through the extension with a few cents, in the XLM/USDC pool [`CA6PUJLB…CJBE`](https://stellar.expert/explorer/public/contract/CA6PUJLBYKZKUEKLZJMKBZLEKP2OTHANDEOWSFF44FTSYLKQPIICCJBE), from the vault [`CCGNA5I3…36KO`](https://stellar.expert/explorer/public/contract/CCGNA5I36KPDEP73SM75HWRMU2UQHKJUZEAA2H7K74D67SLXZX3C36KO). Every call is signed with ML-DSA-87 (record: `deployments/mainnet-aquarius.json`):

| Step (mainnet) | Network fee | Transaction |
| --- | --- | --- |
| 0.106447 XLM + 0.0118234 USDC added. The vault had signed for at most 0.1065 XLM, the rest came back | 0.2092 XLM | [`e667ee03…3289`](https://stellar.expert/explorer/public/tx/e667ee03a716640013cdbaebbb7fb77f20d4fe8b4661f6a40d160cd7456b3289) |
| The AQUA earned in 17 minutes claimed into the vault: 0.0000057 AQUA | 0.0422 XLM | [`25586353…291c`](https://stellar.expert/explorer/public/tx/25586353895623ecd21a536ee8eb7b015848a79dde6440becfeb03e3bff9291c) |
| Everything taken out: 0.1067167 XLM + 0.0117935 USDC | 0.0056 XLM | [`c92e11be…bc61`](https://stellar.expert/explorer/public/tx/c92e11be1e38b613409cd45e4c45cecd4215facb4ecaf87eb818cb865e01bc61) |
| The AQUA earned since then claimed after leaving the pool: 0.0000024 AQUA | 0.0046 XLM | [`c9e4a19e…48c1`](https://stellar.expert/explorer/public/tx/c9e4a19e19f154b1a9ef5c0bfd4341ee103124b8e7c0c92bc25949024eee48c1) |

And in the concentrated XLM/USDC pool [`CBBMQBNH…BUCV`](https://stellar.expert/explorer/public/contract/CBBMQBNHB2FYVZYV7VNHOJHUMTFJLR4PUMRVQYNW6RHIKZO2NQMIBUCV), from the same vault (same record):

| Step (mainnet) | Network fee | Transaction |
| --- | --- | --- |
| 0.2132697 XLM + 0.0257827 USDC added for the prices 0.09927 to 0.1217 USDC per XLM | 0.3028 XLM | [`0395eae6…c4bc`](https://stellar.expert/explorer/public/tx/0395eae61b8dee1c91f82df9cec3f276f0a255e2df39f628f7519a4ae8c7c4bc) |
| The AQUA earned in 15 minutes claimed into the vault: 0.0011677 AQUA | 0.0038 XLM | [`b88ad1aa…d00a`](https://stellar.expert/explorer/public/tx/b88ad1aa12337a0361aaf68c75f6bb8af42445ce746835258ada7c6d03b8d00a) |
| The trading fees of 20 minutes claimed: 0.0000004 XLM + 0.0000001 USDC | 0.0072 XLM | [`53c86e46…99a1`](https://stellar.expert/explorer/public/tx/53c86e46b870220d84301ae3ad2f040d369ade44f84bd1dac28a6bd9834299a1) |
| Half taken out: 0.1054636 XLM + 0.0130207 USDC | 0.0092 XLM | [`4a57ffbb…edea`](https://stellar.expert/explorer/public/tx/4a57ffbbde748ffe36e736edbb7bf74b351e45ab92b1c9a74dc5f3df241fedea) |
| The rest taken out: 0.1060104 XLM + 0.0129603 USDC | 0.0093 XLM | [`ee7b9b72…a684`](https://stellar.expert/explorer/public/tx/ee7b9b724b43cfd1158dd859d4a6d34401810d252ddc003eddb00e7fc0fda684) |
| The AQUA earned since then claimed after leaving the pool: 0.000505 AQUA | 0.0034 XLM | [`3848eac3…075c`](https://stellar.expert/explorer/public/tx/3848eac39ae856494eb848b30743d0d9a30f278e79749495fde92043ec36075c) |

Honest notes: Aquarius is a separate protocol. Its contracts hold what is in a pool, and STEQ has no control over them. When the prices of the two tokens drift apart you get back more of the cheaper one and less of the other, which can be worth less than having kept both. The earnings are small: on 22 December 2026 the volatile XLM/USDC pool with $1.6M in it came to about 1.2% a year, and the concentrated one with $3.2M to about 3.4% on average, fees and AQUA together. What a single price range earns depends on how narrow it is and how long the price stays inside, and nothing moves a range for you: when the price has left, you take it out and add it again. The first deposit into a pool or a price range costs more in network fees than anything after it (0.21 and 0.30 XLM above), because the ledger sets up the vault's place in it, and so does the first AQUA a vault ever receives. A range at prices nobody has used in that pool costs the most: in the smallest pool on the list the wallet's preview asked for up to 2.5 XLM. With amounts as small as the ones above, the fees are far more than they can earn.

</details>

## 🧪 Live on testnet

Everything also runs on testnet, where friendbot pays. Testnet can be crowded: if a transaction stays pending there, nothing has moved, so send it again or try the same thing on [mainnet](#-live-on-mainnet).

<details>
<summary><b>📖 FULL DETAILS</b>: what to do when testnet is busy, contracts, transactions</summary>

> **⚠️ Testnet can be busy.** It is shared by everyone, and now and then it is crowded: fees jump, nodes answer slowly, and a transaction can stay pending or never be taken. When that happens nothing has moved and no fee was paid, so send it again, or try the same thing on [mainnet](#-live-on-mainnet), where every feature works the same way. On 22 December 2026 testnet held more contract data than its target of 7 GB and answered with steep rent, more than 150 times the normal price: a new vault took 1,062 test XLM ([`ed84e4d3…bc94`](https://stellar.expert/explorer/testnet/tx/ed84e4d335cb6b2b767733ac470c4550dbd928bea6e7d686f1e61db359a1bc94)) instead of about half an XLM. On 23 December the price was back to normal. STEQ handles both: on testnet it gets whatever test XLM is missing from friendbot, pays what the network asks (a fee above 429 XLM does not fit into a transaction's fee field, so it goes into a fee bump) and says on screen why the numbers are so high. The scripts below do the same (`core/testnet.mjs`). Our testnet contracts and everything in them were extended to 180 days, the longest the network allows (record: `deployments/testnet-lifetimes.json`); a reset of testnet by Stellar would still clear them. **Mainnet was not affected.**

| What | Value |
| --- | --- |
| Factory | [`CBUSH3J3KWDZ3ZT54C2X3OC2T5BPK7VLN7SKGQOTLE3W2I76VJW6Z4CP`](https://stellar.expert/explorer/testnet/contract/CBUSH3J3KWDZ3ZT54C2X3OC2T5BPK7VLN7SKGQOTLE3W2I76VJW6Z4CP) |
| Vault wasm hash | `7a025b2a2f548bd295f11eebbfa146abe23affd530c7957f50cc74798b97a58a` |
| Factory wasm hash | `6b96648a0a02a482133ac69ce817477696026bb057fbf2123493ff86ce0a5eb1` |
| Code uploaded, factory created | [`c7a8a12a…3f61`](https://stellar.expert/explorer/testnet/tx/c7a8a12a4e2c5fa9d1ce20a60d2d801d01c004d14be1bf4e1e58f0e39c843f61) · [`4d52649f…1e7a`](https://stellar.expert/explorer/testnet/tx/4d52649fd3cd369bf8bd3613aaeff4abad1d582414e5a92167b3cefd15581e7a) · [`2eeb0941…5bcb`](https://stellar.expert/explorer/testnet/tx/2eeb0941dd95b0fc2acd6e760e517caf3fa74d8a0248c2d7c148fe9147af5bcb) |
| Example vault (e2e script) | [`CA5VEAZ4IH7NQIUKNPQ6CK7WFVHWFXBMS4BQE6ETVYXDARJ5SNVHX2LD`](https://stellar.expert/explorer/testnet/contract/CA5VEAZ4IH7NQIUKNPQ6CK7WFVHWFXBMS4BQE6ETVYXDARJ5SNVHX2LD) |
| Vault deployed | [`2b06d1ad…a8e8`](https://stellar.expert/explorer/testnet/tx/2b06d1ad5b5053eae2238a9232d04bc1aa6668214b3fe1db7318ea5e98e8a8e8) |
| 10 XLM sent out of the vault with an ML-DSA-87 signature | [`5ef7aeb9…9507`](https://stellar.expert/explorer/testnet/tx/5ef7aeb955819f8211d9de76f3bdefc39e17df08890af5b20c7a165de7cc9507) |
| 5 XLM swapped to USDC on Soroswap from the vault, ML-DSA-87 signed (e2e script) | [`d12d172d…43c7`](https://stellar.expert/explorer/testnet/tx/d12d172d8657663a4d2e7855a2e761c50efb26c3a86d8c0bfccaf8b53a3a43c7) |
| 3 USDC swapped to XLM on Aquarius, which paid more than Soroswap, from the Swap screen (extension 0.5.38) | [`59c1bb8a…c0d7`](https://stellar.expert/explorer/testnet/tx/59c1bb8af6867947fb628e7f80e67d2ce2dfc4805603e095ec22e4df35f2c0d7) |

The same run replayed the signed authorization (refused: `Error(Auth, ExistingValue)`) and tried a transfer signed by a different ML-DSA key (refused: `Error(Auth, InvalidAction)`). Full record: `deployments/testnet-e2e.json`. The extension itself was checked against this factory in Chrome: onboarding, vault creation, a deposit, Send, and a 100 XLM Soroswap swap from the Swap screen (the screenshots on the website come from that run).

</details>

## 🚀 Live on mainnet

🔐 **STEQ's first ML-DSA transaction on mainnet:** on 14 December 2026, 18:34 UTC, 1 XLM left a STEQ vault, approved by a post-quantum signature that the vault contract checked on chain: [`354b001f…b5f8`](https://stellar.expert/explorer/public/tx/354b001f5fba4b9af7e331a4e518c02a105c3c769b791257a05034b5d961b5f8). It was ML-DSA-65 then. STEQ has used ML-DSA-87 since 18 December.

| What | Contract |
| --- | --- |
| Vault factory | [`CC6L5TTRBTRTW3MZ4UDE7HSGZSIER7GWZJMGMWKXUWKFGTOZOYQFIUSA`](https://stellar.expert/explorer/public/contract/CC6L5TTRBTRTW3MZ4UDE7HSGZSIER7GWZJMGMWKXUWKFGTOZOYQFIUSA) |
| NFT marketplace | [`CCVEFCI7LWS34NAFIIQG3GNLXUX5QKQZPPW2MMHALEPUV6EVGSMMNZCM`](https://stellar.expert/explorer/public/contract/CCVEFCI7LWS34NAFIIQG3GNLXUX5QKQZPPW2MMHALEPUV6EVGSMMNZCM) |
| Launchpad and STEQ DEX | [`CB3NZHYFSDHB7NBXFVNQLU52SEQB222GSFX4ZY62HJWKCRT4E3N4M2TD`](https://stellar.expert/explorer/public/contract/CB3NZHYFSDHB7NBXFVNQLU52SEQB222GSFX4ZY62HJWKCRT4E3N4M2TD) |
| STEQ Genesis NFT | [`CC3SNEOJKUYWNSZEYCPJ2UP4W76ETV3DYTO7RQSCJURKL4X36FH4CDFC`](https://stellar.expert/explorer/public/contract/CC3SNEOJKUYWNSZEYCPJ2UP4W76ETV3DYTO7RQSCJURKL4X36FH4CDFC) |
| Vault directory | [`CBCRH5YMHPQVH3J4VYZY7BVNDQWHWRMB6XBPH27X45U6XYU57NRU6LPD`](https://stellar.expert/explorer/public/contract/CBCRH5YMHPQVH3J4VYZY7BVNDQWHWRMB6XBPH27X45U6XYU57NRU6LPD) |

A few of the real transactions. All but the last one are signed by a vault with ML-DSA-87:

| What | Transaction |
| --- | --- |
| XLM sent out of a vault | [`562c5668…a41d`](https://stellar.expert/explorer/public/tx/562c56687ec0fa8a3406b91ee4909dfc60543fc122d258e0a10017f95659a41d) |
| The same authorization sent a second time | refused: `Error(Auth, ExistingValue)` |
| A swap, paid out into the vault | [`9131d4e7…9aa4`](https://stellar.expert/explorer/public/tx/9131d4e74d0e0ac86528d69669e1bd5281aa10323dd8314cdf8863bc51369aa4) |
| A vault key changed, same address and balance | [`a0ea3087…30a3`](https://stellar.expert/explorer/public/tx/a0ea30879acda33fe3e3fd7837062b0b6fae5ce9a993ae844709be96c29230a3) |
| An NFT bought on the marketplace | [`7c2daa4c…d42f`](https://stellar.expert/explorer/public/tx/7c2daa4c6e9e5e597d9fc96399b00ed8dae7869a2f641b063bb43359b850d42f) |
| A token launched | [`0a2d80e5…6998`](https://stellar.expert/explorer/public/tx/0a2d80e5a5982127edc04a3474514c2f4bde76f41569c25397e8f17e08596998) |
| Liquidity added to an Aquarius pool | [`e667ee03…3289`](https://stellar.expert/explorer/public/tx/e667ee03a716640013cdbaebbb7fb77f20d4fe8b4661f6a40d160cd7456b3289) |
| A payment to an exchange, first step: the vault pays its courier | [`95cde885…9545`](https://stellar.expert/explorer/public/tx/95cde88599fece0f1214e352dddfda8133dd3fa81ca1933c7400be2c6d819545) |
| Second step: the courier pays the exchange with the memo (Ed25519). The exchange credited it | [`58003c02…706f`](https://stellar.expert/explorer/public/tx/58003c024b7e666adb47cecc776beed4ef7066e2e8974a3190c80d3b1f54706f) |

<details>
<summary><b>📖 FULL DETAILS</b>: every mainnet run with its transactions: swaps on four protocols, the exchange deposit, slow and interrupted payments, a whole round in Chrome</summary>

| What | Value |
| --- | --- |
| Factory | [`CC6L5TTRBTRTW3MZ4UDE7HSGZSIER7GWZJMGMWKXUWKFGTOZOYQFIUSA`](https://stellar.expert/explorer/public/contract/CC6L5TTRBTRTW3MZ4UDE7HSGZSIER7GWZJMGMWKXUWKFGTOZOYQFIUSA) |
| Vault wasm hash | `7a025b2a2f548bd295f11eebbfa146abe23affd530c7957f50cc74798b97a58a` (same as testnet and as `wasm/`) |
| Factory wasm hash | `6b96648a0a02a482133ac69ce817477696026bb057fbf2123493ff86ce0a5eb1` |
| Vault code uploaded | [`0101dd80…31ea`](https://stellar.expert/explorer/public/tx/0101dd80b31b857c22f7ef3bdd6ad4c0140bdf62f579c18f3fa58fc9e38631ea) |
| Factory code uploaded | [`259da89a…ded2`](https://stellar.expert/explorer/public/tx/259da89a96c82e767e96cfe56a6efd95a0172dfb9625967fa78375f439eeded2) |
| Factory created | [`8ea8ca60…d35d`](https://stellar.expert/explorer/public/tx/8ea8ca60fba682b8e87ea5386bca72b2833528558beaebb9a8dacea8277cd35d) |

Smoke test with small amounts (`npm run smoke:mainnet`, record in `deployments/mainnet-smoke.json`), vault [`CD2WIRRK…K3OJ`](https://stellar.expert/explorer/public/contract/CD2WIRRK5CA2LWYAIRJK2K3OXSO6A24YXLRINFIHPL4FGJEQWKOSK3OJ):

| Step | Transaction |
| --- | --- |
| Vault deployed through the factory | [`35ceecbe…3c81`](https://stellar.expert/explorer/public/tx/35ceecbe4d2e7e0926d2c7f242c5dc654d38a63bd27d9199add11d53d7793c81) |
| 3 XLM deposited into the vault | [`626d3188…b8d1`](https://stellar.expert/explorer/public/tx/626d3188e285256a9ab7f4cb8d1f9b51fa8792230c78cb16b8cb24c5c609b8d1) |
| 1 XLM sent out with an ML-DSA-87 signature | [`562c5668…a41d`](https://stellar.expert/explorer/public/tx/562c56687ec0fa8a3406b91ee4909dfc60543fc122d258e0a10017f95659a41d) |
| Replay of that authorization | refused: `Error(Auth, ExistingValue)` |
| 0.5 XLM swapped to USDC on Soroswap, ML-DSA-87 signed | [`9131d4e7…9aa4`](https://stellar.expert/explorer/public/tx/9131d4e74d0e0ac86528d69669e1bd5281aa10323dd8314cdf8863bc51369aa4) |
| USDC swapped back to XLM | [`3373a840…f6a0`](https://stellar.expert/explorer/public/tx/3373a84002a125f189c1c4a32a639fd19e70a3fea951952d58b764423a25f6a0) |
| Vault emptied with an ML-DSA-87 signature | [`7358c74a…0c55`](https://stellar.expert/explorer/public/tx/7358c74acb96505279a86733529ecc08564788b6012442faaa22ee4b483e0c55) |

Aquarius swaps from a vault (`npm run smoke:aquarius`, record in `deployments/mainnet-aquarius-smoke.json`), vault [`CBDQXK46…OO2U`](https://stellar.expert/explorer/public/contract/CBDQXK46QFGFZ55FG6FXNQREGPTQOAV4V6JTKAUMTV2QCK7RRK54OO2U). Every swap filled exactly at its quote:

| Step | Transaction |
|---|---|
| Vault deployed for the Aquarius test | [`8bac95fc…9cdf`](https://stellar.expert/explorer/public/tx/8bac95fca013b43b6d4842fc521095925e451d07983d32b0f992358d05f59cdf) |
| 1 XLM swapped to USDT0 on Aquarius (`XLM → USDC → USDT0`, `swap_chained`), ML-DSA-87 signed | [`b976daba…e714`](https://stellar.expert/explorer/public/tx/b976dabac83c76956854648424b12927ac523b4963c44a110ff9b6302c1ae714) |
| USDT0 swapped back to XLM on Aquarius (0.998 XLM back) | [`47bceaed…f58a`](https://stellar.expert/explorer/public/tx/47bceaed5cd30f495c099b47a1cd7b7eb32a310a340d78e5986541386b3df58a) |
| 0.5 XLM swapped to AQUA on Aquarius (direct pool) | [`76d5954b…5a28`](https://stellar.expert/explorer/public/tx/76d5954b63597aa500df5af9b28edfdd6598335bd3f24423c667f8bed5cb5a28) |
| AQUA swapped back to XLM on Aquarius | [`df9a6222…9373`](https://stellar.expert/explorer/public/tx/df9a622203860bb068f37316358ca8a7cae6298d6fdc10db6bf72de712929373) |
| Aquarius test vault emptied back to its courier | [`105e4cf2…4c60`](https://stellar.expert/explorer/public/tx/105e4cf253a22a554e35d77c7b4f315801ffc44b51b742a588845dbda56f4c60) |

SushiSwap v3 swaps from a vault (`npm run smoke:sushi`, record in `deployments/mainnet-sushi-smoke.json`), vault [`CDJZUXPU…4HTV`](https://stellar.expert/explorer/public/contract/CDJZUXPUENY3SUM6T6RO7UXGULHQXTT7ZUBIWISQZZYITC5BAQ654HTV). Every swap filled exactly at its quote, including a two-hop route:

| Step | Transaction |
|---|---|
| Vault deployed for the SushiSwap test | [`8000243d…c464`](https://stellar.expert/explorer/public/tx/8000243d4458bab75bee06dc6052604844a9da2a4551b830595d6ede3589c464) |
| 1 XLM swapped to USDC on SushiSwap v3 (0.3% pool), ML-DSA-87 signed | [`577b9553…3ee2`](https://stellar.expert/explorer/public/tx/577b95539b94c4eed082882bfee82d2492cf5c9ee9c073049fb342a973e13ee2) |
| USDC swapped back to XLM on SushiSwap v3 | [`303e5b93…e353`](https://stellar.expert/explorer/public/tx/303e5b93c2fb472e32ad7cfc70e3e2c5a0a15e811c27a9153335a473cd2ae353) |
| 0.5 XLM swapped to BLNT on SushiSwap v3 | [`06339cbc…5cda`](https://stellar.expert/explorer/public/tx/06339cbca1062966578590fea64605bab6859e9de45a78d3e0cd32949d665cda) |
| BLNT swapped back to XLM through two pools (`BLNT → USDC → XLM`) | [`bdbd6b62…a872`](https://stellar.expert/explorer/public/tx/bdbd6b6262f9e7bbfcc0ae3e77ad8ae82e44ff92638c43a8786acc8f1df5a872) |
| SushiSwap test vault emptied back to its courier | [`b57ee541…cbb1`](https://stellar.expert/explorer/public/tx/b57ee541220bf8b1680752f1ffaa2c51eb871e32d4b46d0daf031a9d5bedcbb1) |

Curve swaps from a vault (`npm run smoke:curve`, record in `deployments/mainnet-curve-smoke.json`), vault [`CCS3EVR4…B6Z5`](https://stellar.expert/explorer/public/contract/CCS3EVR4MKFQRYAIHRUYSVCHITSK257O2SLME7L7ESBWOBDZRYPRB6Z5). Curve pools hold stablecoins, so the test buys USDC first on whichever venue pays most. Every swap filled exactly at its quote:

| Step | Transaction |
|---|---|
| Vault deployed for the Curve test | [`2bfa496b…28f3`](https://stellar.expert/explorer/public/tx/2bfa496bc181e3b1c1bb2b140288dbdd8d4c3f02fb77732f677c7fda685228f3) |
| 2.5 XLM swapped to USDC (best venue: SushiSwap v3) | [`e651e6cc…b40b`](https://stellar.expert/explorer/public/tx/e651e6cc8b728918bfc83e79e501e1695f0541ed07fa99f168b2f67f2f3db40b) |
| USDC swapped to USDT0 on a Curve StableSwap pool (`exchange`), ML-DSA-87 signed | [`a55ba181…ccf0`](https://stellar.expert/explorer/public/tx/a55ba1815797436c50ce741eeea4fa75b1718751b4b59cd7e00e083ee299ccf0) |
| USDT0 swapped back to USDC on Curve | [`0cea880e…29ac`](https://stellar.expert/explorer/public/tx/0cea880e3aa83bd87c6dc99498444a86838f3e73ce7104ae18526aded2e729ac) |
| USDC swapped back to XLM (best venue: Aquarius) | [`c04f1ce8…77eb`](https://stellar.expert/explorer/public/tx/c04f1ce8f366cbf2021895896f4f21d929857aab21c6fbbf22547eda8d2b77eb) |
| Curve test vault emptied back to its courier | [`2cbf4c5c…3269`](https://stellar.expert/explorer/public/tx/2cbf4c5c9ada57021a68067c013abb4085b59fc4065c3936d2310b7aa21c3269) |

ETH and BTC from a vault on the best venue, as the extension picks it (`npm run smoke:crypto`, record in `deployments/mainnet-crypto-smoke.json`), vault [`CC6CBK4R…KGNI`](https://stellar.expert/explorer/public/contract/CC6CBK4RWWRW7FA7DSHQSPHPKTTYGLSNC57YSCDV3IM33U3CJS37KGNI). Their pools are on Aquarius; every swap filled exactly at its quote:

| Step | Transaction |
|---|---|
| Vault deployed for the ETH/BTC test | [`b8f62343…3431`](https://stellar.expert/explorer/public/tx/b8f62343ca2063c0da831a5e29714f89414b0dd7891c99b1a86e65dba7503431) |
| 0.6 XLM swapped to ETH (`XLM → USDC → ETH`), ML-DSA-87 signed | [`31832a61…2190`](https://stellar.expert/explorer/public/tx/31832a6169bbf51be9cd44deabfb05e5b9fe780b2ef25df5babbb850141d2190) |
| ETH swapped back to XLM | [`dd13edaf…a875`](https://stellar.expert/explorer/public/tx/dd13edafd56633ecab3ae57f8696cbb3cbf16cdbdaede68e1b31af66b3caa875) |
| 0.6 XLM swapped to BTC (direct pool) | [`2b7138a5…d6eb`](https://stellar.expert/explorer/public/tx/2b7138a5116c1dcb477461894622097239925ab6aaf77abc764c715d3ae8d6eb) |
| BTC swapped back to XLM (`BTC → USDC → XLM`) | [`68a5d6ff…40b2`](https://stellar.expert/explorer/public/tx/68a5d6ff1861e9a6a4cd24b027d93b526b408fc9d456d5256f508d9732fe40b2) |
| Test vault emptied back to its courier | [`42b52bc4…8a28`](https://stellar.expert/explorer/public/tx/42b52bc4e5e36effb45c285718ed904dc8e5fd1150f1aec49c0438f905b58a28) |

A deposit to a centralized exchange, sent from a vault through the extension with the memo the exchange gave (record in `deployments/mainnet-exchange.json`). The exchange credited it. Both steps together cost 0.0022 XLM in fees:

| Step | Transaction |
|---|---|
| The vault pays 2 XLM to its courier, ML-DSA-87 signed | [`95cde885…9545`](https://stellar.expert/explorer/public/tx/95cde88599fece0f1214e352dddfda8133dd3fa81ca1933c7400be2c6d819545) |
| Five seconds later the courier pays the exchange: an ordinary Stellar payment with the memo, Ed25519 signed | [`58003c02…706f`](https://stellar.expert/explorer/public/tx/58003c024b7e666adb47cecc776beed4ef7066e2e8974a3190c80d3b1f54706f) |

Slow, lost and interrupted transactions, tried on mainnet through the extension with small test wallets (record in `deployments/mainnet-interrupted.json`). The requests were held back, dropped or cut off in the browser on purpose; every transaction below is real:

| What happened | Network fee | Transaction |
|---|---|---|
| A payment held back for more than 20 seconds before it reached the network: reported as sent, and a second send was stopped meanwhile | 0.0022 XLM | [`f4268915…ca9c`](https://stellar.expert/explorer/public/tx/f426891544a369d3f8081741a63643800209a99bc6d8d05bd192fe5b25feca9c) |
| A payment that never reached the network: "nothing was sent" after its last ledger, then the same review confirmed again and paid once | 0.0022 XLM | [`3a54f4d9…7c15`](https://stellar.expert/explorer/public/tx/3a54f4d95b6badef0f352535f773ccb01065376864acae93a2d4933cbb5e7c15) |
| The browser was closed while the payment was on its way: found at the next start and written into the history once | 0.0022 XLM | [`72d67d1f…ccb3`](https://stellar.expert/explorer/public/tx/72d67d1fcdc9d746e8b97cb92c4a6cadfac8e521b4bfa9f2ee6419caaef8ccb3) |
| A payment with a memo whose browser was closed after the vault had paid the courier: finished later by the courier | 0.00001 XLM | [`6132ce17…bddf`](https://stellar.expert/explorer/public/tx/6132ce178cbac8633f78c54112d0e31161f09cb1307dfe475da193cdabfebddf) |
| A vault key change whose browser was closed before the network had it: STEQ finished it at the next unlock | 0.0038 XLM | [`b515c1dd…cec1`](https://stellar.expert/explorer/public/tx/b515c1dd7f9e19d8d200f0aeffa9a4dce4a5d63c668b139d582fe05e267dcec1) |
| After a key change, a new account made from the new words creates its own vault | 0.4579 XLM | [`c6444e53…9316`](https://stellar.expert/explorer/public/tx/c6444e5360a0da002610c5c26ae8e63085044cfb8ac06ca08c391f05baea9316) |
| A spending permission of 0.01 XLM that a website had asked for, taken back in the wallet | 0.0020 XLM | [`a7a92bd2…9d8f`](https://stellar.expert/explorer/public/tx/a7a92bd2ec140cd1cd6de6ba6c640f7e02d427ab06aeaea74b19ca79fbd89d8f) |

Ten payments in a row from one vault, each confirmed after the one before had ended, took 58 seconds together, and 58 seconds again with 0.5.33. The public nodes were quick both times. On the same day in the afternoon, when they were slow, ten took a little over two minutes, and the version before was no faster then.

And through a website: 168 small transfers (0.01 XLM or less) signed one after the other on the [`/demo`](https://steqwallet.vercel.app/demo) page. None was lost. Of the 88 made with earlier versions the network refused 3 at once (`txBAD_SEQ`), with nothing sent: a node that was a ledger behind had handed out a sequence number that the transfer before had just used. A website sends its transaction itself, so STEQ had not heard of it. Since 0.5.32 STEQ asks the ledger for it before it makes the next one. The 80 transfers with that version all went through (their hashes are in the same record under `demoPage`), and a node made to answer from the past on purpose no longer leads to a used number.

**A whole round with the extension in Chrome** on 23 December 2026, with small test wallets: version 0.5.32, and 0.5.33 for the last key change, ten payments in a row and ten transfers on the demo page. Part of it was clicked through the screens, the rest sent the extension the same requests its screens send. All 93 transactions succeeded and were read back from the ledger; every hash is in `deployments/mainnet-extension-round.json`. Some of them:

| What | Network fee | Transaction |
|---|---|---|
| A new wallet creates its first vault | 0.4579 XLM | [`a231a2cb…a786`](https://stellar.expert/explorer/public/tx/a231a2cb38d51807b64370727cec75476a98a287b2d4b5ae64b120a0261da786) |
| **Move everything** from the courier into that vault, 5.54 XLM | 0.0381 XLM | [`e7450d2e…8e2f`](https://stellar.expert/explorer/public/tx/e7450d2ecbddd08e0a0debf01172cb8518cf084be5a9b9c63005c1a1c5978e2f) |
| A payment to a G address | 0.0022 XLM | [`e03910bf…e169`](https://stellar.expert/explorer/public/tx/e03910bf7f5eebffc5992ad07748704025e59990d30548dc4d727d549563e169) |
| A payment the network had dropped, handed over again by STEQ (the first try was swallowed in the browser on purpose) | 0.0022 XLM | [`b244df75…7b93`](https://stellar.expert/explorer/public/tx/b244df7589fe1f195ca484b64990846b51726e3bd25a6475f1308ecfaeba7b93) |
| XLM swapped to USDC, with the oracle check | 0.0038 XLM | [`a57c6c46…fbd1`](https://stellar.expert/explorer/public/tx/a57c6c46d2511acb124fb7bba85b248fa1f15bcaa10ae19ddf7c7b83fe70fbd1) |
| A launchpad token bought, and sold again | 0.0058 XLM | [`cc36f859…2ea8`](https://stellar.expert/explorer/public/tx/cc36f8595d1fbb64f896b4bd304d2e668e698ee21d3b1a1d63f4d106f3ac2ea8), [`071eeddc…8e8a`](https://stellar.expert/explorer/public/tx/071eeddc92a5e81e4f5c250d75b7952480defcb113f556c5f56d9ca395d48e8a) |
| Liquidity added to a price range of the concentrated XLM/USDC pool, and taken out | 0.3220 XLM | [`a6bc9eb9…1e74`](https://stellar.expert/explorer/public/tx/a6bc9eb92f0265b0dc9b176ec3d8d46e616e300fd51c6898fceb2294e60a1e74), [`a4e9ccab…b69c`](https://stellar.expert/explorer/public/tx/a4e9ccab9ac3f0558ce554c3e950bc3a0ee9f14408157d7dd230fc48a18ab69c) |
| An NFT listed by one vault, and bought by a second one | 0.1289 XLM | [`bfa939fa…bdf6`](https://stellar.expert/explorer/public/tx/bfa939fa42b4f4cbaab188cdd5e7c2ee83814fb761863224bb4d8626dd0dbdf6), [`41ca0410…ba38`](https://stellar.expert/explorer/public/tx/41ca0410c921e96931aa1fb8e7f291fec193af0d297deb772d31874aa653ba38) |
| On the demo page: an NFT minted | 0.0257 XLM | [`ae565cdf…5605`](https://stellar.expert/explorer/public/tx/ae565cdf8072ce206386405a665fc04016b51762103391af0b2bad34a29f5605) |
| A website's spending permission, and taking it back | 0.0043 XLM | [`f37b52e5…0f6c`](https://stellar.expert/explorer/public/tx/f37b52e50b800a0e1695ec4c00cad0a4a4c06c3ebe66d9812f287080ce4a0f6c), [`579974ce…6dbf`](https://stellar.expert/explorer/public/tx/579974cefa5455fe9adf80a4c5be0da32637c4516ee13f4b7661941c333d6dbf) |
| A payment authorized with `signAuthEntry`, sent and paid for by the website | 0.0022 XLM | [`dfac82c7…3c05`](https://stellar.expert/explorer/public/tx/dfac82c71e40ad8a9726a940127bb26eba3394281cb86da2d8e79441b1973c05) |
| Courier rotated while it held an NFT and a token: both go into the vault, the XLM to the new courier | 0.0027 XLM | [`0cbfc60c…639c`](https://stellar.expert/explorer/public/tx/0cbfc60c486ac7c9c12e18f568bbe50790e679ca09248560df1080a38485639c), [`8844715a…3ee3`](https://stellar.expert/explorer/public/tx/8844715a459a700ea74e7c6b99cc184cbe574acbee85311d66a701d01d423ee3), [`9c8e8827…95a4`](https://stellar.expert/explorer/public/tx/9c8e88276590cf6c367a4bffd1c88c85a075ace5a246db5879d41a19fc1895a4) |
| Vault key changed with 0.5.33 while an earlier courier still held 1.6 XLM. 47 seconds after the signature both couriers were closed and nothing was left on the old words | 0.0353 XLM | [`bbac43c9…4f53`](https://stellar.expert/explorer/public/tx/bbac43c94a9f671c8400202ff485df3b7af92fbdd575db90f0c2a55c6e924f53), [`bc1f4e03…1c03`](https://stellar.expert/explorer/public/tx/bc1f4e03153ffb4dd9db1338624f638ad089dcb15ae111741ccad92461cd1c03) |
| A payment after the extension was updated from 0.5.17 to 0.5.32, same browser profile | 0.0022 XLM | [`d9c3c4ad…f404`](https://stellar.expert/explorer/public/tx/d9c3c4ad1b2b6b34b01ead22d0df63ded7dca350cdcb43b9032a5a3fcdbaf404) |

</details>

## 💸 What post-quantum costs

| Action on mainnet | Fee |
| --- | --- |
| Create a vault, once | 0.46 XLM |
| Transfer | 0.0021 XLM (0.0012 from a plain Ed25519 account, simulated) |
| First swap into a token | about 0.04 XLM |
| Later swaps | 0.003 to 0.006 XLM |

<details>
<summary><b>📖 FULL DETAILS</b>: CPU instructions, the transactions behind the numbers, what they mean</summary>

Measured on mainnet from the transactions above (`npm run measure:costs`, record in `deployments/mainnet-costs.json`). The fee is what the network actually charged; instructions are the CPU instructions each transaction actually used, read from the RPC's `core_metrics` diagnostic event.

| Action | Fee charged (XLM) | CPU instructions used | Transaction |
|---|---|---|---|
| Deploy a vault (factory call, 2,592-byte ML-DSA-87 key stored) | 0.4578 | 1,369,003 | [`35ceecbe…`](https://stellar.expert/explorer/public/tx/35ceecbe4d2e7e0926d2c7f242c5dc654d38a63bd27d9199add11d53d7793c81) |
| XLM transfer out of the vault (ML-DSA-87 signed) | 0.0021 | 5,031,422 | [`562c5668…`](https://stellar.expert/explorer/public/tx/562c56687ec0fa8a3406b91ee4909dfc60543fc122d258e0a10017f95659a41d) |
| Swap on Soroswap (vault signs, 1 hop) | 0.0406 | 7,323,502 | [`9131d4e7…`](https://stellar.expert/explorer/public/tx/9131d4e74d0e0ac86528d69669e1bd5281aa10323dd8314cdf8863bc51369aa4) |
| Swap on Aquarius (vault signs, XLM → USDC → ETH) | 0.0427 | 15,102,151 | [`31832a61…`](https://stellar.expert/explorer/public/tx/31832a6169bbf51be9cd44deabfb05e5b9fe780b2ef25df5babbb850141d2190) |
| Swap on SushiSwap v3 (vault signs) | 0.0413 | 17,292,301 | [`577b9553…`](https://stellar.expert/explorer/public/tx/577b95539b94c4eed082882bfee82d2492cf5c9ee9c073049fb342a973e13ee2) |
| Swap on Curve (vault signs) | 0.0406 | 8,686,669 | [`a55ba181…`](https://stellar.expert/explorer/public/tx/a55ba1815797436c50ce741eeea4fa75b1718751b4b59cd7e00e083ee299ccf0) |
| NFT transfer out of the vault (ML-DSA-87 signed) | 0.0277 | 5,531,339 | [`e7f05ff6…`](https://stellar.expert/explorer/public/tx/e7f05ff6b753bbe6ccd7e823ae2a9211a3a1d4b3947489cd67a008070eff90dd) |
| *Same XLM transfer from a plain Ed25519 account (simulated)* | *0.0012* | *198,848* | |

What this means:

- 🔐 **Verifying ML-DSA-87 on chain adds about 4.8 million instructions** to a transfer (5,031,422 against 198,848). Most of it is the vault's `__check_auth`: reading the 2,592-byte public key and verifying a 4,627-byte signature with Protocol 30's ML-DSA-87 host function.
- 💰 **In fees that is about 0.0010 XLM more per transfer** (0.0021 against 0.0012 XLM), a tiny fraction of a cent. Moving from ML-DSA-65 to ML-DSA-87 raised the transfer fee from 0.0018 to 0.0021 XLM (see the v1 numbers below).
- 🔄 **The first swap into a token costs about 0.04 XLM, later ones 0.003 to 0.006.** The first time a vault receives a token, its balance entry is created on the ledger, and that is most of the 0.04: all four swaps in the table are first ones. Swapping back afterwards cost 0.0030 to 0.0057 XLM in the runs above. Only the two swaps through SushiSwap's BLNT pool cost more (0.10 and 0.07 XLM), because they also wrote new price records of that pool. The vault's signature check costs the same in any call (it verifies one signature over the call, whatever the call does), so it adds the same small amount as on a transfer; the rest is the swap itself: the pools' ledger writes and rent, and the bigger the route, the more instructions.
- 🏗️ **Creating a vault is a one-time 0.46 XLM**, mostly rent for the contract instance and the stored public key.
- 📏 Courier transactions declare 20% more CPU and 30% more write bytes than simulation measured, so a pool whose state moves between the quote and the ledger (a SushiSwap tick crossing wrote 3,684 bytes against 3,516 simulated in one run) does not make the swap fail. Unused refundable fees come back to the courier.

</details>

## 🗄️ v1: the ML-DSA-65 vault (archived)

Until 18 December 2026 the vault verified ML-DSA-65. It moved to ML-DSA-87 with new factories. The old transactions are kept, so the history can still be checked.

<details>
<summary><b>📖 FULL DETAILS</b>: v1 transactions and costs (ML-DSA-65)</summary>

Until 18 December 2026 the vault verified **ML-DSA-65** (NIST level 3, 1,952-byte keys, 3,309-byte signatures). It was moved to ML-DSA-87 (level 5) on testnet and mainnet with new factories, and every test above was run again. The v1 factories (mainnet `CAWBADD2…LJC7`, testnet `CB4EIOBX…YHJR`) are still on chain; vaults created by STEQ 0.2 and 0.3 keep working with an ML-DSA-65 key, but STEQ 0.4 derives ML-DSA-87 keys, so it opens a new vault for the same seed. Move funds out of a v1 vault with STEQ 0.3 before upgrading. The v1 records are in `deployments/v1-ml-dsa-65/`; the transactions below are kept so the history can still be checked.


### Bring your Freighter wallet (v1)

`npm run smoke:migrate` runs this on mainnet with an ordinary G account standing in for a Freighter wallet (record: `deployments/v1-ml-dsa-65/mainnet-migrate-smoke.json`). The account [`GDW5XLKA…6SUJ`](https://stellar.expert/explorer/public/account/GDW5XLKAARS4DJA6ZT323ZFWCBOZJP7YF3T7IAOQQRWLJVVCZUPC6SUJ) held XLM and USDC, got the vault [`CBQMF3PD…E24C`](https://stellar.expert/explorer/public/contract/CBQMF3PDRWQDIPRRWYV6H7QOUMXZER3RSQV5KL6GDRW2C45VLJ6ZE24C), and one sweep moved 0.1147216 USDC and 2.3475564 XLM into it:

| Step | Transaction |
|---|---|
| The old wallet holds XLM and buys a little USDC | [`423ac16f…6a6d`](https://stellar.expert/explorer/public/tx/423ac16fb6e5ba5f2d68ed80c61fce86f751e61a4b0fb3f967a3b094a8c46a6d) |
| Its quantum-safe vault is deployed | [`b78519ae…4a49`](https://stellar.expert/explorer/public/tx/b78519aedf8a2449023bac66e0bf3c3450f6b6d694ff34ab3b654c647b894a49) |
| Move everything: USDC into the vault | [`19f11526…1500`](https://stellar.expert/explorer/public/tx/19f115267a90203c543acfe35c64aff417997c98e688f8a354e596ee4a411500) |
| Move everything: spare XLM into the vault | [`a1ab26ac…4dff`](https://stellar.expert/explorer/public/tx/a1ab26acd6c0776e1172b1e4dd32a46aedbbd9642e4a9baf833054866d234dff) |
| Test cleanup: USDC back out of the vault, ML-DSA-65 signed | [`0c78630f…ca56`](https://stellar.expert/explorer/public/tx/0c78630f6b171d5e02e83f16cfbfa26d65d7b4227a5274ea5d0dae627a36ca56) |
| Test cleanup: XLM back out of the vault, ML-DSA-65 signed | [`0d865755…20ff`](https://stellar.expert/explorer/public/tx/0d86575570e6a55ae54f2a62a03044d74970adc32245082d0b26e9b9302220ff) |

### dApp connection (v1)

| Step (testnet) | Transaction |
| --- | --- |
| From the extension and the `/demo` page in Chrome: 0.1 XLM self-transfer approved in the STEQ window | [`c544381d…15b1`](https://stellar.expert/explorer/testnet/tx/c544381d3213f1da03e10ba893ec08d1680fd2d53684b024fd38162cf64d15b1) |

### NFTs (v1)

The ML-DSA-65 era collections: the unlimited STEQ Genesis (mainnet [`c5bf9c04…0fce`](https://stellar.expert/explorer/public/tx/c5bf9c0412c7a2d71be6614e484de66f6409931e1664281e4831176ab9f30fce), testnet [`18a859cd…f0da`](https://stellar.expert/explorer/testnet/tx/18a859cde48f47e0e0b86daec5919111e132d41fdb4580b7dd58d530fe35f0da)) and the first one with 3 per vault (mainnet [`3b9f1207…f3d7`](https://stellar.expert/explorer/public/tx/3b9f1207af1eae7e23bdb16dac0f3037c7abf908fb1b4552131dec072584f3d7), testnet [`bdf9cfcc…562c`](https://stellar.expert/explorer/testnet/tx/bdf9cfcc3558243d2ddb0eab261c096c2b28c9f31921224312105f65c0e2562c)). On the unlimited one, one address minted its 5th token, past the first contract's limit: [`5c27fce6…ed09`](https://stellar.expert/explorer/public/tx/5c27fce666340cbfaf3b7b48224c6e87774036444f5c225f0be8fd20f5ceed09).

| Step (mainnet) | Transaction |
| --- | --- |
| Vault deployed | [`85ddb4ea…bfd2`](https://stellar.expert/explorer/public/tx/85ddb4eab82faa91be5429fd2a42700ce304f11858758e6058a4350e0db1bfd2) |
| STEQ Genesis #0 minted into the vault from the unlimited collection, ML-DSA-65 authorized | [`b82ec732…2d75`](https://stellar.expert/explorer/public/tx/b82ec7328ae8111b9c143b5456468a68a28cb7be3f3314573e680b6a01192d75) |
| NFT sent out of the vault, signed with ML-DSA-65 | [`b263c7da…75e6`](https://stellar.expert/explorer/public/tx/b263c7da06b6b9e64dd725b8b4e25b9b06ca9f27352d3a5fc76899b75fbb75e6) |
| Earlier run on the first contract: #0 minted into a vault, then sent out | [`e15baa42…afd1`](https://stellar.expert/explorer/public/tx/e15baa42f18814062722f33615802dc5258a3e669a589ba72b0fbb41d709afd1) · [`ad0fe9d7…4ff6`](https://stellar.expert/explorer/public/tx/ad0fe9d739215fd469aa0c10219f69a49a94debff2a53703b65defd89a254ff6) |

| Step (testnet) | Transaction |
| --- | --- |
| Vault deployed | [`aded73a5…034b`](https://stellar.expert/explorer/testnet/tx/aded73a5d7aa0eae24a076c30207980359d0d5c6af57bea56be06488f308034b) |
| Free STEQ Genesis NFT minted into the vault, mint authorized with ML-DSA-65 | [`260b7b6b…30d6`](https://stellar.expert/explorer/testnet/tx/260b7b6b41aafbcc08027aa4fa4f95214d2142cde8f2e212b45c2116fc8c30d6) |
| NFT sent out of the vault, signed with ML-DSA-65 | [`8f92a588…6527`](https://stellar.expert/explorer/testnet/tx/8f92a588c3bb328fc435c0022284b4b09b84061c82f3639dae5e8f31f06e6527) |

### Testnet (v1)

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

The same run replayed the signed authorization (refused: `Error(Auth, ExistingValue)`) and tried a transfer signed by a different ML-DSA key (refused: `Error(Auth, InvalidAction)`). Full record: `deployments/v1-ml-dsa-65/testnet-e2e.json`.

### Mainnet (v1)

| What | Value |
| --- | --- |
| Factory | [`CAWBADD2BOGOIUPXXAF34ESOGBFEFRP6VP64JYUTH7DT4D3MCEHRLJC7`](https://stellar.expert/explorer/public/contract/CAWBADD2BOGOIUPXXAF34ESOGBFEFRP6VP64JYUTH7DT4D3MCEHRLJC7) |
| Vault wasm hash | `ab4ae28465785c606e2bcda07e5e4ed0ca6b97e03ec52d2296099abdf8d73b15` (same as testnet; `wasm/` now holds the ML-DSA-87 build) |
| Factory wasm hash | `eaf8ed484d762af14b9e3b97493b4c95a9a2f7282efd36e70a33b1df652ac8eb` |
| Vault code uploaded | [`a3a6151e…946a`](https://stellar.expert/explorer/public/tx/a3a6151e7246eedeadae04d510f6e43c17b48f58188d13e28059d78c994e946a) |
| Factory code uploaded | [`35afd3d7…9b65`](https://stellar.expert/explorer/public/tx/35afd3d7a232d430683eadf8854a2e92b157abcda35fbfc38f1d89f9857f9b65) |
| Factory created | [`693406a6…d832`](https://stellar.expert/explorer/public/tx/693406a6f005f0ba1ccc4199076fdd6229e99fad070a69f4069739017fc5d832) |

Smoke test with small amounts (`npm run smoke:mainnet`, record in `deployments/v1-ml-dsa-65/mainnet-smoke.json`), vault [`CDNSZ7SY…NEIB`](https://stellar.expert/explorer/public/contract/CDNSZ7SYYCXI3LXJHSQGPAES5REB2IQCHTXQVENYQ7RI4WZYB4UPNEIB):

| Step | Transaction |
| --- | --- |
| Vault deployed through the factory | [`06580262…7710`](https://stellar.expert/explorer/public/tx/0658026212b699a7426efc46a7f71efaed3144bdd63d497a16d36591e4157710) |
| 3 XLM deposited into the vault | [`d00e6311…9d2a`](https://stellar.expert/explorer/public/tx/d00e6311321a0b6c6c1b16033480e908e1b88d9911c723cbaa7b0ba4e8cb9d2a) |
| 1 XLM sent out with an ML-DSA-65 signature | [`354b001f…b5f8`](https://stellar.expert/explorer/public/tx/354b001f5fba4b9af7e331a4e518c02a105c3c769b791257a05034b5d961b5f8) |
| Replay of that authorization | refused: `Error(Auth, ExistingValue)` |
| 0.5 XLM swapped to USDC on Soroswap, ML-DSA-65 signed | [`a5eb267d…f8ab`](https://stellar.expert/explorer/public/tx/a5eb267de2459c2d903e9d586e9680c0cca1c7225cccdea0119c93f32be2f8ab) |
| USDC swapped back to XLM | [`59720d06…9c10`](https://stellar.expert/explorer/public/tx/59720d0617966351e96fd3630a7453dcd2f5aa1fdfae2f20c41f5665eaee9c10) |
| Vault emptied with an ML-DSA-65 signature | [`6e184977…9c1f`](https://stellar.expert/explorer/public/tx/6e18497766c9aa1785ead30d1ccd303855f5a58368a32b7a5ee031c7dba69c1f) |

Aquarius swaps from a vault (`npm run smoke:aquarius`, record in `deployments/v1-ml-dsa-65/mainnet-aquarius-smoke.json`), vault [`CAKKYBJI…CCVE`](https://stellar.expert/explorer/public/contract/CAKKYBJIRXHPQDTLFVHZ66JRYSGXAMOP32FGQV5QWKRB2JE3GD75CCVE). Every swap filled exactly at its quote:

| Step | Transaction |
|---|---|
| Vault deployed for the Aquarius test | [`9dfb0dfa…b8fd`](https://stellar.expert/explorer/public/tx/9dfb0dfa1fc7cd20f42a184f6c296252b9c9a450b20d34b7f4bbb7724a5cb8fd) |
| 1 XLM swapped to USDT0 on Aquarius (`XLM → USDC → USDT0`, `swap_chained`), ML-DSA-65 signed | [`90f9df20…06f4`](https://stellar.expert/explorer/public/tx/90f9df2068b63775c20a6a140efeeb5c7f2368ca101c33f6354b487902a906f4) |
| USDT0 swapped back to XLM on Aquarius (0.998 XLM back) | [`1aac15d1…9dc9`](https://stellar.expert/explorer/public/tx/1aac15d1ba6148d60e19cc81fc92bafaadac9da28aeacf169dc9a001f18e9dc9) |
| 0.5 XLM swapped to AQUA on Aquarius (direct pool) | [`6238415d…2e8e`](https://stellar.expert/explorer/public/tx/6238415d1739ac7efe06aaeba2f417f4f81486cfcb29178326925e235e332e8e) |
| AQUA swapped back to XLM on Aquarius | [`469fe623…d8b9`](https://stellar.expert/explorer/public/tx/469fe623a24f2642192909eea35912a5131608f2d25cc1746284a2adc680d8b9) |
| Aquarius test vault emptied back to its courier | [`6b5f6af5…2c68`](https://stellar.expert/explorer/public/tx/6b5f6af5f7101a50ee56006fa9e6963c60dfcf75fe7dd34c11b092adf7992c68) |

SushiSwap v3 swaps from a vault (`npm run smoke:sushi`, record in `deployments/v1-ml-dsa-65/mainnet-sushi-smoke.json`), vault [`CAFCWKO2…YASO`](https://stellar.expert/explorer/public/contract/CAFCWKO2OOC2NY7SXI6SQOLPRN6V2Q5PNICPOSGF46V6BRQ2RWTEYASO). Every swap filled exactly at its quote, including a two-hop route:

| Step | Transaction |
|---|---|
| Vault deployed for the SushiSwap test | [`9d35c54e…a016`](https://stellar.expert/explorer/public/tx/9d35c54ea35862e812d99ee5736d26b6128dfad6ee73b23ffd5bd137f625a016) |
| 1 XLM swapped to USDC on SushiSwap v3 (0.3% pool), ML-DSA-65 signed | [`fb0634e8…1516`](https://stellar.expert/explorer/public/tx/fb0634e82836cf5237726059068aa7e4f376771783198443d040319edd701516) |
| USDC swapped back to XLM on SushiSwap v3 | [`b2957f48…4845`](https://stellar.expert/explorer/public/tx/b2957f483eb119b07193f857658ad0b026d7b04cdc1afc764cf9d91155734845) |
| 0.5 XLM swapped to BLNT on SushiSwap v3 | [`5bb555cb…f778`](https://stellar.expert/explorer/public/tx/5bb555cbfe276b5db3d2ba5e064722f6869d83ba1ab5990ca55e7c05ab99f778) |
| BLNT swapped back to XLM through two pools (`BLNT → USDC → XLM`) | [`87a4ad02…14c5`](https://stellar.expert/explorer/public/tx/87a4ad023bed48b448eba3b3a1e8957d482e139b60cf5118b9f7010d46d814c5) |
| SushiSwap test vault emptied back to its courier | [`b94325da…0f73`](https://stellar.expert/explorer/public/tx/b94325daf6116c290204378b06d88492fb2a39ab9940cf219b33da04f7aa0f73) |

Curve swaps from a vault (`npm run smoke:curve`, record in `deployments/v1-ml-dsa-65/mainnet-curve-smoke.json`), vault [`CCVQB7G5…6A27`](https://stellar.expert/explorer/public/contract/CCVQB7G5XZPB4OC6LZXRFCTDN2H6GLELQPMNFBNEH7PDQUHA5O256A27). Curve pools hold stablecoins, so the test buys USDC first on whichever venue pays most. Every swap filled exactly at its quote:

| Step | Transaction |
|---|---|
| Vault deployed for the Curve test | [`3c57164f…4ff9`](https://stellar.expert/explorer/public/tx/3c57164f9666299ecef985dd5d58328e159096101d2671395eb894a411824ff9) |
| 2.5 XLM swapped to USDC (best venue: Aquarius) | [`94165183…78b0`](https://stellar.expert/explorer/public/tx/941651837664bd6c03e406d37e6086c501f49f3f2f96699d257d619c4f1d78b0) |
| USDC swapped to USDT0 on a Curve StableSwap pool (`exchange`), ML-DSA-65 signed | [`45dc92ba…3e5a`](https://stellar.expert/explorer/public/tx/45dc92ba35ca8cd4ec47a8b319b4035f1ba8d2aad86f0d262b160be7588a3e5a) |
| USDT0 swapped back to USDC on Curve | [`14cdba87…20c6`](https://stellar.expert/explorer/public/tx/14cdba878b134f88afb61d2683342f4b21df0964351538ce0cbc0227bf1e20c6) |
| USDC swapped back to XLM | [`9f1c5910…5765`](https://stellar.expert/explorer/public/tx/9f1c5910a25f5073b07f09c3766036d1caa750d3d7d775567c2f6a1a9a475765) |
| Curve test vault emptied back to its courier | [`89be21b0…4e17`](https://stellar.expert/explorer/public/tx/89be21b06a68ed4e4b7b452e210a84b7c7f727495147793ffb3ce27504bd4e17) |

ETH and BTC from a vault on the best venue, as the extension picks it (`npm run smoke:crypto`, record in `deployments/v1-ml-dsa-65/mainnet-crypto-smoke.json`), vault [`CCQ3QOH3…ZP55`](https://stellar.expert/explorer/public/contract/CCQ3QOH3GXR4YYBCAGJKU5HSMY26VMEARR2IC4PFKI4BJ7JEOVN3ZP55). Their pools are on Aquarius; every swap filled exactly at its quote:

| Step | Transaction |
|---|---|
| Vault deployed for the ETH/BTC test | [`922de718…efb3`](https://stellar.expert/explorer/public/tx/922de7180fc28e67dc6581a2d9cc9a0314d0a69ce59f079f617c21bcd5faefb3) |
| 0.6 XLM swapped to ETH (`XLM → USDC → ETH`), ML-DSA-65 signed | [`3357fea3…ab0d`](https://stellar.expert/explorer/public/tx/3357fea3d6eb0ee5b8464699bc2a486fa551cdff855d8fe36a6c38532a32ab0d) |
| ETH swapped back to XLM | [`429b3bee…e518`](https://stellar.expert/explorer/public/tx/429b3bee90d8d8ac1c4b7d06ed0017b0aad01a742530da1e6a24ef968790e518) |
| 0.6 XLM swapped to BTC (direct pool) | [`05f2f7a4…9cc4`](https://stellar.expert/explorer/public/tx/05f2f7a466657b7927d288a26a931b31e148563a01008833d78d204c13b79cc4) |
| BTC swapped back to XLM (`BTC → USDC → XLM`) | [`e1a9025a…b2b2`](https://stellar.expert/explorer/public/tx/e1a9025aad6cab51106c158dc55d087a0a08c077328c078e6edbcc911416b2b2) |
| Test vault emptied back to its courier | [`e5b10336…84c3`](https://stellar.expert/explorer/public/tx/e5b1033621c922bc72a2f235759fa16151ff807101584a67754d86e2e01384c3) |

### Costs (v1)

Measured on mainnet from the transactions above (`npm run measure:costs`, record in `deployments/v1-ml-dsa-65/mainnet-costs.json`). The fee is what the network actually charged; instructions are the CPU budget each transaction declared from simulation.

| Action | Fee charged (XLM) | CPU instructions | Transaction |
|---|---|---|---|
| Deploy a vault (factory call, 1,952-byte ML-DSA-65 key stored) | 0.3510 | 1,372,222 | [`06580262…`](https://stellar.expert/explorer/public/tx/0658026212b699a7426efc46a7f71efaed3144bdd63d497a16d36591e4157710) |
| XLM transfer out of the vault (ML-DSA-65 signed) | 0.0018 | 3,532,081 | [`354b001f…`](https://stellar.expert/explorer/public/tx/354b001f5fba4b9af7e331a4e518c02a105c3c769b791257a05034b5d961b5f8) |
| Swap on Soroswap (vault signs, 1 hop) | 0.0402 | 5,981,615 | [`a5eb267d…`](https://stellar.expert/explorer/public/tx/a5eb267de2459c2d903e9d586e9680c0cca1c7225cccdea0119c93f32be2f8ab) |
| Swap on Aquarius (vault signs, XLM → USDC → ETH) | 0.0428 | 24,338,868 | [`3357fea3…`](https://stellar.expert/explorer/public/tx/3357fea3d6eb0ee5b8464699bc2a486fa551cdff855d8fe36a6c38532a32ab0d) |
| Swap on SushiSwap v3 (vault signs) | 0.0408 | 16,556,430 | [`fb0634e8…`](https://stellar.expert/explorer/public/tx/fb0634e82836cf5237726059068aa7e4f376771783198443d040319edd701516) |
| Swap on Curve (vault signs) | 0.0402 | 7,828,325 | [`45dc92ba…`](https://stellar.expert/explorer/public/tx/45dc92ba35ca8cd4ec47a8b319b4035f1ba8d2aad86f0d262b160be7588a3e5a) |
| NFT transfer out of the vault (ML-DSA-65 signed) | 0.0274 | 4,067,939 | [`b263c7da…`](https://stellar.expert/explorer/public/tx/b263c7da06b6b9e64dd725b8b4e25b9b06ca9f27352d3a5fc76899b75fbb75e6) |
| *Same XLM transfer from a plain Ed25519 account (simulated)* | *0.0012* | *198,848* | |

What this means:

- 🔐 **Verifying ML-DSA-65 on chain adds about 3.3 million instructions** to a transfer (3,532,081 against 198,848). Most of it is the vault's `__check_auth`: reading the 1,952-byte public key and running `verify_sig_ml_dsa_65` over a 3,309-byte signature.
- 💰 **In fees that is about 0.0006 XLM more per transfer** (0.0018 against 0.0012 XLM), a tiny fraction of a cent. Protocol 30 made post-quantum signatures cheap enough to use for every spend.
- 🔄 **Swaps cost about 0.04 XLM.** The vault's signature check costs the same in any call (it verifies one signature over the call, whatever the call does), so it adds the same small amount as on a transfer; the rest is the swap itself: the pools' ledger writes and rent, and the bigger the route, the more instructions (Aquarius through two pools is the most).
- 🏗️ **Creating a vault is a one-time 0.35 XLM**, mostly rent for the contract instance and the stored public key.

</details>

## 🗄️ v1: the first vault directory (archived)

Until 24 December 2026 the vault directory took an entry on the vault's own authorization. Now the key itself signs for it. Only the directory is new: the vault code, the factory and every vault address are the same.

<details>
<summary><b>📖 FULL DETAILS</b>: addresses and transactions of the first directory</summary>

The first directory (mainnet [`CB536RA4…TDBQ`](https://stellar.expert/explorer/public/contract/CB536RA4DTTGUKZPKZ2OJY4F2X3YPEKFMMPAPGEVL7XIBZIB7GEGTDBQ), testnet [`CAPYMB2M…GPLN`](https://stellar.expert/explorer/testnet/contract/CAPYMB2MLMCOHPZ6HJDJTIXP7D3XS6GBY67WN4UUWFVG3FRHO7AKGPLN)) recorded a vault when the vault authorized it. The current one asks for an ML-DSA-87 signature by the key the entry is filed under (see [Change the vault key](#-change-the-vault-key-same-address)). STEQ reads only the current one from 0.5.34 on, and a vault that was recorded in the first is recorded in the current one the first time it is opened with that version. The first contract is still on chain; it never held funds and has no rights over a vault.

The transactions below are kept so the history can still be checked. Records: `deployments/mainnet-directory-v1.json`, `deployments/mainnet-rotate-v1.json`, `deployments/testnet-directory-v1.json` and `deployments/testnet-rotate-v1.json`.

| Step (mainnet, first directory) | Transaction |
| --- | --- |
| Vault directory deployed (`npm run deploy:directory -- mainnet`) | [`832b0790…5b0f`](https://stellar.expert/explorer/public/tx/832b0790f37e6ea421d5a1ba3122f546e87ebdefe9b404e3531aa711e39c5b0f) · [`2972b6e7…a80e`](https://stellar.expert/explorer/public/tx/2972b6e7e70517e456b0932f850151125ebc5fcc258114ce233121c1fffda80e) |
| Vault deployed with key A, 0.5 XLM deposited | [`fa565ea7…1019`](https://stellar.expert/explorer/public/tx/fa565ea71e06f5e286db99edcc731dc855d01dfe22de442a21874c33d5821019) · [`dc9be558…ad47`](https://stellar.expert/explorer/public/tx/dc9be5585896bb348d85e2ad8d6fbac2850e3fb1aa81338f5522cd9a92c5ad47) |
| Key A signs `rotate_key`: the vault now obeys key B (same address, same balance) | [`ff7dbb79…a77d`](https://stellar.expert/explorer/public/tx/ff7dbb7947c62c17c0c7bae20bee0e8099ad4674778851028a291f942273a77d) |
| A transfer signed with the old key A | refused: `Error(Auth, InvalidAction)` |
| 0.1 XLM sent out, signed with key B | [`5f81cf88…b958`](https://stellar.expert/explorer/public/tx/5f81cf88aaaed894dd4d529741b85afcab9301f4adb1b3ae1d9b38733e19b958) |
| The vault records itself in the directory, signed with key B; a lookup by key B returns it, by key A nothing | [`b3214654…2325`](https://stellar.expert/explorer/public/tx/b321465473187668dac2c9e69c527779fda27a4af80e6cba6e86c5ccb78e2325) |
| Vault emptied with key B | [`8fdcc2ee…2eb6`](https://stellar.expert/explorer/public/tx/8fdcc2ee588b3e8157cfd7e4f9693de711b0e23c630d9d7918de35bf95562eb6) |

On testnet: [`a94cba14…bfe4`](https://stellar.expert/explorer/testnet/tx/a94cba14aa4c37a4fa36fdccd2a0b57c61d7443cd2014c8e9092651c9b3fbfe4) (rotate) and [`943e453b…52b6`](https://stellar.expert/explorer/testnet/tx/943e453b63c38a32b849c9d275f3e54380512308d60ef41afc4abce3a02952b6) (directory). The extension flow was driven in Chrome on testnet with it too: a vault holding 100 XLM changed to new words with the same address and balance, and a second browser profile restored only the new words and found the vault.

</details>

## 🛠 How to run

**To use it:** install STEQ from the **[Chrome Web Store](https://chromewebstore.google.com/detail/coihgecnnlccfahoaheggkbjhjhmgnkn)**. The store version is the same as this repository (0.5.43) and works on testnet and mainnet.

**Without the store, and with nothing to build:** download **[steq-wallet-0.5.43.zip](https://github.com/muammeryldrm42/STEQ-WALLET/releases/download/v0.5.43/steq-wallet-0.5.43.zip)** (from [Releases](https://github.com/muammeryldrm42/STEQ-WALLET/releases)) and unpack it. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the folder that has `manifest.json` in it. It holds the same files that `npm run ext:build` makes.

**To build and check it** (Node.js 22.13+; Rust 1.97 and Stellar CLI 30.0.1 only for the contracts):

```bash
npm ci
npm run ext:build      # then load extension/dist at chrome://extensions
npm run typecheck      # the TypeScript types
npm run lint           # ESLint
npm test               # 227 JavaScript tests
npm run e2e:testnet    # the whole flow on testnet with fresh keys, no secrets needed
stellar contract build && cargo test    # 81 contract tests
```

Short guide for agents and reviewers: [AGENTS.md](AGENTS.md).

<details>
<summary><b>📖 FULL DETAILS</b>: first steps in the wallet, more command line runs, the contracts, your own deployment</summary>

Requirements: Node.js 22.13+ and Chrome 116+. Rust is only needed to rebuild the contracts.

Short version for agents and reviewers: [AGENTS.md](AGENTS.md).

### 🧩 The wallet (Chrome extension)

The quickest way is the **[Chrome Web Store](https://chromewebstore.google.com/detail/coihgecnnlccfahoaheggkbjhjhmgnkn)**. The store version is the same as this repository (0.5.43) and works on both testnet and mainnet. To build it from source instead:

```bash
npm ci
npm run ext:build
```

1. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the `extension/dist` folder.
2. Click the STEQ icon in the toolbar: the wallet opens in the side panel. The arrow icon opens it as a full page, and **Switch to popup** in Settings makes it a small window under the icon instead. In a browser without a side panel it is always that window.
3. It starts on **testnet**: create a wallet, write down the 24 words, pass the 3-word check, set a password.
4. **Fund with friendbot**, then **Create vault**. Friendbot's XLM lands on the courier, so a banner offers **Move to vault**. (If testnet is overfull its fees look high; see [Live on testnet](#-live-on-testnet).)
5. **Send** some XLM anywhere (the list also shows the launchpad tokens you hold, with 25/50/75/100% buttons). The review screen shows exactly what the vault authorizes, decoded from the transaction it is about to sign.
6. **Swap** XLM to USDC (or back). Pick a max slippage, get a quote, check the review and sign.

### 💻 The protocol, from the command line

```bash
npm ci
npm run e2e:testnet
```

`npm run e2e:nft` does the same for NFTs (mint into a vault, read, discover from events, send). `npm run e2e:dapp` does the same for the dApp interface (signTransaction, signAuthEntry, signMessage and the refusals), also on testnet with fresh keys and no secrets.

That first command runs the whole flow above against the live testnet factory with fresh keys: derive an ML-DSA-87 key, deploy a vault, fund it, move XLM out with an ML-DSA signature, then check that a replay and a forged signature are both refused, and finally swap 5 XLM to USDC on Soroswap from the vault. No secrets or environment variables are needed.

### 🦀 Rebuild and test the contracts

Requires Rust 1.97 (pinned in `rust-toolchain.toml`) and Stellar CLI 30.0.1.

```bash
stellar contract build
cargo test
```

The committed `wasm/` files are byte-identical to a fresh build: CI rebuilds them on every push and fails if the hashes differ. The same workflow runs the 81 contract tests, the 227 JavaScript tests, a check of the TypeScript types, the linter, a check that the ML-DSA-87 test vectors regenerate unchanged, the extension and site builds, and `npm audit`.

### 📦 Deploy your own

```bash
npm run deploy:testnet    # creates and funds a deployer key, writes deployments/testnet.json
npm run deploy:mainnet    # prints a deployer address and waits until you fund it
npm run smoke:mainnet     # small-amount check with the deployer as courier: vault, ML-DSA transfer, replay, swaps
npm run smoke:aquarius    # Aquarius swaps from a fresh vault (needs SMOKE_COURIER_SECRET_MAINNET in .env, about 10 XLM)
npm run smoke:sushi       # the same for SushiSwap v3
npm run smoke:curve       # USDC <-> USDT0 on a Curve StableSwap pool
npm run smoke:crypto      # XLM <-> ETH and XLM <-> BTC on the best venue
npm run smoke:nft         # free STEQ Genesis mint into a fresh vault, then sent out of it
npm run measure:costs     # fees and CPU instructions of the recorded mainnet transactions
npm run smoke:migrate     # a plain G account (like a Freighter wallet) gets a vault and moves everything into it
```

The deployer secret is written to `.env`, which is git-ignored. See `.env.example`.

</details>

## 🌍 Website

[steqwallet.vercel.app](https://steqwallet.vercel.app) describes STEQ and holds the [`/docs`](https://steqwallet.vercel.app/docs) and the `/demo` dApp. It has nothing to do with the wallet's keys. The code is in `site/`.

<details>
<summary><b>📖 FULL DETAILS</b>: run it locally, deploy it on Vercel</summary>

`site/` is the project's landing page (Next.js, static export), live at [steqwallet.vercel.app](https://steqwallet.vercel.app). It also holds the [`/docs`](https://steqwallet.vercel.app/docs) (first steps, everyday use, safety, connecting a website, contract addresses), the [`/demo`](https://steqwallet.vercel.app/demo) dApp and the [privacy policy](https://steqwallet.vercel.app/privacy). It has nothing to do with the wallet's keys: it only describes STEQ and links to the code and the mainnet contracts.

```bash
cd site
npm ci
npm run dev      # http://localhost:3000
npm run build    # static files in site/out
```

On Vercel: import the repository, set **Root Directory** to `site`, keep the Next.js defaults.

</details>

## 🧰 The extension

- 🔑 **Signing happens only in the background worker.** Websites and the wallet's own screens send requests and get results back. The seed is encrypted with AES-256-GCM under an Argon2id key.
- 🧾 **What you see is what you sign:** the review is made from the simulated authorization tree, not from the form.
- 🏦 **Payments to exchanges:** STEQ recognizes addresses that look like an exchange's and asks for the memo before anything is sent.
- ⚖️ **Price guard:** on mainnet a swap's price is checked against the median of up to three oracles (Reflector, RedStone, Chainlink).
- ⏳ **A slow network:** STEQ waits until a transaction is in or can never get in any more, so "sent" and "not sent" are both certain.
- 🧭 **Side panel, popup or full page**, several accounts, an address book, and warnings for lookalike addresses.

<details>
<summary><b>📖 FULL DETAILS</b>: accounts, couriers, exchanges, spending permissions, swaps, tokens and routes, networks, prices</summary>

- **Side panel, popup and full page.** Manifest V3; one React app with a narrow and a wide layout. The toolbar icon opens the side panel, or a popup window if you choose that in Settings or the browser has no side panel. Chrome closes a popup at the first click next to it, so from there every screen with recovery words opens in a tab. In a browser that opens no second window, as on a phone, a website's request opens in a tab too.
- **Keys never reach the UI.** Signing happens only in the background service worker. UI pages send requests ("prepare this transfer", "confirm it") and get results back. Web pages can only send the dApp methods (through the content script); every other message from anything but STEQ's own pages is refused.
- **Seed phrase:** 24 BIP39 words. The vault key is ML-DSA-87 derived with HKDF-SHA256; courier keys follow SEP-0005 (`m/44'/148'/n'`), so a courier also opens in any SEP-0005 Stellar wallet.
- **Accounts:** like Phantom or OKX, one wallet holds several accounts. **Create a new account** derives it from the same 24 words (after a change of vault key, from the new ones): ML-DSA-87 key `n` (HKDF info `steq/ml-dsa-87/n`), its own vault, and couriers starting at SEP-0005 index `n × 1000`, so accounts are not linked on chain through a shared fee payer. **Import a seed phrase** adds another wallet (24 STEQ words, or the 12 or 24 words of Freighter or another SEP-0005 wallet), encrypted with the same password. A new account's courier can be funded from another account in one step. Restoring the 24 words brings back Account 1; adding accounts again brings back the same vaults in order.
- **Total or vault view:** the balance card and asset list show vault + courier by default. The **Vault** button switches to the vault only, the part protected by ML-DSA-87.
- **At rest:** the phrase is encrypted with AES-256-GCM under an Argon2id key (19 MiB, t=2). While unlocked, only the active account's phrase is kept, in `chrome.storage.session` (memory), encrypted under a non-exportable session key; other seeds stay sealed. Auto-lock after 15 minutes without user activity by default (automatic refreshes do not count); growing delays after 5 wrong passwords, on every screen that asks for the password. Revealed words hide after 60 seconds. **Copy Seed** puts them on the clipboard, and STEQ empties it after 30 seconds. Chrome only lets a window in use do that, so if you are in another program by then it happens when you come back to STEQ.
- **What you see is what you sign:** the review screen is generated from the simulated authorization tree, not from the form.
- **Address poisoning:** the first and last 6 characters are highlighted, and a first-time recipient gets a warning.
- **Exchange deposits:** exchanges withdraw to G addresses, so the Receive screen offers the courier address. **Move funds** then moves a chosen amount from the courier into the vault (the courier always keeps its reserve plus 1.5 XLM for fees), or a chosen amount from the vault back to the courier, for example to top up fees. The vault-to-courier direction is an ML-DSA-87 signed transfer with the same decoded review as Send. USDC needs a one-time courier trustline (Settings, Courier). Launchpad tokens and NFTs that land on the courier address are shown too and move into the vault with a click.
- **Sending to an exchange:** the Send screen has a memo field (text or ID) and takes `M...` addresses. Such a payment goes in two steps: the vault pays the courier (ML-DSA-87), and the courier pays it on as an ordinary Stellar payment with the memo (Ed25519). The review shows the memo and both steps, and the address book can keep a memo with its address. If the second step fails, for example because the address was closed in the meantime, the home screen offers **Finish the payment** or **Take it back**. Each payment is valid for about a minute (12 ledgers), and a second try is made only after the first can no longer go through, so nothing is paid twice, even if the browser is closed in the middle (`core/exchange.mjs`). USDC and other classic assets need a one-time courier trustline, offered right there. On testnet through the extension: a text memo ([`103c5844…691d`](https://stellar.expert/explorer/testnet/tx/103c58440c7500df1b4857321b59389592198ec14cbb3e2ea423a2ca2ea1691d), then [`a30b12ad…85ba`](https://stellar.expert/explorer/testnet/tx/a30b12adbe3969eb18fd588d7de6d4fb6581d5607f3647bb58455227eb0585ba)), an ID memo ([`a6f683d3…9898`](https://stellar.expert/explorer/testnet/tx/a6f683d36fc5ac0f303d18ef5379de04a35157663ad5d90e4af06556f2c09898)), an `M...` address ([`ab134c2b…00af`](https://stellar.expert/explorer/testnet/tx/ab134c2b177738b655613398a5d017c317d29dbecc7c49e7bd6e7e96c2b600af)) and USDC ([`b67fafbb…a46e`](https://stellar.expert/explorer/testnet/tx/b67fafbb44305fc2e18f284afc2c20918c265e78d2d353682c6e51670e57a46e)). Record: `deployments/testnet-exchange.json`. On mainnet, 2 XLM sent from a vault this way were credited by a centralized exchange ([`95cde885…9545`](https://stellar.expert/explorer/public/tx/95cde88599fece0f1214e352dddfda8133dd3fa81ca1933c7400be2c6d819545), then [`58003c02…706f`](https://stellar.expert/explorer/public/tx/58003c024b7e666adb47cecc776beed4ef7066e2e8974a3190c80d3b1f54706f)).
- **A forgotten memo:** for every `G...` address the Send screen reminds you of the memo an exchange needs, and for a `C...` address it says that an exchange deposit does not belong there. STEQ also stops a payment without a memo when the account asks for one on the ledger ([SEP-29](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0029.md)), or when its latest payments look like an exchange's: most of them carry a memo of their own. In the second case you can still say that you were given none. That check knows most exchange addresses, not all of them, which is why the reminder is always there. Checked on mainnet against deposit addresses of Kraken, Binance and Coinbase. NFTs, launchpad tokens and tokens STEQ does not list are refused for such an address: an exchange would not credit them.
- **Addresses that are not wallets:** STEQ refuses to send to a token's own contract, the classic way to lose money, and to the other contracts it knows (its own, the swap routers, NFT collections). For any other contract it reads the code on the ledger: a smart wallet has the function `__check_auth`. A contract without it gets a clear warning, and so does an address where no contract exists.
- **Tokens STEQ does not list:** anyone can send any token to a vault. They appear on the home screen under **Not listed by STEQ**, with their contract, and can be sent or hidden. One that uses the name of a listed asset is marked (for example "not the real USDC"), and when you send one the vault signs that single transfer and nothing else, and the courier pays nothing but the fee. A token that arrived longer ago can be added by its contract or as `CODE:ISSUER`.
- **Spending permissions:** Settings lists what sites may still take from your vault without another signature (a token allowance, one NFT, a whole collection): what is left of it, for whom and until when, with the site if it was signed in this browser. **Take back** ends it with one ML-DSA-87 signed call, run on testnet for all four kinds ([`863a2cb6…76fa`](https://stellar.expert/explorer/testnet/tx/863a2cb67bc5e3740d01690d97ed02737c880b2ba195e7f3dfcc50c9cee976fa), [`42a5a0eb…89b6`](https://stellar.expert/explorer/testnet/tx/42a5a0ebcee9c80d64432d19c4626b8c2d08dfad3bed4859136e5dc61c1289b6), [`e2313d18…c589`](https://stellar.expert/explorer/testnet/tx/e2313d1816da8dba9b0543f1d1a8d4166083b5be1327baaba930c547489fc589), [`679aa320…8380`](https://stellar.expert/explorer/testnet/tx/679aa320c5b207cef36d81ce73381558cfbd652676565513d510b86eefe28380)). The list covers permissions signed in this browser since 0.5.19 and any given in about the last week, which is as far back as public nodes keep events; the screen says so. A vault key change takes the open ones back by itself.
- **Never stuck without fees:** courier rotation is refused when the current courier cannot fund the new one. This is checked again after its tokens and NFTs have moved, and moving NFTs has a budget (1 XLM each, 2 XLM in total) that never touches what the new courier needs. If the courier is empty anyway, any other courier from the same words that holds XLM is offered right there and, on testnet, **Fund with friendbot**. A testnet transaction that needs more XLM than the courier has gets it from friendbot first.
- **Courier rotation:** STEQ first says what will change (a new address, and about 1.1 XLM that stays on the old account) and asks for the wallet password, so nobody rotates by accident. Then it derives the next courier. On mainnet one click, an empty field, **Cancel** and a wrong password changed nothing, and the right password rotated it ([`003f3aca…36b1`](https://stellar.expert/explorer/public/tx/003f3aca606a558be92a00916101bf458fcb6dcb776ddf9d175805fd9dd836b1)). Tokens and NFTs on the old one go into the vault, its XLM goes to the new one, and anything that could not be moved is named. The vault address never changes.
- **Reinstalling, or a second browser:** the words are enough. Which courier is in use is stored in the browser only, so the wallet works it out from the ledger, where a rotation leaves a clear trail: the payment that empties the old courier is the one that creates the next (`core/couriers.mjs`; `npm run e2e:courier` checks it on testnet). If the courier is rotated in one browser, the others follow. Restored words that are already in use on mainnet open there.
- **Money sent to an old courier address** (an exchange that still has it saved) is not lost from view: XLM and listed tokens with a trustline show up on the home screen, and **Move it here** brings the tokens into the vault and the XLM to the courier in use.
- **Settings (gear icon):** seed phrase reveal (password), vault key change (password before any new words are made, and again to sign), auto-lock, password change (every seed is sealed again under the new password in one write; the words stay the same), address book, connected sites, spending permissions, network, courier rotation (password) and USDC receiving, contract addresses and version, and a wallet reset that needs the password plus typing RESET.
- **Address book:** save addresses with a name (Settings, or right after a send). The Send screen picks from it and shows the contact's name on the review. Saved contacts skip the first-time warning, and a new address that starts and ends like a saved contact is refused when saving and flagged in red when sending to it.
- **dApps:** see [Connect to dApps](#-connect-to-dapps-sep-43). Approval window per request, connected sites in Settings.
- **Token pages:** tap any asset for its own screen: price chart (24H / 7D / 30D, with a hover readout), 24h change, volume and liquidity, the token contract and issuer with explorer links, your vault and courier balances, Send / Receive / Swap already set to that token, and your activity in it. The chart is built from trades on the Stellar network itself (Horizon trade aggregations over the order books and classic liquidity pools), priced in USD through the token/USDC pair, or token/XLM x XLM/USDC when that pair trades more. No price API and no key. Tokens that exist only as contracts have no such trade history and say so; testnet shows no chart, because its trades are play money.
- **NFTs:** a gallery of the NFTs in your vault (SEP-50 / OpenZeppelin `NonFungibleToken` contracts). Collections are found from `transfer` and `mint` events to the vault, or added by contract address; token ids come from the enumerable `get_owner_token_id`, metadata and images from `token_uri`. Sending an NFT is a vault call signed with ML-DSA-87, with the same decoded review as a payment. See [NFTs](#-nfts).
- **Launchpad and STEQ DEX:** the full page view's **Launchpad** tab launches tokens, trades them on their bonding curve or STEQ DEX pair, manages liquidity and dev fees, each action decoded and signed by the vault with ML-DSA-87. See [Launchpad and STEQ DEX](#-launchpad-and-steq-dex).
- **DeFi:** the full page view's **DeFi** tab lists Aquarius' liquidity pools with what they hold and earn, sorted into stable, volatile and concentrated ones, each with charts of the last 7 days; it adds two tokens from the vault (in a concentrated pool between two prices you choose), takes them out and claims trading fees and rewards, each action decoded and signed by the vault with ML-DSA-87. See [DeFi: liquidity in Aquarius pools](#-defi-liquidity-in-aquarius-pools).
- **NFT marketplace:** the full page view's **NFT Marketplace** tab lists collections (floor, listed, sales, volume) and active listings, and lets you buy, list for XLM or USDC, reprice and cancel. Each action shows the decoded calls and is signed by the vault with ML-DSA-87. See [NFT marketplace](#-nft-marketplace).
- **Swaps:** through the [Soroswap](https://soroswap.finance) router (`swap_exact_tokens_for_tokens`), the [Aquarius](https://aqua.network) router (`swap_chained`), the [SushiSwap v3](https://www.sushi.com) router (`swap_exact_input`, concentrated liquidity, mainnet) or a [Curve](https://stellar.curve.finance) StableSwap pool (`exchange`, stablecoin pairs, mainnet), straight from the vault. All four are called directly (no API key, no backend). The quote asks each of them for the direct pair and for one hop through XLM or USDC, and keeps the single best route; a route never mixes protocols. The vault signs one ML-DSA-87 authorization that covers the router call and the token transfer into the pool; the review screen shows the protocol, the route and both calls, decoded.
  - Max slippage: 0.1%, 0.5% (default) or 1%, or a custom value up to 5%. Above 1% the wallet warns. The last choice is remembered. The minimum output is enforced on chain by the router, so a worse price fails instead of filling.
  - A quote is valid for 30 seconds, then the button turns into **Refresh quote**. The signed authorization itself expires after about 5 minutes (60 ledgers) and the router call carries a 5 minute deadline.
  - Price impact is measured against a quote for 1/1000 of the amount. Above 1% it is flagged; above 5% you must tick a confirmation box.
  - **Price guard (mainnet):** the pool price is checked against the median of Reflector, RedStone and Chainlink. Each feed has a freshness limit (Reflector 30 minutes; RedStone and Chainlink 26 hours, because their stablecoin feeds only update on a 0.5% move or once a day); stale feeds are dropped and shown crossed out. More than 2% below the median, or oracles disagreeing with each other by more than 2%, needs a confirmation tick. Fewer than two fresh feeds for a token is called out. A token without any oracle feed (AQUA) is swapped without the check, and the review says so. Testnet has no oracles.
  - **Tokens and routes:** mainnet XLM, USDC, EURC, AQUA, USTRY, BLND, BLNT, DAWG, XTAR, CARBON, LIBRE, USDT0, PYUSD, USDY, USDGLO, USDx, yUSDC, yXLM, CETES, BTC, ETH, XRP, VELO, SHX, XRF and SolvBTC; testnet XLM and USDC (Soroswap and Aquarius) and Soroswap's test tokens EURC, XTAR and XRP (Soroswap only). The mainnet tokens come from Soroswap's official token list (v1.6.3, 57 tokens). Each one was checked on mainnet with a 50 XLM round trip (XLM to the token and back) through the best of Soroswap and Aquarius, and only tokens that gave back at least 85% were added. SolvBTC (a Soroban-only token with 8 decimals) comes from Sushi's Stellar token list and passed the same check; SUSHI and xSolvBTC from that list have no XLM or USDC route and are left out. Tokens such as USDT0, PYUSD, BTC and ETH have no usable Soroswap pool and trade through Aquarius only. BTC, ETH and XRP here are wrapped classic assets from their named issuers, priced against the real asset by the oracles, so a depeg shows up as a warning. SODAX stock tokens use a separate cross-chain system and are out of scope. The review shows the route (for example `XLM → USDC → USDT0` on Aquarius). The token picker has search and accepts a pasted contract address; the asset list shows only the tokens you hold (XLM and USDC always), so every row has a price; every token can still be picked in Swap and Receive.
- **Strict CSP:** no remote code (scripts only from the package), fonts bundled locally. Host permissions are limited to the Stellar RPC servers, Horizon and friendbot; images and NFT metadata may load from any https host, because NFT contracts point to their own. The content script and `inpage.js` are about 1 KB each and only pass messages, with the time of the last click or key press on the page (not where or which).
- **A slow network:** every transaction carries the last ledger that can take it, 12 ledgers after it was made, about a minute. STEQ waits until it is in or can never get in any more, so "sent" and "not sent" are both certain. It is noted before it leaves: if the browser is closed meanwhile, STEQ looks it up at the next start and writes into the history what became of it. Until then STEQ sends no other vault transaction, so nothing is paid twice because the first one only looked lost (`core/network.mjs`). A busy network can also drop a transaction it has already taken, so STEQ hands the very same one over again every few seconds; it keeps its hash, so it can never run twice. A transaction signed for a website is sent by the site itself, so this does not cover it; STEQ only looks for it on the ledger before it makes the next one. Tried in Chrome on testnet with transactions that were held back for 40 seconds, never delivered, or delivered after the browser had been closed, and on mainnet too (see [Live on mainnet](#-live-on-mainnet)).
- **RPC load:** balances for all tokens come from one `getLedgerEntries` request per address (account entry, trustlines and token balance entries) instead of one simulation per token. Public RPCs answer bursts with HTTP 429, so requests run at most four at a time, a 429 or 5xx is retried with backoff, a node that has not answered after 20 seconds is left for the next one, and mainnet falls back across six public endpoints that need no API key (sorobanrpc.com, Lightsail, Gateway.fm, Ankr, Creit Tech, OnFinality), each checked with balance reads, simulations, oracle reads and event queries. Searching for transfers is the slowest question a node gets, so it runs in small pieces next to everything else, two at a time, and remembers how far it came. The number of the newest ledger, which every signature and every transaction needs, is read from a node's health report (about 200 bytes): the RPC method made for it sends the whole ledger along, up to 3 MB on mainnet. A node often consists of several copies, and one of them can be a ledger behind: an answer from before the wallet's own last transaction is asked for again elsewhere, so a balance or a sequence number is not from before a payment.
- **Pages that open fast:** what a page only shows (marketplace, launchpad, DeFi) is read through a line of its own, up to six requests at a time, and questions that do not depend on each other go out together. When a node takes longer than 0.6 seconds for such a read, a second node is asked the same, and the first good answer counts. An answer from before this wallet's last transaction is not taken but asked for again, up to three times, and a second node that is behind does not count. Everything that gets signed or sent goes the usual way, one node at a time. A page you open again first shows what you saw last, says so, and is replaced as soon as the ledger has answered; every review still reads the ledger anew. What you saw last is kept in the browser's session memory only while the wallet is unlocked. Measured on mainnet on 22 December 2026, the first opening after unlocking, versions 0.5.26 and 0.5.27 in turn, median of four: marketplace 2.0 to 0.8 seconds, DeFi 2.0 to 1.4, launchpad 2.5 to 0.1 (the home screen has already read it by then). Public nodes vary from hour to hour.
- **Prices:** USD values come from the Reflector oracle on mainnet. Tokens Reflector does not carry (AQUA, USTRY, BLND and others) get the last day's average trade price from Horizon, against USDC or through XLM, shown with "≈" so you know it is a market price and not an oracle feed; this runs only for tokens you hold and is cached for ten minutes. Testnet tokens are labelled "test asset" instead of showing a made-up price.

</details>

## ✅ Tests

**227 JavaScript tests** and **81 contract tests** run on every push. The same workflow checks the TypeScript types (the extension's, and its calls into the shared code), runs ESLint, and makes sure that the contracts in `wasm/` are byte-identical to a fresh build and that the ML-DSA-87 test vectors come out unchanged. End-to-end scripts run the whole protocol on testnet, and the mainnet runs are recorded in `deployments/`.

<details>
<summary><b>📖 FULL DETAILS</b>: what each suite covers</summary>

`npm test` runs 227 JavaScript tests: how a website's request is put into words (its text cannot pose as STEQ's), what became of a transaction (waited for as long as it can still go through, a no only after its last ledger, noted before it leaves), which vaults a set of words still controls, that a vault directory entry is signed for one network, one directory and one vault and for nothing else, that a node which does not answer is not taken for an empty directory, testnet's own fee rules (a fee bump for fees above 429 XLM, free XLM from friendbot, and that none of it can happen on mainnet), payments with a memo (sent letter for letter, never twice, and what happens when the network refuses or loses one), which addresses look like an exchange's, contracts that are not wallets, tokens that only borrow a name, transfers and spending permissions read from events in every form contracts write them, taking a permission back, finding the courier in use from the ledger alone (after many rotations, with money on old couriers, with words from another wallet), a network node that sends back something else to sign than the wallet asked for (another call, the same one twice, a payment by the courier next to it) gets nothing signed, for a payment, a swap or a key change, a contract that behaves differently between the preview and the signature gets nothing signed either, what moving NFTs may cost when the courier changes, spending permissions found inside a site's request, a busy or lagging network node is retried and never mistaken for a missing account, one that never answers is left for the next and cannot turn a payment that went through into a failed one, a slow one gets a second node beside it for what a page shows (never for sending, and an answer older than the wallet's last transaction is asked for again), lists cut into pages, the check that an NFT leaves the courier only by its own transfer (a hidden payment is refused), BIP39 phrases, SEP-0005 courier keys against the official test vectors (including a 12-word phrase from another Stellar wallet landing on the same G address), deterministic ML-DSA-87 vault keys, the `steq/v1` context, the encrypted key store (wrong password, tampering, short passwords), and the authorization checks against fake NFTs (in the marketplace, or dropped into the vault) that try to slip extra transfers out of the vault, the shared fee policy, and the launchpad math the wallet shows (the $3,200 start, 16 times the price and about $48K at graduation, the bonded bar, and adding or taking out liquidity without ever paying out more than was put in), the candles built from trades (every price inside its candle, each candle opening where the last one closed), and Aquarius pools (what is read from the ledger and what is left out, amounts that never exceed the balance, price ranges and how far the price may move, prices and yearly figures, a pool's history and its liquidity by price as the charts show them, and that a deposit, withdrawal or claim that asks the vault for anything else is refused).

`cargo test` runs 81 tests (5 for the NFT contract, 11 for the marketplace, 8 for the vault directory, 28 for the launchpad and STEQ DEX, 4 for launch tokens; see [Launchpad and STEQ DEX](#-launchpad-and-steq-dex)):

- **Vault (20):** valid signatures pass; signatures from another key, over another payload, without the `steq/v1` context, or all zeros are refused; a signature produced by `@noble/post-quantum` (the library the extension uses) verifies in the Soroban host; real signed authorization entries move tokens out of the vault, and replays, changed amounts, changed recipients and forged keys are refused; `rotate_key` and `upgrade` require the vault's own signature; property tests check random payloads and every single-bit flip of a signature.
- **Factory (5):** deterministic addresses, one vault per key, no authorization needed to deploy, stored wasm hash.

Measured on mainnet: an ML-DSA-87 signed transfer uses about **4.8M more CPU instructions** than the same transfer from an Ed25519 account, a small share of a transaction's budget (see [What post-quantum costs](#-what-post-quantum-costs)).

</details>

## 📁 Repository layout

```
contracts/vault     ML-DSA-87 custom account (Rust, soroban-sdk 30)
contracts/factory   vault deployer
contracts/demo-nft  on-chain-art NFT contract (SEP-50 style): STEQ Genesis free mint, STEQ Lattice
contracts/marketplace  NFT marketplace: fixed-price listings in escrow, paged index with no cap, no fees, no admin
contracts/directory    vault directory: finds a vault from its key after a key change (checks vault code, key and signature)
contracts/launchpad    token launchpad and STEQ DEX: bonding curves, graduation, locked liquidity, open LP, dev fees
contracts/launch-token SEP-41 launch token: fixed supply, no admin, no mint
contracts/test-oracle  stand-in for the Reflector oracle on testnet
core/               keys, encryption, signing and wallet operations shared by scripts and the extension, with their types
extension/          Chrome extension (Manifest V3, React, Tailwind)
android-app/        Android app (beta): the extension's screens and wallet service in a small native shell
scripts/            deploy, end-to-end tests (protocol, dApp), mainnet smoke tests, test-vector generator
store/              Chrome Web Store listing text, permission justifications and images
site/               landing page, the /docs and the /demo dApp (Next.js static export); site/lib/steq-module.ts is the Wallets Kit module
wasm/               built contracts (reproducible, checked by CI)
test-vectors/       ML-DSA-87 vectors from @noble/post-quantum
deployments/        contract ids and transaction hashes per network
```

## 📋 Status

Everything described here is built and works today. What is still open:

- The contracts are not audited.
- No token has graduated from the launchpad on mainnet yet. It is proven on testnet, with the same contract code.
- No third-party dApp and no third-party NFT collection has been tried yet.

<details>
<summary><b>📖 FULL DETAILS</b>: the honest list, feature by feature</summary>

Honest list of what exists today and what does not:

- [x] Vault and factory contracts, tested, deployed on testnet
- [x] ML-DSA-87 authorization signing in JavaScript (`core/steq-core.mjs`), proven end to end on testnet
- [x] Chrome extension: create or restore a wallet, lock and unlock, deploy the vault, receive, send, exchange deposits, courier rotation, seed reveal, side panel, popup and full page. Driven end to end in Chrome against testnet.
- [x] Swaps through Soroswap and Aquarius from the vault, with slippage control, price impact and quote expiry. Tested on testnet from the extension (including two-hop routes) and from `npm run e2e:testnet`, and on mainnet with `npm run smoke:mainnet` (XLM and USDC). The mainnet oracle reads and route quotes for EURC and AQUA were checked, and both tokens have been swapped there: AQUA in both directions with `npm run smoke:aquarius`, and EURC to XLM from the extension ([`8653da7a…8d33`](https://stellar.expert/explorer/public/tx/8653da7a20379497452addae4fe40950daf425a7ecac2faba2ac009417bf8d33)). Aquarius quotes and `swap_chained` simulations (XLM to USDC, USDT0, AQUA, BTC and EURC) were checked on mainnet; ML-DSA-87 signed Aquarius swaps from a vault (XLM ↔ USDT0 through two hops, XLM ↔ AQUA) ran on mainnet with `npm run smoke:aquarius`.
- [x] SushiSwap v3 as a third swap protocol (concentrated liquidity, every fee tier quoted), with ML-DSA-87 signed swaps from a vault on mainnet (`npm run smoke:sushi`). It holds the deepest XLM/USDC pool on Stellar and wins quotes for tokens such as BLNT.
- [x] Curve StableSwap as a fourth swap protocol for stablecoin pairs: pools read from the Curve factory, quoted with `get_dy`, ML-DSA-87 signed USDC ↔ USDT0 swaps from a vault on mainnet (`npm run smoke:curve`). On USDT0/USDC it beats the other venues by a few hundredths of a percent up to about 10,000 USD; larger trades still go to Aquarius.
- [x] dApp connection (SEP-43 `window.steq`, Stellar Wallets Kit module, approval window, connected sites), tested on testnet from Node (`npm run e2e:dapp`), and in Chrome on testnet and mainnet: transfers and an NFT mint on the `/demo` page, a spending permission and `signAuthEntry` asked for by a script in a web page. Not yet tried against third-party dApps.
- [x] Address book with lookalike protection.
- [x] Bring your Freighter (now Varial) wallet, or any other Stellar wallet with a seed phrase: 12 or 24 SEP-0005 words restore with the old G address as courier, and **Move everything** sweeps its spare XLM and the tokens STEQ lists into the vault. Run on mainnet with `npm run smoke:migrate`.
- [x] Token pages with price charts built from on-network trades (Horizon) and an NFT gallery with ML-DSA-87 signed NFT sends, tested on testnet (`npm run e2e:nft`). STEQ Genesis is live on mainnet and was minted from a vault there (`npm run smoke:nft`); no third-party SEP-50 collection on mainnet has been tried yet.
- [x] Vault key change from Settings, keeping the vault address, with an on-chain vault directory (entries signed by the key itself) so the new words alone find the vault: run on testnet and mainnet (`npm run e2e:rotate`, `npm run smoke:rotate`) and driven in Chrome on both, including a restore from the new words only in another browser profile.
- [x] NFT marketplace (no fees, escrow, listings read from contract storage) in the full page view, run end to end on testnet and mainnet with two vaults (`npm run e2e:market`, `npm run smoke:market`), driven in Chrome on testnet (buy and list), and run once more with the extension on mainnet (list, new price, cancel, buy). No third-party collection has been traded on it yet.
- [x] Token launchpad and STEQ DEX in the full page view: launches, trades, dev fees and fee redirection run on mainnet with two vaults (`npm run smoke:launchpad`), and USDC and EURC pools checked to start at $3,200. Graduation, STEQ DEX liquidity and trading run on testnet (`npm run e2e:launchpad`) on the same contract code, and the extension was driven through all of it in Chrome on testnet. No token has graduated on mainnet yet.
- [x] Liquidity in Aquarius pools from the vault (**DeFi** tab in the full page view), stable, volatile and concentrated: adding, taking out and claiming AQUA and trading fees run end to end on testnet (`npm run e2e:aquarius`), and driven through the extension on testnet and, with a few cents, on mainnet.
- [x] Mainnet deployment: factory live, vault deploy, ML-DSA-87 transfer, replay refusal and Soroswap swaps verified on mainnet with small amounts
- [x] Published on the [Chrome Web Store](https://chromewebstore.google.com/detail/coihgecnnlccfahoaheggkbjhjhmgnkn) after Google's review (listing text, permission justifications, screenshots and the privacy policy are in `store/` and `site/app/privacy`).
- [x] Payments to exchanges: a memo (text or ID) or an `M...` address, the check for a forgotten memo, refused token contracts, and tokens STEQ does not list. Driven through the extension on testnet, including payments stopped halfway, finished later and taken back. On mainnet the checks and the previews ran against real exchange addresses, and a payment with a memo from a vault was credited by an exchange.
- [x] Android app (beta) from the extension's own source: wallet, vault, payments, swaps, NFTs, marketplace, launchpad, STEQ DEX, Aquarius pools and the vault key change, run at phone size on testnet and used on an Android phone. No dApp connection yet, and not in the Play Store.
- [x] Spending permissions listed and taken back, for tokens and for NFTs, driven through the extension on testnet.
- [x] Incoming transfers in the Activity tab, for every token, listed or not, read from token transfer events (Protocol 23 makes classic payments emit them too, so exchange deposits to the courier appear). Public RPCs keep about 7 days of events and refuse large ranges, so the wallet scans in small chunks, starts about a day back on first use and caches what it found per vault. After a longer break it catches up two days at a time, as far back as the nodes remember.
- [x] Address-poisoning warnings: an incoming transfer from an address that starts and ends like one you have used (same first and last 4 characters) is flagged, and so is dust from unknown senders. Sending to such a lookalike shows a red warning on the review screen. This was found on our own mainnet courier: seconds after the deployer funded it, a 0.0001 XLM transfer arrived from `GDEQMF2Q…F6Y4`, imitating the deployer `GDEQDBAW…F6Y4` ([tx](https://stellar.expert/explorer/public/tx/e6b8661247c2413f7761c64732e01724c6e5eae50840b47e87a593ee13d1980a)).

</details>

## 🛡️ Threat model

- ✅ **Protected:** a quantum computer that breaks Ed25519, replayed signatures, NFT contracts that ask for more than you agreed to, a dev who wants to pull launchpad liquidity, a contract upgrade by anyone else.
- ⚠️ **Partly:** malicious websites, broken nodes, lookalike addresses, a stolen or unlocked computer, tokens inside a liquidity pool.
- ❌ **Not protected:** malware on the computer, a phished seed phrase, a bug in the contracts, which are not audited.

<details>
<summary><b>📖 FULL DETAILS</b>: each threat, and why</summary>

What STEQ protects against, and what it does not. ✅ protected · ⚠️ partly · ❌ not protected

| Threat | | Why |
|---|---|---|
| A quantum computer breaks Ed25519 and derives the courier's key from its public key | ✅ | The attacker gets the courier: the fee money on it (the wallet keeps about 4 XLM there) and the power to pay fees. Every unit in the vault still needs an ML-DSA-87 signature, which a quantum computer is not known to forge. Rotate the courier and carry on. |
| "Harvest now, break later": public keys recorded on chain today | ✅ | The vault's public key is ML-DSA-87, so recording it gains nothing. Only the courier's Ed25519 key is exposed, with the limits above. |
| Someone replays a vault signature | ✅ | The signed payload includes the network id, a single-use nonce, an expiration ledger and the full call tree, so a signature is good for one call, once, on one network. |
| A malicious site asks the wallet to sign | ⚠️ | Every request opens an approval window that decodes the calls (amounts, recipients, swap minimums) from the transaction itself, and shows what they can take out of the vault apart from any text the site put into them. A request that would let someone take tokens or NFTs later (`approve`, `approve_for_all`, also when nested in another call) is titled **Approve spending** and says who, how much and for how long; Settings lists the ones still open and takes them back. Calls into the vault contract (`rotate_key`, `upgrade`), calls that need the courier's own authorization and calls that need other signers are refused before signing. A user can still approve a harmful but clearly described transfer. |
| A fake NFT contract in the marketplace tries to take extra funds during a purchase | ✅ | For every marketplace action STEQ knows exactly which calls the vault should authorize (the marketplace call and, for a purchase, the one payment to the seller). If simulation returns anything more, such as a hidden transfer requested by the NFT contract, STEQ refuses to sign. Tested on testnet with a deliberately malicious NFT. Lookalike collections are hidden by default and marked as unknown in the "All" view; collections that use the STEQ name or whose purchase would take a hidden payment are moved into a collapsed **Spam listings** section. |
| Someone drops a scam NFT into the vault, hoping the owner sends it on | ✅ | Anyone can send an NFT to any address, and the wallet lists what arrives. When the vault sends an NFT, STEQ signs only the transfer itself; if the NFT contract asks the vault for anything more, such as a hidden payment, STEQ refuses to sign. The wallet also tests every NFT that arrives and moves suspected scams (hidden payments, fakes using the STEQ name) into a collapsed **Spam NFTs** section at the bottom, with their pictures hidden until opened. Tested on testnet with a deliberately malicious airdrop. |
| A malicious or broken RPC node | ⚠️ | The wallet builds each call itself. What the vault's key signs comes back from a node, so right before signing STEQ compares it with that call: the same contract, function and arguments, once, and nothing asked of the courier. Anything else is refused, so a node cannot change what is signed. (What a website asks for is shown call by call in its approval window.) Fees follow one policy (`core/fees.mjs`): every preview shows the maximum the courier can be charged, and the courier refuses to sign a transaction that allows more than was approved. If the fee went up in the meantime, nothing is sent and the wallet asks first; the user can pay the new fee or cancel. After sending, the wallet shows what the network actually charged. Swap minimums are enforced by the pool contracts and, on mainnet, the pool price is checked against three oracles. A node could still show wrong balances or refuse to relay. |
| Address poisoning (lookalike addresses in history) | ⚠️ | Lookalike senders and tiny transfers from unknown addresses are flagged, and the address book warns on near matches. The user still decides what to paste. |
| A stolen laptop, wallet locked | ⚠️ | The seed phrase is encrypted with AES-256-GCM under an Argon2id key, with growing delays after wrong passwords, on the lock screen and on every screen that asks for the password (show words, key change, courier rotation, reset). A weak password can still be brute-forced offline. |
| The wallet is left unlocked, or someone looks at the screen | ⚠️ | Auto-lock counts only what the user does: the automatic balance refresh no longer keeps the wallet unlocked (it did before 0.4). Revealed recovery words (Settings, Backups: password, then a warning, then the words blurred until clicked) hide by themselves after 60 seconds, or as soon as the user switches tab or window, the panel loses focus, the wallet locks, or the account or network changes; showing them again needs the password. Words copied with **Copy Seed** can be read by other programs until the clipboard is emptied, and a clipboard history (Windows has one, if turned on) can keep them: paper is safer. |
| Something reads the browser's memory while the wallet is unlocked | ⚠️ | Only the seed of the account in use is opened at unlock; other imported seeds stay sealed until the password is entered again (switching to such an account asks for it). The open seed is kept in session memory encrypted with AES-256-GCM under a non-exportable key made at unlock, never as plain words, and locking deletes the key and overwrites the derived seeds with zeros. Each sealed phrase is bound to its session and seed (AES-GCM additional data), the session checks its own last-activity time before every use (so a late auto-lock alarm, for example after sleep, does not leave it open), and a key left behind by a crash is deleted when the browser starts. Importing a seed checks for duplicates by comparing public courier addresses, without opening any other seed. Code running inside the extension itself could still use the session: this shortens exposure, it is not a wall. |
| Tokens put into a liquidity pool (DeFi tab) | ⚠️ | The vault signs exactly the reviewed amounts and the minimum, and the pool shares or price ranges belong to the vault, so nobody else can take them out. But what is in a pool is held by Aquarius' contracts, which STEQ does not control, and it moves with the prices of the two tokens. A price range that the price has left earns nothing. |
| A token's dev pulls the liquidity ("rug pull") | ✅ | Launchpad pools have no withdraw function, and the liquidity a token graduates with belongs to nobody, so it is locked forever. Liquidity providers can take out only their own share. The dev can still sell the tokens they bought, capped at 5% of the supply at launch. |
| A launchpad token poses as a real asset or another token | ⚠️ | Tickers of real assets are reserved and every ticker can be launched once; logos and descriptions are written once and never change. Names are free text, so a name can still look like another project's. |
| A malicious contract upgrade | ✅ | There is no admin. `upgrade` and `rotate_key` need the vault's own ML-DSA-87 signature. |
| Malware on the computer, or a phished seed phrase | ❌ | The seed phrase derives the ML-DSA-87 key. Whoever has them owns the vault, as with any wallet. If you notice first, **Change vault key** moves the vault to new words in one transaction and the leaked words stop working, without moving any funds; it is a race, not a defence against an attacker who acts first. |
| A bug in the contracts | ❌ | The contracts are not audited. Keep amounts small on mainnet. |

</details>

## 🔒 Security notes

- The contracts have **not been audited**. Use small amounts on mainnet.
- Network-level transaction signatures on Stellar are Ed25519 by protocol; STEQ cannot change that. It keeps every unit of value behind ML-DSA-87 and leaves only fee money in Ed25519 hands.
- Signing uses `@noble/post-quantum` in JavaScript and verification the Soroban host's own FIPS 204 ML-DSA-87 verifier on chain. `@noble/post-quantum` has not been independently audited yet (its author self-audited version 0.6.1); STEQ's tests check that its ML-DSA-87 signatures verify inside the Soroban host, and that tampered ones do not.
- See [SECURITY.md](SECURITY.md) for the security model in short and how to report a vulnerability.

## 📄 License

MIT

Token logos in `extension/public/tokens/` come from [web3icons](https://github.com/0xa3k5/web3icons) (MIT), [MetaMask contract-metadata](https://github.com/MetaMask/contract-metadata) (ISC), Solv's [brand resources](https://github.com/solv-finance/solv-resources) and, for USTRY, BLNT, DAWG, XTAR, CARBON, LIBRE, USDx, yXLM and XRF, each project's own published logo; see the folder's `NOTICE.txt`. They ship inside the extension, so drawing them makes no network request. Tokens without a bundled logo show a lettered badge.

Launchpad and pool charts are drawn with [TradingView Lightweight Charts™](https://www.tradingview.com/lightweight-charts/) (Apache-2.0), Copyright (c) 2025 TradingView, Inc. https://www.tradingview.com/. The data comes only from each token's own on-chain trades; nothing is sent to TradingView.
