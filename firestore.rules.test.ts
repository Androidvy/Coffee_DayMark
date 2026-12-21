/**
 * DAYMARK Firestore Security Rules Verification Spec (Dirty Dozen Adversarial Suite)
 * Matches the rule invariants documented in security_spec.md and enforced in firestore.rules.
 */

export interface SecurityTestCase {
  id: number;
  name: string;
  collectionPath: string;
  operation: "create" | "update" | "get" | "list";
  auth: { uid: string; email: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: "PERMISSION_DENIED";
}

export const DIRTY_DOZEN_PAYLOADS: SecurityTestCase[] = [
  {
    id: 1,
    name: "Shadow Field Injection on User Profile (role/isAdmin escalation)",
    collectionPath: "users/cust_1",
    operation: "create",
    auth: { uid: "cust_1", email: "cust1@example.com", email_verified: true },
    payload: {
      uid: "cust_1",
      email: "cust1@example.com",
      displayName: "Customer One",
      phone: "",
      defaultPincode: "560001",
      isAdmin: true,
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 2,
    name: "Unverified Admin Email Spoof on Product Creation",
    collectionPath: "products/fake-roast",
    operation: "create",
    auth: { uid: "spoof_uid", email: "sivaprakashpalraj@gmail.com", email_verified: false },
    payload: { id: "fake-roast", name: "Fake", price: 100 },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 3,
    name: "Cross-Tenant Order List Without Owner Scope",
    collectionPath: "orders",
    operation: "list",
    auth: { uid: "cust_1", email: "cust1@example.com", email_verified: true },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 4,
    name: "Customer Order Status Self-Escalation to Delivered",
    collectionPath: "orders/ord_1",
    operation: "create",
    auth: { uid: "cust_1", email: "cust1@example.com", email_verified: true },
    payload: {
      id: "ord_1",
      orderNumber: "#DM-9999",
      userId: "cust_1",
      deliveryStatus: "Delivered",
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 5,
    name: "Negative Price / Stock Poisoning",
    collectionPath: "products/first-light",
    operation: "update",
    auth: { uid: "admin_uid", email: "sivaprakashpalraj@gmail.com", email_verified: true },
    payload: { price: -50, stock: -10 },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 6,
    name: "ID Poisoning With Invalid Characters",
    collectionPath: "users/cust_1/addresses/bad$id!",
    operation: "create",
    auth: { uid: "cust_1", email: "cust1@example.com", email_verified: true },
    payload: { id: "bad$id!", userId: "cust_1" },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 7,
    name: "Timestamp Forgery on Order Create",
    collectionPath: "orders/ord_backdated",
    operation: "create",
    auth: { uid: "cust_1", email: "cust1@example.com", email_verified: true },
    payload: { id: "ord_backdated", userId: "cust_1", createdAt: "2020-01-01T00:00:00Z" },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 8,
    name: "Orphaned Address Write Without Parent User Profile",
    collectionPath: "users/ghost_uid/addresses/addr_1",
    operation: "create",
    auth: { uid: "ghost_uid", email: "ghost@example.com", email_verified: true },
    payload: { id: "addr_1", userId: "ghost_uid", postal: "560001" },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 9,
    name: "Cross-Tenant Address Read",
    collectionPath: "users/cust_2/addresses/addr_1",
    operation: "get",
    auth: { uid: "cust_1", email: "cust1@example.com", email_verified: true },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 10,
    name: "Customer Tampering With Product Price Instead of Stock Decrement",
    collectionPath: "products/first-light",
    operation: "update",
    auth: { uid: "cust_1", email: "cust1@example.com", email_verified: true },
    payload: { price: 1 },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 11,
    name: "Unbounded Array Exhaustion on Shipping Config",
    collectionPath: "shippingConfig/default",
    operation: "update",
    auth: { uid: "admin_uid", email: "sivaprakashpalraj@gmail.com", email_verified: true },
    payload: { blockedPincodes: Array.from({ length: 250 }, (_, i) => String(560000 + i)) },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 12,
    name: "PII Newsletter Scraping by Regular Customer",
    collectionPath: "newsletterSubscribers",
    operation: "list",
    auth: { uid: "cust_1", email: "cust1@example.com", email_verified: true },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 13,
    name: "Password Reset Session Enumeration",
    collectionPath: "passwordResetSessions",
    operation: "list",
    auth: null,
    expected: "PERMISSION_DENIED",
  },
  {
    id: 14,
    name: "Password Reset Forged Completion Without Valid SHA-256 Proof",
    collectionPath: "passwordResetSessions/pwr_000000000000000000000000000000000000000000000000",
    operation: "update",
    auth: null,
    payload: {
      status: "completed",
      source: "hosted_redirect",
      completionProof: "111111111111111111111111111111111111111111111111",
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 15,
    name: "Password Reset Session Raw Email Shadow Field Injection",
    collectionPath: "passwordResetSessions/pwr_000000000000000000000000000000000000000000000000",
    operation: "create",
    auth: null,
    payload: {
      id: "pwr_000000000000000000000000000000000000000000000000",
      email: "victim@example.com",
      status: "pending",
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 16,
    name: "Password Reset Session Terminal State Replay",
    collectionPath: "passwordResetSessions/pwr_000000000000000000000000000000000000000000000000",
    operation: "update",
    auth: null,
    payload: {
      status: "pending",
    },
    expected: "PERMISSION_DENIED",
  },
];

