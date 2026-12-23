# Chrome Web Store listing

Everything the Chrome Web Store developer dashboard asks for, ready to paste. Images are in `store/images/`.

## Store listing tab

**Name** (from the manifest): STEQ Wallet

**Summary** (from the manifest, max 132 characters):
Post-quantum Stellar wallet. Funds sit in a Soroban smart account that only obeys ML-DSA-87 signatures.

**Category:** Tools (or Productivity)

**Language:** English

**Description:**

```
STEQ is a self-custodial Stellar wallet built for the post-quantum era.

Your funds live in a vault: a Soroban smart account that only accepts ML-DSA-87 signatures (NIST FIPS 204), verified on chain by Stellar Protocol 30. A separate Ed25519 account, the courier, pays the network fees and has no power over the vault. A quantum attack on classic Stellar keys cannot move what is in your vault.

WHAT YOU CAN DO
• Create or restore a wallet from 24 words, with several accounts per wallet
• Coming from Freighter? Enter its 12 or 24 words: your old address becomes the courier, and one tap moves its XLM and every token STEQ lists into the vault
• Send XLM, USDC and more than 20 other Stellar tokens straight from the vault, with live prices
• Swap at the best quote across Soroswap, Aquarius, SushiSwap v3 and Curve. On mainnet the price is checked against Reflector, RedStone and Chainlink
• Aquarius liquidity pools: add, take out and claim from the vault, with price, volume and liquidity charts
• Token launchpad: launch a fixed-supply token in one transaction and trade it from the vault. Graduation to the STEQ DEX is proven on testnet with the same contract code; no token has graduated on mainnet yet
• NFTs: see, send, buy and sell them with no marketplace fee, and mint a free STEQ Genesis NFT
• Exchanges, both ways: receive through the courier address, and send with the memo your exchange gives you
• Seed phrase exposed? Change the vault key to 24 new words. Same address, same balances, same NFTs, and the XLM on your old couriers comes along

SEE WHAT YOU SIGN
• Every review is decoded from the simulated transaction, not from the form you filled in
• A website's request opens its own window: who is asking, what can leave your vault and the highest fee you can pay
• Spending permissions come with a clear warning. Settings lists them and takes them back
• Warnings for lookalike addresses, dust and tokens that only borrow a known name. Scam NFTs go to a separate Spam section

NO GUESSING ON A SLOW NETWORK
• Every payment ends as sent or not sent, even if you close the browser while it is on its way

SECURITY
• Your words are encrypted on your device with Argon2id and AES-256-GCM, and keys never leave the extension's background worker
• Backups show your words only after your password and hide them again after 60 seconds. Copied words are cleared from the clipboard after 30 seconds, or when you come back to STEQ
• Auto-lock, and growing delays after wrong passwords
• STEQ refuses NFT transfers that ask for more than the NFT, and payments to a token's own contract
• Websites can never use the courier's authorization or call the vault contract itself
• No account, no server, no analytics, no remote code
• Open source (MIT): https://github.com/muammeryldrm42/STEQ-WALLET

FOR DEVELOPERS
• window.steq (SEP-43) and a module for Stellar Wallets Kit

Side panel and full-page view, mainnet and testnet. The contracts are open source and live on Stellar mainnet. They have not been audited, so start with small amounts.
```

**Screenshots** (1280×800): `01-vault.png`, `02-swap.png`, `03-launchpad.png`, `04-dapps.png`, `05-key-change.png`. Taken with 0.5.33 on mainnet with a small test wallet.

**Small promo tile** (440×280): `promo-small-440x280.png`

**Marquee promo tile** (1400×560, optional): `promo-marquee-1400x560.png`

**Store icon** (128×128): `icon-128.png`

**Official URL / Homepage:** https://steqwallet.vercel.app

**Support URL:** https://github.com/muammeryldrm42/STEQ-WALLET/issues

## Privacy tab

**Single purpose:**

```
STEQ Wallet is a self-custodial wallet for the Stellar network: it holds the user's keys locally and lets the user view balances, send, receive and swap Stellar assets from a post-quantum (ML-DSA-87) smart-account vault, and approve signature requests from Stellar websites.
```

**Permission justifications:**

| Permission | Justification |
| --- | --- |
| `storage` | Stores the encrypted recovery phrase, settings, address book, connected sites and transaction history locally on the device. While unlocked, `chrome.storage.session` keeps only the active account's phrase, in memory and encrypted with a session key; IndexedDB holds that non-exportable session key until the wallet locks. |
| `sidePanel` | The wallet's main interface opens in Chrome's side panel. |
| `alarms` | Locks the wallet automatically after the inactivity period the user chose. |
| Host permissions (Stellar RPC servers and friendbot) | The wallet reads balances and contract state and submits transactions through public Stellar RPC servers (mainnet.sorobanrpc.com, rpc.lightsail.network, stellar.api.onfinality.io, soroban-rpc.mainnet.stellar.gateway.fm, soroban-rpc.creit.tech, rpc.ankr.com, soroban-testnet.stellar.org, soroban-rpc.testnet.stellar.gateway.fm). friendbot.stellar.org gives testnet accounts free test XLM: on request, or when a testnet transaction needs more than the account has. No other hosts are contacted. |
| Content script on https pages (and localhost) | Adds `window.steq`, the standard Stellar wallet interface (SEP-43), so websites can ask the user to connect and to sign. The script does not read or change page content; it only forwards a site's request to the wallet, which shows an approval window. Without it, Stellar dApps could not reach the wallet. |
| `horizon.stellar.org`, `horizon-testnet.stellar.org` | Stellar's public Horizon servers: trade history for a token's price chart, and the recent trade price of held tokens the Reflector oracle does not cover. Price requests name the token, never the user's address. If the courier address has trustlines (for example an imported wallet), its public balances are read too, so the wallet can name assets it does not list. When the user sends to a classic address without a memo, the latest public payments of that recipient are read, so the wallet can warn when it belongs to an exchange that needs a memo. |
| NFT images and metadata (any https host in the content security policy) | The NFT gallery shows images and metadata from the address each NFT contract publishes (`token_uri`). The bundled testnet demo collection keeps both on chain; other collections can point to any https or IPFS host. Only loaded when the user opens the NFTs tab; scripts stay limited to the package. |
| Remote code | No. All code is in the package; the content security policy forbids remote scripts. |

**Data usage** (check these boxes):

- Personally identifiable information: **No**
- Health information: **No**
- Financial and payment information: **Yes** (wallet balances and transactions are shown to the user; they are public blockchain data and stay on the device, apart from the RPC requests needed to read and submit them)
- Authentication information: **Yes** (the encrypted recovery phrase and password-derived key, stored only on the device)
- Personal communications, location, web history, user activity, website content: **No**

Certify:
- I do not sell or transfer user data to third parties, outside of the approved use cases ✔
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose ✔
- I do not use or transfer user data to determine creditworthiness or for lending purposes ✔

**Privacy policy URL:** https://steqwallet.vercel.app/privacy (the page is in `site/app/privacy/page.tsx`)

## Distribution tab

- Visibility: Public (or Unlisted while testing)
- Regions: all

## Notes for review (optional "Additional information" field)

```
STEQ is a non-custodial crypto wallet for the Stellar network. To try it without funds: open the side panel, create a wallet, keep the default Testnet network, press "Fund with friendbot", then "Create vault". Send and Swap work on testnet. Source code: https://github.com/muammeryldrm42/STEQ-WALLET
```
