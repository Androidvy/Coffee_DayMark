export type FactoryResetRazorpayMode = "test" | "live";

export interface FactoryResetOrderSummary {
  id: string;
  orderNumber: string;
  email: string;
  paymentMethod: string;
  paymentStatus: string;
  orderStatus: string;
  finalTotal: number;
  razorpayMode: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  createdAtIso: string | null;
  category: "test" | "unmarked_legacy" | "cod";
}

export interface FactoryResetPaymentSummary {
  id: string;
  paymentId: string;
  orderId: string;
  orderNumber: string;
  customerEmail: string;
  amount: number;
  method: string;
  status: string;
  rawGatewayStatus: string;
  mode: string;
  createdAtIso: string | null;
  category: "test" | "cod";
}

export interface FactoryResetReviewSummary {
  id: string;
  author: string;
  productName: string;
  rating: number;
  title: string;
  approved: boolean;
  createdAtIso: string | null;
}

export interface FactoryResetCustomerSummary {
  uid: string;
  email: string;
  displayName: string;
  createdAtIso: string | null;
  testOrderCount: number;
  liveOrderCount: number;
  isAdmin: boolean;
  addressCount: number;
  cartCount: number;
}

export interface FactoryResetPreviewCounts {
  testOrders: number;
  testPayments: number;
  unmarkedLegacyOrders: number;
  codOrders: number;
  codPayments: number;
  activityLogsForTestOrders: number;
  linkedWebhookEvents: number;
  linkedEmailOutbox: number;
  reviewsTotal: number;
  selectableCustomerProfiles: number;
  protectedLiveOrders: number;
  protectedLivePayments: number;
  protectedProducts: number;
  protectedAdmins: number;
}

export interface FactoryResetPreviewResponse {
  ok: true;
  scannedAtIso: string;
  razorpayServerMode: FactoryResetRazorpayMode;
  counts: FactoryResetPreviewCounts;
  testOrders: FactoryResetOrderSummary[];
  testPayments: FactoryResetPaymentSummary[];
  unmarkedLegacyOrders: FactoryResetOrderSummary[];
  codOrders: FactoryResetOrderSummary[];
  reviews: FactoryResetReviewSummary[];
  selectableCustomers: FactoryResetCustomerSummary[];
  protectedItems: string[];
}

export interface FactoryResetSelection {
  includeTestOrders: boolean;
  includeTestPayments: boolean;
  includeUnmarkedLegacyOrderIds: string[];
  includeCodOrderIds: string[];
  includeReviewIds: string[];
  includeCustomerUids: string[];
}

export interface FactoryResetSelectedCounts {
  orders: number;
  payments: number;
  activityLogs: number;
  webhookEvents: number;
  emailOutbox: number;
  reviews: number;
  customerProfiles: number;
  customerSubdocs: number;
  totalDocuments: number;
}

export interface FactoryResetBackupResponse {
  ok: true;
  backupId: string;
  createdAtIso: string;
  filename: string;
  sha256: string;
  verificationToken: string;
  expiresAtIso: string;
  documentCount: number;
  counts: FactoryResetSelectedCounts;
  backupPayloadJson: string;
}

export interface FactoryResetReportRecord {
  resetId: string;
  executedAtIso: string | null;
  adminUid: string;
  adminEmail: string;
  deletedOrdersCount: number;
  deletedPaymentsCount: number;
  deletedActivityCount: number;
  deletedWebhookEventsCount: number;
  deletedEmailOutboxCount: number;
  deletedReviewsCount: number;
  deletedCustomerProfilesCount: number;
  deletedCustomerSubdocsCount: number;
  totalDeletedRecords: number;
  backupSha256: string;
  backupDocumentCount: number;
  razorpayModeAtReset: FactoryResetRazorpayMode;
  skippedProtectedCount: number;
}

export interface FactoryResetExecuteResponse {
  ok: true;
  report: FactoryResetReportRecord;
}

export interface FactoryResetHistoryResponse {
  ok: true;
  razorpayServerMode: FactoryResetRazorpayMode;
  reports: FactoryResetReportRecord[];
}
