import type { ReactNode } from 'react';
import { A, B, Block, Code, H, List, Note, P, Table } from './parts';

const STORE = 'https://chromewebstore.google.com/detail/coihgecnnlccfahoaheggkbjhjhmgnkn';
const VIDEO = 'https://youtu.be/QlAfvT8e6Pg';
export const GITHUB = 'https://github.com/muammeryldrm42/STEQ-WALLET';
const EXPERT = 'https://stellar.expert/explorer';
const ZIP = `${GITHUB}/releases/download/v0.5.43/steq-wallet-0.5.43.zip`;
const APK = `${GITHUB}/releases/download/android-beta-1/steq-wallet-android-3.apk`;

export interface Topic {
  /** the page's address: /docs/<slug>, and /docs itself for the first one */
  slug: string;
  title: string;
  /** one sentence under the title, also what search engines and shared links show */
  intro: string;
  /** the headings of the page, shown in the menu when it is open */
  subs: string[];
  body: () => ReactNode;
}

// The contracts in use, as in the repository's README and deployments/*.json.
const CONTRACTS: [string, string, string][] = [
  ['Vault factory', 'CC6L5TTRBTRTW3MZ4UDE7HSGZSIER7GWZJMGMWKXUWKFGTOZOYQFIUSA', 'CBUSH3J3KWDZ3ZT54C2X3OC2T5BPK7VLN7SKGQOTLE3W2I76VJW6Z4CP'],
  ['Vault directory', 'CBCRH5YMHPQVH3J4VYZY7BVNDQWHWRMB6XBPH27X45U6XYU57NRU6LPD', 'CBVPWLECC4GCSV3LIK7IESYCPD4KNIU4X6GA3AL7JKLBNG7QDCTNYVPF'],
  ['NFT marketplace', 'CCVEFCI7LWS34NAFIIQG3GNLXUX5QKQZPPW2MMHALEPUV6EVGSMMNZCM', 'CC4ZPSRAC3CP75QBGYEQ7QCOW2HNWUHWZXK2L5NMVMZI723DTJRDPCAI'],
  ['STEQ Genesis NFT', 'CC3SNEOJKUYWNSZEYCPJ2UP4W76ETV3DYTO7RQSCJURKL4X36FH4CDFC', 'CCX74JYCYW66UZNDVC6DVK7HAAH4MRHKNC46RZXMRAA6G3YM44D57QSX'],
  ['Launchpad and STEQ DEX', 'CB3NZHYFSDHB7NBXFVNQLU52SEQB222GSFX4ZY62HJWKCRT4E3N4M2TD', 'CBABWCK6QHI7EKXZ7E64IPCAWUZW7XMBHYVUDW3FC2VEJUFIDJO4JT2V'],
];

function Contract({ net, id }: { net: 'public' | 'testnet'; id: string }) {
  return (
    <a href={`${EXPERT}/${net}/contract/${id}`} target="_blank" rel="noreferrer" title={id} className="font-mono text-[13px] whitespace-nowrap text-accent-deep hover:underline">
      {id.slice(0, 4)}…{id.slice(-4)}
    </a>
  );
}

