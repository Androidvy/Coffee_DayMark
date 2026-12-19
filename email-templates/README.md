# DAYMARK Branded Firebase Authentication Emails

These responsive, table-based HTML templates match the DAYMARK storefront palette (`#243A30` dark green, `#FDC244` gold, `#FBF8EF` warm cream, `#E6DFCF` sand border) and avoid printing long raw Firebase URLs directly in the email body.

## Files
- `verify-email.html` — Subject: `Verify Your Email Address – DAYMARK`
- `reset-password.html` — Subject: `Reset Your Password – DAYMARK`

## Required Setup (Domain & Email Provider)
Firebase Auth's built-in email template editor strips custom HTML/buttons and always displays the raw `%LINK%` URL. To send full branded HTML emails from **`DAYMARK <noreply@daymark.in>`**:

1. **Purchase & verify `daymark.in`**
   - Buy `daymark.in` from a domain registrar (e.g., Cloudflare, Namecheap, GoDaddy).
   - Add the **SPF**, **DKIM**, and **DMARC** DNS records provided by your email provider so emails land in the inbox (not spam) and are legitimately authorized for `noreply@daymark.in`.

2. **Choose a transactional email provider**
   - Recommended options (free tiers available): **Resend**, **Brevo**, **Postmark**, or **SendGrid**.
   - Verify `daymark.in` in the provider dashboard before sending from `noreply@daymark.in`.

3. **Firebase Console configuration**
   - Go to **Authentication → Settings → Authorized domains** and add `coffee-day-mark.vercel.app` (and `daymark.in` once connected).
   - Go to **Authentication → Templates** → click the pencil icon → **Customize action URL** and set it to:
     `https://coffee-day-mark.vercel.app/auth/action`
   - Update **Sender name** to `DAYMARK`, **Reply-to**, and **Subject** (`Verify Your Email Address – DAYMARK` / `Reset Your Password – DAYMARK`) in the default templates as a fallback.

4. **Send the HTML templates from a Vercel Serverless Function (works on Firebase Spark free plan)**
   - Generate action links with Firebase Admin SDK (`generateEmailVerificationLink` / `generatePasswordResetLink`), pointing to `https://coffee-day-mark.vercel.app/auth/action`.
   - Replace `{{VERIFICATION_URL}}` / `{{RESET_URL}}` and `{{CUSTOMER_NAME}}` in these HTML files.
   - Send via your verified provider API (e.g., Resend SDK) using `from: "DAYMARK <noreply@daymark.in>"`.
   - Store all provider API keys and Firebase Admin credentials strictly as server-side environment variables in Vercel (never in client code).

## Built-In Website Handling
- `https://coffee-day-mark.vercel.app/auth/action` handles both `mode=verifyEmail` (calls Firebase `applyActionCode` and shows a branded success screen) and `mode=resetPassword` (renders the branded password reset screen).
- `https://coffee-day-mark.vercel.app/login?verified=1` shows a green email-verified confirmation banner.
