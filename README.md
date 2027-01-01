# Krona for phones

A personal budgeting and analytics app for iPhone and Android, built with Expo. Your data stays in a database on the phone. There is no server and no account.

## What's in it

- **Overview**: income, expenses and what's left for the month, a spending breakdown, a searchable transaction list, and things worth a look.
- **Budget**: plan each category, see what's left to spend, and get a safe-to-spend figure per day. A plan carries forward until you change it.
- **Analytics**: savings rate, runway, fixed costs, cash flow, net worth, what moved against your average, daily heatmap, weekday pattern, top merchants, unusual charges and a month-end forecast.
- **Wallets**: net worth, wallets and moving money between them.
- **Tools**: savings goals, repeating payments, savings and loan calculators, categories, rules, CSV import, Íslandsbanki sync, backup and restore, hide amounts and Face ID lock.

## Run it on your phone

This is the quickest way, and it doesn't need a Mac.

1. Install **Expo Go** from the App Store or Google Play.
2. In this folder, run:

   ```bash
   npm install
   ```

   ```bash
   npx expo start
   ```

3. Scan the QR code with the iPhone camera, or from inside Expo Go on Android. The phone and computer need to be on the same network.

Expo Go has limits: it can't receive `krona://` links, so connecting the bank uses the paste step described below, and Face ID may not work fully.

## Install it as a real app

Builds run in the cloud through EAS, so you don't need Xcode. You need a free Expo account.

```bash
npx eas-cli@latest build --platform android --profile preview
```

```bash
npx eas-cli@latest build --platform ios
```

Android produces an installable file at no cost once the `preview` profile in `eas.json` sets `"android": { "buildType": "apk" }`. Installing on an iPhone needs a paid Apple Developer account ($99 a year). Run `npx eas-cli@latest build:configure` first to create `eas.json`.

## Bring over your desktop data

1. On the computer, run this. It writes `data/krona-backup.json` in the Krona folder:

   ```bash
   npm run export-desktop
   ```

2. Move that file to the phone, for example with AirDrop.
3. In the app, go to **Tools**, **Backup & data**, **Restore from a backup**.
4. Delete the file from the computer and the phone. It holds your full transaction history and isn't encrypted.

## Connect Íslandsbanki

Go to **Tools**, **Íslandsbanki**. The setup screen walks through getting an Enable Banking application of your own step by step, then takes the application ID, redirect URL and private key. The key is kept in the phone's secure storage.

A small redirect page, hosted separately, hands the login result to the app. If the app doesn't open after the bank login, copy the address shown on that page and paste it under **Paste a login address**.

Bank access has to be renewed in the app when it expires.

## Good to know

- Nothing is backed up automatically. A lost phone means lost data unless you've saved a backup under **Backup & data**.
- A transaction you enter by hand in a wallet that also gets statements will count twice once the statement arrives. Delete your entry after importing.
- The rest of Krona is unchanged. `src/core` began as a copy of the desktop app's `lib`, so a fix in one doesn't reach the other.

## The web version

It runs at https://eidurewan.github.io/krona-app/ as a demo. Its database lives in memory, so everything you enter is gone when the page reloads, and bank sync and Face ID aren't available. Nothing you enter leaves the browser.

To publish a new version:

```bash
npm run deploy
```

## For development

```bash
npm test
```

```bash
npx expo lint
```

`npx expo start --web` gives a browser preview for checking layouts. Its database lives in memory and empties on reload, and bank sync and Face ID aren't available there.

The code in `src/core` has no React Native dependencies, which is what lets the tests run it under Node. Routes live in `src/app`, and screens and sheets in `src/ui`.