const start: Topic[] = [
  {
    slug: '',
    title: 'What is STEQ',
    intro: 'A post-quantum wallet for Stellar that you can use every day.',
    subs: [],
    body: () => (
      <>
        <P>
          A normal Stellar account is controlled by an Ed25519 key, and its address is the public key itself. A large enough quantum computer could work out the private key from it. STEQ keeps your funds in a <B>vault</B> instead: a smart account on Stellar that only moves when it sees an
          ML-DSA-87 signature (NIST FIPS 204). Stellar checks that signature on chain.
        </P>
        <P>You send, receive, swap, collect NFTs and use DeFi the way you know. What changes is the signature behind it.</P>
        <List>
          <li>
            <B>It is live.</B> STEQ works on Stellar mainnet and on testnet, as a <A href={STORE}>Chrome extension</A> and as an <A href="/docs/android">Android app in beta</A>.
          </li>
          <li>
            <B>It is yours.</B> There is no STEQ account and no STEQ server, and no contract has an admin. Your keys never leave your device.
          </li>
          <li>
            <B>It is open.</B> The wallet and the contracts are MIT licensed on <A href={GITHUB}>GitHub</A>.
          </li>
        </List>
        <Note warn>The contracts are not audited yet. Use small amounts on mainnet, and try anything new on testnet first.</Note>
        <P>
          New here? <A href="/docs/install">Install STEQ</A> and follow the <A href="/docs/first-steps">first steps</A>. They are free on testnet. You build on Stellar? Go to <A href="/docs/connect-a-website">Connect a website</A>.
        </P>
      </>
    ),
  },
  {
    slug: 'how-it-works',
    title: 'How STEQ works',
    intro: 'A vault that holds your funds, and a courier that only pays the fees.',
    subs: ['Vault and courier', 'What you sign', 'Finding your vault again', 'After a long break'],
    body: () => (
      <>
        <H>Vault and courier</H>
        <P>STEQ has two addresses, with very different jobs.</P>
        <Table
          head={['', 'Vault', 'Courier']}
          rows={[
            ['Address', <Code key="v">C...</Code>, <Code key="c">G...</Code>],
            ['Job', 'holds your funds', 'pays the network fees'],
            ['Obeys', 'ML-DSA-87, post-quantum', 'Ed25519, classic'],
            ['Can move your funds', 'yes, with your signature', 'no'],
            ['If a quantum computer breaks its key', 'nothing to break', 'only the fee XLM on it is at risk'],
          ]}
        />
        <P>
          Why two? Every Stellar transaction has to be sent and paid for by a classic account, and that cannot be changed from outside. The courier does only that. Keep a few XLM on it for fees and everything else in the vault. More on it: <A href="/docs/courier">The courier</A>.
        </P>
        <H>What you sign</H>
        <P>The vault signs one exact call: the contract, the function, every amount and every address in it, the network, a number that is used only once, and an end about five minutes ahead.</P>
        <List>
          <li>Nobody can change the amount or the recipient on the way, not even the courier.</li>
          <li>The same signature cannot be used a second time, or on the other network.</li>
          <li>The review screen is decoded from the transaction itself, so what you see is what you sign.</li>
        </List>
        <H>Finding your vault again</H>
        <P>
          The address of your vault follows from its key, so your words alone find it again on any device. If you <A href="/docs/change-the-vault-key">change the vault key</A> later, STEQ writes the vault into an on-chain directory, signed by the new key, and the new words find it there.
        </P>
        <H>After a long break</H>
        <P>
          Stellar archives contract data that nobody uses for months. Archived is not deleted: the network brings it back inside your next transaction, and STEQ asks for that by itself. We tried this with a vault&apos;s balance and with an NFT contract. No STEQ vault is old enough yet to have been archived itself.
        </P>
      </>
    ),
  },
  {
    slug: 'install',
    title: 'Install',
    intro: 'In Chrome from the store or by hand, or on a phone.',
    subs: ['Chrome', 'Without the store', 'On a phone'],
    body: () => (
      <>
        <H>Chrome</H>
        <P>
          Add STEQ from the <A href={STORE}>Chrome Web Store</A>. It needs Chrome 116 or newer and updates by itself.
        </P>
        <P>
          Click the STEQ icon in the toolbar and the wallet opens in the side panel. The arrow icon opens it as a full page, where you also find the marketplace, the launchpad and DeFi. <B>Settings</B> can switch it to a popup window.
        </P>
        <H>Without the store</H>
        <List ordered>
          <li>
            Download <A href={ZIP}>steq-wallet-0.5.43.zip</A> and unpack it.
          </li>
          <li>
            Open <Code>chrome://extensions</Code> and turn on <B>Developer mode</B>.
          </li>
          <li>
            Click <B>Load unpacked</B> and choose the folder that has <Code>manifest.json</Code> in it.
          </li>
        </List>
        <P>A copy loaded by hand does not update by itself.</P>
        <H>On a phone</H>
        <P>
          There is an <A href="/docs/android">Android app in beta</A>. STEQ is also made for phone browsers that take extensions from the Chrome Web Store. It was tried in Yandex Browser on Android. There is no iPhone app.
        </P>
      </>
    ),
  },
  {
    slug: 'first-steps',
    title: 'First steps',
    intro: 'From a new wallet to your first post-quantum transaction.',
    subs: ['On testnet, for free', 'On mainnet'],
    body: () => (
      <>
        <H>On testnet, for free</H>
        <P>STEQ starts on testnet. The money there is not real, so you can try everything.</P>
        <List ordered>
          <li>
            Click <B>Create a new wallet</B> and write down the 24 words on paper.
          </li>
          <li>Type in the words STEQ asks for, then choose a password of at least 10 characters.</li>
          <li>
            Click <B>Fund with friendbot</B>. The test XLM arrives on your courier.
          </li>
          <li>
            Click <B>Create vault</B>, then <B>Move everything</B>. The courier keeps a little for fees.
          </li>
          <li>Send some XLM or swap it. The review shows exactly what the vault signs.</li>
        </List>
        <H>On mainnet</H>
        <List ordered>
          <li>
            Switch from <B>Testnet</B> to <B>Mainnet</B> at the top of the wallet.
          </li>
          <li>Send at least 5 XLM to the courier address it shows, from an exchange or another wallet.</li>
          <li>
            Click <B>Create vault</B>. That costs about 0.46 XLM, once. The rest stays yours.
          </li>
        </List>
        <P>The same words give you a vault on both networks. They are two different vaults, each with its own address and balance.</P>
      </>
    ),
  },
];

