# Inactive Archive — Blaze Plan Not Required

The files inside `functions/src/` are **inactive archive references** and are **NOT deployed** (removed from `firebase.json`) because Firebase Cloud Functions v2 and Cloud Scheduler require upgrading Firebase to the paid **Blaze** billing plan.

DAYMARK's active Payment Recovery System runs 100% on **FREE tiers**:
- **Database & Atomic Transactions**: Firebase Firestore (**Spark Free Plan**)
- **Server-Side Payment APIs, Webhook Signature Verification, Refund Guard & Batch Reconciliation**: Vercel Hobby Free Plan (`/api/razorpay/*`)
- **Transactional Email API & Outbox**: Vercel Hobby Free Plan (`/api/notifications/email.ts`) supporting Brevo Free (300 emails/day, no card) and Resend Free (100 emails/day, no card), with a Spark Firestore `/emailOutbox` queue fallback.

Do not deploy `functions/` unless you explicitly decide to upgrade to Firebase Blaze billing in the future.
