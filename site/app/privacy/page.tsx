import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Privacy policy · STEQ Wallet',
  description: 'What the STEQ Wallet browser extension and the Android app store, what they send and to whom.',
};

const RPCS = [
  'mainnet.sorobanrpc.com',
  'rpc.lightsail.network',
  'stellar.api.onfinality.io',
  'soroban-rpc.mainnet.stellar.gateway.fm',
  'soroban-rpc.creit.tech',
  'rpc.ankr.com',
  'horizon.stellar.org',
  'horizon-testnet.stellar.org',
  'soroban-testnet.stellar.org',
  'soroban-rpc.testnet.stellar.gateway.fm',
];

export default function Privacy() {
  const h2 = 'mt-10 font-display text-xl font-semibold';
  const p = 'mt-3 text-[15.5px] leading-relaxed text-soft';
  return (
    <main className="mx-auto max-w-2xl px-6 py-14">
      <a href="/" className="text-[14px] text-soft hover:text-ink">
        ← STEQ
      </a>
      <h1 className="mt-4 font-display text-4xl font-bold tracking-tight">Privacy policy</h1>
      <p className="mt-2 text-[14px] text-mute">STEQ Wallet browser extension and Android app (beta) · last updated December 31, 2026</p>

      <p className={p}>
        STEQ Wallet is a self-custodial Stellar wallet. There is no STEQ account, no STEQ server and no analytics. The developer never receives your keys, your
        balances or anything you do in the wallet.
      </p>

      <h2 className={h2}>What stays on your computer</h2>
      <p className={p}>
        Everything the wallet keeps is stored by Chrome on your own device (<code>chrome.storage</code>): your recovery phrase (24 words, or the 12 or 24 words you import), encrypted with AES-256-GCM
        under a key derived from your password with Argon2id; while the wallet is unlocked, the decrypted phrase in memory only (<code>chrome.storage.session</code>
        ); your settings, account names, address book, the list of websites you connected, the spending permissions you gave them, the tokens you added or hid,
        and a local history of your transactions. Removing the extension or using &quot;Reset wallet&quot; deletes all of it. Nothing is synced to any cloud by STEQ.
      </p>

      <h2 className={h2}>What leaves your computer</h2>
      <p className={p}>
        To show balances, prices and history and to submit transactions, the extension talks to public Stellar RPC servers run by third parties. Those requests
        contain your public addresses (your vault, and the courier addresses that belong to your words, the next unused ones included) and signed transactions,
        which are public on the Stellar network anyway, and the servers see your IP address. They never receive your recovery phrase, password or private keys. The servers used are:
      </p>
      <ul className="mt-3 list-disc pl-6 text-[15px] text-soft">
        {RPCS.map((r) => (
          <li key={r}>
            <code>{r}</code>
          </li>
        ))}
        <li>
          <code>friendbot.stellar.org</code>, only on testnet: when you press &quot;Fund with friendbot&quot;, or when a transaction needs more test XLM than your courier has
        </li>
      </ul>
      <p className={p}>Each of these operators has its own privacy policy.</p>
      <p className={p}>
        When you open a token&apos;s page, the extension asks Stellar&apos;s public Horizon servers (<code>horizon.stellar.org</code>,{' '}
        <code>horizon-testnet.stellar.org</code>) for that token&apos;s trade history; the request names the token, not your address. On mainnet the same servers are also asked for the recent trade price of tokens you hold that the Reflector oracle does not cover, again naming only the token. If your courier address has trustlines (for example a wallet you imported), they are
        also asked which assets that address holds, so STEQ can name the ones it does not list; that request contains the courier address, never your vault. When you send to a G address without a memo, they are asked for the latest public
        payments of that address, so STEQ can tell you if it belongs to an exchange that needs one; that request contains the recipient&apos;s address, not
        yours. If a payment with a memo stopped halfway and the RPC servers no longer know it, they are asked whether that transaction went through. When you open the NFTs
        tab, metadata stored on chain is read from the network; for NFTs whose metadata lives elsewhere, it is loaded from the address the NFT contract
        publishes (for example IPFS through <code>ipfs.io</code>), and those servers see your IP address.
      </p>

      <h2 className={h2}>Websites</h2>
      <p className={p}>
        The extension adds <code>window.steq</code> to web pages so sites can ask to connect. A site learns your vault address only after you approve the
        connection in a STEQ window, and every signature request needs your approval again. You can disconnect sites in Settings. The script STEQ adds to pages
        does not read page content; it only passes the site&apos;s requests to the wallet, with the time of your last click or key press on the page (not where or
        which key), so that a site you said no to cannot keep opening windows. That time is not stored and never leaves your computer.
      </p>

      <h2 className={h2}>What we do not do</h2>
      <p className={p}>
        No tracking, no advertising, no selling or sharing of data, no remote code. The extension&apos;s source code is public under the MIT license.
      </p>

      <h2 className={h2}>Contact</h2>
      <p className={p}>
        Questions or problems:{' '}
        <a className="underline" href="https://github.com/muammeryldrm42/STEQ-WALLET/issues" target="_blank" rel="noreferrer">
          github.com/muammeryldrm42/STEQ-WALLET/issues
        </a>
        .
      </p>

      <h2 id="android" className={`${h2} scroll-mt-6`}>
        The Android app (beta)
      </h2>
      <p className={p}>
        The Android app is the same wallet, so everything above is true for it as well, with these differences:
      </p>
      <ul className="mt-3 flex list-disc flex-col gap-2 pl-6 text-[15.5px] leading-relaxed text-soft">
        <li>
          <strong className="text-ink">Where it is kept.</strong> The app keeps the same things in its own private folder on your phone, and your recovery phrase only encrypted with your password. The folder is left out of Android&apos;s backups. Uninstalling the app or using &quot;Reset
          wallet&quot; deletes all of it.
        </li>
        <li>
          <strong className="text-ink">Whom it contacts.</strong> The same servers as the extension, for the same reasons. The app has no analytics, no advertising and no crash reports, and it does not look for updates.
        </li>
        <li>
          <strong className="text-ink">Permissions.</strong> It uses the internet, and it asks Android to keep the windows of other apps off the wallet. It has no access to your contacts, camera, microphone or location. Of your files it sees only a picture you choose yourself, for example as the logo of a token.
        </li>
        <li>
          <strong className="text-ink">Clipboard.</strong> If you copy your recovery phrase, the app marks it as sensitive and empties the clipboard after 30 seconds, or some minutes later when the app is not in front. It reads the clipboard only when you paste.
        </li>
        <li>
          <strong className="text-ink">Websites.</strong> The app cannot connect to websites yet, so the part about websites does not apply to it.
        </li>
        <li>
          <strong className="text-ink">Others involved.</strong> The app is downloaded from GitHub, and Android shows its screens with Android System WebView, a part of the phone. Both have privacy policies of their own.
        </li>
      </ul>
    </main>
  );
}