const use: Topic[] = [
  {
    slug: 'receive-send-swap',
    title: 'Receive, send, swap',
    intro: 'The three things you do most, straight from the vault.',
    subs: ['Receive', 'Send', 'Address book', 'Swap'],
    body: () => (
      <>
        <H>Receive</H>
        <List>
          <li>
            <B>From a Stellar wallet:</B> give your vault address (<Code>C...</Code>). What arrives is protected at once, and no trustline is needed.
          </li>
          <li>
            <B>From an exchange:</B> most exchanges only pay <Code>G...</Code> addresses, so give your courier address and press <B>Move everything</B> on the home screen when the money is there. Until then only Ed25519 protects it. USDC needs a one-time trustline first (Settings, Courier).
          </li>
        </List>
        <H>Send</H>
        <P>
          Enter the address and the amount, read the review and press <B>Sign and send</B>. Payments go to <Code>G...</Code>, <Code>C...</Code> and <Code>M...</Code> addresses.
        </P>
        <List>
          <li>An address that only looks like one you know is marked in red, and one you never paid before gets a warning.</li>
          <li>STEQ refuses to send a token to the token&apos;s own contract, the classic way to lose money.</li>
          <li>If the network is slow, STEQ waits until the payment is in or can never get in any more. So it is never paid twice.</li>
        </List>
        <P>
          Sending to an exchange? Enter the memo it gave you. A contract payment cannot carry a memo, so the vault pays your courier, and the courier pays it on with the memo a few seconds later. If that stops halfway, you can finish it or take it back.
        </P>
        <H>Address book</H>
        <P>
          Save an address with a name under <B>Settings, Address book</B> or right after you sent something. It can keep a memo too. STEQ will not save an address that only looks like one you already have.
        </P>
        <H>Swap</H>
        <P>STEQ asks Soroswap, Aquarius, SushiSwap v3 and Curve and takes the best quote. On testnet there are Soroswap and Aquarius. The output goes straight into the vault.</P>
        <List>
          <li>
            <B>Slippage</B> is 0.5% by default and at most 5%. If the price moves further, the swap fails and no tokens move.
          </li>
          <li>
            <B>A quote is good for 30 seconds.</B> After that the button says Refresh quote.
          </li>
          <li>
            <B>Price impact</B> is how much your own swap moves the price. Above 5% you have to tick a box first.
          </li>
          <li>
            <B>Price check:</B> on mainnet the pool price is compared with up to three oracles before you sign.
          </li>
        </List>
      </>
    ),
  },
  {
    slug: 'tokens-and-history',
    title: 'Tokens and history',
    intro: 'What the wallet shows, and where the numbers come from.',
    subs: ['Balances and prices', 'Tokens STEQ does not list', 'History'],
    body: () => (
      <>
        <H>Balances and prices</H>
        <P>
          The big number is the vault and the courier together. The <B>Vault</B> button next to it shows the vault alone, the part that is quantum-safe.
        </P>
        <P>
          Prices come from the Reflector oracle on mainnet. One with a ≈ in front is the average of the last day of trades on Stellar. Tap a token for its chart, its contract and your own activity in it. Testnet tokens have no price, because they are worth nothing.
        </P>
        <H>Tokens STEQ does not list</H>
        <P>
          Anyone can send any token to your vault. Such tokens appear under <B>Not listed by STEQ</B>. You can send or hide them. Do not trust their names, or a website they point you to: a token that borrows the name of a real one is marked.
        </P>
        <P>
          One is missing? Press <B>Add a token</B> and enter its contract, or <Code>CODE:ISSUER</Code>.
        </P>
        <H>History</H>
        <P>
          <B>History</B> lists what you did, with a link to the ledger for each transaction. Incoming transfers are read from the network, which remembers about a week, so some can be missing after a longer break. Your balance is always complete.
        </P>
      </>
    ),
  },
  {
    slug: 'bring-your-wallet',
    title: 'Bring your wallet',
    intro: 'Use the 12 or 24 words you already have.',
    subs: ['Step by step', 'What stays behind'],
    body: () => (
      <>
        <P>Any Stellar wallet that gave you 12 or 24 words works: Freighter (now Varial) and every other wallet that follows SEP-0005.</P>
        <H>Step by step</H>
        <List ordered>
          <li>
            On the first screen choose to restore, and enter the words. Your old <Code>G...</Code> address becomes the courier.
          </li>
          <li>Create the vault. Its ML-DSA-87 key comes from the same words, by a separate path.</li>
          <li>
            Press <B>Move everything</B>. The tokens STEQ lists and the spare XLM go into the vault.
          </li>
        </List>
        <P>From then on, everything in the vault needs an ML-DSA-87 signature to move.</P>
        <H>What stays behind</H>
        <P>Assets STEQ does not list stay on the old address, and the wallet names them. They are still yours, and the same words open them in your old wallet. The courier also keeps about 4 XLM to pay fees.</P>
        <P>
          A wallet that only has a secret key (<Code>S...</Code>) and no words cannot be brought over this way.
        </P>
      </>
    ),
  },
  {
    slug: 'accounts',
    title: 'Accounts',
    intro: 'Several vaults in one wallet, each with its own key and courier.',
    subs: ['Create another one', 'Import words', 'Rename and remove'],
    body: () => (
      <>
        <P>Click the account name at the top of the wallet to see your accounts, switch between them or add one.</P>
        <H>Create another one</H>
        <P>
          <B>Add account, Create a new account</B> makes it from the words you already have, so there is nothing new to write down. It has its own vault and its own courier, so the ledger does not show that it belongs to the first one. You can also pay its courier from another account in one step, but that payment is public, and it does connect the two.
        </P>
        <P>
          After a restore the wallet shows Account 1. Add accounts again and the same vaults come back in the same order.
        </P>
        <H>Import words</H>
        <P>
          <B>Import a seed phrase</B> adds another STEQ wallet, or any Stellar wallet with 12 or 24 words, under the same password. Keep the paper of those words too: your main words do not cover it.
        </P>
        <H>Rename and remove</H>
        <P>Removing an account only takes it off this device. Its vault and funds stay on Stellar. The first account cannot be removed.</P>
      </>
    ),
  },
  {
    slug: 'courier',
    title: 'The courier',
    intro: 'The small account that pays your fees, and how to look after it.',
    subs: ['Move funds', 'Rotate it', 'Let it receive USDC', 'Money on an old courier'],
    body: () => (
      <>
        <P>
          The courier is an ordinary <Code>G...</Code> account, protected by Ed25519 only. Keep a few XLM on it and everything else in the vault.
        </P>
        <H>Move funds</H>
        <P>
          In the <B>Security</B> tab, <B>Move to vault</B> brings money from the courier into the vault, for example after an exchange paid you. <B>Move to courier</B> goes the other way, when the courier needs XLM for fees. The courier always keeps what it needs to go on paying.
        </P>
        <H>Rotate it</H>
        <P>
          <B>Settings, Courier, Rotate courier</B> gives you a fresh one, from the same words. STEQ asks for your password first.
        </P>
        <List>
          <li>Your vault and its address stay the same.</li>
          <li>Tokens and NFTs on the old courier go into the vault, and its XLM goes to the new one. About 1.1 XLM stays behind, because Stellar keeps a minimum on every account.</li>
          <li>The courier&apos;s address changes. Tell an exchange or a friend who saved the old one.</li>
        </List>
        <H>Let it receive USDC</H>
        <P>
          An exchange can only pay USDC to an account that has a trustline for it. Press <B>Let the courier receive USDC</B> under <B>Settings, Courier</B>. It sets 0.5 XLM aside. The vault needs no trustline.
        </P>
        <H>Money on an old courier</H>
        <P>
          If somebody still pays an old courier address, the money shows up on the home screen. Press <B>Move it here</B>.
        </P>
      </>
    ),
  },
  {
    slug: 'websites',
    title: 'Use STEQ on websites',
    intro: 'Connect the extension to a site, sign, and take permissions back.',
    subs: ['Connect', 'Sign', 'Spending permissions'],
    body: () => (
      <>
        <P>
          This works with the browser extension. The Android app cannot connect to websites yet. To see it in action, open the <A href="/demo">demo page</A>.
        </P>
        <H>Connect</H>
        <P>
          Choose STEQ on the site. A STEQ window opens and shows who is asking. If you agree, the site can see your vault and courier addresses, which are public anyway. It cannot move anything. You can disconnect it under <B>Settings, Connected sites</B>.
        </P>
        <H>Sign</H>
        <P>
          Every signature opens STEQ&apos;s own window again. Look at <B>Can leave your vault</B> first: STEQ adds that up itself, whatever the site says about it. Close the window if you are not sure, and nothing is signed.
        </P>
        <H>Spending permissions</H>
        <P>
          Some sites ask for permission to take tokens or NFTs later, without another signature. The window is then titled <B>Approve spending</B> and says who, how much and for how long.
        </P>
        <P>
          <B>Settings, Spending permissions</B> lists the open ones. Press <B>Take back</B> to end one. Disconnecting the site does not do that.
        </P>
        <Note warn>STEQ never asks for your words on a website. A site that does wants to steal them.</Note>
      </>
    ),
  },
  {
    slug: 'nfts',
    title: 'NFTs and marketplace',
    intro: 'Collect, send, buy and sell NFTs that a quantum computer cannot take.',
    subs: ['Your NFTs', 'Marketplace'],
    body: () => (
      <>
        <H>Your NFTs</H>
        <P>
          The vault holds NFTs and sends them with an ML-DSA-87 signature. You can mint a free <B>STEQ Genesis</B>: its picture is drawn by the contract itself, so no website is needed to show it. You only pay the network fee. NFTs that look like a scam go into a spam section.
        </P>
        <H>Marketplace</H>
        <P>
          Buy, list, reprice and cancel, for XLM or USDC. You find it in the full page view of the extension and in the Android app. A listed NFT waits in the contract until it is sold or you take it back. There is no marketplace fee, and STEQ refuses to sign anything beyond the price you
          accepted.
        </P>
        <Note warn>Anyone can create a collection with any name. Check the contract before you buy from one that STEQ does not know.</Note>
      </>
    ),
  },
  {
    slug: 'launchpad',
    title: 'Launchpad and STEQ DEX',
    intro: 'Launch a token in one transaction and trade it from the vault.',
    subs: ['Launch', 'Graduation', 'What it costs'],
    body: () => (
      <>
        <P>You find the launchpad in the full page view of the extension and in the Android app. Every token has its own page with a chart, its trades, its holders, and Buy and Sell.</P>
        <H>Launch</H>
        <List>
          <li>A fixed supply of 1,000,000,000. Nobody can mint more, and there is no admin.</li>
          <li>Logo, description and links are written on chain once and never change.</li>
          <li>Every token starts at a $3,200 market value, against XLM, USDC, EURC or USDT0.</li>
          <li>Each ticker can be launched once, and the tickers of real assets are reserved.</li>
          <li>The creator&apos;s first buy is at most 5% of the supply.</li>
          <li>For now STEQ lets one buy on mainnet spend at most $150.</li>
        </List>
        <H>Graduation</H>
        <P>
          When a token&apos;s pool holds about $9,600 of real money, it moves to the <B>STEQ DEX</B> inside the same trade. The price carries over, the leftover tokens are burned, and that liquidity is locked forever. After that, anyone can add liquidity and take out only their own share.
        </P>
        <H>What it costs</H>
        <P>The launchpad takes nothing. Every trade pays 0.3% that stays in the pool. The creator can set a fee of 0 to 1% at launch, and it can never be raised.</P>
        <Note warn>Launchpad tokens can lose all their value. No token has graduated on mainnet yet: it was run on testnet, on a contract with the same code.</Note>
      </>
    ),
  },
  {
    slug: 'defi',
    title: 'DeFi: Aquarius pools',
    intro: 'Put two tokens into a pool and earn a part of its fees.',
    subs: ['Add and take out', 'Price ranges'],
    body: () => (
      <>
        <P>
          The <B>DeFi</B> tab, in the full page view of the extension and in the Android app, calls the contracts of <A href="https://aqua.network">Aquarius</A> straight from your vault, with no STEQ contract in between.
        </P>
        <H>Add and take out</H>
        <List>
          <li>The list shows what every pool holds, its fee, and what fees and AQUA rewards come to at the pace of the last 24 hours.</li>
          <li>You choose the amounts and see the review. If the price moves by more than your slippage first, nothing is moved.</li>
          <li>Your share belongs to your vault. Take it out whenever you want, and claim fees and rewards into the vault.</li>
        </List>
        <H>Price ranges</H>
        <P>In a concentrated pool your tokens work only between two prices that you choose. A narrow range earns more while the price is inside it, and nothing once the price has left it.</P>
        <Note warn>What is in a pool moves with the prices of both tokens, and it is held by Aquarius&apos; contracts, which STEQ does not control.</Note>
      </>
    ),
  },
  {
    slug: 'android',
    title: 'Android app (beta)',
    intro: 'The same screens, vault and words as the extension, on your phone.',
    subs: ['Get the app', 'Next to the extension', 'On your phone'],
    body: () => (
      <>
        <H>Get the app</H>
        <List ordered>
          <li>
            Download <A href={APK}>steq-wallet-android-3.apk</A> on the phone and open it.
          </li>
          <li>Android asks once if your browser may install apps. Allow it.</li>
          <li>Create a wallet, or restore the one you have with its words.</li>
        </List>
        <P>
          It needs Android 8 or later. It is not in the Play Store, so it does not update by itself: new versions come out under <A href={`${GITHUB}/releases`}>Releases</A>. Install them over the old one and your wallet stays.
        </P>
        <H>Next to the extension</H>
        <P>
          Restore both with the same words and they open the same vault. If you <A href="/docs/change-the-vault-key">change the vault key</A> in one, restore the other with the new words. The app cannot connect to websites yet.
        </P>
        <H>On your phone</H>
        <List>
          <li>Your words are saved only encrypted with your password, and they are left out of Android&apos;s backups.</li>
          <li>Screenshots and screen recording are off, and no other app can draw over the wallet (Android 12 and later).</li>
          <li>The auto-lock also works when the app is not in front. It can be a few minutes late then.</li>
        </List>
      </>
    ),
  },
  {
    slug: 'fees',
    title: 'Fees',
    intro: 'STEQ takes nothing. You pay the network.',
    subs: [],
    body: () => (
      <>
        <P>These are Stellar&apos;s network fees, measured on mainnet. Your courier pays them.</P>
        <Table
          head={['Action', 'Network fee']}
          rows={[
            ['Create a vault, once', 'about 0.46 XLM'],
            ['Send', 'about 0.002 XLM'],
            ['First swap into a token', 'about 0.04 XLM'],
            ['Later swaps', '0.003 to 0.006 XLM'],
          ]}
        />
        <P>Swaps and launchpad trades also pay the fee of the pool they use, as everywhere.</P>
        <P>
          The courier has to keep a few XLM. If it runs low, STEQ says so: send it 3 or more XLM (<B>Receive, From an exchange</B>).
        </P>
      </>
    ),
  },
];

