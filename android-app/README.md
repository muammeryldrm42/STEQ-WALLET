# STEQ for Android (beta)

The wallet as an Android app: the same screens, the same vault and the same recovery words as the extension.

**Works:** creating and restoring a wallet, send, receive, swap, NFTs and the marketplace, the launchpad and the STEQ DEX, Aquarius pools, changing the vault key, mainnet and testnet.

**Not yet:** connecting to websites (dApps).

## How it is built

- The app is a small native shell ([Capacitor](https://capacitorjs.com)) around one web view. Nothing is loaded from a website: every file is inside the app.
- The screens are `extension/src/ui` and the wallet service is `extension/src/background`, both unchanged. The service runs in a web worker. `web/page-chrome.ts` and `web/worker-chrome.ts` stand in for the few Chrome functions they use.
- `android/app/src/main/java/app/vercel/steqwallet` is the phone's side: storage, clipboard, back button and the alarm for the auto-lock.

## How it keeps the words safe

- They are saved the way the extension saves them, sealed with the wallet password (Argon2id, AES-256-GCM), in the app's private folder. The app is left out of Android's backups.
- No screenshots and no screen recording, and no other app can draw over the wallet (Android 12 and later).
- Android stops the timers of an app that is not in front. So the auto-lock also has an alarm of Android's own, which rings when it is due or some minutes later. If the wallet does not answer it, the app ends itself.
- Copied recovery words are marked as sensitive and taken off the clipboard again.
- The only permission that reaches outside the phone is internet access.

It is a beta and has not been audited, like the contracts. Use small amounts.

## Build it

Node 24, JDK 21 and the Android SDK (platform 37) are needed.

```bash
npm ci                                  # in the repository's root
cd android-app && npm ci && npm run build
cd android && sh gradlew assembleRelease
```

Without a signing key the result is `app-release-unsigned.apk`. To sign it, set `STEQ_ANDROID_KEY` to a properties file with `storeFile`, `storePassword`, `keyAlias` and `keyPassword`. The key and that file never belong in this repository.

With `STEQ_TESTNET_ONLY=1` the build is "STEQ Testnet", an app of its own that cannot leave the test network.
