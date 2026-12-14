# Cue Desk — Beginner’s Guide to Packaging, Hosting & Paywalling

This folder contains everything you need to turn **Cue Desk** into a downloadable **Mac & Windows desktop app** with a **tamper-resistant 7-day free trial** and a **one-time purchase paywall**.

Everything uses free tiers to start — you only pay payment fees when someone actually buys.

---

## What’s in this folder?

| Folder / File | What it does |
|---|---|
| `app/` | Your Electron desktop app (wraps Cue Desk + offline Excel library + trial/license lock). |
| `license-server/` | A tiny free Cloudflare Worker that remembers which computers/emails already used a 7-day trial (stops wipe-and-reinstall) and verifies Lemon Squeezy license keys. |
| `website/` | Your free marketing & download website (host on Cloudflare Pages). |
| `.github/workflows/build.yml` | Builds Mac (`.dmg`) and Windows (`.exe`) installers automatically in the cloud on GitHub. |

---

## What you need installed on your computer (one-time)

1. **Node.js (v20 or v22)** — download the LTS installer from [nodejs.org](https://nodejs.org/).
2. **Free accounts** on:
   - [GitHub](https://github.com/) (builds your Mac & Windows installers + hosts the downloads)
   - [Cloudflare](https://dash.cloudflare.com/sign-up) (hosts your trial/license server + download website, both free)
   - [Lemon Squeezy](https://www.lemonsqueezy.com/) (handles checkout, UK/global VAT, invoices, and generates license keys)

---

## Step 1 — Test the desktop app on your own computer first

Open Terminal (Mac) or Command Prompt / PowerShell (Windows), go into the `app` folder, and run:

```bash
cd app
npm install
npm start
```

Cue Desk will open as a real desktop app!
- You’ll see a yellow **Setup mode** badge in the top right — that’s normal until you complete Steps 2–4.
- Test your Cue Sheet, Show Call, Clock Window, Excel import/export (now 100% offline), and OnTime connection.

---

## Step 2 — Generate your secret signing keys (1 command)

Your trial & license passes are digitally signed using **Ed25519** so nobody can forge a fake trial or extend it offline.

From the `license-server` folder, run:

```bash
cd ../license-server
node scripts/generate-keys.mjs
```

It will print two things:
1. **PRIVATE KEY** (one long line) — keep this secret! You’ll paste it into Cloudflare in Step 3.
2. **PUBLIC KEY** (`-----BEGIN PUBLIC KEY----- ... -----END PUBLIC KEY-----`) — paste this into `app/config.js` as `PUBLIC_KEY_PEM`.

---

## Step 3 — Deploy your free Trial & License Server (Cloudflare Worker)

Still inside the `license-server` folder:

1. Install Wrangler (Cloudflare’s deploy tool) and log in:
   ```bash
   npm install
   npx wrangler login
   ```
   *(A browser tab opens — click **Allow**.)*

2. Create the free database (KV) that remembers used trials so wiping/reinstalling won’t reset the 7-day timer:
   ```bash
   npx wrangler kv namespace create TRIALS_KV
   ```
   Copy the `id = "..."` it prints, open `license-server/wrangler.toml`, and replace `REPLACE_WITH_YOUR_KV_NAMESPACE_ID` with that ID.

3. Save your **PRIVATE KEY** (from Step 2) safely in Cloudflare:
   ```bash
   npx wrangler secret put PRIVATE_KEY_PKCS8_B64
   ```
   Paste the single-line private key and press Enter.

4. Deploy the server:
   ```bash
   npx wrangler deploy
   ```
   Cloudflare will print your live server URL, like:
   `https://cue-desk-license.your-name.workers.dev`

   Open that URL with `/health` at the end in your browser — you should see `{"ok":true,"service":"cue-desk-license"}`.

---

## Step 4 — Set up Checkout & License Keys (Lemon Squeezy)

1. Sign up at [lemonsqueezy.com](https://www.lemonsqueezy.com/) and create your store (they act as Merchant of Record, so they handle UK/EU/international VAT automatically).
2. Create a new **Product**:
   - Name: **Cue Desk — Lifetime License**
   - Pricing: **Single payment** (e.g. £39)
   - Under **License keys**: tick **Generate license keys**
   - Set **Activation limit** to e.g. **2** (lets a buyer install on their main show laptop + backup laptop; reinstalling on the same machine won’t waste a seat).
3. Publish the product and copy its **Checkout URL** (e.g. `https://yourstore.lemonsqueezy.com/buy/...`).
4. *(Optional but recommended)* Copy your **Product ID** from the Lemon Squeezy URL, uncomment `LEMON_PRODUCT_ID` in `license-server/wrangler.toml`, paste it in, and run `npx wrangler deploy` again.

---

## Step 5 — Connect the app to your server & checkout

Open `app/config.js` and paste in your 3 values:
- `LICENSE_SERVER_URL`: your Cloudflare Worker URL from Step 3
- `BUY_URL`: your Lemon Squeezy checkout URL from Step 4
- `PUBLIC_KEY_PEM`: your public key from Step 2

Now test it locally:

```bash
cd ../app
npm start
```

- On launch, the **Welcome to Cue Desk** box will pop up!
- Enter your email and click **Start 7-day trial** → it contacts your Cloudflare Worker, locks the trial to your computer + email, and unlocks Cue Desk for 7 days.
- Try closing the app, deleting `license.json` (in `~/Library/Application Support/cue-desk` on Mac or `%APPDATA%\cue-desk` on Windows), and reopening — your server will recognise your computer and refuse to start a fresh 7-day trial! *(If you enter the same email within the original 7 days, it restores your original remaining days; after 7 days it blocks.)*

---

## Step 6 — Automatically build Mac & Windows installers on GitHub

You don’t need both a Mac and a Windows PC — GitHub builds both for you for free!

1. Create a new repository on [github.com](https://github.com/new) named `cue-desk` (**Public** so your website download links work without login).
2. Push this whole `cue-desk-release` folder to that GitHub repository:
   ```bash
   git init
   git add .
   git commit -m "Initial Cue Desk v1.0.0"
   git branch -M main
   git remote add origin https://github.com/YOUR-USERNAME/cue-desk.git
   git push -u origin main
   ```
3. Create and push a version tag to trigger the automatic build:
   ```bash
   git tag v1.0.0
   git push origin v1.0.0
   ```
4. Go to the **Actions** tab on GitHub — in ~3–5 minutes it will finish building and publish a **Release** containing:
   - `Cue-Desk-1.0.0-arm64.dmg` (Mac — M1/M2/M3/M4)
   - `Cue-Desk-1.0.0-x64.dmg` (Mac — Intel)
   - `Cue-Desk-Setup-1.0.0.exe` (Windows)

---

## Step 7 — Publish your free download website (Cloudflare Pages)

1. Open `website/index.html` and update the 4 lines inside `SITE_CONFIG` at the bottom:
   - `githubRepo`: `'YOUR-USERNAME/cue-desk'`
   - `buyUrl`: your Lemon Squeezy checkout link
   - `priceText`: e.g. `'£39'`
   - `supportEmail`: your email address
2. In the **Cloudflare Dashboard** → **Workers & Pages** → **Create** → **Pages** → **Upload assets** (or connect your GitHub repo with Build output directory = `website`).
3. You’ll get a free live site (`cue-desk.pages.dev`) and can connect a custom domain (like `cuedesk.app`) anytime for ~£10/year.

---

## Step 8 — Code Signing (when you’re ready to sell publicly)

Unsigned installers still work for testing (on Mac: right-click → Open; on Windows: More info → Run anyway), **but** before advertising to paying customers you’ll want proper code signing so macOS and Windows trust your installer automatically:

- **macOS:** Join the [Apple Developer Program](https://developer.apple.com/) (£79/year), export your *Developer ID Application* certificate as a `.p12`, and add `MAC_CERTS`, `MAC_CERTS_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID` as GitHub Repository Secrets (then uncomment the `env:` block in `.github/workflows/build.yml`).
- **Windows:** Sign up for **Microsoft Azure Trusted Signing** (~£8/month) — much cheaper than traditional £300+/yr Windows certificates — and plug it into `electron-builder`.

---

## How to view your trial emails

Anytime you want to see who has tried Cue Desk (to follow up or offer support), go to **Cloudflare Dashboard → Storage & Databases → KV → `TRIALS_KV`** — every trial user’s email, platform, and start date is stored right there.