const safe: Topic[] = [
  {
    slug: 'words-and-password',
    title: 'Words and password',
    intro: 'What each of them does, and what to do when one is lost.',
    subs: ['Your words', 'See your words again', 'Your password', 'Auto-lock', 'Reset'],
    body: () => (
      <>
        <H>Your words</H>
        <P>The words are the wallet. Whoever has them owns the vault. Keep them on paper, offline. Nobody can recover them for you, not even us, and STEQ never asks for them on a website.</P>
        <H>See your words again</H>
        <P>
          <B>Settings, Backups</B> shows them after you enter your password. They hide after 60 seconds, or as soon as you leave the window. If you copy them, STEQ empties the clipboard after 30 seconds, but other programs can read them until then. Paper is safer.
        </P>
        <H>Your password</H>
        <P>The password protects this device only. It encrypts the words with Argon2id and AES-256-GCM. If you forget it, reset the wallet and restore it with your words.</P>
        <P>
          You can change it under <B>Settings, Password</B>. Your words stay the same. After several wrong tries STEQ makes you wait, longer each time.
        </P>
        <H>Auto-lock</H>
        <P>
          STEQ locks after 15 minutes without activity. You can choose 5, 15, 30 or 60 minutes under <B>Settings, Wallet lock</B>. Only what you do counts, not the balance refresh.
        </P>
        <H>Reset</H>
        <P>
          <B>Reset wallet</B> deletes everything STEQ keeps on this device. Your funds stay on Stellar, and your words bring them back. Make sure you have the words first.
        </P>
      </>
    ),
  },
  {
    slug: 'change-the-vault-key',
    title: 'Change the vault key',
    intro: 'Someone may have seen your words? Move the vault to new ones, without moving your funds.',
    subs: ['Step by step', 'Good to know'],
    body: () => (
      <>
        <P>
          <B>Settings, Change vault key</B> moves the vault to 24 new words. The address, balances, NFTs and listings stay where they are, and the old words cannot spend from the vault any more.
        </P>
        <H>Step by step</H>
        <List ordered>
          <li>Write down the new words and confirm them. Nothing has changed yet at this point.</li>
          <li>Read the review and sign. The old key approves the change, with a post-quantum signature.</li>
          <li>Wait one to two minutes. You can close the window, STEQ finishes by itself.</li>
        </List>
        <H>Good to know</H>
        <List>
          <li>
            <B>Your courier gets a new address.</B> Give the new one to an exchange or a friend who saved the old one.
          </li>
          <li>
            <B>Your other devices</B> have to be restored with the new words. Until then they show the vault but cannot spend from it.
          </li>
          <li>
            <B>Websites lose their permissions.</B> STEQ takes back the spending permissions it finds open.
          </li>
          <li>
            <B>Keep the old paper</B> if the last screen says that other accounts still belong to it.
          </li>
        </List>
        <Note warn>If someone has your old words, this is a race. Do it as soon as you suspect something.</Note>
      </>
    ),
  },
  {
    slug: 'what-is-protected',
    title: 'What is protected',
    intro: 'What STEQ guards against, and what it cannot.',
    subs: [],
    body: () => (
      <>
        <Table
          head={['', 'What it means']}
          rows={[
            ['Protected', 'A quantum computer that breaks Ed25519, a replayed or changed signature, an NFT contract that asks for more than you agreed to, a contract upgrade by anyone else.'],
            ['Partly', 'Malicious websites, broken network nodes, lookalike addresses, a stolen or unlocked device, tokens inside a liquidity pool.'],
            ['Not protected', 'Malware on your device, words you gave away, and a bug in the contracts, which are not audited.'],
          ]}
        />
        <P>
          The full threat model is in the <A href={GITHUB}>README</A>. How to report a security problem is in <A href={`${GITHUB}/blob/main/SECURITY.md`}>SECURITY.md</A>. What STEQ stores and whom it contacts is in the <A href="/privacy">privacy policy</A>.
        </P>
      </>
    ),
  },
];

