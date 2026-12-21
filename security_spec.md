# DAYMARK Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Identity Integrity**: Every user-owned document (`users/{userId}`, `users/{userId}/addresses/{addressId}`, `users/{userId}/cart/{productId}`, `orders/{orderId}`, `reviews/{reviewId}`, `newsletterSubscribers/{subscriberId}`) MUST bind its owner UID (`uid` or `userId`) strictly to `request.auth.uid` on creation and keep it immutable on update.
2. **Verified Email Gate**: All authenticated write operations require `request.auth.token.email_verified == true`.
3. **RBAC Privilege Isolation**: Admin status is derived solely from `admins/{request.auth.uid}` or the bootstrapped verified admin email (`sivaprakashpalraj@gmail.com` with `email_verified == true`). Client documents in `users/{userId}` NEVER hold writable role flags.
4. **Master Gate**: Subcollections (`addresses`, `cart`) check `exists(/databases/$(database)/documents/users/$(userId))` on create/write so orphaned subcollection records cannot exist without a user profile.
5. **Catalog & Config Authority**: Only verified admins may create or delete `products`, `categories`, `siteContent`, `shippingConfig`, or `admins`. Verified customers may only perform a bounded inventory decrement on `products` (`stock` strictly decreases and stays `>= 0`) or create orders with initial status `"Order Placed"`.
6. **Terminal Order Protection**: Once an order reaches `"Delivered"`, non-admin updates are strictly blocked; only admins can advance or correct order fulfillment statuses.
7. **PII Isolation & Query Enforcement**: `users`, `addresses`, `cart`, `orders`, and `newsletterSubscribers` forbid blanket reads. Customers may only `get` or `list` records where `resource.data.userId == request.auth.uid` (or `userId == request.auth.uid` path wildcard).
8. **Cross-Device Password Reset Sync Integrity**: `passwordResetSessions/{sessionId}` stores zero raw PII (only lowercase SHA-256 `emailHash` and `syncKeyHash`), uses 192-bit random IDs (`^pwr_[a-f0-9]{48}$`), forbids `list` queries, enforces server-time creation/expiry bounds (`<= 65 minutes`), requires SHA-256 `completionProof` matching `syncKeyHash` on updates, and locks terminal states (`completed`, `expired`, `invalid`).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Shadow Field Injection on User Profile**: Creating `users/{uid}` with extra field `isAdmin: true` or `role: "admin"` -> `PERMISSION_DENIED` (`keys().hasOnly(...)`).
2. **Unverified Admin Email Spoof**: Request with `request.auth.token.email == 'sivaprakashpalraj@gmail.com'` and `email_verified: false` writing to `products` -> `PERMISSION_DENIED`.
3. **Cross-Tenant Order Read**: Authenticated customer A calling `get(/orders/{orderB})` or `list(/orders)` without `where('userId', '==', uidA)` -> `PERMISSION_DENIED`.
4. **Order Status Self-Escalation**: Customer creating an order with `deliveryStatus: "Delivered"` or updating own order to `"Delivered"` -> `PERMISSION_DENIED`.
5. **Negative Price / Stock Poisoning**: Admin or user writing `price: -100` or `stock: -5` on `products` -> `PERMISSION_DENIED`.
6. **ID Poisoning**: Creating `products/{1500_char_id}` or `users/{uid}/addresses/bad$id!` -> `PERMISSION_DENIED` (`isValidId`).
7. **Timestamp Forgery**: Creating `orders/{id}` with backdated `createdAt` not equal to `request.time` -> `PERMISSION_DENIED`.
8. **Orphaned Address Write**: Writing `users/{uid}/addresses/{addrId}` when `users/{uid}` does not exist -> `PERMISSION_DENIED` (Master Gate).
9. **Cross-Tenant Address Hijack**: User A reading or modifying `users/{uidB}/addresses/{addrId}` -> `PERMISSION_DENIED`.
10. **Arbitrary Product Tampering by Customer**: Customer attempting `update` on `products/{id}` changing `price` or `name` instead of only decrementing `stock` -> `PERMISSION_DENIED`.
11. **Unbounded Array Exhaustion**: Creating `orders/{id}` with 100 items or `shippingConfig/default` with oversized arrays -> `PERMISSION_DENIED` (array `.size()` guard).
12. **PII Newsletter Scraping**: Customer calling `list(/newsletterSubscribers)` -> `PERMISSION_DENIED`.
13. **Reset Session Enumeration**: Unauthenticated or signed-in caller issuing `list(/passwordResetSessions)` -> `PERMISSION_DENIED`.
14. **Reset Session Forged Completion**: Updating `passwordResetSessions/{sessionId}` to `status: "completed"` with missing or wrong `completionProof` -> `PERMISSION_DENIED`.
15. **Reset Session Raw Email Shadow Field**: Creating `passwordResetSessions/{sessionId}` with a raw `email` field -> `PERMISSION_DENIED` (`keys().hasOnly(...)`).
16. **Reset Session Terminal Replay**: Updating a session already in `completed` / `expired` / `invalid` status -> `PERMISSION_DENIED`.

