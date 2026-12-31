# Changelog

STEQ Wallet was started from zero for **Stellar Hacks: Full Orbit** and built after submissions opened (14 December 2026). The first commit in this repository is the first code of the project; there was no earlier version. Dates follow the commit history (UTC+3).

This file is a short summary. Every claim, contract address and mainnet or testnet transaction is in the [README](README.md), with the records in `deployments/`; [AGENTS.md](AGENTS.md) has the commands to verify them.

## Extension security, built up over the week

How the wallet protects keys and signatures, with the day each part landed. Details are in the README's extension section and threat model.

- **14 Dec, keys at rest and in use:** the seed phrase is encrypted with AES-256-GCM under an Argon2id key, with growing delays after wrong passwords. Keys and signing live only in the background service worker; UI pages only send requests. Auto-lock (15 minutes by default), strict Content Security Policy with no remote code, every vault signature limited to one network, one use and about 5 minutes (60 ledgers), and the `steq/v1` signing context.
- **14 Dec, what you see is what you sign:** the review screen is decoded from the simulated authorization tree, not from the form.
- **15 Dec, dApps and addresses:** every site request opens an approval window that shows the origin from Chrome, never from the page. Sites cannot call the vault contract itself, use the courier's authorization or ask for other signers. Address book with lookalike protection, address-poisoning warnings on incoming transfers and dust.
- **15 Dec, price guard:** mainnet swaps are checked against the median of Reflector, RedStone and Chainlink, with a confirmation step when the price is off or the oracles disagree.
- **18 Dec, exact authorization:** for NFT sends and marketplace actions the wallet knows exactly which calls the vault should authorize and refuses to sign if simulation asks for more (a hidden payment from a fake NFT contract, for example). Suspected scam NFTs are moved into a collapsed Spam section with their images hidden.
- **18 Dec, one fee policy:** every preview shows the maximum fee the courier can be charged, the courier refuses a transaction that allows more, and if the fee went up the wallet asks again instead of sending.
- **18 Dec, session hardening:** auto-lock counts only what the user does, revealed recovery words sit behind the password, start blurred and hide by themselves after 60 seconds or when focus leaves, only the active account's seed is opened and kept encrypted in session memory under a non-exportable key, and seeds are overwritten on lock.
- **19 Dec, launchpad safety:** launchpad actions are signed only when the authorization tree matches the review exactly, fee redirects are refused to accounts that cannot receive the asset, tickers of real assets are reserved and token info can never be changed after launch.

## 31 December: docs on the website