const build: Topic[] = [
  {
    slug: 'connect-a-website',
    title: 'Connect a website',
    intro: 'Ask a STEQ user for a post-quantum signature from your dApp.',
    subs: ['Stellar Wallets Kit', 'Without a kit', 'Methods', 'Errors', 'Rules'],
    body: () => (
      <>
        <P>
          The extension adds <Code>window.steq</Code> to https pages and to <Code>http://localhost</Code>, with the methods of SEP-43. Try it on the <A href="/demo">demo page</A>.
        </P>
        <H>Stellar Wallets Kit</H>
        <P>
          Copy <A href={`${GITHUB}/blob/main/site/lib/steq-module.ts`}>steq-module.ts</A> into your project and add it to the kit.
        </P>
        <Block>{`import { StellarWalletsKit } from '@creit.tech/stellar-wallets-kit';
import { SteqModule } from './steq-module';

StellarWalletsKit.init({ modules: [new SteqModule(), /* other wallets */] });
const { address } = await StellarWalletsKit.authModal(); // the vault, C...`}</Block>
        <H>Without a kit</H>
        <Block>{`// window.steq is there from page start, or after the event 'steq#initialized'
const { address } = await window.steq.getAddress(); // the vault, C...
const { networkPassphrase } = await window.steq.getNetwork();

// a transaction with one contract call that needs the vault's approval
const { signedTxXdr } = await window.steq.signTransaction(xdr, { networkPassphrase });
// ready to submit: its source and fee payer is the user's courier`}</Block>
        <H>Methods</H>
        <Table
          head={['Method', 'What it returns']}
          rows={[
            [<Code key="1">getAddress</Code>, 'the vault (C...). The first call asks the user to connect the site.'],
            [<Code key="2">getNetwork</Code>, 'the network and its passphrase'],
            [<Code key="3">signTransaction</Code>, 'the signed transaction, ready to submit'],
            [<Code key="4">signAuthEntry</Code>, 'the raw ML-DSA-87 signature (4,627 bytes, base64), for sites that pay the fee themselves'],
            [<Code key="5">signMessage</Code>, 'a signature over a SEP-53 message'],
            [<Code key="6">getPublicKey</Code>, 'the ML-DSA-87 public key of the vault'],
            [<Code key="7">getCourier</Code>, 'the G account that pays the fees'],
            [<Code key="8">disconnect</Code>, 'nothing. The site is forgotten.'],
          ]}
        />
        <H>Errors</H>
        <P>
          A refused call rejects with an object that has a <Code>code</Code> and a <Code>message</Code>.
        </P>
        <Table
          head={['Code', 'What happened']}
          rows={[
            [<Code key="1">-1</Code>, 'Something went wrong in the wallet, or the extension was updated. Ask the user to reload the page.'],
            [<Code key="2">-2</Code>, 'The network did not answer.'],
            [<Code key="3">-3</Code>, 'The request cannot be signed as it is, for example for the other network or for another address.'],
            [<Code key="4">-4</Code>, 'The user said no, or has not connected the site yet.'],
          ]}
        />
        <H>Rules</H>
        <List>
          <li>Every signature opens STEQ&apos;s own window. It shows the calls and what can leave the vault. Closing it rejects the request.</li>
          <li>One transaction holds one contract call.</li>
          <li>STEQ simulates the call again and sets the source, the fee and the authorizations itself. Submit the transaction you get back, not the one you built.</li>
          <li>
            After a no, the site gets error <Code>-4</Code> until the user clicks or types on the page again.
          </li>
          <li>Calls into the vault contract itself are refused, and so are calls that need another account&apos;s signature.</li>
          <li>
            The address is a contract. A site that loads its users as classic accounts from Horizon has to support <Code>C...</Code> addresses first.
          </li>
        </List>
        <Note>The connection was tried on our own demo page and test pages, not yet with third-party dApps. Tell us if yours does not work.</Note>
      </>
    ),
  },
  {
    slug: 'contracts',
    title: 'Contracts',
    intro: 'The addresses in use, and what the vault checks.',
    subs: ['Addresses', 'How a signature is checked', 'Functions'],
    body: () => (
      <>
        <H>Addresses</H>
        <Table
          head={['Contract', 'Mainnet', 'Testnet']}
          rows={CONTRACTS.map(([name, main, test]) => [name, <Contract key="m" net="public" id={main} />, <Contract key="t" net="testnet" id={test} />])}
        />
        <P>Each vault is a contract of its own. The factory creates it at an address that follows from its public key. None of the contracts has an admin.</P>
        <H>How a signature is checked</H>
        <P>
          The vault is a Soroban custom account. Any contract that calls <Code>require_auth()</Code> on it asks for an ML-DSA-87 signature, so nothing has to be added on the contract side. It checks every signature with the context <Code>steq/v1</Code>, so a signature made for another
          app is refused.
        </P>
        <P>
          What is signed is the SHA-256 hash of Soroban&apos;s authorization payload: the network id, a number that is used only once, the ledger at which it ends (60 ledgers ahead, about five minutes), and every call with its arguments. A public key has 2,592 bytes and a signature 4,627.
        </P>
        <H>Functions</H>
        <Table
          head={['Function', 'What it does']}
          rows={[
            [<Code key="1">vault.public_key</Code>, 'returns the key the vault obeys'],
            [<Code key="2">vault.rotate_key</Code>, "replaces that key. Needs the vault's own signature."],
            [<Code key="3">vault.upgrade</Code>, "replaces the vault's code. Needs the vault's own signature."],
            [<Code key="4">vault.extend_ttl</Code>, 'keeps the vault from being archived. Anyone may pay for it.'],
            [<Code key="5">factory.deploy</Code>, 'creates the vault of a public key'],
            [<Code key="6">factory.address_of</Code>, 'tells its address before it exists'],
            [<Code key="7">directory.vaults_of</Code>, 'finds the vaults that were moved to a key, by the hash of that key'],
          ]}
        />
        <P>
          The Rust source is in <A href={`${GITHUB}/tree/main/contracts`}>contracts</A>.
        </P>
      </>
    ),
  },
  {
    slug: 'build-and-test',
    title: 'Build and test',
    intro: 'Run everything from the source.',
    subs: [],
    body: () => (
      <>
        <P>You need Node.js 22.13 or newer. Rust 1.97 and Stellar CLI 30.0.1 are only needed for the contracts.</P>
        <Block>{`git clone https://github.com/muammeryldrm42/STEQ-WALLET && cd STEQ-WALLET
npm ci
npm run ext:build      # then load extension/dist at chrome://extensions
npm test               # 227 JavaScript tests
npm run e2e:testnet    # the whole flow on testnet with fresh keys
stellar contract build && cargo test    # 81 contract tests`}</Block>
        <P>
          The <A href={`${GITHUB}/blob/main/AGENTS.md`}>guide for reviewers</A> lists every script. The steps for the Android app are in <A href={`${GITHUB}/blob/main/android-app/README.md`}>android-app</A>.
        </P>
      </>
    ),
  },
];

