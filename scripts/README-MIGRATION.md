# DAYMARK Safe Backup & Migration Guide (Simple English)

**Current status checked (read-only — nothing migrated, changed, or deployed):**
- **Old project (`gen-lang-client-0600964723`)**: Untouched and still holding your live data.
- **New project (`daymark-store`)**: Firestore `(default)` database is live and rules are published (`products`, `categories`, and `origins` return `HTTP 200`; `shippingConfig/default`, `siteContent/storefront`, and `test/connection` return `HTTP 404` until data is imported).
- **Backups (`./data/backups/`)**: No backup file exists yet.
- **Billing**: Both projects stay on **free plans (₹0/month)**. No Blaze upgrade, no Cloud Functions, no paid services.

---

## Step 1 — Confirm Security Rules & Auth in `daymark-store` (Free)
1. Rules are already live in `daymark-store` (make sure you published the **latest hardened `/firestore.rules`**).
2. Double-check in `daymark-store` → **Authentication**: **Email/Password** and **Google** are enabled, and `coffee-day-mark.vercel.app` is added under **Settings → Authorized domains**.

---

## Step 2 — Back Up Your Old Data Safely (Read-Only, On Your Computer)
Because your old project is a Google AI Studio Starter Tier project (no server-side Admin IAM) and I never ask for your password, **you run the export privately on your own computer**. It uses your existing admin login (`sivaprakashpalraj@gmail.com`) and **only reads** — zero edits, zero deletes.

Find your old project's public Web API key (`apiKey` from `gen-lang-client-0600964723`).

- **If you signed in with Google (no password):** double-click `scripts\windows\1-Backup-Old-Data-Google.bat` (or run the command below). It opens a local browser page on your PC where you click **Sign in with Google & Back Up**:

```bash
SOURCE_FIREBASE_API_KEY="<old-public-web-api-key>" \
  npx tsx scripts/migrate-firebase.ts --mode=export-google
```

- **If you signed in with Email/Password:** double-click `scripts\windows\1-Backup-Old-Data.bat` (or run):

```bash
SOURCE_FIREBASE_API_KEY="<old-public-web-api-key>" \
  npx tsx scripts/migrate-firebase.ts --mode=export-client
```

Both modes **only read** the old project and save a local backup inside **`./data/backups/daymark-backup-XXXX.json`** (which is already git-ignored so customer data is never uploaded to GitHub).

**What it backs up:**
- **Catalog & Settings:** `products`, `categories`, `origins`, `siteContent`, `reviews`, `shippingConfig`
- **Customers:** `users` + `users/*/addresses` + `users/*/cart`
- **Orders & Payments:** `orders`, `payments`, `newsletterSubscribers`, `admins`
- **Optional:** `emailOutbox` (skipped cleanly if your older live rules don't expose it yet)
- **Skipped:** temporary `passwordResetSessions` and `webhookEvents`

---

## Step 3 — Check the Exact Dry-Run Counts (Writes Nothing)
Create a least-privilege service account **only** in your new `daymark-store` project:
1. Google Cloud Console (`daymark-store`) → **IAM & Admin → Service Accounts**.
2. Create `daymark-webhook` with **only** role **`roles/datastore.user`** (Cloud Datastore User — never Owner/Editor).
3. Download its JSON key to a **private folder outside this project** (never commit it to Git, never paste it into chat).

Now run the **dry-run** to see the exact counts of every collection before writing anything:

```bash
TARGET_SERVICE_ACCOUNT_PATH="/secure/local/path/daymark-store-sa.json" \
  npx tsx scripts/migrate-firebase.ts --mode=import-backup --file=./data/backups/daymark-backup-XXXX.json
```

Nothing is written without `--execute`.

---

## Step 4 — Import Safely (Only After You Check the Dry-Run)
To guarantee **no existing document in `daymark-store` is ever overwritten**, pass `--skip-existing`:

```bash
TARGET_SERVICE_ACCOUNT_PATH="/secure/local/path/daymark-store-sa.json" \
  npx tsx scripts/migrate-firebase.ts --mode=import-backup --file=./data/backups/daymark-backup-XXXX.json --skip-existing --execute
```

The script also has a built-in safety block that **refuses to run** if the target project ID accidentally matches `gen-lang-client-0600964723`.

---

## Step 5 — How Customer Logins & Passwords Are Handled
- **Passwords are never stored in Firestore**, so the Firestore backup does not contain passwords.
- Because AI Studio Starter Tier projects typically block CLI `auth:export`, customers simply sign in to `daymark-store` with **Google** or use **Forgot Password** once with their existing email.
- After they sign in, run this safe helper to re-link their existing `orders` and `payments` to their new UID strictly by verified email (dry-run first, then add `--execute`; temporarily grant `roles/firebaseauth.viewer` to the service account while running it, then remove that role):

```bash
TARGET_SERVICE_ACCOUNT_PATH="/secure/local/path/daymark-store-sa.json" \
  npx tsx scripts/migrate-firebase.ts --mode=relink-auth-email
```

---

## Step 6 — Free-Plan Automatic Webhook Setup (After Migration & Testing)
Add these **only** in Vercel → Settings → Environment Variables (free Hobby plan):
- `FIREBASE_PROJECT_ID=daymark-store`
- `FIREBASE_DATABASE_ID=(default)`
- `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` (or `FIREBASE_SERVICE_ACCOUNT_JSON`)
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
- Optional free email: `BREVO_API_KEY` (300/day free) or `RESEND_API_KEY` (100/day free) + `EMAIL_FROM`

Test a Razorpay Test Mode order and immediately close the browser tab to verify automatic order confirmation, single stock deduction, and cart clearing before switching production traffic. Keep the old project untouched for at least 30 days as a rollback copy.