- **[steqwallet.vercel.app/docs](https://steqwallet.vercel.app/docs)** explains STEQ in 24 short pages: how it works, installing it, the first steps on testnet and mainnet, receiving, sending and swapping, tokens and history, accounts, bringing an existing wallet, the courier, using STEQ on websites, NFTs, the launchpad, Aquarius pools, the Android app, fees, words and password, changing the vault key, connecting a website, the contracts, what the wallet's messages mean, and a glossary.
- The menu shows every topic with its headings, Previous and Next lead through all of them, and it fits a phone.
- The menu on the home page has a Docs button and stays in one row on tablets.
- The [privacy policy](https://steqwallet.vercel.app/privacy) covers the Android app too.
- The extension, the Android app and the contracts did not change.

## 30 December: Android app (beta)

- **STEQ is an Android app too.** The same screens, vault and recovery words as the extension, on mainnet and testnet: send, receive, swap, NFTs and the marketplace, the launchpad and STEQ DEX, Aquarius pools and the vault key change. Connecting to websites comes later. The APK is under [Releases](https://github.com/muammeryldrm42/STEQ-WALLET/releases), for Android 8 and later.
- **Built from the extension's own source.** The new folder [`android-app`](android-app/README.md) holds a small native shell. The screens and the background file of the extension run in it unchanged, the background file in a web worker. Two short files stand in for the Chrome functions they use, and a small Java part does the storage, the clipboard, the back button and the lock alarm.
- **Made for the phone.** The back button closes a window, then goes back to the wallet, then leaves the app. The name and the buttons fit in one row, and the clock, the battery and the camera hole no longer cover the page when the phone is turned sideways.
- **The auto-lock works in the background.** Android stops the timers of an app that is not in front, so STEQ sets one of Android's own alarms. If the wallet does not answer it, the app ends itself.
- **The screen is private.** No screenshots or screen recording, no other app can draw over the wallet (Android 12 and later), and the keyboard is asked not to learn what is typed. Copied recovery words are marked as sensitive and taken off the clipboard again. The app is left out of Android's backups.
- **How it came about:** a first version on 29 December could use testnet only. Mainnet came after it had been tried on a phone, and the points of a security check of the app were closed on 30 December, before it was published.
- Tried at phone size on testnet from the first start to a vault key change, and on an Android phone. The extension and the contracts did not change.

## 27 December: extension 0.5.43

- **STEQ opens in browsers without a side panel.** Some browsers take Chrome extensions but have no side panel, and there a click on the STEQ icon did nothing. It now opens the popup, and Settings leaves out the switch to a side panel that is not there.
- **Website requests where there is no second window.** A browser on a phone cannot open one, so STEQ asks in a tab there, and goes back to the site after the answer.
- In Chrome on a computer everything opens as before. Only the extension changed, no contract. Tried on testnet in Chrome as it is, and with the side panel and the windows taken away: from the first start to a signed payment on a website.

## 26 December: extension 0.5.42

- **New words always open the right vault.** After a key change the new public key is on the ledger, and anyone can have the factory open an empty vault for it. New words entered in another browser then showed that empty vault instead of yours. Nothing could be taken: the money stayed where it was, and only your words open either vault. STEQ now asks the vault directory first, where only the owner of a key can write. A browser that already remembered the empty vault finds the right one by itself.
- **The words of every change are recognised.** After two key changes, the words of the first change offered to create a new vault. STEQ now says that the vault answers to newer words, as it already did for the words the vault was made with, also when somebody who has seen them lists a vault of their own under them.
- Tried on testnet in Chrome with a stranger's vault in the way, before and after the correction. Only the extension changed, no contract.
- The built extension is also a zip under [Releases](https://github.com/muammeryldrm42/STEQ-WALLET/releases), for anyone who does not want to use the Chrome Web Store.

## 26 December: extension 0.5.41

- **STEQ can open as a popup window.** **Switch to popup** in Settings makes the toolbar icon open a small window under it instead of the side panel, and **Switch to side panel** goes back. The side panel stays the default.
- **Recovery words are safe from a closing popup.** Chrome closes a popup at the first click next to it. So from there the setup, Backups, Change vault key and Import a seed phrase open in a tab. A payment you have signed goes on after the popup is closed.
- **"Move everything" fits the side panel.** Next to a long amount the button stuck out on the right.

## 26 December: extension 0.5.40

- **Enter imports or saves an account.** In "Import a seed phrase" and "Rename account" the Enter key pressed Back: the words or the name you had typed were gone and nothing was saved. It now does the same as the button on the right.
- **The password meter sees through easy passwords.** It counted length and kinds of characters, so "Password123!" came out as Strong. It now estimates how soon a guessing tool gets there: known words, names, years and keyboard rows count for little, random characters and several random words for much. It only tells, no password is refused.

## 25 December: extension 0.5.39

- **Token cards on the launchpad use their full width.** Chrome had pushed what is inside them to the left: trades and volume stood in the middle of the card, and the bar to graduation was tiny. A long NFT name now ends in "..." instead of running out of its tile, for the same reason.
- **Activity shows what a graduating buy really cost.** The buy that reaches the graduation line is cut there and the rest stays in the vault. The review said so, but the line in Activity showed the amount that was typed.
- **Any Stellar wallet with a seed phrase can come in.** That worked before (12 or 24 words, SEP-0005); now the restore and import screens say so, and call Freighter by its new name too: Varial.

## 25 December: extension 0.5.38

- **Testnet swaps use Aquarius too.** A quote on testnet now asks Soroswap and Aquarius and takes whichever pays more, as on mainnet. Aquarius has testnet pools for XLM and USDC; the test tokens EURC, XTAR and XRP trade on Soroswap.
- Tried in Chrome on testnet with a new wallet: 20 XLM to USDC went through Soroswap, 3 USDC back to XLM through Aquarius, and what arrived was what the review said. A node that answered wrongly on an Aquarius swap was refused.
- Nothing changed on mainnet or in the contracts.

## 25 December: extension 0.5.37

- **A network node cannot slip anything into a signature.** What the vault's key signs comes back from a node's simulation. For NFTs, the marketplace, the launchpad and pools STEQ already compared it with what it had asked for. Now it does so for everything the wallet does itself, a key change, a send and a swap included: it has to be the very call STEQ built, once. Anything else is refused before the review, and again right before the signature.
- **A token cannot ask the courier for money unseen.** The contract of a token that a stranger dropped into the vault could ask for a payment by the courier next to its own transfer, and the review did not show it. Sending such a token is now refused.
- **A key change says what went wrong** on the "Check your backup" step, and shows that it is working. Before, that step stayed silent when a node did not answer.
- 5 new JavaScript tests (227 in total). In Chrome on testnet a node was made to answer wrongly, before the review and at the signature: nothing was signed but what the review showed. All `e2e` scripts pass on testnet. On mainnet a small test wallet changed its key, and a send of each of the 26 listed tokens and 198 swap routes on all four exchanges were simulated: the check refused none of them.
- `npm run e2e:aquarius` waits for slower nodes, and copes with testnet pools that hold little of a token.

## 25 December: extension 0.5.36

- **A vault key change takes spending permissions back.** A permission given with the old key still worked after the change: tokens could leave the vault without the new words. Now the review lists the open ones, and right after the change STEQ takes them back, signed with the new key. It looks again after the change, so one given at the last moment is found too. If the browser is closed in the middle, it goes on at the next start.
- **What stays open is named** on the last screen: a permission that could not be taken back, or that the network did not answer everything. Settings → Spending permissions is the place to look then.
- **Unlisted tokens say so** in the list of permissions, with their contract, so that a stranger's "USDC" does not look like the real one.
- Tried in Chrome on testnet (five permissions at once, one given after the review, a take-back that fails, nodes that do not answer, a browser closed in the middle, eight permissions of which seven on an unknown contract) and on mainnet with a small test wallet.

## 25 December: extension 0.5.35

- **Rotating the courier asks first.** One click on **Settings → Courier → Rotate courier** used to do it. Now STEQ says what will change (a new address, about 1.1 XLM that stays on the old account, the vault stays the same) and asks for the wallet password. The background worker checks the password, so a request that skips the screen is refused too.
- **The new address is on the screen at once** after a rotation. For a few seconds **Copy** could still give the old one.
- Checked in Chrome on testnet and, with a small test wallet, on mainnet: one click, an empty field, **Cancel** and a wrong password all left the courier as it was.

## 24 December: extension 0.5.34 and a new vault directory

The way from new words to a vault, after a key change, now rests on the new key alone.

- **The key signs for its own entry.** The vault directory leads from the new words to the vault. It used to take an entry on the vault's own authorization. Now it asks for an ML-DSA-87 signature by the key the entry is filed under, over the network, the directory and the vault's address, with a signing context of its own (`steq-directory/v1`), and verifies it on chain.
- **Only the directory contract is new** (mainnet `CBCRH5YM…6LPD`, testnet `CBVPWLEC…YVPF`). The vault, factory, NFT, marketplace and launchpad contracts are the same, byte for byte, and no vault changes its address.
- **A missing entry is written by itself.** If the directory does not list the open vault, STEQ records it (about 0.03 XLM from the courier) and tries again later when that did not work. Vaults whose key was changed with an older version are recorded this way too: open 0.5.34 once in the browser where the vault works.
- **"Add it by address" is gone.** STEQ never asks for a vault address any more. When no vault is found, the restore screen says what to do.
- **STEQ says when the words alone do not find the vault yet**, on the last screen of a key change and on the home screen, and asks to keep it in this browser until then.
- **No second, empty vault by mistake.** Before a vault is created, STEQ asks the directory again and stops when it gets no answer. Before, a node that did not answer counted as an empty list.
- Tested with small test vaults on mainnet (Chrome and `npm run smoke:rotate`) and on testnet, also with the update from 0.5.33. The transactions are in the README; those of the first directory moved to its archive section.
- 1 new contract test (81 in total) and 2 new JavaScript tests (222 in total).

## 24 December: repository

Nothing changed in the extension (0.5.33).

- **Type check.** The TypeScript types are checked with `npm run typecheck`, on every push too: in the extension, and in everything it calls in the shared code (`core/`). That code stays plain JavaScript, with a type file next to each module and a check that the two still fit.
- **ESLint** runs on every push as well. Its first run found no bug, only leftovers such as unused imports; they are gone. After all of this the built extension is the same, byte for byte.
- **A shorter README.** Every section starts with its main points, and the long text opens with a click. Nothing was removed.
- **Exact swap costs.** About 0.04 XLM for the first swap into a token, usually 0.003 to 0.006 XLM for later ones.
- **axios 1.23.0**, for a new security notice about older versions. It comes with the Stellar SDK and is used by the command line scripts; none of it is in the extension. `npm audit` finds nothing in the main package.
- **GitHub checks** use the current versions (v7) of GitHub's own helper actions: checkout, setup-node and upload-artifact. The checks themselves are the same.
- **Two corrections in the texts.** On Stellar the address itself is the public key, so a classic account is exposed from the day it is created, not only once it has signed something. And ML-DSA-87 costs about 1.5 times the CPU instructions of ML-DSA-65, not only more bytes.
- A new demo video with DeFi, payments to exchanges and spending permissions.

## 23 December: extension 0.5.33

A vault key change leaves nothing behind.

- **Earlier couriers come along.** Couriers you had rotated away from before stayed with the old words, each with its reserve of about 1 XLM, while the last screen said that the old paper could be thrown away. Now a key change empties and closes them too: tokens and NFTs go into the vault, the XLM goes to the new courier. The review names them with their amounts.
- **What still needs the old words is always named.** After a key change on one network, a second one on the other network named neither the vault on the first nor its money, and also said that the old paper could go. STEQ now looks in the vault directory for vaults that were changed to these words, and for XLM on couriers without a vault, before and after the change. The old paper is mentioned only when it found nothing.
- **A new courier address.** The review and the last screen say that an exchange or a friend who has the old courier address saved needs the new one, with a button that copies it.
- **How long it takes** (one to two minutes) is on the screen, with a note that the window can be closed. NFTs on the couriers are looked for while you write the words down, so the end comes sooner. The home screen shows within seconds that the key is changing and when it is done; before, it could say that the courier was low on XLM meanwhile.
- Words in the approval windows are no longer cut in the middle at the end of a line.
- **Settings → Courier** says that the courier can receive USDC instead of offering it again.
- A payment with a memo says how long it really takes: usually 10 to 30 seconds.
- Handing a transaction over again no longer waits for a node's answer. That could take up to a second for nothing.
- 3 new JavaScript tests (220 in total).
- New pictures for the Chrome Web Store, taken with this version on mainnet.
- A whole round with the extension on mainnet, 93 transactions with 0.5.32 and 0.5.33: some are in the README, all in `deployments/mainnet-extension-round.json`.

## 23 December: extension 0.5.32

- **A key change that was not finished** no longer leaves you guessing which words are right. Leaving it after the new words were shown asks first, and if the window was closed, the browser quit or the wallet locked, STEQ says at the next start that nothing changed, that your current words stay valid, and that the new ones should be thrown away.
- **`burn` and `transfer_from` in plain words.** When a website asks for one of them, the approval window shows the token and the amount ("destroy 5 XLM from your vault, for good") instead of the raw number.
- **Hidden words are really hidden.** Until **Reveal words** is pressed the words are not in the page at all, so a screen reader cannot read them out either. Before, they were only blurred.
- **Several website transactions in a row.** On mainnet the network refused 3 of 88 transfers made one after the other on the demo page (`txBAD_SEQ`), with nothing sent, because a node that was a ledger behind had handed out a sequence number that was used up. STEQ now looks for the last transaction it signed for a website before it makes the next one. With that 80 of 80 went through.
- **A transaction the network has dropped is offered again.** The very same one, every few seconds, for as long as it can still go through. In a test on testnet 1 of 10 had been taken by a node and never reached the ledger.
- **The demo page** does the same, asks again when a node does not answer, and no longer shows a balance from before the last transfer.
- [AGENTS.md](AGENTS.md) and the README say what to do when testnet is busy: test on mainnet.
- 2 new JavaScript tests (217 in total). One older test could fail by chance, about once in 300 runs, because a random phrase with another last word is sometimes valid; it is exact now.

## 23 December: extension 0.5.31

Safer website requests. Found by attacking the wallet from a hostile page.

- **A website's text can no longer pose as STEQ's.** Text inside a contract call could contain line breaks, so a site could draw lines such as "transfer 500 XLM to your vault" or "checked by STEQ" in the approval window, or push the real payment far down with empty lines. It now stays on one line, in quotes, with hidden characters spelled out and long text cut, and the window says that the site wrote it.
- **"Can leave your vault"** at the top of the approval window: what the request can take, added up per token by STEQ.
- **No more storms of windows.** A site could open a new window each time one was closed. After a no it now has to wait until you click or type on its page again, and connect requests made at the same time share one window.
- **A request for the other network** (Mainnet or Testnet) says so at once. Before, it was only refused after pressing Sign.
- **Plain words** when a website's request cannot work, instead of texts such as `HostError: Error(Storage, MissingValue)`.
- 11 new JavaScript tests (215 in total).

## 23 December: extension 0.5.30

- **Copy Seed:** a green button under the recovery words, once they are revealed: for a new wallet, in Backups (which had none) and for the new words of a key change.
- **The clipboard is really emptied after 30 seconds.** Chrome refuses that to a window that is not in use, so copied words stayed there when you had gone to another program. STEQ now does it when you come back.
- **Change vault key moved from the Security tab to Settings** and asks for the wallet password first. Without it the extension makes no new words. The password is still asked for again to sign the change.
- Going back a step during a key change keeps the same new words, so what you have already written down stays right.
- Receive pointed to the wrong place for the USDC trustline.

## 23 December: extension 0.5.29

Faster on mainnet. Found while every change of 0.5.28 was tried on mainnet with small test wallets.

- **Up to 6 MB less to load for every transaction.** STEQ asked the nodes for the newest ledger with the RPC method made for it, which on mainnet sends the whole ledger along (1.5 to 3.3 MB, sometimes 17 seconds). The number now comes from the health report of about 200 bytes. Ten payments in a row went from 195 to 58 seconds.
- **No balance from before a payment.** A copy of a node that is a ledger behind could show the old balance for a moment, or hand out a sequence number that was used up and cost a few seconds. Such an answer is now asked for again elsewhere, also for what gets signed.
- Slow, lost and interrupted transactions and key changes on mainnet are in the README, with the record in `deployments/mainnet-interrupted.json`.
- 4 new JavaScript tests (204 in total).

## 23 December: extension 0.5.28

Safer accounts, key changes and slow networks. Found in a review of the whole wallet and reproduced on testnet first.

- **A transaction that takes long is no longer called lost.** Before, STEQ gave up after 30 seconds although the network could still take it for minutes, and someone could have sent it again. Now every transaction has a last ledger (about a minute), STEQ waits for a certain answer, notes it before it leaves and settles it later if the browser was closed. No other vault transaction is sent until then.
- **Change vault key names what stays on the old words:** other accounts from the same words and vaults on the other network. It no longer says that the old paper can be thrown away while something still depends on it.
- **A key change survives a closed browser.** The new words are sealed before anything is sent, and an interrupted change is finished, or given up with certainty, at the next unlock.
- **New accounts come from the new words after a key change.** They came from the old ones before, and the first of them showed the vault that had just moved away.
- **Removing an imported account asks for the password before it removes anything.** Cancelling left the account in the list without its words. Such an account gets them back when they are imported again.
- **Switching accounts at the wrong moment** no longer stores one account's vault under another, and a history entry goes to the account that sent the transaction.
- The website describes liquidity from the vault.
- **A node that drops the connection is left for the next one.** Chrome words that failure differently from Node.js, so the extension gave up instead of asking another node.
- 12 new JavaScript tests (200 in total).

## 23 December: extension 0.5.27

Marketplace, Launchpad and DeFi open faster, and long lists have pages.

- **Pages:** the launchpad shows 9 tokens and DeFi 10 pools at a time, the largest pools first, with page numbers below. Search, sorting and the pool categories still go through everything.
- **A second node for slow answers:** when a node takes longer than 0.6 seconds for something a page only shows, another one is asked too, and the first good answer counts. An answer older than this wallet's last transaction is asked for again. Signing and sending are unchanged.
- **Questions that do not depend on each other go out together** instead of one after another.
- **What you saw last comes first:** a page you open again shows it at once, says so, and brings it up to date in the background. It is kept in session memory only, and gone when the wallet locks.
- **axios 1.21.1** instead of the 1.20.0 that the Stellar SDK asks for, because of a security notice (GHSA-6746-99mh-37fc). Only the repository's scripts use it; the extension does not contain it.
- 11 new JavaScript tests (188 in total).

## 22 December: extension 0.5.26

The charts' dollar figures, checked against Aquarius' own.

- **Past amounts in dollars of that time.** In pools without a dollar token (XLM/AQUA, for example) the week was counted at today's prices, which was off by up to about 6%. XLM, AQUA and BTC are now looked up in the pools where they trade for dollars, also from the ledger.
- **A pushed price is no large trade.** Taking a small pool's price far away and back in one transaction counted as thousands of dollars traded. Such a trade now counts by its smaller side, in the charts and in the 24 hour figures.
- 2 new JavaScript tests (177 in total).

## 22 December: extension 0.5.25

Charts for the liquidity pools.

- **Price, Volume and Liquidity** on the page of every pool, for the last 7 days: price as a line or candles (5 minutes to 4 hours), either way round, volume per hour or per 4 hours, and what the pool held.
- **Liquidity distribution** for concentrated pools: how much liquidity works at each price, with zoom, and what waits there in both tokens.
- No API and no server: the history comes from the pools' own events, which public nodes keep for 7 days, the distribution from the pool's storage.
- **Fixed in the launchpad's chart:** very small prices were written with one zero too few, so $0.00000295 read as $0.0000295. Market values were right.
- Reading events stops where the question ends. In busy pools a node's pages used to be read on to the present, which made the 24 hour figures slower than they had to be.
- 11 new JavaScript tests (175 in total).

## 22 December: extension 0.5.24

Concentrated pools.

- **All, Stable, Volatile, Concentrated:** buttons above the pool list of the **DeFi** tab.
- **Concentrated pools are in.** You choose the two prices your tokens work between: ±10%, ±25% or ±50% around the price, the full range, or your own numbers. The page says what a range would earn at the last day's pace, when it is out of range, and which tokens it takes. A vault can have several ranges in one pool.
- **Trading fees can be claimed.** In concentrated pools they do not grow the share but wait apart; the page shows them per range, and taking a range out pays them too.
- The vault signs only when the pool is asked for exactly the reviewed range, amounts and minimum.
- Run on testnet with `npm run e2e:aquarius` and, with a few cents, on mainnet through the extension: added, AQUA and trading fees claimed, half taken out, then the rest (`deployments/mainnet-aquarius.json`).
- A node that answers with nothing at all is now treated like a busy one, and the next is asked.
- The pool list no longer makes a narrow window scroll sideways.
- 15 new JavaScript tests (164 in total).

## 22 December: extension 0.5.23

Found while trying the DeFi tab on mainnet with a few cents.

- **Liquidity on mainnet:** added, AQUA claimed, everything taken out, and the last AQUA claimed after leaving, all through the extension and signed with ML-DSA-87 (transactions: `deployments/mainnet-aquarius.json`).
- **A silent node no longer stops the wallet.** When a public node took a request and never answered, STEQ waited for it without end. Now the next node is asked after 20 seconds (5 when connecting). If the silent one had passed a transaction on all the same, the wallet finds it on the ledger instead of reporting a failure or paying twice.
- Small amounts are shown as they are: 0.0000335 BTC used to read "0 BTC".
- 3 new JavaScript tests (149 in total).

## 22 December: extension 0.5.22

Liquidity from the vault.

- New **DeFi** tab in the full page view: put two tokens from the vault into an [Aquarius](https://aqua.network) pool, take them out again and claim AQUA rewards, each signed with ML-DSA-87. STEQ has no contract of its own in between.
- The list shows what every pool holds, its fee, the trades of the last 24 hours and what that comes to in a year, read from the ledger. Pools that need a price range and "stable" pools of two tokens that are not worth the same are left out.
- The vault signs only when the simulated calls are exactly the reviewed ones. What is in pools shows on the home screen, apart from the balance.
- Run on testnet against Aquarius' own contracts with `npm run e2e:aquarius` (transactions: `deployments/testnet-aquarius.json`). On mainnet the list and the reviews were checked, but no deposit has been sent yet.
- **Fixed in the approval window for websites:** when a request held a swap and then a payment to somebody else, the review named the other address after the swap's pool ("the Soroswap XLM/USDC pool C..."). The amount and the address were right, the name in front was not. A pool's name now appears only inside its own swap.
- The review of an Aquarius swap says that the payment goes to the Aquarius router, which is where it goes, instead of naming the pool.
- 26 new JavaScript tests (146 in total).

## 22 December: extension 0.5.21

- Send reminds you of the memo for every `G...` address: "Sending to an exchange? Don't forget the memo from its deposit page." STEQ already stopped a payment without a memo to an address it recognizes as an exchange's, but it does not recognize all of them.
- For a `C...` address Send says that an exchange deposit does not belong there. Receive says next to the vault's own `C...` address that most exchanges can only pay `G...` addresses.

## 22 December: extension 0.5.20

Testnet, while it is overfull. Mainnet works exactly as before.

- Since 22 December Stellar's testnet holds more contract data than its target, and rent there rose to more than 150 times its normal price. A new vault took 1,062 test XLM instead of about half an XLM. STEQ stopped at its own fee limits, so nobody new could create a vault on testnet.
- On testnet the wallet now pays what the network asks. What the courier is missing comes from friendbot, the free faucet, and a fee above 429 XLM, the most a transaction's fee field can hold, is paid by a fee bump. The setup and review screens say why the numbers are high, and that mainnet is not affected.
- While testnet is that expensive, **Move everything** leaves more XLM on the courier for its fees.
- Our testnet contracts and everything in them (pools, tokens, NFTs, listings, prices) were extended to 180 days, the longest the network allows. They would have run out on 25 and 26 December. Transactions: `deployments/testnet-lifetimes.json`.
- All `npm run e2e:*` scripts run on testnet again.
- 14 new JavaScript tests (120 in total).

## 22 December: extension 0.5.19

Sending to exchanges, and seeing everything that is in the vault.

- **Payments to exchanges work.** An exchange gives everyone the same address and tells deposits apart by a memo, but STEQ had no memo field and gave no warning, so such a payment could not be credited. Send now takes a memo (text or ID) and `M...` addresses. The vault is a contract and cannot attach a memo, so it pays the courier with ML-DSA-87, and the courier pays it on with the memo as an ordinary payment. If that stops halfway, the home screen offers to finish it or take it back, and it is never paid twice.
- A payment without a memo is stopped when the address asks for one on the ledger (SEP-29) or when its latest payments look like an exchange's. Contacts can keep a memo.
- Sending to a token's own contract, or to another contract STEQ knows, is refused: money sent there could never come back. Any other contract that is not a wallet gets a warning. The same goes for NFTs, launchpad tokens and redirected dev fees.
- Tokens STEQ does not list were invisible. They now show on the home screen under **Not listed by STEQ**, can be sent, hidden or added by contract, and one that borrows the name of a listed token is marked as not the real one.
- Activity shows what arrives in every token. Before, it read only 5 of the 26 tokens listed on mainnet. After a longer break it catches up instead of skipping the days in between.
- NFTs from collections built with the current OpenZeppelin library are found by themselves; their events have a new form that the wallet did not read.
- **Settings, Spending permissions:** what sites may still take from the vault, with **Take back**. **Settings, Password:** change the password; the words stay the same.
- Rotating the courier removes the empty trustlines STEQ added to it first, so their 0.5 XLM moves too.
- A first payment of less than 1 XLM to an address that does not exist yet is explained in words instead of a raw error.
- Website: a shared link shows a picture.
- Testnet transactions: `deployments/testnet-exchange.json`. On mainnet, 2 XLM sent from a vault with a memo were credited by a centralized exchange: `deployments/mainnet-exchange.json`. 33 new JavaScript tests (106 in total).

## 22 December: extension 0.5.18

What happens when the wallet is reinstalled, or open in two browsers. The money was always under the same words, but the wallet did not always look in the right place.

- **After a reinstall the wallet finds its courier by itself.** Which courier is in use is stored in the browser only. A wallet whose courier had been rotated came back with the first one, which looks empty, and did not show the XLM on the real one. It is now read from the ledger, however often the courier was rotated.
- A courier rotated in one browser is followed by every other browser that has the same words, while it is open or when a site asks for a transaction.
- XLM and listed tokens with a trustline that reach an old courier address, for example from an exchange that has it saved, show up on the home screen with **Move it here**. Before, nothing showed them. The other accounts of an imported wallet can be opened there too (**Use as courier**); the first one stays the courier until you choose.
- Restored words that are already in use on mainnet open on mainnet instead of an empty testnet screen.
- A wallet that still has the old words after a key change says that the vault answers to other words now, instead of failing with a raw error, and no longer moves anything into that vault.
- Opening another account while the courier was rotating wrote the new courier number to the wrong account. It now always goes to the account that was rotated.
- `npm run e2e:courier` checks the courier lookup on testnet. Twelve new JavaScript tests (73 in total).

## 22 December: extension 0.5.17

Found in our own review and fixed right away. The vault was not affected by any of it.

- **Security, courier only:** before signing, the wallet simulates a site's call once more. Until 0.5.16 it did not compare that second answer with the preview when the call needed nothing from the vault, so a malicious contract could look harmless in the window and then ask the courier for a payment. Written as a test contract, it took 1 testnet XLM from a 0.5.16 courier ([transaction](https://stellar.expert/explorer/testnet/tx/87a915e4ed4e075223061b9078f1ed802ecd92b85c835843652152f61c2249e4)); 0.5.17 refuses the same contract and signs nothing. The check now runs on the exact transaction about to be signed, for site requests and for every vault transaction the wallet sends, and tokens leave the courier only by the one transfer that was asked for.
- Rotating the courier can no longer end with an empty new courier. NFTs that are expensive to move could use up the old courier's XLM first; moving them now has a budget (1 XLM each, 2 XLM in total) that never touches what the new courier needs, and the balance is checked again before switching. Changing the vault key follows the same rule.
- Classic assets STEQ does not list (an imported wallet can hold any) are now named on the home screen, in Move everything, before a key change and after a rotation. They stay on the courier address and the same words open them in another Stellar wallet. The texts no longer say that everything moves. For an address with trustlines the list is read from Stellar's public Horizon server; the privacy page says so.
- The site window shows which account signs. If you switch accounts while a request is open, nothing is signed and the site has to ask again.
- About 60% fewer network requests while the wallet sits open: home screen prices are read once a minute instead of every 20 seconds, and starting the wallet checks each node once. Swaps still read the oracles fresh.
- Nine new JavaScript tests (61 in total).

## 22 December: extension 0.5.10 to 0.5.16

- Website requests: the button says **Sign** when something is signed. **Approve** is kept for spending permissions, which now have their own title and a warning naming who may take what, how much and until when. Before, such a request looked like any other contract call. Unlimited amounts are called out, and taking a permission back shows no warning. Five new JavaScript tests (52 in total).
- A busy network node is no longer mistaken for a missing account. The Stellar SDK reports any failed read as "Account not found"; the wallet now reads the entry itself, retries a failure on another node, and only calls an account missing when two nodes say so. Seven new JavaScript tests (47 in total).
- Errors a network node returns are shown in words instead of "[object Object]".
- After a vault key change the last screen no longer lists XLM on an old courier that was already closed.
- The Stellar Wallets Kit module shows the current STEQ logo in the kit's wallet list (it still had an early one).
- Checked on mainnet that a launchpad dev's fees survive both changes: fees earned before and after a [vault key change](https://stellar.expert/explorer/public/tx/e44cb3c6d6964eb9e5616b35b266a02e3a2e3e4a387d9553996713f6f763d38c) were [claimed with the new key](https://stellar.expert/explorer/public/tx/0b2faf6e598566c2dd0c7f95490381200089bb68f89319d86937ffd25f797975), and again [after a courier rotation](https://stellar.expert/explorer/public/tx/56c5a7e4eab2f2aeed1d2251afa790a7782f5c28d5ba58d0545abbbaf4d76f0e).
- NFTs sent to the courier address show up in the NFTs tab under "On your courier" and move into the vault with one click. Rotating the courier and changing the vault key move them too.
- The courier signs such a move only when it authorizes that one transfer and nothing else, and pays at most 1 XLM for it. Checked on testnet with a scam NFT written for the test: its transfer also asked for 1 XLM, nothing was signed, and it did not block the rotation. Three new JavaScript tests cover the check (40 in total).
- Move funds (vault to courier and back) has the token list with logos, percent buttons and dollar value too. The Security tab, the "waiting on the courier" banner and the NFT price field show token logos as well.
- Launchpad tokens sent to the courier address are shown in the wallet and can be moved into the vault, one at a time or with Move everything. Before, they stayed on the courier without being listed.
- Rotating the courier and changing the vault key first move every token the old courier holds into the vault, so nothing is left behind on an address the wallet no longer shows.
- Both were run on mainnet with USDC and a launchpad token on the courier (the rotation with EURC too): every token reached the vault, and after the [key change](https://stellar.expert/explorer/public/tx/cd940ab30399dd058da5cceef3621f6fd6e0f4753804111a613bcb4421ab21e7) the new words alone found the same vault and could spend from it.
- If a network node reports an old sequence number right after another transaction, the courier builds the transaction again instead of showing an error. Nothing is sent twice: the network had rejected the first one.
- Creating a vault on testnet no longer stops to ask about the fee: rent there went above the 10 XLM check. The mainnet check is unchanged.
- The testnet end-to-end scripts run again from a fresh clone: the same fee check stopped `e2e:nft`, `e2e:rotate` and `e2e:market`. `e2e:launchpad` now counts the STEQ DEX pairs when it reconciles the launchpad's balance, and skips the steps that need the test asset issuer's key instead of failing.
- The search box in the token list keeps its full height when the list is long (it was squeezed on mainnet).

## 21 December: extension 0.5.8 and 0.5.9

- Send has the same token list as Swap: logos, balances and search. Launchpad tokens the vault holds are listed there too and go through the launchpad's own checks and review.
- 25%, 50%, 75% and 100% buttons in Send and Swap, and the typed amount's value in dollars where the wallet has a price.
- The Holders tab refreshes when someone else trades the token.
- Every token in the Swap list now has its logo: USTRY, BLNT, DAWG, XTAR, CARBON, LIBRE, USDx, yXLM and XRF were lettered badges before. The files are bundled with the extension like the others, so no request leaves the browser to draw them.
- Website: the NFT marketplace and the token launchpad are described on the landing page. Privacy policy and store listing brought up to date.

## 20 December: extension 0.5.3 to 0.5.7

- Launchpad buy and sell panels get 25%, 50%, 75% and 100% buttons. A buy is kept under the per-buy limit.
- Token charts rebuilt with TradingView Lightweight Charts: line or candles (1m to 1D), market value or price, price and time axes, crosshair readout. Candles are built from the token's own on-chain trades.
- Token pages get a Holders tab next to the trades: the top 100 holders with their share of the supply, the bonding curve or STEQ DEX pool and the dev marked. Launch tokens keep no holder list, so holders are found from the token's transfer events and their balances read straight from the ledger.
- Launch tokens can be bought and sold from the wallet's Swap screen, against their own quote asset, with the launchpad's checks and review.
- JavaScript tests for the launchpad math and the candles (37 in total). CI also checks that the launchpad, launch token and test oracle wasm match a fresh build.
- SECURITY.md: the security model in short, how to report a vulnerability, and the audit status. The README now says plainly that `@noble/post-quantum` has not been independently audited (it said audited before).
- Docs checked against the chain: every transaction link in the README opened on chain, one mistyped hash fixed, AGENTS.md updated to the current contracts.

## 19 December: launchpad and STEQ DEX (extension 0.5.0 to 0.5.2)

- New `launchpad` and `launch-token` contracts, deployed on mainnet after testnet runs.
- Launch a fixed-supply token in one ML-DSA-87 signed call, with logo, description and links on chain. Every token starts at a $3,200 market value against XLM, USDC, EURC or USDT0, priced by Reflector.
- Bonding curve with a 0.3% pool fee and an optional dev fee (0 to 1%, fixed at launch) that can be claimed, or redirected once, for good, to another wallet.
- Graduation to the STEQ DEX inside the buy that reaches three times the virtual reserve: the buy is cut at the line, the price carries over, leftover tokens are burned and the graduation liquidity is locked forever. After that anyone can add and remove liquidity.
- Wallet views: Explore, Launch a token, Your tokens, Dev tokens, STEQ DEX pools and Your liquidity.
- Extension 0.4.0 uploaded to the Chrome Web Store.

## 18 December: ML-DSA-87, NFT marketplace, vault key change

- The vault moved from **ML-DSA-65** to **ML-DSA-87** (NIST level 5) with new factories on testnet and mainnet, and every proof was run again. The ML-DSA-65 contracts stay on chain and are documented as v1.
- New STEQ Genesis collection for the ML-DSA-87 era.
- NFT marketplace contract with escrow, no fees and no admin, then a second version with no listing cap and an index per collection.
- Change the vault key from the wallet without moving funds (the vault's `rotate_key`, in the contract since 14 December), with a new on-chain vault directory contract so the new words alone find the vault. The old courier is closed.
- Security pass: hidden-payment checks for NFTs and marketplace purchases, spam sorting, one fee policy for every transaction, session hardening (auto-lock on real activity only, revealed words hide by themselves, only the active seed opened, seeds zeroed on lock).
- Extension 0.3.0 published on the Chrome Web Store.

## 17 December

- Extension 0.2.0 approved and published on the Chrome Web Store.

## 16 December: NFTs, Curve, charts

- Token price charts built from Stellar network trades (Horizon), no price API.
- NFT gallery and a fully on-chain NFT contract; STEQ Genesis free mint live on mainnet.
- Curve StableSwap as the fourth swap venue; Phoenix removed for lack of volume. Aquarius ETH and BTC swaps fixed in the extension.
- More tokens and bundled logos, market prices for tokens without an oracle feed.
- Bring your Freighter wallet: SEP-0005 words restore with the old G address as courier, and **Move everything** sweeps its tokens and spare XLM into the vault, run on mainnet.
- Measured mainnet cost table, threat model, CI badges.

## 15 December: dApps, more venues, store submission

- Settings screen, incoming transfers, address-poisoning warnings, address book.
- State archival tested on a local network: the vault's archived XLM balance was restored automatically inside a normal send, with the balance intact.
- Aquarius swaps, multi-hop routes, a three-oracle price guard (Reflector, RedStone, Chainlink).
- dApp connection (SEP-43) with a Stellar Wallets Kit module and a demo page; AGENTS.md.
- Balances read in one `getLedgerEntries` request per address, with limited parallel requests, retries and fallback across six keyless mainnet RPC endpoints.
- Website, store listing and privacy policy; extension 0.2.0 submitted to the Chrome Web Store.

## 14 December: first version (ML-DSA-65)

- Vault and factory contracts: a Soroban custom account that only accepts ML-DSA-65 signatures, one vault per key at a deterministic address. Tests, testnet deploy and an end-to-end script.
- Tests from the first day: ML-DSA test vectors made with `@noble/post-quantum` (the library the extension signs with) are verified inside the Soroban host, plus property tests over random payloads and single-bit signature flips. CI rebuilds the contracts on every push and fails if the committed wasm differs.
- Chrome extension with side panel and full page: create or restore a wallet (24 words with a 3-word check), vault and courier, send and receive.
- Swaps on Soroswap from the vault with slippage, price impact warnings and quote expiry; moving funds between courier and vault; courier rotation with a rescue when the courier runs out of fees; Activity tab; multiple accounts.
- Factory deployed on mainnet and checked with a small-amount smoke test.