const PROBLEMS: [string, string][] = [
  ['“This vault answers to other words now”', 'The vault key was changed and this device still has the old words. Reset the wallet here and restore it with the new words. If you did not change the key yourself, someone else had your words: send nothing more to this vault.'],
  ['“The courier is low on XLM”', 'It cannot pay fees any more. Send 3 or more XLM to your courier address (Receive, From an exchange). If the message above is shown too, restore with the new words first.'],
  ['“Too many attempts”', 'The password was wrong several times. Wait for the time it shows. If you forgot the password, reset the wallet and restore it with your words.'],
  ['“Changed your vault key, and the vault is missing?”', 'Do not create a new vault. Open STEQ on the device where you changed the key and leave it open for a few minutes: it records the vault for the new words by itself. Then look again. STEQ never asks for a vault address. If somebody sends you one, it is a trap.'],
  ['“Not decided yet, the network is taking its time”', 'The transaction was sent and STEQ does not know yet what became of it. Do not send it again. It appears in the history as soon as the answer is known.'],
  ['“This looks like the address of an exchange or a service”', 'Exchanges tell their customers apart by a memo. Enter the one yours gave you, or it cannot know that the money is from you.'],
  ['“This account does not exist yet”', 'A classic address exists only after its first payment, and that has to be at least 1 XLM. Check the address, and whether you are on mainnet or testnet.'],
  ['“Failed to fetch”', 'The network nodes did not answer. Check your internet connection and try again. If you were sending something, look at History before you send it again.'],
  ['Money from an exchange is not in the vault', 'It is on your courier. Press Move everything on the home screen.'],
  ['My vault looks empty after a restore', 'Look at the top of the wallet: mainnet and testnet have different vaults. If you had several accounts, add them again and they come back in the same order.'],
  ['A payment on testnet does not go through', 'Testnet is shared and sometimes crowded. When a payment is not taken, STEQ says so: nothing has moved, so send it again.'],
  ['Android asks to update “Android System WebView”', 'The part of Android that shows the app is too old. Update it in the Play Store and open STEQ again. Your wallet stays as it is.'],
  ['Android stays at “Installing”', 'Cancel it, restart the phone and open the APK again from the Files app.'],
];

const GLOSSARY: [string, string][] = [
  ['Vault', 'The smart account that holds your funds. Its address starts with C.'],
  ['Courier', 'The ordinary account that pays the network fees for your vault. Its address starts with G.'],
  ['Words', 'The 12 or 24 words your keys are made from. Also called seed phrase or recovery phrase.'],
  ['ML-DSA-87', 'The post-quantum signature your vault obeys. NIST standardized it in 2024 as FIPS 204.'],
  ['Ed25519', 'The classic signature of ordinary Stellar accounts. A large quantum computer could break it.'],
  ['XLM', "Stellar's own coin. Network fees are paid in it."],
  ['Soroban', "Stellar's smart contracts."],
  ['Mainnet and testnet', 'Mainnet is the real network. Testnet is for trying things out, and its money is worth nothing.'],
  ['Friendbot', 'A service of the testnet that gives you free test XLM.'],
  ['Memo', 'A short text or number an exchange uses to see which customer a payment is for.'],
  ['Trustline', 'The permission a classic account needs before it can hold a token such as USDC. Vaults need none.'],
  ['Slippage', 'How much worse than the quote a price may get before the swap is called off.'],
  ['dApp', 'A website that works with your wallet.'],
];

const help: Topic[] = [
  {
    slug: 'messages-and-problems',
    title: 'Messages and problems',
    intro: 'What a message means and what to do about it.',
    subs: [],
    body: () => (
      <>
        <dl className="mt-6 flex flex-col divide-y divide-line rounded-2xl border border-line bg-white">
          {PROBLEMS.map(([q, a]) => (
            <div key={q} className="px-5 py-4">
              <dt className="font-semibold">{q}</dt>
              <dd className="pt-1.5 text-[15px] leading-relaxed text-soft">{a}</dd>
            </div>
          ))}
        </dl>
        <P>
          More answers are in the <A href="/#faq">FAQ</A>.
        </P>
      </>
    ),
  },
  {
    slug: 'glossary',
    title: 'Words used here',
    intro: 'Short explanations, in case one of them is new to you.',
    subs: [],
    body: () => (
      <dl className="mt-6 flex flex-col divide-y divide-line rounded-2xl border border-line bg-white">
        {GLOSSARY.map(([word, meaning]) => (
          <div key={word} className="px-5 py-3.5 sm:grid sm:grid-cols-[170px_1fr] sm:gap-4">
            <dt className="font-semibold">{word}</dt>
            <dd className="text-[15px] leading-relaxed text-soft">{meaning}</dd>
          </div>
        ))}
      </dl>
    ),
  },
  {
    slug: 'links',
    title: 'Links',
    intro: 'Everything else about STEQ.',
    subs: [],
    body: () => (
      <List>
        <li>
          <A href={VIDEO}>Demo video</A>
        </li>
        <li>
          <A href={STORE}>Chrome Web Store</A>
        </li>
        <li>
          <A href={APK}>Android app (beta)</A>
        </li>
        <li>
          <A href={GITHUB}>GitHub</A>, with every mainnet and testnet transaction in the README
        </li>
        <li>
          <A href={`${GITHUB}/blob/main/CHANGELOG.md`}>What was built when</A>
        </li>
        <li>
          <A href={`${GITHUB}/issues`}>Questions and problems</A>
        </li>
        <li>
          <A href="/privacy">Privacy policy</A>
        </li>
      </List>
    ),
  },
];

export const GROUPS: [string, Topic[]][] = [
  ['Get started', start],
  ['Use your wallet', use],
  ['Stay safe', safe],
  ['Build on STEQ', build],
  ['Help', help],
];

export const TOPICS = GROUPS.flatMap(([group, topics]) => topics.map((t) => ({ ...t, group, href: t.slug ? `/docs/${t.slug}` : '/docs' })));
