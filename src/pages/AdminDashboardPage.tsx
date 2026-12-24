import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowRight,
  Bell,
  Calendar,
  CheckCircle2,
  CreditCard,
  Database,
  Eye,
  EyeOff,
  FileText,
  FolderTree,
  ImagePlus,
  IndianRupee,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  MessageSquare,
  Package,
  Pencil,
  Plus,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sliders,
  Star,
  Trash2,
  TrendingUp,
  Truck,
  UserRound,
  Users,
  X,
} from "lucide-react";
import type {
  DeliveryStatus,
  DeliveryZoneKey,
  PaymentMethod,
  PaymentStatus,
  ShippingCalculationResult,
  ShippingSettings,
} from "../../shared/shippingTypes";
import {
  formatIstCompact,
  formatIstDate,
  formatIstDateShort,
  formatIstDateTime,
  formatIstDay,
  formatIstTime,
} from "../utils/dateTime";
import { formatPrice, formatWeightGrams, INDIAN_STATES, type RoastType } from "../data/products";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import { RouteSkeleton } from "../components/RouteSkeleton";
import { ADMIN_BOOTSTRAP_EMAIL, toSlugId } from "../lib/firebase";
import { formatBytesCompact } from "../utils/imageOptimize";
import {
  deriveOrderLifecycleFromPaymentStatus,
  getOrderLifecycleInfo,
  isConfirmedRevenueOrder,
} from "../utils/orderStatus";
import {
  addAdminMember,
  deleteCategoryAdmin,
  deleteImageFromStorage,
  deleteOriginAdmin,
  deleteProductAdmin,
  deleteReviewAdmin,
  fetchAdminsList,
  fetchAllCustomersAdmin,
  fetchAllOrdersAdmin,
  fetchAllReviewsAdmin,
  removeAdminMember,
  saveCategoryAdmin,
  saveOriginAdmin,
  saveProductAdmin,
  saveSiteContentAdmin,
  seedInitialCatalogToFirestore,
  subscribeAllOrdersAdmin,
  toggleProductAvailabilityAdmin,
  updateOrderStatusAdmin,
  updateReviewApprovedAdmin,
  uploadImageToStorage,
  type AdminMemberRecord,
  type AdminOrderRecord,
  type CatalogProduct,
  type CategoryRecord,
  type CustomerProfile,
  type OriginRecord,
  type ReviewRecord,
  type SiteContentRecord,
} from "../services/firebaseStore";
import {
  calculateShippingApi,
  fetchFrontendShippingSettings,
  resetFrontendSettings,
  saveFrontendSettings,
} from "../services/shippingApi";
import type { PaymentRecord } from "../../shared/paymentTypes";
import {
  fetchAllPaymentsAdmin,
  reconcilePaymentAttemptAdmin,
  reconcilePaymentAttemptWithDiagnosticsAdmin,
  subscribeAllPaymentsAdmin,
} from "../services/paymentStore";
import { AdminRevenueChart } from "../components/admin/AdminRevenueChart";
import { AdminOrderDetailModal } from "../components/admin/AdminOrderDetailModal";
import { AdminCustomerDetailModal } from "../components/admin/AdminCustomerDetailModal";
import { AdminPaymentsSection } from "../components/admin/AdminPaymentsSection";
import { AdminPaymentDetailModal } from "../components/admin/AdminPaymentDetailModal";
import { AdminRecoverPaymentModal } from "../components/admin/AdminRecoverPaymentModal";
import { AdminRefundModal } from "../components/admin/AdminRefundModal";
import { AdminFactoryResetSection } from "../components/admin/AdminFactoryResetSection";

export type DashboardTab =
  | "overview"
  | "products"
  | "orders"
  | "payments"
  | "customers"
  | "content"
  | "reviews"
  | "shipping"
  | "admins";

type InventorySubTab = "products" | "categories";
type ShippingSubTab = "general" | "weights" | "zones" | "simulator";

const ZONE_KEYS: DeliveryZoneKey[] = ["local", "regional", "metro", "national", "special"];
const DELIVERY_STATUSES: DeliveryStatus[] = [
  "Order Placed",
  "Roasted & Packed",
  "Dispatched",
  "Out for Delivery",
  "Delivered",
];

function createEmptyProduct(
  nextOrder: number,
  defaultCategory: string,
  defaultOrigin: string
): CatalogProduct {
  return {
    id: "",
    name: "",
    category: defaultCategory || "House Blend",
    categoryId: toSlugId(defaultCategory || "house-blend", "cat"),
    origin: defaultOrigin || "House Blend",
    notes: "",
    price: 480,
    roast: "medium",
    bg: "#F9CB55",
    image: "/images/first-light.svg",
    storagePath: undefined,
    additionalImages: [],
    additionalStoragePaths: [],
    fallbackImage: "/images/first-light.svg",
    description: "",
    brewTip: "18 g coffee to 290 ml water at 93°C · 2:45 min.",
    weight: "12 oz (340 g)",
    weightGrams: 340,
    grossWeightGrams: 365,
    dimensionsCm: { length: 22, width: 13, height: 9 },
    stock: 30,
    isAvailable: true,
    sortOrder: nextOrder,
  };
}

function getOrderBadgeClass(status: DeliveryStatus): string {
  switch (status) {
    case "Delivered":
      return "is-sage";
    case "Dispatched":
    case "Out for Delivery":
      return "is-neutral";
    default:
      return "is-amber";
  }
}

export function AdminDashboardPage({ defaultTab = "overview" }: { defaultTab?: DashboardTab }) {
  const {
    navigate,
    products,
    categories,
    origins,
    siteContent,
    hasFirestoreCatalog,
    refreshStorefront,
    refreshShippingConfig,
    showToast,
  } = useCart();
  const { user, authReady, isVerified, isAdmin, profile, updateProfileData, logout } = useAuth();

  const [activeTab, setActiveTab] = useState<DashboardTab>(defaultTab);
  const [inventorySubTab, setInventorySubTab] = useState<InventorySubTab>("products");
  const [shippingSubTab, setShippingSubTab] = useState<ShippingSubTab>("general");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  // Admin Workspace State
  const [loadingAdminData, setLoadingAdminData] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [seedingCatalog, setSeedingCatalog] = useState(false);
  const [seedingStatus, setSeedingStatus] = useState<string>("");

  // Orders & Customers & Reviews & Admins
  const [orders, setOrders] = useState<AdminOrderRecord[]>([]);
  const [orderFilter, setOrderFilter] = useState<
    | "all"
    | "confirmed"
    | "awaiting_payment"
    | "expired"
    | "failed"
    | "cancelled"
    | "refund_required"
    | "refunded"
    | DeliveryStatus
  >("all");
  const [orderSearch, setOrderSearch] = useState("");
  const [trackingDrafts, setTrackingDrafts] = useState<Record<string, string>>({});
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [loadingPayments, setLoadingPayments] = useState(false);
  const [selectedPaymentId, setSelectedPaymentId] = useState<string | null>(null);
  const [reconcilingPaymentId, setReconcilingPaymentId] = useState<string | null>(null);
  const [verifyingPendingPayments, setVerifyingPendingPayments] = useState(false);
  const [recoveryTarget, setRecoveryTarget] = useState<{
    open: boolean;
    paymentId: string;
    attemptId?: string;
  } | null>(null);
  const [refundTarget, setRefundTarget] = useState<{
    order?: AdminOrderRecord;
    payment?: PaymentRecord;
  } | null>(null);

  const [customers, setCustomers] = useState<CustomerProfile[]>([]);
  const [customerSearch, setCustomerSearch] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerProfile | null>(null);

  const [adminReviews, setAdminReviews] = useState<ReviewRecord[]>([]);
  const [reviewFilter, setReviewFilter] = useState<"all" | "approved" | "hidden">("all");
  const [reviewSearch, setReviewSearch] = useState("");
  const [confirmDeleteReviewId, setConfirmDeleteReviewId] = useState<string | null>(null);

  const [adminsList, setAdminsList] = useState<AdminMemberRecord[]>([]);
  const [newAdminUid, setNewAdminUid] = useState("");
  const [newAdminEmail, setNewAdminEmail] = useState("");

  // Admin own profile editor
  const [adminProfileName, setAdminProfileName] = useState("");
  const [adminProfilePhone, setAdminProfilePhone] = useState("");
  const [adminProfilePin, setAdminProfilePin] = useState("");
  const [adminProfilePref, setAdminProfilePref] = useState<"whole-bean" | "ground">("whole-bean");
  const [savingAdminProfile, setSavingAdminProfile] = useState(false);

  // Products CRUD
  const [editingProduct, setEditingProduct] = useState<CatalogProduct | null>(null);
  const [savingProduct, setSavingProduct] = useState(false);
  const [togglingProductId, setTogglingProductId] = useState<string | null>(null);
  const [deletingProductId, setDeletingProductId] = useState<string | null>(null);
  const [confirmDeleteProduct, setConfirmDeleteProduct] = useState<CatalogProduct | null>(null);
  const [inventoryFeedback, setInventoryFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [multiUploadLabel, setMultiUploadLabel] = useState<string | null>(null);
  const [multiUploadProgress, setMultiUploadProgress] = useState<number | null>(null);
  const [extraImageUrlInput, setExtraImageUrlInput] = useState("");
  const productFormRef = useRef<HTMLFormElement | null>(null);
  const productNameInputRef = useRef<HTMLInputElement | null>(null);
  const originalProductRef = useRef<CatalogProduct | null>(null);
  const saveProductLockRef = useRef(false);
  const isUploadingImage = uploadProgress !== null || multiUploadProgress !== null;

  const openEditProduct = useCallback((prod: CatalogProduct) => {
    setInventorySubTab("products");
    setInventoryFeedback(null);
    const cloned: CatalogProduct = {
      ...prod,
      dimensionsCm: { ...prod.dimensionsCm },
      additionalImages: [...(prod.additionalImages || [])],
      additionalStoragePaths: [...(prod.additionalStoragePaths || [])],
    };
    originalProductRef.current = {
      ...cloned,
      dimensionsCm: { ...cloned.dimensionsCm },
      additionalImages: [...cloned.additionalImages],
      additionalStoragePaths: [...(cloned.additionalStoragePaths || [])],
    };
    setEditingProduct(cloned);
    window.requestAnimationFrame(() => {
      productFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      window.setTimeout(() => {
        productNameInputRef.current?.focus({ preventScroll: true });
      }, 220);
    });
  }, []);

  // Categories & Origins CRUD
  const [catForm, setCatForm] = useState<CategoryRecord>({
    id: "",
    name: "",
    description: "",
    active: true,
    sortOrder: 4,
  });
  const [savingCat, setSavingCat] = useState(false);

  const [originForm, setOriginForm] = useState<OriginRecord>({
    id: "",
    name: "",
    description: "",
    active: true,
    sortOrder: 5,
  });
  const [savingOrigin, setSavingOrigin] = useState(false);

  // Website Content CMS
  const [contentDraft, setContentDraft] = useState<SiteContentRecord>(siteContent);
  const [savingContent, setSavingContent] = useState(false);
  const [contentUploadPct, setContentUploadPct] = useState<number | null>(null);

  // Shipping Rules State
  const [shippingDraft, setShippingDraft] = useState<ShippingSettings | null>(null);
  const [blockedText, setBlockedText] = useState("");
  const [savingShipping, setSavingShipping] = useState(false);

  // Shipping Rate Simulator
  const [simProductId, setSimProductId] = useState(products[0]?.id || "first-light");
  const [simQty, setSimQty] = useState(1);
  const [simPin, setSimPin] = useState("400001");
  const [simPromo, setSimPromo] = useState("");
  const [simPay, setSimPay] = useState<PaymentMethod>("prepaid");
  const [simResult, setSimResult] = useState<ShippingCalculationResult | null>(null);

  useRevealObserver(`admin-${isAdmin}-${activeTab}`);

  useEffect(() => {
    setActiveTab(defaultTab);
  }, [defaultTab]);

  useEffect(() => {
    setContentDraft(siteContent);
  }, [siteContent]);

  useEffect(() => {
    if (products.length > 0 && !products.some((p) => p.id === simProductId)) {
      setSimProductId(products[0].id);
    }
  }, [products, simProductId]);

  useEffect(() => {
    setAdminProfileName(profile?.displayName || user?.displayName || "");
    setAdminProfilePhone(profile?.phone || "");
    setAdminProfilePin(profile?.defaultPincode || "");
    setAdminProfilePref(profile?.coffeePreference === "ground" ? "ground" : "whole-bean");
  }, [profile, user]);

  const adminUid = user?.uid ?? null;

  const loadAdminWorkspace = useCallback(
    async (options?: { includeOrders?: boolean }) => {
      if (!adminUid || !isVerified || !isAdmin) return;
      const includeOrders = options?.includeOrders ?? true;
      setLoadingAdminData(true);
      setAdminError(null);
      try {
        const results = await Promise.allSettled([
          includeOrders ? fetchAllOrdersAdmin() : Promise.resolve(null),
          fetchAllCustomersAdmin(),
          fetchAllReviewsAdmin(),
          fetchAdminsList(),
          fetchFrontendShippingSettings(),
        ]);

        const errors: string[] = [];

        if (includeOrders) {
          if (results[0].status === "fulfilled" && Array.isArray(results[0].value)) {
            const ordersRes = results[0].value;
            setOrders(ordersRes);
            setTrackingDrafts((prev) => {
              const next = { ...prev };
              ordersRes.forEach((o) => {
                if (next[o.id] === undefined) next[o.id] = o.trackingNumber || "";
              });
              return next;
            });
          } else if (results[0].status === "rejected") {
            errors.push("orders");
          }
        }

        if (results[1].status === "fulfilled") {
          setCustomers(results[1].value);
        } else {
          errors.push("customers");
        }

        if (results[2].status === "fulfilled") {
          setAdminReviews(results[2].value);
        } else {
          errors.push("reviews");
        }

        if (results[3].status === "fulfilled") {
          setAdminsList(results[3].value);
        } else {
          errors.push("admin team");
        }

        if (results[4].status === "fulfilled") {
          setShippingDraft(results[4].value);
          setBlockedText(results[4].value.blockedPincodes.join(", "));
        } else {
          errors.push("shipping rules");
        }

        if (errors.length > 0) {
          setAdminError(
            `Could not load ${errors.join(", ")} from Firestore. Please check your connection and retry.`
          );
        }
      } finally {
        setLoadingAdminData(false);
      }
    },
    [adminUid, isVerified, isAdmin]
  );

  useEffect(() => {
    if (authReady && !user) {
      const target = defaultTab === "shipping" ? "/admin/shipping" : "/admin";
      navigate(`/login?redirect=${encodeURIComponent(target)}`);
    }
  }, [authReady, user, defaultTab, navigate]);

  useEffect(() => {
    if (adminUid && isVerified && isAdmin) {
      // Let subscribeAllOrdersAdmin drive orders directly on mount to avoid racing an
      // identical getDocs query against the live onSnapshot target.
      void loadAdminWorkspace({ includeOrders: false });
      setLoadingPayments(true);
      const unsubOrders = subscribeAllOrdersAdmin(
        (liveOrders) => {
          setOrders(liveOrders);
          setTrackingDrafts((prev) => {
            const next = { ...prev };
            liveOrders.forEach((o) => {
              if (next[o.id] === undefined) next[o.id] = o.trackingNumber || "";
            });
            return next;
          });
        },
        () => {
          setAdminError((prev) => prev || "Live order sync paused. Click refresh to reconnect.");
        }
      );
      const unsubPayments = subscribeAllPaymentsAdmin(
        (livePayments) => {
          setPayments(livePayments);
          setLoadingPayments(false);
        },
        () => {
          setLoadingPayments(false);
          setAdminError((prev) => prev || "Live payment sync paused. Click refresh to reconnect.");
        }
      );
      return () => {
        unsubOrders();
        unsubPayments();
      };
    } else {
      setOrders([]);
      setPayments([]);
      setLoadingPayments(false);
      setCustomers([]);
      setAdminReviews([]);
      setAdminsList([]);
      setShippingDraft(null);
      setEditingProduct(null);
      setSelectedOrderId(null);
      setSelectedPaymentId(null);
      setSelectedCustomer(null);
      setAdminError(null);
    }
  }, [adminUid, isVerified, isAdmin, loadAdminWorkspace]);

  const todayLabel = useMemo(() => `${formatIstDateShort(Date.now())} (IST)`, []);

  // KPI Metrics — strictly count confirmed orders toward revenue, order counts, and active fulfillment
  const stats = useMemo(() => {
    const confirmedOrders = orders.filter((o) => isConfirmedRevenueOrder(o));
    const failedOrdersCount = orders.filter((o) => getOrderLifecycleInfo(o).kind === "failed").length;
    const awaitingOrdersCount = orders.filter(
      (o) => getOrderLifecycleInfo(o).kind === "awaiting_payment"
    ).length;
    const expiredOrdersCount = orders.filter(
      (o) => getOrderLifecycleInfo(o).kind === "expired"
    ).length;
    const revenue = confirmedOrders.reduce((sum, o) => sum + (o.finalTotal || 0), 0);
    const avgOrder =
      confirmedOrders.length > 0 ? Math.round(revenue / confirmedOrders.length) : 0;
    const lowStockProducts = products.filter((p) => !p.isAvailable || p.stock <= 8);
    const pendingOrders = confirmedOrders.filter((o) => o.deliveryStatus !== "Delivered").length;
    const hiddenReviews = adminReviews.filter((r) => !r.approved).length;
    return {
      productCount: products.length,
      lowStock: lowStockProducts.length,
      lowStockProducts,
      orderCount: confirmedOrders.length,
      failedOrdersCount,
      awaitingOrdersCount,
      expiredOrdersCount,
      pendingOrders,
      revenue,
      avgOrder,
      customerCount: customers.length,
      hiddenReviews,
    };
  }, [orders, products, customers, adminReviews]);

  const selectedOrder = useMemo(
    () => (selectedOrderId ? orders.find((o) => o.id === selectedOrderId) || null : null),
    [orders, selectedOrderId]
  );

  const selectedPayment = useMemo(
    () => (selectedPaymentId ? payments.find((p) => p.id === selectedPaymentId) || null : null),
    [payments, selectedPaymentId]
  );

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return orders.filter((o) => {
      const info = getOrderLifecycleInfo(o);
      if (orderFilter !== "all") {
        if (orderFilter === "confirmed" && !info.isConfirmed) return false;
        if (orderFilter === "failed" && info.kind !== "failed") return false;
        if (orderFilter === "cancelled" && info.kind !== "cancelled") return false;
        if (orderFilter === "awaiting_payment" && info.kind !== "awaiting_payment") return false;
        if (orderFilter === "expired" && info.kind !== "expired") return false;
        if (orderFilter === "refund_required" && info.kind !== "refund_required") return false;
        if (orderFilter === "refunded" && info.kind !== "refunded") return false;
        if (
          DELIVERY_STATUSES.includes(orderFilter as DeliveryStatus) &&
          (!info.isConfirmed || o.deliveryStatus !== orderFilter)
        ) {
          return false;
        }
      }
      if (!q) return true;
      const hay = `${o.orderNumber} ${o.address.firstName} ${o.address.lastName} ${o.email} ${o.trackingNumber || ""} ${o.address.postal} ${info.adminLabel} ${o.razorpayPaymentId || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [orders, orderFilter, orderSearch]);

  const customerOrderStats = useMemo(() => {
    const byUid = new Map<string, { count: number; total: number }>();
    const byEmail = new Map<string, { count: number; total: number }>();
    orders.forEach((o) => {
      if (!isConfirmedRevenueOrder(o)) return;
      if (o.userId) {
        const cur = byUid.get(o.userId) || { count: 0, total: 0 };
        cur.count += 1;
        cur.total += o.finalTotal || 0;
        byUid.set(o.userId, cur);
      }
      const em = (o.email || "").trim().toLowerCase();
      if (em) {
        const cur = byEmail.get(em) || { count: 0, total: 0 };
        cur.count += 1;
        cur.total += o.finalTotal || 0;
        byEmail.set(em, cur);
      }
    });
    return { byUid, byEmail };
  }, [orders]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) => {
      const hay = `${c.displayName || ""} ${c.email || ""} ${c.phone || ""} ${c.defaultPincode || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [customers, customerSearch]);

  const getCustomerOrders = useCallback(
    (c: CustomerProfile) => {
      const em = (c.email || "").trim().toLowerCase();
      return orders.filter((o) => o.userId === c.uid || (em && (o.email || "").trim().toLowerCase() === em));
    },
    [orders]
  );

  const filteredReviews = useMemo(() => {
    const q = reviewSearch.trim().toLowerCase();
    return adminReviews.filter((r) => {
      if (reviewFilter === "approved" && !r.approved) return false;
      if (reviewFilter === "hidden" && r.approved) return false;
      if (!q) return true;
      const hay = `${r.title} ${r.quote} ${r.author} ${r.city} ${r.productName}`.toLowerCase();
      return hay.includes(q);
    });
  }, [adminReviews, reviewFilter, reviewSearch]);

  // Handlers
  const selectTab = (tab: DashboardTab) => {
    setActiveTab(tab);
    setSidebarOpen(false);
    setNotifOpen(false);
  };

  const handleSeedCatalog = async () => {
    setSeedingCatalog(true);
    setSeedingStatus("Preparing 8-coffee catalog…");
    try {
      const result = await seedInitialCatalogToFirestore({
        uploadImagesToStorage: true,
        onStep: (msg) => setSeedingStatus(msg),
      });
      await Promise.all([refreshStorefront(), refreshShippingConfig(), loadAdminWorkspace()]);
      showToast(
        `Seeded ${result.productsSeeded} coffees to Firestore (${result.storageUploaded} uploaded to Firebase Storage).`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not seed Firestore catalog.");
    } finally {
      setSeedingCatalog(false);
      setSeedingStatus("");
    }
  };

  const handleProductFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editingProduct) return;
    setUploadProgress(2);
    const oldStoragePath = editingProduct.storagePath;
    try {
      const uploaded = await uploadImageToStorage(file, "products", (pct) =>
        setUploadProgress(pct)
      );
      setEditingProduct((prev) =>
        prev
          ? {
              ...prev,
              image: uploaded.url,
              storagePath: uploaded.storagePath,
            }
          : prev
      );
      // Clean up replaced Storage file in background without blocking the UI
      if (oldStoragePath && oldStoragePath !== uploaded.storagePath) {
        void deleteImageFromStorage(oldStoragePath).catch(() => undefined);
      }
      const sizeNote =
        uploaded.compressed && uploaded.originalBytes && uploaded.finalBytes
          ? ` (${formatBytesCompact(uploaded.originalBytes)} → ${formatBytesCompact(uploaded.finalBytes)})`
          : "";
      showToast(`Image uploaded${sizeNote}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to upload product image.");
    } finally {
      setUploadProgress(null);
      e.target.value = "";
    }
  };

  const handleMultipleAdditionalImagesUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    if (files.length === 0 || !editingProduct) return;

    const currentImages = editingProduct.additionalImages || [];
    const remainingSlots = Math.max(0, 8 - currentImages.length);
    if (remainingSlots === 0) {
      showToast("Maximum of 8 additional images reached per product.");
      e.target.value = "";
      return;
    }

    const batchFiles = files.slice(0, remainingSlots);
    const progressByFile = batchFiles.map(() => 0);
    setMultiUploadProgress(2);
    setMultiUploadLabel(`Uploading ${batchFiles.length} image${batchFiles.length === 1 ? "" : "s"}… 2%`);

    try {
      const results = await Promise.all(
        batchFiles.map((file, idx) =>
          uploadImageToStorage(file, "products", (pct) => {
            progressByFile[idx] = pct;
            const avg = Math.round(
              progressByFile.reduce((sum, v) => sum + v, 0) / batchFiles.length
            );
            setMultiUploadProgress(avg);
            setMultiUploadLabel(
              `Uploading ${batchFiles.length} image${batchFiles.length === 1 ? "" : "s"}… ${avg}%`
            );
          })
        )
      );
      const uploadedUrls = results.map((r) => r.url);
      const uploadedPaths = results.map((r) => r.storagePath);
      setEditingProduct((prev) =>
        prev
          ? {
              ...prev,
              additionalImages: [...(prev.additionalImages || []), ...uploadedUrls].slice(0, 8),
              additionalStoragePaths: [
                ...(prev.additionalStoragePaths || []),
                ...uploadedPaths,
              ].slice(0, 8),
            }
          : prev
      );
      showToast(`Uploaded ${uploadedUrls.length} gallery image${uploadedUrls.length === 1 ? "" : "s"}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to upload additional images.");
    } finally {
      setMultiUploadLabel(null);
      setMultiUploadProgress(null);
      e.target.value = "";
    }
  };

  const handleRemoveAdditionalImage = async (index: number) => {
    if (!editingProduct) return;
    const urlToRemove = (editingProduct.additionalImages || [])[index];
    const paths = editingProduct.additionalStoragePaths || [];
    const matchingPath = paths[index];
    if (matchingPath) {
      await deleteImageFromStorage(matchingPath).catch(() => undefined);
    }
    setEditingProduct({
      ...editingProduct,
      additionalImages: (editingProduct.additionalImages || []).filter((_, i) => i !== index),
      additionalStoragePaths: paths.filter((_, i) => i !== index),
    });
    if (urlToRemove) {
      showToast("Additional image removed.");
    }
  };

  const handleAddExtraImageUrl = () => {
    if (!editingProduct) return;
    const clean = extraImageUrlInput.trim();
    if (!clean) return;
    const current = editingProduct.additionalImages || [];
    if (current.length >= 8) {
      showToast("Maximum of 8 additional images reached.");
      return;
    }
    setEditingProduct({
      ...editingProduct,
      additionalImages: [...current, clean],
    });
    setExtraImageUrlInput("");
  };

  const handleRemoveProductImage = async () => {
    if (!editingProduct) return;
    try {
      if (editingProduct.storagePath) {
        await deleteImageFromStorage(editingProduct.storagePath).catch(() => undefined);
      }
      setEditingProduct({
        ...editingProduct,
        image: editingProduct.fallbackImage || "/images/first-light.svg",
        storagePath: undefined,
      });
      showToast("Product image removed from Storage.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not delete image.");
    }
  };

  const handleSaveProduct = async (e?: FormEvent) => {
    e?.preventDefault();
    if (saveProductLockRef.current || savingProduct) return;
    if (isUploadingImage) {
      const msg = "Please wait for image upload to finish before saving.";
      setInventoryFeedback({ type: "error", message: msg });
      showToast(msg);
      return;
    }
    if (!editingProduct || !editingProduct.name.trim()) {
      const msg = "Enter a coffee product name before saving.";
      setInventoryFeedback({ type: "error", message: msg });
      showToast(msg);
      return;
    }
    if (!Number.isFinite(editingProduct.price) || editingProduct.price < 1) {
      const msg = "Enter a valid price of at least ₹1.";
      setInventoryFeedback({ type: "error", message: msg });
      showToast(msg);
      return;
    }
    saveProductLockRef.current = true;
    setSavingProduct(true);
    setInventoryFeedback(null);
    const startedAt = performance.now();
    try {
      const result = await saveProductAdmin(editingProduct, originalProductRef.current);
      const elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(2);
      originalProductRef.current = null;
      setEditingProduct(null);
      const msg =
        result.mode === "noop"
          ? `No changes to save for "${result.product.name}".`
          : result.mode === "updated"
            ? `Saved "${result.product.name}" (${result.changedFields} field${result.changedFields === 1 ? "" : "s"}) in ${elapsedSec}s.`
            : `Added "${result.product.name}" in ${elapsedSec}s.`;
      setInventoryFeedback({ type: "success", message: msg });
      showToast(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not save product to Firestore.";
      setInventoryFeedback({ type: "error", message: msg });
      showToast(msg);
    } finally {
      saveProductLockRef.current = false;
      setSavingProduct(false);
    }
  };

  const handleToggleProductAvailability = async (prod: CatalogProduct) => {
    if (togglingProductId) return;
    if (prod.stock <= 0 && !prod.isAvailable) {
      const msg = `Increase stock for "${prod.name}" above 0 before marking available.`;
      setInventoryFeedback({ type: "error", message: msg });
      showToast(msg);
      openEditProduct(prod);
      return;
    }
    setTogglingProductId(prod.id);
    setInventoryFeedback(null);
    const nextAvail = !prod.isAvailable;
    const startedAt = performance.now();
    try {
      await toggleProductAvailabilityAdmin(prod.id, nextAvail);
      const elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(2);
      const msg = `"${prod.name}" marked ${nextAvail ? "available" : "unavailable"} in ${elapsedSec}s.`;
      setInventoryFeedback({ type: "success", message: msg });
      showToast(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not update product availability.";
      setInventoryFeedback({ type: "error", message: msg });
      showToast(msg);
    } finally {
      setTogglingProductId(null);
    }
  };

  const handleDeleteProductConfirmed = async () => {
    if (!confirmDeleteProduct || deletingProductId) return;
    const prod = confirmDeleteProduct;
    setDeletingProductId(prod.id);
    setInventoryFeedback(null);
    try {
      await deleteProductAdmin(prod.id, prod.storagePath, prod.additionalStoragePaths);
      if (editingProduct?.id === prod.id) {
        originalProductRef.current = null;
        setEditingProduct(null);
      }
      setConfirmDeleteProduct(null);
      const msg = `Deleted "${prod.name}" from Firestore.`;
      setInventoryFeedback({ type: "success", message: msg });
      showToast(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not delete product.";
      setInventoryFeedback({ type: "error", message: msg });
      showToast(msg);
    } finally {
      setDeletingProductId(null);
    }
  };

  const handleSaveCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (!catForm.name.trim()) {
      showToast("Enter a category name.");
      return;
    }
    setSavingCat(true);
    try {
      await saveCategoryAdmin(catForm);
      await refreshStorefront();
      setCatForm({ id: "", name: "", description: "", active: true, sortOrder: categories.length + 1 });
      showToast("Category saved.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not save category.");
    } finally {
      setSavingCat(false);
    }
  };

  const handleSaveOrigin = async (e: FormEvent) => {
    e.preventDefault();
    if (!originForm.name.trim()) {
      showToast("Enter a coffee origin name.");
      return;
    }
    setSavingOrigin(true);
    try {
      await saveOriginAdmin(originForm);
      await refreshStorefront();
      setOriginForm({ id: "", name: "", description: "", active: true, sortOrder: origins.length + 1 });
      showToast("Coffee origin saved.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not save origin.");
    } finally {
      setSavingOrigin(false);
    }
  };

  const handleContentImageUpload = async (
    e: ChangeEvent<HTMLInputElement>,
    field: "heroImage" | "approachImage"
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setContentUploadPct(5);
    try {
      const { url } = await uploadImageToStorage(file, "site", (pct) => setContentUploadPct(pct));
      setContentDraft((prev) => ({ ...prev, [field]: url }));
      showToast("Storefront image uploaded to Firebase Storage.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to upload image.");
    } finally {
      setContentUploadPct(null);
      e.target.value = "";
    }
  };

  const handleSaveSiteContent = async (e: FormEvent) => {
    e.preventDefault();
    setSavingContent(true);
    try {
      await saveSiteContentAdmin(contentDraft);
      await refreshStorefront();
      showToast("Website content published to Firestore.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not publish content.");
    } finally {
      setSavingContent(false);
    }
  };

  const handleOrderUpdate = async (
    order: AdminOrderRecord,
    nextStatus: DeliveryStatus,
    trackingOverride?: string,
    nextPaymentStatus?: PaymentStatus
  ) => {
    const tracking =
      typeof trackingOverride === "string"
        ? trackingOverride
        : (trackingDrafts[order.id] ?? order.trackingNumber ?? "");
    try {
      const nextOrderStatus = nextPaymentStatus
        ? deriveOrderLifecycleFromPaymentStatus(nextPaymentStatus)
        : undefined;
      await updateOrderStatusAdmin(order.id, nextStatus, tracking, nextPaymentStatus);
      setTrackingDrafts((prev) => ({ ...prev, [order.id]: tracking }));
      const nowIso = new Date().toISOString();
      setOrders((prev) =>
        prev.map((o) =>
          o.id === order.id
            ? {
                ...o,
                deliveryStatus: nextStatus,
                trackingNumber: tracking,
                statusUpdatedAt: nowIso,
                updatedAt: nowIso,
                ...(nextStatus === "Roasted & Packed" && !o.processingAt ? { processingAt: nowIso } : {}),
                ...((nextStatus === "Dispatched" || nextStatus === "Out for Delivery") && !o.shippedAt ? { shippedAt: nowIso } : {}),
                ...(nextStatus === "Delivered"
                  ? {
                      ...(!o.shippedAt ? { shippedAt: nowIso } : {}),
                      ...(!o.deliveredAt ? { deliveredAt: nowIso } : {}),
                    }
                  : {}),
                ...(nextPaymentStatus ? { paymentStatus: nextPaymentStatus } : {}),
                ...(nextOrderStatus ? { orderStatus: nextOrderStatus } : {}),
              }
            : o
        )
      );
      showToast(
        `Order ${order.orderNumber} updated${
          nextPaymentStatus ? ` · ${nextPaymentStatus}` : ` to ${nextStatus}`
        }.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not update order status.");
    }
  };

  const handleRefreshPayments = useCallback(async () => {
    if (!adminUid || !isVerified || !isAdmin) return;
    setLoadingPayments(true);
    try {
      const fresh = await fetchAllPaymentsAdmin();
      setPayments(fresh);
      showToast("Payment history synced.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not refresh payment history.");
    } finally {
      setLoadingPayments(false);
    }
  }, [adminUid, isVerified, isAdmin, showToast]);

  const handleReconcilePaymentWithDiagnostics = useCallback(
    async (payment: PaymentRecord) => {
      if (!user || reconcilingPaymentId) {
        throw new Error("Verification is already in progress.");
      }
      setReconcilingPaymentId(payment.id);
      try {
        const idToken = await user.getIdToken();
        const { payment: updated, liveCheck } =
          await reconcilePaymentAttemptWithDiagnosticsAdmin(idToken, payment);
        setPayments((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        const freshOrders = await fetchAllOrdersAdmin().catch(() => null);
        if (freshOrders) setOrders(freshOrders);
        showToast(
          `Razorpay live API: ${updated.status} (${liveCheck.rawGatewayStatus.replace(/_/g, " ")}).`
        );
        return liveCheck;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Could not verify payment status.";
        showToast(msg);
        throw err instanceof Error ? err : new Error(msg);
      } finally {
        setReconcilingPaymentId(null);
      }
    },
    [user, reconcilingPaymentId, showToast]
  );

  const handleReconcilePayment = useCallback(
    async (payment: PaymentRecord) => {
      try {
        await handleReconcilePaymentWithDiagnostics(payment);
      } catch {
        /* toast already displayed */
      }
    },
    [handleReconcilePaymentWithDiagnostics]
  );

  const handleVerifyAllPendingPayments = useCallback(async () => {
    if (!user || verifyingPendingPayments) return;
    const candidates = payments
      .filter(
        (p) =>
          p.status === "Pending" &&
          p.mode !== "cod" &&
          Boolean(p.paymentId || p.razorpayOrderId)
      )
      .slice(0, 10);
    if (candidates.length === 0) {
      showToast("No pending online Razorpay payments to verify.");
      return;
    }
    setVerifyingPendingPayments(true);
    try {
      const idToken = await user.getIdToken();
      let updatedCount = 0;
      const updates = new Map<string, PaymentRecord>();
      for (const candidate of candidates) {
        try {
          const res = await reconcilePaymentAttemptAdmin(idToken, candidate);
          updates.set(res.id, res);
          if (res.status !== "Pending") updatedCount += 1;
        } catch {
          /* continue verifying remaining pending attempts */
        }
      }
      if (updates.size > 0) {
        setPayments((prev) => prev.map((p) => updates.get(p.id) || p));
        const freshOrders = await fetchAllOrdersAdmin().catch(() => null);
        if (freshOrders) setOrders(freshOrders);
      }
      showToast(
        `Checked ${candidates.length} pending payment${candidates.length === 1 ? "" : "s"} (${updatedCount} finalized).`
      );
    } finally {
      setVerifyingPendingPayments(false);
    }
  }, [user, verifyingPendingPayments, payments, showToast]);

  const handleToggleFeaturedProduct = (productId: string) => {
    setContentDraft((prev) => {
      const current = prev.featuredProductIds || [];
      if (current.includes(productId)) {
        return { ...prev, featuredProductIds: current.filter((id) => id !== productId) };
      }
      if (current.length >= 4) {
        showToast("Select up to 4 featured coffees for the homepage.");
        return prev;
      }
      return { ...prev, featuredProductIds: [...current, productId] };
    });
  };

  const handleToggleReviewApproved = async (rev: ReviewRecord) => {
    const next = !rev.approved;
    try {
      await updateReviewApprovedAdmin(rev.id, next);
      setAdminReviews((prev) =>
        prev.map((r) => (r.id === rev.id ? { ...r, approved: next } : r))
      );
      await refreshStorefront();
      showToast(next ? "Review published to storefront." : "Review hidden from storefront.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not update review visibility.");
    }
  };

  const handleSaveAdminProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSavingAdminProfile(true);
    try {
      await updateProfileData({
        displayName: adminProfileName.trim(),
        phone: adminProfilePhone.trim(),
        defaultPincode: adminProfilePin.trim(),
        coffeePreference: adminProfilePref,
      });
      showToast("Admin profile updated.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not update profile.");
    } finally {
      setSavingAdminProfile(false);
    }
  };

  const handleSaveShippingSettings = async () => {
    if (!shippingDraft) return;
    setSavingShipping(true);
    try {
      const nextBlocked = blockedText
        .split(/[\s,]+/)
        .map((s) => s.replace(/\D/g, "").slice(0, 6))
        .filter((s) => s.length >= 2);
      const updated = await saveFrontendSettings({
        ...shippingDraft,
        blockedPincodes: Array.from(new Set(nextBlocked)),
      });
      setShippingDraft(updated);
      setBlockedText(updated.blockedPincodes.join(", "));
      await refreshShippingConfig();
      showToast("Shipping rules saved to Firestore.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not save shipping config.");
    } finally {
      setSavingShipping(false);
    }
  };

  const handleResetShippingDefaults = async () => {
    try {
      const defaults = await resetFrontendSettings();
      setShippingDraft(defaults);
      setBlockedText(defaults.blockedPincodes.join(", "));
      await refreshShippingConfig();
      showToast("Shipping rules reset to defaults.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not reset shipping config.");
    }
  };

  const handleSimulateShipping = async (e: FormEvent) => {
    e.preventDefault();
    const res = await calculateShippingApi({
      items: [{ id: simProductId, qty: simQty }],
      destinationPincode: simPin,
      discountCode: simPromo,
      paymentMethod: simPay,
      products,
    });
    setSimResult(res);
  };

  const handleAddAdmin = async (e: FormEvent) => {
    e.preventDefault();
    if (!newAdminUid.trim() || !newAdminEmail.trim()) {
      showToast("Provide both Firebase Auth UID and email address.");
      return;
    }
    try {
      await addAdminMember(newAdminUid.trim(), newAdminEmail.trim(), user?.email || "admin");
      setNewAdminUid("");
      setNewAdminEmail("");
      const updated = await fetchAdminsList();
      setAdminsList(updated);
      showToast("Admin member added.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not add admin.");
    }
  };

  if (!authReady || !user) {
    return <RouteSkeleton route="/admin" />;
  }

  // Strictly block non-admin or unverified authenticated users
  if (!isVerified || !isAdmin) {
    return (
      <main id="adminUnauthorizedPage">
        <section className="ck-hero">
          <div className="dm-container">
            <p className="eyebrow eyebrow-muted">403 / Restricted Area</p>
            <h1 className="ck-title fade-up">Access denied.</h1>
            <p className="approach-text mt-2">
              Store Admin is strictly restricted to authorized DAYMARK administrator accounts.
            </p>
          </div>
        </section>

        <section className="ck-wrap">
          <div className="dm-container">
            <div className="admin-card" style={{ maxWidth: "42rem" }}>
              <div className="ck-alert is-error mb-4" role="alert">
                <AlertCircle size={18} aria-hidden="true" />
                <div>
                  <strong>Unauthorized Access</strong>
                  <p className="mb-0 mt-1">
                    Signed in as <strong>{user.email}</strong>
                    {!isVerified ? " (email unverified)" : ""}, which does not have administrator permissions.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  className="btn-pill btn-pill-dark"
                  onClick={() => navigate("/")}
                >
                  <span>Return to Home</span>
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn-pill btn-pill-outline"
                  onClick={() => navigate("/account")}
                >
                  My account
                </button>
                <button
                  type="button"
                  className="btn-pill btn-pill-outline"
                  onClick={async () => {
                    await logout();
                    showToast("Signed out.");
                    navigate("/login");
                  }}
                >
                  <LogOut size={15} aria-hidden="true" />
                  <span>Sign out</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>
    );
  }

  const navItems: { id: DashboardTab; label: string; icon: typeof LayoutDashboard; count?: number }[] = [
    { id: "overview", label: "Dashboard", icon: LayoutDashboard },
    { id: "products", label: "Inventory", icon: Archive, count: products.length },
    { id: "orders", label: "Orders", icon: ReceiptText, count: orders.length },
    { id: "payments", label: "Payments", icon: CreditCard, count: payments.length },
    { id: "customers", label: "Customers", icon: Users, count: customers.length },
    { id: "content", label: "Content", icon: FileText },
    { id: "reviews", label: "Reviews", icon: MessageSquare },
    { id: "shipping", label: "Shipping", icon: Truck },
    { id: "admins", label: "Account", icon: UserRound },
  ];

  const alertCount = stats.lowStock + stats.pendingOrders;

  return (
    <div className="admin-shell" id="adminDashboardPage">
      {sidebarOpen && (
        <div
          className="admin-sidebar-backdrop"
          aria-hidden="true"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar matching reference layout */}
      <aside className={`admin-sidebar${sidebarOpen ? " is-open" : ""}`} aria-label="Admin navigation">
        <div className="admin-sidebar-head">
          <a
            href="/"
            className="admin-sidebar-brand"
            onClick={(e) => {
              e.preventDefault();
              navigate("/");
            }}
          >
            DAYMARK ADMIN
          </a>
          <button
            type="button"
            className="admin-sidebar-close"
            aria-label="Close sidebar"
            onClick={() => setSidebarOpen(false)}
          >
            <X size={20} />
          </button>
        </div>

        <nav className="admin-sidebar-nav">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`admin-nav-item${active ? " is-active" : ""}`}
                onClick={() => selectTab(item.id)}
              >
                <Icon size={17} strokeWidth={1.9} aria-hidden="true" />
                <span className="flex-1 truncate">{item.label}</span>
                {typeof item.count === "number" && (
                  <span className="admin-nav-count tabular-nums">{item.count}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="admin-sidebar-foot">
          <div className="admin-roastery-box">
            <span className="admin-roastery-label">Store Connection</span>
            <p className="admin-roastery-value">
              <CheckCircle2 size={14} className="text-[#243A30] shrink-0" aria-hidden="true" />
              <span>
                {hasFirestoreCatalog ? "Firestore synced" : "Catalog setup pending"}
              </span>
            </p>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="admin-main">
        <header className="admin-topbar">
          <div className="admin-topbar-left">
            <button
              type="button"
              className="admin-menu-btn"
              aria-label="Open admin navigation"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu size={20} />
            </button>
            <a
              href="/"
              className="admin-topbar-brand"
              onClick={(e) => {
                e.preventDefault();
                navigate("/");
              }}
            >
              DAYMARK
            </a>
          </div>

          <div className="admin-topbar-actions">
            <button
              type="button"
              className="admin-icon-btn"
              title="Sync Firestore"
              aria-label="Sync Firestore data"
              disabled={loadingAdminData}
              onClick={() => void Promise.all([refreshStorefront(), loadAdminWorkspace()])}
            >
              <RefreshCw size={16} className={loadingAdminData ? "animate-spin" : ""} />
            </button>

            <div className="relative">
              <button
                type="button"
                className="admin-icon-btn"
                aria-label="Notifications"
                aria-expanded={notifOpen}
                onClick={() => setNotifOpen((o) => !o)}
              >
                <Bell size={17} />
                {alertCount > 0 && <span className="admin-bell-dot" aria-hidden="true" />}
              </button>

              {notifOpen && (
                <div className="admin-notif-popover" role="dialog" aria-label="Roastery alerts">
                  <div className="admin-notif-head">
                    <strong>Store Alerts</strong>
                    <button type="button" className="remove-btn" onClick={() => setNotifOpen(false)}>
                      Close
                    </button>
                  </div>
                  <div className="admin-notif-list">
                    {stats.lowStock > 0 ? (
                      <button
                        type="button"
                        className="admin-notif-item"
                        onClick={() => selectTab("products")}
                      >
                        <strong>{stats.lowStock} low-stock blend{stats.lowStock === 1 ? "" : "s"}</strong>
                        <span>
                          {stats.lowStockProducts.map((p) => `${p.name} (${p.stock})`).join(", ")}
                        </span>
                      </button>
                    ) : (
                      <p className="admin-order-meta mb-1">All coffee blends are well stocked.</p>
                    )}
                    {stats.pendingOrders > 0 && (
                      <button
                        type="button"
                        className="admin-notif-item"
                        onClick={() => selectTab("orders")}
                      >
                        <strong>{stats.pendingOrders} active order{stats.pendingOrders === 1 ? "" : "s"}</strong>
                        <span>Review roasting &amp; dispatch status</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            <a
              href="/shop"
              className="admin-store-link"
              onClick={(e) => {
                e.preventDefault();
                navigate("/shop");
              }}
            >
              Storefront &rarr;
            </a>
          </div>
        </header>

        <main className="admin-canvas">
          {adminError && (
            <div className="ck-alert is-error mb-5" role="alert">
              <AlertCircle size={18} aria-hidden="true" />
              <div className="flex flex-wrap items-center justify-between gap-3 w-full">
                <span>{adminError}</span>
                <button
                  type="button"
                  className="acct-btn acct-btn-outline"
                  disabled={loadingAdminData}
                  onClick={() => void loadAdminWorkspace()}
                >
                  <RefreshCw size={14} className={loadingAdminData ? "animate-spin" : ""} aria-hidden="true" />
                  <span>Retry</span>
                </button>
              </div>
            </div>
          )}

          {(!hasFirestoreCatalog || products.length < 8) && (
            <div className="ck-alert is-info mb-5" role="status">
              <Database size={18} aria-hidden="true" />
              <div className="flex flex-wrap items-center justify-between gap-3 w-full">
                <span>
                  {seedingStatus
                    ? seedingStatus
                    : !hasFirestoreCatalog
                      ? "Firestore products & origins are empty. Seed the 8-coffee starter catalog (and upload unique bag images to Firebase Storage)."
                      : `Firestore currently has ${products.length} coffee${products.length === 1 ? "" : "s"}. Seed the full 8-coffee DAYMARK starter collection & Storage images without overwriting custom coffees.`}
                </span>
                <button
                  type="button"
                  className="auth-submit-btn w-auto px-4 py-2"
                  style={{ minHeight: "38px" }}
                  disabled={seedingCatalog}
                  onClick={handleSeedCatalog}
                >
                  {seedingCatalog ? "Seeding 8 coffees…" : "Seed 8 starter coffees"}
                </button>
              </div>
            </div>
          )}

          {/* 1. DASHBOARD OVERVIEW TAB */}
          {activeTab === "overview" && (
            <div className="admin-dash-stack">
              <div className="admin-dash-hero">
                <div>
                  <h1 className="admin-hero-title">Store Overview</h1>
                  <p className="admin-hero-sub">
                    Live performance across orders, customers, and roastery inventory.
                  </p>
                </div>
                <div className="admin-date-pill">
                  <Calendar size={15} aria-hidden="true" />
                  <span>Today, {todayLabel}</span>
                </div>
              </div>

              {/* 5 KPI Cards */}
              {loadingAdminData && orders.length === 0 ? (
                <div className="admin-kpi-grid is-five" aria-busy="true" aria-label="Loading dashboard metrics">
                  {[0, 1, 2, 3, 4].map((slot) => (
                    <div className="admin-panel admin-kpi-card admin-skel-card" key={slot}>
                      <div className="admin-skel-line is-short" />
                      <div className="admin-skel-line is-val" />
                      <div className="admin-skel-line is-meta" />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="admin-kpi-grid is-five">
                  <div className="admin-panel admin-kpi-card">
                    <div className="admin-kpi-top">
                      <span className="admin-kpi-label">Total Revenue</span>
                      <IndianRupee size={16} className="admin-kpi-icon" aria-hidden="true" />
                    </div>
                    <span className="admin-kpi-value tabular-nums">{formatPrice(stats.revenue)}</span>
                    <span className="admin-kpi-note is-sage">Confirmed orders only</span>
                  </div>

                  <div className="admin-panel admin-kpi-card">
                    <div className="admin-kpi-top">
                      <span className="admin-kpi-label">Orders</span>
                      <ReceiptText size={16} className="admin-kpi-icon" aria-hidden="true" />
                    </div>
                    <span className="admin-kpi-value tabular-nums">{stats.orderCount}</span>
                    <span className="admin-kpi-note">
                      {stats.pendingOrders} active fulfillment
                      {stats.failedOrdersCount > 0 ? ` · ${stats.failedOrdersCount} failed` : ""}
                      {stats.awaitingOrdersCount > 0 ? ` · ${stats.awaitingOrdersCount} awaiting` : ""}
                    </span>
                  </div>

                  <div className="admin-panel admin-kpi-card">
                    <div className="admin-kpi-top">
                      <span className="admin-kpi-label">Customers</span>
                      <Users size={16} className="admin-kpi-icon" aria-hidden="true" />
                    </div>
                    <span className="admin-kpi-value tabular-nums">{stats.customerCount}</span>
                    <span className="admin-kpi-note">Registered profiles</span>
                  </div>

                  <div className="admin-panel admin-kpi-card">
                    <div className="admin-kpi-top">
                      <span className="admin-kpi-label">Avg. Order Value</span>
                      <TrendingUp size={16} className="admin-kpi-icon" aria-hidden="true" />
                    </div>
                    <span className="admin-kpi-value tabular-nums">{formatPrice(stats.avgOrder)}</span>
                    <span className="admin-kpi-note">Prepaid &amp; COD</span>
                  </div>

                  <div className="admin-panel admin-kpi-card">
                    <div className="admin-kpi-top">
                      <span className="admin-kpi-label">Low Stock</span>
                      <AlertTriangle
                        size={16}
                        className={`admin-kpi-icon${stats.lowStock > 0 ? " is-alert" : ""}`}
                        aria-hidden="true"
                      />
                    </div>
                    <span className="admin-kpi-value tabular-nums">
                      {stats.lowStock}
                    </span>
                    <span className={`admin-kpi-note${stats.lowStock > 0 ? " is-alert" : " is-sage"}`}>
                      {stats.lowStock > 0
                        ? `${stats.lowStock === 1 ? "blend needs" : "blends need"} restock`
                        : "All blends healthy"}
                    </span>
                  </div>
                </div>
              )}

              {/* Actionable Low Stock Alert Banner */}
              {stats.lowStock > 0 && (
                <div className="admin-alert-strip" role="status">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <AlertTriangle size={18} className="text-[#9E2A20] shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="min-w-0">
                      <strong className="text-sm text-[#26231B] block">
                        Low stock alert: {stats.lowStock} coffee{stats.lowStock === 1 ? "" : "s"} at 8 bags or fewer
                      </strong>
                      <p className="text-xs text-[#6B6558] mb-0 mt-0.5">
                        {stats.lowStockProducts
                          .map((p) => `${p.name} (${p.stock} left${!p.isAvailable ? ", paused" : ""})`)
                          .join(" · ")}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="acct-btn acct-btn-outline shrink-0"
                    onClick={() => {
                      setInventorySubTab("products");
                      selectTab("products");
                    }}
                  >
                    Manage inventory
                  </button>
                </div>
              )}

              {/* Interactive Revenue Chart + Clickable Recent Orders */}
              <div className="admin-dash-split">
                <AdminRevenueChart orders={orders} loading={loadingAdminData} />

                <section className="admin-panel admin-fulfillment-panel" aria-label="Recent Orders">
                  <div className="admin-panel-head">
                    <div>
                      <h2 className="admin-panel-title">Recent Orders</h2>
                      <p className="admin-panel-sub">Click any order to view details or update tracking.</p>
                    </div>
                    <button
                      type="button"
                      className="admin-view-all"
                      onClick={() => selectTab("orders")}
                    >
                      <span>View all</span>
                      <ArrowRight size={14} aria-hidden="true" />
                    </button>
                  </div>

                  <div className="admin-recent-list">
                    {loadingAdminData && orders.length === 0 ? (
                      <div className="admin-skel-stack" aria-busy="true">
                        {[0, 1, 2, 3].map((idx) => (
                          <div className="admin-skel-line is-row" key={idx} />
                        ))}
                      </div>
                    ) : orders.length === 0 ? (
                      <div className="admin-empty-compact">
                        <ShoppingBag size={24} strokeWidth={1.6} aria-hidden="true" />
                        <p className="mb-0">
                          No orders placed yet. Checkout orders appear here in real time.
                        </p>
                      </div>
                    ) : (
                      orders.slice(0, 5).map((o) => {
                        const info = getOrderLifecycleInfo(o);
                        return (
                          <button
                            type="button"
                            className="admin-recent-row is-clickable"
                            key={o.id}
                            onClick={() => setSelectedOrderId(o.id)}
                          >
                            <div className="min-w-0 text-left">
                              <strong className="admin-recent-num">{o.orderNumber}</strong>
                              <span className="admin-recent-customer truncate">
                                {o.address.firstName} {o.address.lastName} &middot;{" "}
                                {formatIstCompact(o.createdAt)}
                              </span>
                            </div>
                            <div className="text-right shrink-0">
                              <strong className="text-sm text-[#26231B] tabular-nums block">
                                {formatPrice(o.finalTotal)}
                              </strong>
                              <span className={`admin-status-text ${info.adminBadgeClass}`}>
                                {info.adminLabel}
                              </span>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>

                  <div className="admin-panel-foot">
                    <span>Roasted Monday–Thursday &middot; PIN dispatch</span>
                    <Truck size={15} aria-hidden="true" />
                  </div>
                </section>
              </div>

              {/* Bottom Roastery Stock Snapshot */}
              <section className="admin-panel" aria-label="Roastery Inventory Snapshot">
                <div className="admin-panel-head">
                  <div>
                    <h2 className="admin-panel-title">Inventory Snapshot</h2>
                    <p className="admin-panel-sub">Select a blend to edit stock, pricing, or availability.</p>
                  </div>
                  <span className="admin-order-meta">12 oz bags</span>
                </div>

                {products.length === 0 ? (
                  <p className="admin-card-sub mb-0">No products in catalog yet.</p>
                ) : (
                  <div className="admin-stock-grid">
                    {products.map((prod) => {
                      const low = !prod.isAvailable || prod.stock <= 8;
                      const fillPct = Math.min(100, Math.max(4, Math.round((prod.stock / 64) * 100)));
                      return (
                        <button
                          key={prod.id}
                          type="button"
                          className="admin-stock-card"
                          onClick={() => {
                            selectTab("products");
                            openEditProduct(prod);
                          }}
                        >
                          <div className="admin-stock-top">
                            <strong className="truncate">{prod.name}</strong>
                            <span className={low ? "admin-stock-count is-low shrink-0" : "admin-stock-count shrink-0"}>
                              {low ? `Low · ${prod.stock}` : `${prod.stock} bags`}
                            </span>
                          </div>
                          <div className="admin-stock-bar">
                            <div
                              className={`admin-stock-fill${low ? " is-low" : ""}`}
                              style={{ width: `${fillPct}%` }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* 2. INVENTORY (PRODUCTS + CATEGORIES + STORAGE IMAGES) TAB */}
          {activeTab === "products" && (
            <div className="admin-dash-stack">
              <div className="admin-dash-hero">
                <div>
                  <h1 className="admin-hero-title">Inventory</h1>
                  <p className="admin-hero-sub">Manage products, pricing, stock levels, images, and availability.</p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="admin-seg-switch" role="tablist" aria-label="Inventory views">
                    <button
                      type="button"
                      className={inventorySubTab === "products" ? "is-active" : ""}
                      onClick={() => setInventorySubTab("products")}
                    >
                      Products ({products.length})
                    </button>
                      <button
                        type="button"
                        className={inventorySubTab === "categories" ? "is-active" : ""}
                        onClick={() => setInventorySubTab("categories")}
                      >
                        Categories &amp; Origins ({categories.length + origins.length})
                      </button>
                    </div>

                    {inventorySubTab === "products" && (
                      <button
                        type="button"
                        className="btn-pill btn-pill-dark"
                        onClick={() => {
                          originalProductRef.current = null;
                          setInventoryFeedback(null);
                          setEditingProduct(
                            createEmptyProduct(
                              products.length + 1,
                              categories[0]?.name || "House Blend",
                              origins[0]?.name || "House Blend"
                            )
                          );
                        }}
                      >
                        <Plus size={16} aria-hidden="true" />
                        <span>Add coffee</span>
                      </button>
                    )}
                  </div>
                </div>

                {inventorySubTab === "products" ? (
                  <>
                    {inventoryFeedback && (
                      <div
                        className={`admin-feedback-banner ${inventoryFeedback.type === "error" ? "is-error" : "is-success"}`}
                        role={inventoryFeedback.type === "error" ? "alert" : "status"}
                      >
                        <div className="flex items-center gap-2 flex-1 min-w-0">
                          {inventoryFeedback.type === "error" ? (
                            <AlertCircle size={16} className="shrink-0" aria-hidden="true" />
                          ) : (
                            <CheckCircle2 size={16} className="shrink-0" aria-hidden="true" />
                          )}
                          <span>{inventoryFeedback.message}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {inventoryFeedback.type === "error" && editingProduct && (
                            <button
                              type="button"
                              className="btn-pill btn-pill-outline"
                              disabled={savingProduct || isUploadingImage}
                              onClick={() => void handleSaveProduct()}
                            >
                              <RefreshCw size={13} aria-hidden="true" />
                              <span>Retry save</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="admin-icon-btn"
                            aria-label="Dismiss message"
                            onClick={() => setInventoryFeedback(null)}
                          >
                            <X size={15} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    )}

                    {editingProduct && (
                      <form
                        ref={productFormRef}
                        className="admin-panel"
                        onSubmit={handleSaveProduct}
                        noValidate
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                          <div>
                            <h2 className="admin-panel-title mb-0">
                              {editingProduct.id ? `Edit ${editingProduct.name}` : "New coffee product"}
                            </h2>
                            {(editingProduct.createdAt || editingProduct.updatedAt) && (
                              <p className="admin-order-meta mt-1 mb-0">
                                {editingProduct.createdAt && (
                                  <span>Created: {formatIstDateTime(editingProduct.createdAt)}</span>
                                )}
                                {editingProduct.createdAt && editingProduct.updatedAt && " · "}
                                {editingProduct.updatedAt && (
                                  <span>Updated: {formatIstDateTime(editingProduct.updatedAt)}</span>
                                )}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            className="btn-pill btn-pill-outline"
                            disabled={savingProduct}
                            onClick={() => setEditingProduct(null)}
                          >
                            Cancel
                          </button>
                        </div>

                        <div className="admin-grid-2">
                          <div className="ck-fields">
                            <div className="ck-fields ck-fields-2">
                              <div>
                                <label className="ck-label" htmlFor="prodName">Product name</label>
                                <input
                                  ref={productNameInputRef}
                                  id="prodName"
                                  type="text"
                                  className="ck-input"
                                  value={editingProduct.name}
                                  onChange={(e) =>
                                    setEditingProduct({ ...editingProduct, name: e.target.value })
                                  }
                                  required
                                />
                              </div>
                              <div>
                                <label className="ck-label" htmlFor="prodId">Product ID (slug)</label>
                                <input
                                  id="prodId"
                                  type="text"
                                  className="ck-input"
                                  placeholder="auto-generated"
                                  value={editingProduct.id}
                                  onChange={(e) =>
                                    setEditingProduct({ ...editingProduct, id: e.target.value })
                                  }
                                />
                              </div>
                            </div>

                            <div className="ck-fields ck-fields-2">
                              <div>
                                <label className="ck-label" htmlFor="prodCat">Category</label>
                                <select
                                  id="prodCat"
                                  className="ck-input"
                                  value={editingProduct.category}
                                  onChange={(e) => {
                                    const catName = e.target.value;
                                    const found = categories.find((c) => c.name === catName);
                                    setEditingProduct({
                                      ...editingProduct,
                                      category: catName,
                                      categoryId: found?.id || toSlugId(catName, "cat"),
                                    });
                                  }}
                                >
                                  {categories.map((c) => (
                                    <option key={c.id} value={c.name}>{c.name}</option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="ck-label" htmlFor="prodOrigin">Coffee origin</label>
                                <select
                                  id="prodOrigin"
                                  className="ck-input"
                                  value={editingProduct.origin}
                                  onChange={(e) =>
                                    setEditingProduct({
                                      ...editingProduct,
                                      origin: e.target.value,
                                    })
                                  }
                                >
                                  {origins.map((orig) => (
                                    <option key={orig.id} value={orig.name}>{orig.name}</option>
                                  ))}
                                  {!origins.some((o) => o.name === editingProduct.origin) && editingProduct.origin && (
                                    <option value={editingProduct.origin}>{editingProduct.origin}</option>
                                  )}
                                </select>
                              </div>
                            </div>

                            <div className="ck-fields ck-fields-2">
                              <div>
                                <label className="ck-label" htmlFor="prodRoast">Roast profile</label>
                                <select
                                  id="prodRoast"
                                  className="ck-input"
                                  value={editingProduct.roast}
                                  onChange={(e) =>
                                    setEditingProduct({
                                      ...editingProduct,
                                      roast: e.target.value as RoastType,
                                    })
                                  }
                                >
                                  <option value="light">Light roast</option>
                                  <option value="medium">Medium roast</option>
                                  <option value="decaf">Decaf roast</option>
                                </select>
                              </div>
                              <div>
                                <label className="ck-label" htmlFor="prodPrice">Price (₹)</label>
                                <input
                                  id="prodPrice"
                                  type="number"
                                  min={1}
                                  className="ck-input"
                                  value={editingProduct.price}
                                  onChange={(e) =>
                                    setEditingProduct({
                                      ...editingProduct,
                                      price: Number(e.target.value) || 0,
                                    })
                                  }
                                  required
                                />
                              </div>
                            </div>

                            <div className="ck-fields ck-fields-2">
                              <div>
                                <label className="ck-label" htmlFor="prodStock">Stock (bags)</label>
                                <input
                                  id="prodStock"
                                  type="number"
                                  min={0}
                                  className="ck-input"
                                  value={editingProduct.stock}
                                  onChange={(e) => {
                                    const nextStock = Math.max(0, Math.floor(Number(e.target.value) || 0));
                                    const wasOutOfStock = editingProduct.stock <= 0;
                                    setEditingProduct({
                                      ...editingProduct,
                                      stock: nextStock,
                                      isAvailable:
                                        nextStock <= 0
                                          ? false
                                          : wasOutOfStock
                                            ? true
                                            : editingProduct.isAvailable,
                                    });
                                  }}
                                  required
                                />
                              </div>
                              <div>
                                <label className="ck-label" htmlFor="prodOrder">Sort order</label>
                                <input
                                  id="prodOrder"
                                  type="number"
                                  min={1}
                                  className="ck-input"
                                  value={editingProduct.sortOrder}
                                  onChange={(e) =>
                                    setEditingProduct({
                                      ...editingProduct,
                                      sortOrder: Number(e.target.value) || 1,
                                    })
                                  }
                                />
                              </div>
                            </div>

                            <div className="ck-fields ck-fields-2">
                              <div>
                                <label className="ck-label" htmlFor="prodBg">Card backdrop hex</label>
                                <input
                                  id="prodBg"
                                  type="text"
                                  className="ck-input"
                                  value={editingProduct.bg}
                                  onChange={(e) =>
                                    setEditingProduct({ ...editingProduct, bg: e.target.value })
                                  }
                                />
                              </div>
                              <div className="flex items-end">
                                <label className="admin-check">
                                  <input
                                    type="checkbox"
                                    checked={editingProduct.stock > 0 && editingProduct.isAvailable}
                                    disabled={editingProduct.stock <= 0}
                                    onChange={(e) =>
                                      setEditingProduct({ ...editingProduct, isAvailable: e.target.checked })
                                    }
                                  />
                                  <span>
                                    {editingProduct.stock <= 0
                                      ? "Out of stock (add stock to enable)"
                                      : "Available for purchase"}
                                  </span>
                                </label>
                              </div>
                            </div>

                            <div>
                              <label className="ck-label" htmlFor="prodNotes">Flavor notes</label>
                              <input
                                id="prodNotes"
                                type="text"
                                className="ck-input"
                                placeholder="Citrus · caramel · clean"
                                value={editingProduct.notes}
                                onChange={(e) =>
                                  setEditingProduct({ ...editingProduct, notes: e.target.value })
                                }
                                required
                              />
                            </div>
                          </div>

                          <div className="ck-fields">
                            <div className="admin-promo-item">
                              <label className="ck-label">
                                Primary product image (Firebase Storage or asset path)
                              </label>
                              <div className="admin-img-upload-row">
                                <img
                                  src={editingProduct.image}
                                  alt={editingProduct.name || "Preview"}
                                  className="admin-prod-preview"
                                />
                                <div className="ck-fields flex-1 min-w-0">
                                  <input
                                    type="text"
                                    className="ck-input"
                                    value={editingProduct.image}
                                    onChange={(e) =>
                                      setEditingProduct({ ...editingProduct, image: e.target.value })
                                    }
                                  />
                                  <div className="flex flex-wrap gap-2">
                                    <label className="btn-pill btn-pill-outline cursor-pointer">
                                      <ImagePlus size={15} aria-hidden="true" />
                                      <span>
                                        {uploadProgress !== null
                                          ? `Uploading ${uploadProgress}%`
                                          : "Upload / Replace"}
                                      </span>
                                      <input
                                        type="file"
                                        accept="image/*"
                                        className="sr-only"
                                        onChange={handleProductFileUpload}
                                      />
                                    </label>
                                    {editingProduct.storagePath && (
                                      <button
                                        type="button"
                                        className="remove-btn"
                                        onClick={handleRemoveProductImage}
                                      >
                                        Remove file
                                      </button>
                                    )}
                                  </div>
                                  {uploadProgress !== null && (
                                    <div className="admin-upload-bar" role="progressbar" aria-valuenow={uploadProgress} aria-valuemin={0} aria-valuemax={100}>
                                      <div className="admin-upload-bar-fill" style={{ width: `${uploadProgress}%` }} />
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="admin-promo-item">
                              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                                <label className="ck-label mb-0">
                                  Additional product images ({(editingProduct.additionalImages || []).length}/8)
                                </label>
                                <label className="btn-pill btn-pill-outline cursor-pointer">
                                  <ImagePlus size={14} aria-hidden="true" />
                                  <span>{multiUploadLabel || "Upload multiple"}</span>
                                  <input
                                    type="file"
                                    accept="image/*"
                                    multiple
                                    className="sr-only"
                                    onChange={handleMultipleAdditionalImagesUpload}
                                  />
                                </label>
                              </div>
                              {multiUploadProgress !== null && (
                                <div className="admin-upload-bar mb-2" role="progressbar" aria-valuenow={multiUploadProgress} aria-valuemin={0} aria-valuemax={100}>
                                  <div className="admin-upload-bar-fill" style={{ width: `${multiUploadProgress}%` }} />
                                </div>
                              )}

                              <div className="flex gap-2 mb-2">
                                <input
                                  type="text"
                                  className="ck-input"
                                  placeholder="Or paste additional image URL..."
                                  value={extraImageUrlInput}
                                  onChange={(e) => setExtraImageUrlInput(e.target.value)}
                                />
                                <button
                                  type="button"
                                  className="btn-pill btn-pill-outline shrink-0"
                                  onClick={handleAddExtraImageUrl}
                                >
                                  Add URL
                                </button>
                              </div>

                              {(editingProduct.additionalImages || []).length > 0 && (
                                <div className="admin-multi-img-grid">
                                  {(editingProduct.additionalImages || []).map((imgUrl, idx) => (
                                    <div className="admin-multi-img-item" key={`${imgUrl}-${idx}`}>
                                      <img src={imgUrl} alt={`Additional view ${idx + 1}`} loading="lazy" decoding="async" />
                                      <button
                                        type="button"
                                        className="admin-multi-img-del"
                                        aria-label={`Remove additional image ${idx + 1}`}
                                        onClick={() => void handleRemoveAdditionalImage(idx)}
                                      >
                                        <X size={13} />
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="ck-fields ck-fields-2">
                              <div>
                                <label className="ck-label" htmlFor="prodWtLabel">Bag label</label>
                                <input
                                  id="prodWtLabel"
                                  type="text"
                                  className="ck-input"
                                  value={editingProduct.weight}
                                  onChange={(e) =>
                                    setEditingProduct({ ...editingProduct, weight: e.target.value })
                                  }
                                />
                              </div>
                              <div>
                                <label className="ck-label" htmlFor="prodWtGrams">Net / Gross (g)</label>
                                <div className="ck-fields ck-fields-2">
                                  <input
                                    type="number"
                                    className="ck-input"
                                    value={editingProduct.weightGrams}
                                    onChange={(e) =>
                                      setEditingProduct({
                                        ...editingProduct,
                                        weightGrams: Number(e.target.value) || 340,
                                      })
                                    }
                                  />
                                  <input
                                    type="number"
                                    className="ck-input"
                                    value={editingProduct.grossWeightGrams}
                                    onChange={(e) =>
                                      setEditingProduct({
                                        ...editingProduct,
                                        grossWeightGrams: Number(e.target.value) || 365,
                                      })
                                    }
                                  />
                                </div>
                              </div>
                            </div>

                            <div>
                              <label className="ck-label" htmlFor="prodBrewTip">Brew recommendation</label>
                              <input
                                id="prodBrewTip"
                                type="text"
                                className="ck-input"
                                value={editingProduct.brewTip}
                                onChange={(e) =>
                                  setEditingProduct({ ...editingProduct, brewTip: e.target.value })
                                }
                              />
                            </div>

                            <div>
                              <label className="ck-label" htmlFor="prodDesc">Description</label>
                              <textarea
                                id="prodDesc"
                                rows={3}
                                className="ck-input"
                                value={editingProduct.description}
                                onChange={(e) =>
                                  setEditingProduct({ ...editingProduct, description: e.target.value })
                                }
                              />
                            </div>
                          </div>
                        </div>

                        <div className="mt-4 flex flex-wrap justify-end gap-3">
                          <button
                            type="button"
                            className="btn-pill btn-pill-outline"
                            disabled={savingProduct}
                            onClick={() => setEditingProduct(null)}
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            className="btn-pill btn-pill-dark"
                            disabled={savingProduct || isUploadingImage}
                            aria-busy={savingProduct || isUploadingImage}
                          >
                            {(savingProduct || isUploadingImage) && (
                              <Loader2 size={16} className="admin-spin" aria-hidden="true" />
                            )}
                            <span>
                              {isUploadingImage
                                ? `Uploading image (${uploadProgress ?? multiUploadProgress ?? 0}%)…`
                                : savingProduct
                                  ? "Saving…"
                                  : originalProductRef.current
                                    ? "Save changes"
                                    : "Add product"}
                            </span>
                          </button>
                        </div>
                      </form>
                    )}

                    <div className="admin-orders-list">
                      {products.map((prod) => {
                        const low = !prod.isAvailable || prod.stock <= 8;
                        const extraCount = prod.additionalImages?.length || 0;
                        const isBeingEdited = editingProduct?.id === prod.id;
                        const isToggling = togglingProductId === prod.id;
                        const isDeleting = deletingProductId === prod.id;
                        return (
                          <div
                            className={`admin-order-row${isBeingEdited ? " is-editing" : ""}`}
                            key={prod.id}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="admin-prod-thumb-wrap" style={{ background: prod.bg }}>
                                <img src={prod.image} alt={prod.name} className="admin-prod-thumb" loading="lazy" decoding="async" />
                              </div>
                              <div className="min-w-0">
                                <div className="admin-order-top">
                                  <strong>{prod.name}</strong>
                                  <span className="admin-pill-badge is-neutral">{prod.category}</span>
                                  {prod.origin && prod.origin !== prod.category && (
                                    <span className="admin-pill-badge is-neutral">{prod.origin}</span>
                                  )}
                                  <span className={`admin-pill-badge ${low ? "is-alert" : "is-sage"}`}>
                                    {!prod.isAvailable || prod.stock <= 0
                                      ? "Sold out"
                                      : `${prod.stock} bags`}
                                  </span>
                                  {extraCount > 0 && (
                                    <span className="admin-pill-badge is-neutral">
                                      +{extraCount} photo{extraCount === 1 ? "" : "s"}
                                    </span>
                                  )}
                                </div>
                                <p className="admin-order-meta">
                                  {formatPrice(prod.price)} · {prod.notes} · {prod.weight}
                                  {prod.updatedAt ? ` · Updated ${formatIstCompact(prod.updatedAt)}` : ""}
                                </p>
                              </div>
                            </div>

                            <div className="admin-row-actions shrink-0">
                              <button
                                type="button"
                                className="btn-pill btn-pill-outline"
                                disabled={isToggling || isDeleting}
                                aria-busy={isToggling}
                                onClick={() => void handleToggleProductAvailability(prod)}
                              >
                                {isToggling && (
                                  <Loader2 size={14} className="admin-spin" aria-hidden="true" />
                                )}
                                <span>
                                  {isToggling
                                    ? "Updating…"
                                    : prod.isAvailable
                                      ? "Mark unavailable"
                                      : "Mark available"}
                                </span>
                              </button>
                              <button
                                type="button"
                                className={`btn-pill btn-pill-outline${isBeingEdited ? " is-editing" : ""}`}
                                disabled={isDeleting}
                                aria-pressed={isBeingEdited}
                                onClick={() => openEditProduct(prod)}
                              >
                                <Pencil size={14} aria-hidden="true" />
                                <span>{isBeingEdited ? "Editing" : "Edit"}</span>
                              </button>
                              <button
                                type="button"
                                className="remove-btn"
                                disabled={isDeleting || isToggling}
                                onClick={() => setConfirmDeleteProduct(prod)}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                                <span>Delete</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="admin-dash-stack">
                    {/* Categories Manager */}
                    <div className="admin-grid-2">
                      <form className="admin-panel" onSubmit={handleSaveCategory}>
                        <h2 className="admin-panel-title">
                          {catForm.id ? `Edit category (${catForm.name})` : "Add product category"}
                        </h2>
                        <div className="ck-fields">
                          <div>
                            <label className="ck-label" htmlFor="catName">Category name</label>
                            <input
                              id="catName"
                              type="text"
                              className="ck-input"
                              placeholder="e.g. Single Origin"
                              value={catForm.name}
                              onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                              required
                            />
                          </div>
                          <div>
                            <label className="ck-label" htmlFor="catDesc">Description</label>
                            <textarea
                              id="catDesc"
                              rows={2}
                              className="ck-input"
                              value={catForm.description}
                              onChange={(e) => setCatForm({ ...catForm, description: e.target.value })}
                            />
                          </div>
                          <div className="ck-fields ck-fields-2">
                            <div>
                              <label className="ck-label" htmlFor="catOrder">Sort order</label>
                              <input
                                id="catOrder"
                                type="number"
                                min={1}
                                className="ck-input"
                                value={catForm.sortOrder}
                                onChange={(e) =>
                                  setCatForm({ ...catForm, sortOrder: Number(e.target.value) || 1 })
                                }
                              />
                            </div>
                            <div className="flex items-end">
                              <label className="admin-check">
                                <input
                                  type="checkbox"
                                  checked={catForm.active}
                                  onChange={(e) => setCatForm({ ...catForm, active: e.target.checked })}
                                />
                                <span>Active category</span>
                              </label>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <button type="submit" className="btn-pill btn-pill-dark" disabled={savingCat}>
                              {savingCat ? "Saving…" : "Save category"}
                            </button>
                            {catForm.id && (
                              <button
                                type="button"
                                className="btn-pill btn-pill-outline"
                                onClick={() =>
                                  setCatForm({
                                    id: "",
                                    name: "",
                                    description: "",
                                    active: true,
                                    sortOrder: categories.length + 1,
                                  })
                                }
                              >
                                Reset
                              </button>
                            )}
                          </div>
                        </div>
                      </form>

                      <div className="admin-panel">
                        <h2 className="admin-panel-title">
                          <FolderTree size={16} className="inline mr-2" aria-hidden="true" />
                          Product categories
                        </h2>
                        <div className="admin-orders-list">
                          {categories.map((cat) => (
                            <div className="admin-promo-item flex items-center justify-between gap-3" key={cat.id}>
                              <div>
                                <strong>{cat.name}</strong>
                                <p className="admin-order-meta">{cat.description}</p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  className="btn-pill btn-pill-outline"
                                  onClick={() => setCatForm(cat)}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className="remove-btn"
                                  onClick={async () => {
                                    await deleteCategoryAdmin(cat.id);
                                    await refreshStorefront();
                                    showToast(`Deleted "${cat.name}".`);
                                  }}
                                >
                                  Delete
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Coffee Origins Manager */}
                    <div className="admin-grid-2">
                      <form className="admin-panel" onSubmit={handleSaveOrigin}>
                        <h2 className="admin-panel-title">
                          {originForm.id ? `Edit origin (${originForm.name})` : "Add coffee origin"}
                        </h2>
                        <div className="ck-fields">
                          <div>
                            <label className="ck-label" htmlFor="originName">Origin name</label>
                            <input
                              id="originName"
                              type="text"
                              className="ck-input"
                              placeholder="e.g. Kenya, Chikmagalur, Guatemala"
                              value={originForm.name}
                              onChange={(e) => setOriginForm({ ...originForm, name: e.target.value })}
                              required
                            />
                          </div>
                          <div>
                            <label className="ck-label" htmlFor="originDesc">Origin tasting overview</label>
                            <textarea
                              id="originDesc"
                              rows={2}
                              className="ck-input"
                              value={originForm.description}
                              onChange={(e) => setOriginForm({ ...originForm, description: e.target.value })}
                            />
                          </div>
                          <div className="ck-fields ck-fields-2">
                            <div>
                              <label className="ck-label" htmlFor="originOrder">Sort order</label>
                              <input
                                id="originOrder"
                                type="number"
                                min={1}
                                className="ck-input"
                                value={originForm.sortOrder}
                                onChange={(e) =>
                                  setOriginForm({ ...originForm, sortOrder: Number(e.target.value) || 1 })
                                }
                              />
                            </div>
                            <div className="flex items-end">
                              <label className="admin-check">
                                <input
                                  type="checkbox"
                                  checked={originForm.active}
                                  onChange={(e) => setOriginForm({ ...originForm, active: e.target.checked })}
                                />
                                <span>Show in Shop origin filter</span>
                              </label>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <button type="submit" className="btn-pill btn-pill-dark" disabled={savingOrigin}>
                              {savingOrigin ? "Saving…" : "Save origin"}
                            </button>
                            {originForm.id && (
                              <button
                                type="button"
                                className="btn-pill btn-pill-outline"
                                onClick={() =>
                                  setOriginForm({
                                    id: "",
                                    name: "",
                                    description: "",
                                    active: true,
                                    sortOrder: origins.length + 1,
                                  })
                                }
                              >
                                Reset
                              </button>
                            )}
                          </div>
                        </div>
                      </form>

                      <div className="admin-panel">
                        <h2 className="admin-panel-title">
                          <FolderTree size={16} className="inline mr-2" aria-hidden="true" />
                          Coffee origins (Shop filters)
                        </h2>
                        <div className="admin-orders-list">
                          {origins.map((orig) => (
                            <div className="admin-promo-item flex items-center justify-between gap-3" key={orig.id}>
                              <div>
                                <strong>{orig.name}</strong>
                                <p className="admin-order-meta">{orig.description}</p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  className="btn-pill btn-pill-outline"
                                  onClick={() => setOriginForm(orig)}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className="remove-btn"
                                  onClick={async () => {
                                    await deleteOriginAdmin(orig.id);
                                    await refreshStorefront();
                                    showToast(`Deleted origin "${orig.name}".`);
                                  }}
                                >
                                  Delete
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

          {/* 3. ORDERS TAB */}
          {activeTab === "orders" && (
            <div className="admin-dash-stack">
              <div className="admin-dash-hero">
                <div>
                  <h1 className="admin-hero-title">Orders</h1>
                  <p className="admin-hero-sub">
                    Search, inspect details, update fulfillment statuses, and attach tracking IDs.
                  </p>
                </div>
                <div className="admin-toolbar-controls">
                  <div className="admin-search-box">
                    <Search size={15} aria-hidden="true" />
                    <input
                      type="search"
                      aria-label="Search orders"
                      placeholder="Search order #, customer, email, AWB…"
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                    />
                  </div>
                  <select
                    aria-label="Filter orders by status"
                    className="sort-select"
                    value={orderFilter}
                    onChange={(e) =>
                      setOrderFilter(
                        e.target.value as
                          | "all"
                          | "confirmed"
                          | "awaiting_payment"
                          | "expired"
                          | "failed"
                          | "cancelled"
                          | "refund_required"
                          | "refunded"
                          | DeliveryStatus
                      )
                    }
                  >
                    <option value="all">All records ({orders.length})</option>
                    <option value="confirmed">Confirmed ({stats.orderCount})</option>
                    <option value="awaiting_payment">Awaiting Payment ({stats.awaitingOrdersCount})</option>
                    <option value="expired">Payment Expired ({stats.expiredOrdersCount})</option>
                    <option value="failed">Payment Failed ({stats.failedOrdersCount})</option>
                    <option value="cancelled">Cancelled</option>
                    <option value="refund_required">Refund Required</option>
                    <option value="refunded">Refunded</option>
                    {DELIVERY_STATUSES.map((st) => (
                      <option key={st} value={st}>{st}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="admin-panel">
                {loadingAdminData && orders.length === 0 ? (
                  <div className="admin-skel-stack" aria-busy="true">
                    {[0, 1, 2, 3].map((i) => <div className="admin-skel-line is-row" key={i} />)}
                  </div>
                ) : filteredOrders.length === 0 ? (
                  <div className="admin-empty-compact">
                    <ShoppingBag size={28} strokeWidth={1.6} aria-hidden="true" />
                    <p className="mb-0">
                      {orderSearch || orderFilter !== "all"
                        ? "No orders match your current search or filter."
                        : "No orders recorded in Firestore yet."}
                    </p>
                  </div>
                ) : (
                  <div className="admin-orders-list">
                    {filteredOrders.map((order) => {
                      const info = getOrderLifecycleInfo(order);
                      return (
                        <div className="admin-order-row" key={order.id}>
                          <div className="min-w-0 flex-1">
                            <div className="admin-order-top">
                              <button
                                type="button"
                                className="admin-order-link-btn"
                                onClick={() => setSelectedOrderId(order.id)}
                              >
                                {order.orderNumber}
                              </button>
                              <span className={`admin-status-text ${info.adminBadgeClass}`}>
                                {info.adminLabel}
                              </span>
                              <span className="admin-order-meta tabular-nums">
                                {formatIstDate(order.createdAt)} · {formatIstDay(order.createdAt)} ·{" "}
                                {formatIstTime(order.createdAt)} IST
                              </span>
                            </div>
                            <p className="admin-order-meta">
                              <strong className="text-[#26231B]">
                                {order.address.firstName} {order.address.lastName}
                              </strong>{" "}
                              ({order.email}) &middot; {order.address.city}, {order.address.state} · PIN {order.address.postal}
                            </p>
                            <p className="admin-order-meta">
                              {order.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}
                            </p>
                            <p className="admin-order-meta tabular-nums">
                              Total <strong className="text-[#26231B]">{formatPrice(order.finalTotal)}</strong>
                              {" · "}
                              {order.paymentMethod === "cod" ? "COD" : "Prepaid"}
                              {" · "}
                              Payment: <strong>{order.paymentStatus || (order.paymentMethod === "cod" ? "COD Due" : "Pending Payment")}</strong>
                              {order.trackingNumber ? ` · AWB ${order.trackingNumber}` : ""}
                            </p>
                          </div>

                          <div className="admin-order-actions">
                            <div className="admin-order-action-inputs">
                              {info.isConfirmed ? (
                                <>
                                  <input
                                    id={`trk-${order.id}`}
                                    type="text"
                                    className="ck-input"
                                    aria-label={`Tracking ID for ${order.orderNumber}`}
                                    placeholder="AWB / Tracking ID"
                                    value={trackingDrafts[order.id] ?? ""}
                                    onChange={(e) =>
                                      setTrackingDrafts((prev) => ({ ...prev, [order.id]: e.target.value }))
                                    }
                                  />
                                  <select
                                    id={`status-${order.id}`}
                                    className="ck-input"
                                    aria-label={`Delivery status for ${order.orderNumber}`}
                                    value={order.deliveryStatus}
                                    onChange={(e) =>
                                      void handleOrderUpdate(order, e.target.value as DeliveryStatus)
                                    }
                                  >
                                    {DELIVERY_STATUSES.map((st) => (
                                      <option key={st} value={st}>{st}</option>
                                    ))}
                                  </select>
                                </>
                              ) : (
                                <span className={`admin-status-text ${info.adminBadgeClass} text-sm px-2`}>
                                  {info.adminLabel} — Not Placed
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              className="acct-btn acct-btn-outline shrink-0"
                              onClick={() => setSelectedOrderId(order.id)}
                            >
                              View details
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3B. PAYMENTS TAB */}
          {activeTab === "payments" && (
            <AdminPaymentsSection
              payments={payments}
              orders={orders}
              loading={loadingPayments}
              reconcilingId={reconcilingPaymentId}
              verifyingPending={verifyingPendingPayments}
              getIdToken={user ? () => user.getIdToken(true) : undefined}
              onSelectPayment={(p) => setSelectedPaymentId(p.id)}
              onSelectOrder={(o) => setSelectedOrderId(o.id)}
              onReconcilePayment={handleReconcilePayment}
              onVerifyPending={handleVerifyAllPendingPayments}
              onOpenRecovery={(paymentId, attemptId) =>
                setRecoveryTarget({ open: true, paymentId: paymentId || "", attemptId })
              }
              onOpenRefund={(target) => setRefundTarget(target)}
              onOrderMutated={(updatedOrder) => {
                setOrders((prev) =>
                  prev.some((o) => o.id === updatedOrder.id)
                    ? prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o))
                    : [updatedOrder, ...prev]
                );
              }}
              onPaymentMutated={(updatedPayment) => {
                setPayments((prev) =>
                  prev.some((p) => p.id === updatedPayment.id)
                    ? prev.map((p) => (p.id === updatedPayment.id ? updatedPayment : p))
                    : [updatedPayment, ...prev]
                );
              }}
              onRefresh={() => void handleRefreshPayments()}
              showToast={showToast}
            />
          )}

          {/* 4. CUSTOMERS TAB */}
          {activeTab === "customers" && (
            <div className="admin-dash-stack">
              <div className="admin-dash-hero">
                <div>
                  <h1 className="admin-hero-title">Customers</h1>
                  <p className="admin-hero-sub">
                    View customer profiles, preferences, lifetime spend, and full order history.
                  </p>
                </div>
                <div className="admin-search-box">
                  <Search size={15} aria-hidden="true" />
                  <input
                    type="search"
                    aria-label="Search customers"
                    placeholder="Search name, email, phone, PIN…"
                    value={customerSearch}
                    onChange={(e) => setCustomerSearch(e.target.value)}
                  />
                </div>
              </div>

              <div className="admin-panel">
                {loadingAdminData && customers.length === 0 ? (
                  <div className="admin-skel-stack" aria-busy="true">
                    {[0, 1, 2, 3].map((i) => <div className="admin-skel-line is-row" key={i} />)}
                  </div>
                ) : filteredCustomers.length === 0 ? (
                  <div className="admin-empty-compact">
                    <Users size={28} strokeWidth={1.6} aria-hidden="true" />
                    <p className="mb-0">
                      {customerSearch
                        ? "No customers match your search."
                        : "No customer profiles created yet."}
                    </p>
                  </div>
                ) : (
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Customer</th>
                          <th>Email</th>
                          <th>Preference</th>
                          <th>Default PIN</th>
                          <th>Orders</th>
                          <th>Total Spend</th>
                          <th className="text-right">History</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredCustomers.map((c) => {
                          const byUid = customerOrderStats.byUid.get(c.uid);
                          const byEm = customerOrderStats.byEmail.get((c.email || "").trim().toLowerCase());
                          const cStat =
                            byUid && byUid.count >= (byEm?.count || 0)
                              ? byUid
                              : byEm || { count: 0, total: 0 };
                          return (
                            <tr key={c.uid}>
                              <td><strong>{c.displayName || "—"}</strong></td>
                              <td>{c.email}</td>
                              <td>{c.coffeePreference === "ground" ? "Ground" : "Whole bean"}</td>
                              <td className="tabular-nums">{c.defaultPincode || "—"}</td>
                              <td className="tabular-nums">{cStat.count}</td>
                              <td className="tabular-nums font-semibold">{formatPrice(cStat.total)}</td>
                              <td className="text-right">
                                <button
                                  type="button"
                                  className="admin-table-action"
                                  onClick={() => setSelectedCustomer(c)}
                                >
                                  View profile
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 5. WEBSITE CONTENT CMS TAB */}
          {activeTab === "content" && (
            <div className="admin-dash-stack">
              <div className="admin-dash-hero">
                <div>
                  <h1 className="admin-hero-title">Storefront Content</h1>
                  <p className="admin-hero-sub">
                    Edit banners, homepage copy, Storage images, and featured coffee selections.
                  </p>
                </div>
                <button
                  type="button"
                  className="acct-btn acct-btn-primary"
                  disabled={savingContent}
                  onClick={handleSaveSiteContent}
                >
                  <CheckCircle2 size={15} aria-hidden="true" />
                  <span>{savingContent ? "Publishing…" : "Publish content"}</span>
                </button>
              </div>

              <form className="admin-panel" onSubmit={handleSaveSiteContent}>
                <div className="admin-grid-2">
                  <div className="ck-fields">
                    <div>
                      <label className="ck-label" htmlFor="cmsAnnounce">Announcement banner</label>
                      <input
                        id="cmsAnnounce"
                        type="text"
                        className="ck-input"
                        value={contentDraft.announcementText}
                        onChange={(e) =>
                          setContentDraft({ ...contentDraft, announcementText: e.target.value })
                        }
                      />
                    </div>
                    <div>
                      <label className="ck-label" htmlFor="cmsHeroEyebrow">Hero eyebrow</label>
                      <input
                        id="cmsHeroEyebrow"
                        type="text"
                        className="ck-input"
                        value={contentDraft.heroEyebrow}
                        onChange={(e) =>
                          setContentDraft({ ...contentDraft, heroEyebrow: e.target.value })
                        }
                      />
                    </div>
                    <div className="ck-fields ck-fields-2">
                      <div>
                        <label className="ck-label" htmlFor="cmsH1L1">Hero headline line 1</label>
                        <input
                          id="cmsH1L1"
                          type="text"
                          className="ck-input"
                          value={contentDraft.heroTitleLine1}
                          onChange={(e) =>
                            setContentDraft({ ...contentDraft, heroTitleLine1: e.target.value })
                          }
                        />
                      </div>
                      <div>
                        <label className="ck-label" htmlFor="cmsH1L2">Hero headline line 2</label>
                        <input
                          id="cmsH1L2"
                          type="text"
                          className="ck-input"
                          value={contentDraft.heroTitleLine2}
                          onChange={(e) =>
                            setContentDraft({ ...contentDraft, heroTitleLine2: e.target.value })
                          }
                        />
                      </div>
                    </div>
                    <div>
                      <label className="ck-label" htmlFor="cmsHeroLead">Hero lead copy</label>
                      <textarea
                        id="cmsHeroLead"
                        rows={2}
                        className="ck-input"
                        value={contentDraft.heroLead}
                        onChange={(e) =>
                          setContentDraft({ ...contentDraft, heroLead: e.target.value })
                        }
                      />
                    </div>
                    <div className="admin-promo-item">
                      <label className="ck-label" htmlFor="cmsHeroImg">Hero campaign image</label>
                      <div className="flex flex-wrap gap-2 items-center">
                        <input
                          id="cmsHeroImg"
                          type="text"
                          className="ck-input flex-1"
                          value={contentDraft.heroImage}
                          onChange={(e) =>
                            setContentDraft({ ...contentDraft, heroImage: e.target.value })
                          }
                        />
                        <label className="btn-pill btn-pill-outline cursor-pointer">
                          <ImagePlus size={15} aria-hidden="true" />
                          <span>{contentUploadPct !== null ? `${contentUploadPct}%` : "Upload"}</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="sr-only"
                            onChange={(e) => void handleContentImageUpload(e, "heroImage")}
                          />
                        </label>
                      </div>
                    </div>
                  </div>

                  <div className="ck-fields">
                    <div>
                      <label className="ck-label" htmlFor="cmsAppEyebrow">Our Approach eyebrow</label>
                      <input
                        id="cmsAppEyebrow"
                        type="text"
                        className="ck-input"
                        value={contentDraft.approachEyebrow}
                        onChange={(e) =>
                          setContentDraft({ ...contentDraft, approachEyebrow: e.target.value })
                        }
                      />
                    </div>
                    <div className="ck-fields ck-fields-2">
                      <div>
                        <label className="ck-label" htmlFor="cmsAppL1">Approach headline line 1</label>
                        <input
                          id="cmsAppL1"
                          type="text"
                          className="ck-input"
                          value={contentDraft.approachTitleLine1}
                          onChange={(e) =>
                            setContentDraft({ ...contentDraft, approachTitleLine1: e.target.value })
                          }
                        />
                      </div>
                      <div>
                        <label className="ck-label" htmlFor="cmsAppL2">Approach headline line 2</label>
                        <input
                          id="cmsAppL2"
                          type="text"
                          className="ck-input"
                          value={contentDraft.approachTitleLine2}
                          onChange={(e) =>
                            setContentDraft({ ...contentDraft, approachTitleLine2: e.target.value })
                          }
                        />
                      </div>
                    </div>
                    <div>
                      <label className="ck-label" htmlFor="cmsAppText">Our Approach paragraph</label>
                      <textarea
                        id="cmsAppText"
                        rows={2}
                        className="ck-input"
                        value={contentDraft.approachText}
                        onChange={(e) =>
                          setContentDraft({ ...contentDraft, approachText: e.target.value })
                        }
                      />
                    </div>
                    <div className="admin-promo-item">
                      <label className="ck-label" htmlFor="cmsAppImg">Our Approach image</label>
                      <div className="flex flex-wrap gap-2 items-center">
                        <input
                          id="cmsAppImg"
                          type="text"
                          className="ck-input flex-1"
                          value={contentDraft.approachImage}
                          onChange={(e) =>
                            setContentDraft({ ...contentDraft, approachImage: e.target.value })
                          }
                        />
                        <label className="btn-pill btn-pill-outline cursor-pointer">
                          <ImagePlus size={15} aria-hidden="true" />
                          <span>Upload</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="sr-only"
                            onChange={(e) => void handleContentImageUpload(e, "approachImage")}
                          />
                        </label>
                      </div>
                    </div>
                    <div>
                      <label className="ck-label" htmlFor="cmsRoastSched">Roast schedule note</label>
                      <input
                        id="cmsRoastSched"
                        type="text"
                        className="ck-input"
                        value={contentDraft.roastScheduleNote}
                        onChange={(e) =>
                          setContentDraft({ ...contentDraft, roastScheduleNote: e.target.value })
                        }
                      />
                    </div>
                    <div>
                      <label className="ck-label" htmlFor="cmsFooterTag">Footer tagline</label>
                      <input
                        id="cmsFooterTag"
                        type="text"
                        className="ck-input"
                        value={contentDraft.footerTagline}
                        onChange={(e) =>
                          setContentDraft({ ...contentDraft, footerTagline: e.target.value })
                        }
                      />
                    </div>
                  </div>
                </div>
                {/* Featured Homepage Products Picker */}
                <div className="admin-featured-picker mt-6 pt-5 border-t border-[#E6DFCF]">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div>
                      <h2 className="admin-panel-title">Featured Homepage Products</h2>
                      <p className="admin-panel-sub">
                        Choose up to 4 coffees to spotlight on the homepage. Leave empty to show your first 4 catalog items.
                      </p>
                    </div>
                    <span className="admin-order-meta tabular-nums">
                      {(contentDraft.featuredProductIds || []).length} / 4 selected
                    </span>
                  </div>
                  {products.length === 0 ? (
                    <p className="admin-card-sub mb-0">Add products in Inventory to feature them here.</p>
                  ) : (
                    <div className="admin-featured-grid">
                      {products.map((p) => {
                        const selected = (contentDraft.featuredProductIds || []).includes(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            className={`admin-featured-card${selected ? " is-selected" : ""}`}
                            onClick={() => handleToggleFeaturedProduct(p.id)}
                          >
                            <div className="min-w-0 text-left">
                              <strong className="text-sm text-[#26231B] block truncate">{p.name}</strong>
                              <span className="text-xs text-[#6B6558] tabular-nums">
                                {formatPrice(p.price)} &middot; {p.stock} bags
                              </span>
                            </div>
                            <span className="admin-featured-check" aria-hidden="true">
                              {selected ? <CheckCircle2 size={18} /> : <Plus size={16} />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </form>
            </div>
          )}

          {/* 6. REVIEWS TAB */}
          {activeTab === "reviews" && (
            <div className="admin-dash-stack">
              <div className="admin-dash-hero">
                <div>
                  <h1 className="admin-hero-title">Reviews</h1>
                  <p className="admin-hero-sub">
                    Moderate customer feedback before or after publishing to the storefront.
                  </p>
                </div>
                <div className="admin-toolbar-controls">
                  <div className="admin-search-box">
                    <Search size={15} aria-hidden="true" />
                    <input
                      type="search"
                      aria-label="Search reviews"
                      placeholder="Search review, author, coffee…"
                      value={reviewSearch}
                      onChange={(e) => setReviewSearch(e.target.value)}
                    />
                  </div>
                  <div className="admin-seg-switch" role="group" aria-label="Filter reviews">
                    {(["all", "approved", "hidden"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        className={reviewFilter === mode ? "is-active" : ""}
                        onClick={() => setReviewFilter(mode)}
                      >
                        {mode === "all" ? `All (${adminReviews.length})` : mode === "approved" ? "Published" : "Hidden"}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="admin-panel">
                {loadingAdminData && adminReviews.length === 0 ? (
                  <div className="admin-skel-stack" aria-busy="true">
                    {[0, 1, 2].map((i) => <div className="admin-skel-line is-row" key={i} />)}
                  </div>
                ) : filteredReviews.length === 0 ? (
                  <div className="admin-empty-compact">
                    <MessageSquare size={28} strokeWidth={1.6} aria-hidden="true" />
                    <p className="mb-0">
                      {reviewSearch || reviewFilter !== "all"
                        ? "No reviews match your current filter."
                        : "No customer reviews submitted yet."}
                    </p>
                  </div>
                ) : (
                  <div className="admin-orders-list">
                    {filteredReviews.map((rev) => (
                      <div className="admin-order-row" key={rev.id}>
                        <div className="min-w-0 flex-1">
                          <div className="admin-order-top">
                            <strong>{rev.title}</strong>
                            <span className="admin-review-stars" aria-label={`${rev.rating} out of 5 stars`}>
                              <Star size={13} fill="currentColor" aria-hidden="true" />
                              <span className="tabular-nums">{rev.rating}/5</span>
                            </span>
                            <span className={`admin-status-text ${rev.approved ? "is-sage" : "is-amber"}`}>
                              {rev.approved ? "Published" : "Hidden"}
                            </span>
                            <span className="admin-order-meta">{rev.productName}</span>
                          </div>
                          <p className="admin-order-meta">&ldquo;{rev.quote}&rdquo;</p>
                          <p className="admin-order-meta">
                            {rev.author} ({rev.city}) &middot; {rev.brewMethod}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            className="acct-btn acct-btn-outline"
                            onClick={() => void handleToggleReviewApproved(rev)}
                          >
                            {rev.approved ? (
                              <>
                                <EyeOff size={14} aria-hidden="true" />
                                <span>Hide</span>
                              </>
                            ) : (
                              <>
                                <Eye size={14} aria-hidden="true" />
                                <span>Publish</span>
                              </>
                            )}
                          </button>

                          {confirmDeleteReviewId === rev.id ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                className="acct-btn acct-btn-outline text-[#9E2A20]"
                                onClick={async () => {
                                  await deleteReviewAdmin(rev.id);
                                  setAdminReviews((prev) => prev.filter((r) => r.id !== rev.id));
                                  setConfirmDeleteReviewId(null);
                                  await refreshStorefront();
                                  showToast("Review deleted.");
                                }}
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                className="acct-btn acct-btn-ghost"
                                onClick={() => setConfirmDeleteReviewId(null)}
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="acct-btn acct-btn-ghost text-[#9E2A20]"
                              onClick={() => setConfirmDeleteReviewId(rev.id)}
                            >
                              <Trash2 size={14} aria-hidden="true" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 7. SHIPPING RULES & SIMULATOR TAB */}
          {activeTab === "shipping" && shippingDraft && (
            <div className="admin-dash-stack">
              <div className="admin-dash-hero">
                <div>
                  <h1 className="admin-hero-title">Shipping Rules</h1>
                  <p className="admin-hero-sub">Configure zones, weight presets, promo rules, and rate simulation.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn-pill btn-pill-outline"
                    onClick={handleResetShippingDefaults}
                  >
                    <RotateCcw size={15} aria-hidden="true" />
                    <span>Reset defaults</span>
                  </button>
                  <button
                    type="button"
                    className="btn-pill btn-pill-dark"
                    disabled={savingShipping}
                    onClick={handleSaveShippingSettings}
                  >
                    {savingShipping ? "Saving…" : "Save rules"}
                  </button>
                </div>
              </div>

              <div className="admin-seg-switch" role="tablist" aria-label="Shipping sections">
                <button
                  type="button"
                  className={shippingSubTab === "general" ? "is-active" : ""}
                  onClick={() => setShippingSubTab("general")}
                >
                  <Sliders size={14} className="inline mr-1" aria-hidden="true" />
                  Thresholds &amp; Promos
                </button>
                <button
                  type="button"
                  className={shippingSubTab === "weights" ? "is-active" : ""}
                  onClick={() => setShippingSubTab("weights")}
                >
                  <Package size={14} className="inline mr-1" aria-hidden="true" />
                  Weights &amp; Boxes
                </button>
                <button
                  type="button"
                  className={shippingSubTab === "zones" ? "is-active" : ""}
                  onClick={() => setShippingSubTab("zones")}
                >
                  Zone Rules &amp; COD
                </button>
                <button
                  type="button"
                  className={shippingSubTab === "simulator" ? "is-active" : ""}
                  onClick={() => setShippingSubTab("simulator")}
                >
                  Rate Simulator
                </button>
              </div>

              {shippingSubTab === "general" && (
                <div className="admin-grid-2">
                  <div className="admin-panel">
                    <h2 className="admin-panel-title">Free shipping &amp; pickup origin</h2>
                    <div className="ck-fields">
                      <div>
                        <label className="ck-label" htmlFor="admThreshold">Free shipping threshold (₹)</label>
                        <input
                          id="admThreshold"
                          type="number"
                          min={0}
                          className="ck-input"
                          value={shippingDraft.freeShippingThreshold}
                          onChange={(e) =>
                            setShippingDraft({
                              ...shippingDraft,
                              freeShippingThreshold: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                        />
                      </div>

                      <label className="admin-check">
                        <input
                          type="checkbox"
                          checked={shippingDraft.freeShippingEvaluatesAfterDiscount}
                          onChange={(e) =>
                            setShippingDraft({
                              ...shippingDraft,
                              freeShippingEvaluatesAfterDiscount: e.target.checked,
                            })
                          }
                        />
                        <span>Evaluate free shipping threshold after promo discount</span>
                      </label>

                      <div className="ck-fields ck-fields-2">
                        <div>
                          <label className="ck-label" htmlFor="admPickupPin">Pickup PIN code</label>
                          <input
                            id="admPickupPin"
                            type="text"
                            maxLength={6}
                            inputMode="numeric"
                            className="ck-input"
                            value={shippingDraft.pickupPincode}
                            onChange={(e) =>
                              setShippingDraft({
                                ...shippingDraft,
                                pickupPincode: e.target.value.replace(/\D/g, "").slice(0, 6),
                              })
                            }
                          />
                        </div>
                        <div>
                          <label className="ck-label" htmlFor="admPickupCity">Pickup hub city</label>
                          <input
                            id="admPickupCity"
                            type="text"
                            className="ck-input"
                            value={shippingDraft.pickupCity}
                            onChange={(e) =>
                              setShippingDraft({ ...shippingDraft, pickupCity: e.target.value })
                            }
                          />
                        </div>
                      </div>

                      <div>
                        <label className="ck-label" htmlFor="admPickupState">Pickup state</label>
                        <select
                          id="admPickupState"
                          className="ck-input"
                          value={shippingDraft.pickupState}
                          onChange={(e) =>
                            setShippingDraft({ ...shippingDraft, pickupState: e.target.value })
                          }
                        >
                          {INDIAN_STATES.map((st) => (
                            <option key={st} value={st}>{st}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  <div className="admin-panel">
                    <h2 className="admin-panel-title">Checkout promo codes</h2>
                    <div className="admin-promo-list">
                      {shippingDraft.promoCodes.map((promo, idx) => (
                        <div className="admin-promo-item" key={idx}>
                          <div className="ck-fields ck-fields-2">
                            <div>
                              <label className="ck-label">Code</label>
                              <input
                                type="text"
                                className="ck-input"
                                value={promo.code}
                                onChange={(e) => {
                                  const next = [...shippingDraft.promoCodes];
                                  next[idx] = {
                                    ...promo,
                                    code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""),
                                  };
                                  setShippingDraft({ ...shippingDraft, promoCodes: next });
                                }}
                              />
                            </div>
                            <div>
                              <label className="ck-label">Type</label>
                              <select
                                className="ck-input"
                                value={promo.type}
                                onChange={(e) => {
                                  const next = [...shippingDraft.promoCodes];
                                  next[idx] = {
                                    ...promo,
                                    type: e.target.value === "flat" ? "flat" : "percent",
                                  };
                                  setShippingDraft({ ...shippingDraft, promoCodes: next });
                                }}
                              >
                                <option value="percent">Percent (%)</option>
                                <option value="flat">Flat (₹)</option>
                              </select>
                            </div>
                          </div>

                          <div className="ck-fields ck-fields-2 mt-2">
                            <div>
                              <label className="ck-label">Value</label>
                              <input
                                type="number"
                                min={0}
                                className="ck-input"
                                value={promo.value}
                                onChange={(e) => {
                                  const next = [...shippingDraft.promoCodes];
                                  next[idx] = { ...promo, value: Number(e.target.value) || 0 };
                                  setShippingDraft({ ...shippingDraft, promoCodes: next });
                                }}
                              />
                            </div>
                            <div>
                              <label className="ck-label">Min subtotal (₹)</label>
                              <input
                                type="number"
                                min={0}
                                className="ck-input"
                                value={promo.minOrderAmount}
                                onChange={(e) => {
                                  const next = [...shippingDraft.promoCodes];
                                  next[idx] = {
                                    ...promo,
                                    minOrderAmount: Number(e.target.value) || 0,
                                  };
                                  setShippingDraft({ ...shippingDraft, promoCodes: next });
                                }}
                              />
                            </div>
                          </div>

                          <div className="admin-promo-foot mt-2">
                            <label className="admin-check">
                              <input
                                type="checkbox"
                                checked={promo.active}
                                onChange={(e) => {
                                  const next = [...shippingDraft.promoCodes];
                                  next[idx] = { ...promo, active: e.target.checked };
                                  setShippingDraft({ ...shippingDraft, promoCodes: next });
                                }}
                              />
                              <span>Active</span>
                            </label>
                            <button
                              type="button"
                              className="remove-btn"
                              onClick={() =>
                                setShippingDraft({
                                  ...shippingDraft,
                                  promoCodes: shippingDraft.promoCodes.filter((_, i) => i !== idx),
                                })
                              }
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="btn-pill btn-pill-outline mt-3"
                      onClick={() =>
                        setShippingDraft({
                          ...shippingDraft,
                          promoCodes: [
                            ...shippingDraft.promoCodes,
                            {
                              code: "COFFEE15",
                              type: "percent",
                              value: 15,
                              minOrderAmount: 800,
                              active: true,
                              description: "15% off orders ₹800+",
                            },
                          ],
                        })
                      }
                    >
                      Add promo code
                    </button>
                  </div>
                </div>
              )}

              {shippingSubTab === "weights" && (
                <div className="admin-grid-2">
                  <div className="admin-panel">
                    <h2 className="admin-panel-title">Product bag weights (g)</h2>
                    <div className="admin-promo-list">
                      {products.map((product) => {
                        const spec = shippingDraft.productWeights[product.id] || {
                          productId: product.id,
                          netWeightGrams: product.weightGrams,
                          grossWeightGrams: product.grossWeightGrams,
                          lengthCm: product.dimensionsCm.length,
                          widthCm: product.dimensionsCm.width,
                          heightCm: product.dimensionsCm.height,
                        };
                        const patchSpec = (patch: Partial<typeof spec>) => {
                          setShippingDraft({
                            ...shippingDraft,
                            productWeights: {
                              ...shippingDraft.productWeights,
                              [product.id]: { ...spec, ...patch },
                            },
                          });
                        };
                        return (
                          <div className="admin-promo-item" key={product.id}>
                            <strong>{product.name}</strong>
                            <div className="ck-fields ck-fields-2 mt-2">
                              <div>
                                <label className="ck-label">Net (g)</label>
                                <input
                                  type="number"
                                  className="ck-input"
                                  value={spec.netWeightGrams}
                                  onChange={(e) =>
                                    patchSpec({ netWeightGrams: Number(e.target.value) || 0 })
                                  }
                                />
                              </div>
                              <div>
                                <label className="ck-label">Gross w/ pouch (g)</label>
                                <input
                                  type="number"
                                  className="ck-input"
                                  value={spec.grossWeightGrams}
                                  onChange={(e) =>
                                    patchSpec({ grossWeightGrams: Number(e.target.value) || 0 })
                                  }
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="admin-panel">
                    <h2 className="admin-panel-title">Cartons &amp; volumetric divisor</h2>
                    <div className="ck-fields ck-fields-2 mb-4">
                      <div>
                        <label className="ck-label" htmlFor="admDivisor">Volumetric divisor</label>
                        <input
                          id="admDivisor"
                          type="number"
                          className="ck-input"
                          value={shippingDraft.volumetricDivisor}
                          onChange={(e) =>
                            setShippingDraft({
                              ...shippingDraft,
                              volumetricDivisor: Number(e.target.value) || 5000,
                            })
                          }
                        />
                      </div>
                      <div>
                        <label className="ck-label" htmlFor="admPkgWt">Default packaging (g)</label>
                        <input
                          id="admPkgWt"
                          type="number"
                          className="ck-input"
                          value={shippingDraft.defaultPackagingWeightGrams}
                          onChange={(e) =>
                            setShippingDraft({
                              ...shippingDraft,
                              defaultPackagingWeightGrams: Number(e.target.value) || 0,
                            })
                          }
                        />
                      </div>
                    </div>
                    <div className="admin-promo-list">
                      {shippingDraft.boxPresets.map((box, idx) => (
                        <div className="admin-promo-item" key={box.id}>
                          <div className="ck-fields ck-fields-2">
                            <div>
                              <label className="ck-label">Box preset</label>
                              <input
                                type="text"
                                className="ck-input"
                                value={box.name}
                                onChange={(e) => {
                                  const next = [...shippingDraft.boxPresets];
                                  next[idx] = { ...box, name: e.target.value };
                                  setShippingDraft({ ...shippingDraft, boxPresets: next });
                                }}
                              />
                            </div>
                            <div className="ck-fields ck-fields-2">
                              <div>
                                <label className="ck-label">Max bags</label>
                                <input
                                  type="number"
                                  className="ck-input"
                                  value={box.maxItems}
                                  onChange={(e) => {
                                    const next = [...shippingDraft.boxPresets];
                                    next[idx] = { ...box, maxItems: Number(e.target.value) || 1 };
                                    setShippingDraft({ ...shippingDraft, boxPresets: next });
                                  }}
                                />
                              </div>
                              <div>
                                <label className="ck-label">Box (g)</label>
                                <input
                                  type="number"
                                  className="ck-input"
                                  value={box.boxWeightGrams}
                                  onChange={(e) => {
                                    const next = [...shippingDraft.boxPresets];
                                    next[idx] = {
                                      ...box,
                                      boxWeightGrams: Number(e.target.value) || 0,
                                    };
                                    setShippingDraft({ ...shippingDraft, boxPresets: next });
                                  }}
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {shippingSubTab === "zones" && (
                <div className="ck-fields">
                  <div className="admin-panel">
                    <h2 className="admin-panel-title">COD &amp; blocked PIN prefixes</h2>
                    <div className="ck-fields ck-fields-2">
                      <div>
                        <label className="admin-check">
                          <input
                            type="checkbox"
                            checked={shippingDraft.codEnabled}
                            onChange={(e) =>
                              setShippingDraft({ ...shippingDraft, codEnabled: e.target.checked })
                            }
                          />
                          <span>Enable Cash on Delivery (COD)</span>
                        </label>
                        <div className="mt-2">
                          <label className="ck-label" htmlFor="admCodMax">Max COD order value (₹)</label>
                          <input
                            id="admCodMax"
                            type="number"
                            className="ck-input"
                            value={shippingDraft.codMaxOrderAmount}
                            onChange={(e) =>
                              setShippingDraft({
                                ...shippingDraft,
                                codMaxOrderAmount: Number(e.target.value) || 0,
                              })
                            }
                          />
                        </div>
                      </div>
                      <div>
                        <label className="ck-label" htmlFor="admBlocked">Blocked PINs / prefixes</label>
                        <input
                          id="admBlocked"
                          type="text"
                          className="ck-input"
                          value={blockedText}
                          onChange={(e) => setBlockedText(e.target.value)}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="admin-panel">
                    <h2 className="admin-panel-title">Indian PIN zone tariff rules</h2>
                    <div className="admin-zone-list">
                      {ZONE_KEYS.map((key) => {
                        const rule = shippingDraft.zoneRules[key];
                        const patchRule = (patch: Partial<typeof rule>) =>
                          setShippingDraft({
                            ...shippingDraft,
                            zoneRules: { ...shippingDraft.zoneRules, [key]: { ...rule, ...patch } },
                          });
                        return (
                          <div className="admin-promo-item" key={key}>
                            <div className="admin-promo-foot">
                              <strong>{rule.label}</strong>
                              <label className="admin-check">
                                <input
                                  type="checkbox"
                                  checked={rule.codAvailable}
                                  onChange={(e) => patchRule({ codAvailable: e.target.checked })}
                                />
                                <span>COD enabled</span>
                              </label>
                            </div>
                            <div className="ck-fields admin-zone-fields mt-2">
                              <div>
                                <label className="ck-label">Base 500g (₹)</label>
                                <input
                                  type="number"
                                  className="ck-input"
                                  value={rule.baseRate500g}
                                  onChange={(e) =>
                                    patchRule({ baseRate500g: Number(e.target.value) || 0 })
                                  }
                                />
                              </div>
                              <div>
                                <label className="ck-label">Addl 500g (₹)</label>
                                <input
                                  type="number"
                                  className="ck-input"
                                  value={rule.additional500gRate}
                                  onChange={(e) =>
                                    patchRule({ additional500gRate: Number(e.target.value) || 0 })
                                  }
                                />
                              </div>
                              <div>
                                <label className="ck-label">Min / Max days</label>
                                <div className="ck-fields ck-fields-2">
                                  <input
                                    type="number"
                                    min={1}
                                    className="ck-input"
                                    value={rule.minDays}
                                    onChange={(e) =>
                                      patchRule({ minDays: Math.max(1, Number(e.target.value) || 1) })
                                    }
                                  />
                                  <input
                                    type="number"
                                    min={1}
                                    className="ck-input"
                                    value={rule.maxDays}
                                    onChange={(e) =>
                                      patchRule({ maxDays: Math.max(1, Number(e.target.value) || 1) })
                                    }
                                  />
                                </div>
                              </div>
                              <div>
                                <label className="ck-label">COD fee (₹)</label>
                                <input
                                  type="number"
                                  className="ck-input"
                                  value={rule.codFeeFlat}
                                  onChange={(e) =>
                                    patchRule({ codFeeFlat: Number(e.target.value) || 0 })
                                  }
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {shippingSubTab === "simulator" && (
                <div className="admin-panel">
                  <h2 className="admin-panel-title">Live shipping rate simulator</h2>
                  <form onSubmit={handleSimulateShipping} className="ck-fields">
                    <div className="ck-fields ck-fields-2">
                      <div>
                        <label className="ck-label" htmlFor="simProd">Product</label>
                        <select
                          id="simProd"
                          className="ck-input"
                          value={simProductId}
                          onChange={(e) => setSimProductId(e.target.value)}
                        >
                          {products.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({formatPrice(p.price)})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="ck-label" htmlFor="simQty">Quantity</label>
                        <input
                          id="simQty"
                          type="number"
                          min={1}
                          className="ck-input"
                          value={simQty}
                          onChange={(e) => setSimQty(Math.max(1, Number(e.target.value) || 1))}
                        />
                      </div>
                      <div>
                        <label className="ck-label" htmlFor="simPin">Destination PIN</label>
                        <input
                          id="simPin"
                          type="text"
                          maxLength={6}
                          className="ck-input"
                          value={simPin}
                          onChange={(e) => setSimPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                        />
                      </div>
                      <div>
                        <label className="ck-label" htmlFor="simPromo">Promo code</label>
                        <input
                          id="simPromo"
                          type="text"
                          className="ck-input"
                          value={simPromo}
                          onChange={(e) => setSimPromo(e.target.value.toUpperCase())}
                        />
                      </div>
                    </div>
                    <div className="ck-fields ck-fields-2 items-end">
                      <div>
                        <label className="ck-label" htmlFor="simPay">Payment</label>
                        <select
                          id="simPay"
                          className="ck-input"
                          value={simPay}
                          onChange={(e) => setSimPay(e.target.value as PaymentMethod)}
                        >
                          <option value="prepaid">Prepaid</option>
                          <option value="cod">Cash on Delivery</option>
                        </select>
                      </div>
                      <button type="submit" className="btn-pill btn-pill-dark">
                        Simulate quote
                      </button>
                    </div>
                  </form>

                  {simResult && (
                    <div className="admin-sim-result mt-4">
                      {!simResult.serviceable ? (
                        <p className="ck-error">{simResult.unavailableReason}</p>
                      ) : (
                        <>
                          <div className="admin-env-row">
                            <span>Route &amp; Zone</span>
                            <strong>
                              {simResult.pickupPincode} &rarr; {simResult.destinationPincode} (
                              {simResult.zoneLabel})
                            </strong>
                          </div>
                          <div className="admin-env-row">
                            <span>Chargeable Weight</span>
                            <strong>
                              {formatWeightGrams(simResult.weightBreakdown.chargeableWeightGrams)} (
                              {simResult.weightBreakdown.weightBasis})
                            </strong>
                          </div>
                          <div className="admin-env-row">
                            <span>Shipping / COD / Total</span>
                            <strong className="tabular-nums">
                              {simResult.qualifiesForFreeShipping
                                ? "FREE"
                                : formatPrice(simResult.shippingCharge)}{" "}
                              / {formatPrice(simResult.codFee)} / {formatPrice(simResult.finalTotal)}
                            </strong>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 8. ACCOUNT & ADMINS RBAC TAB */}
          {activeTab === "admins" && (
            <div className="admin-dash-stack">
              <div className="admin-dash-hero">
                <div>
                  <h1 className="admin-hero-title">Account &amp; Access</h1>
                  <p className="admin-hero-sub">
                    Manage your admin profile, session, and authorized team accounts.
                  </p>
                </div>
                <button
                  type="button"
                  className="acct-btn acct-btn-outline"
                  onClick={async () => {
                    await logout();
                    showToast("Signed out.");
                    navigate("/");
                  }}
                >
                  <LogOut size={15} aria-hidden="true" />
                  <span>Sign out</span>
                </button>
              </div>

              <form className="admin-panel" onSubmit={handleSaveAdminProfile}>
                <h2 className="admin-panel-title">Your Admin Profile</h2>
                <p className="admin-card-sub">
                  Signed in as <strong>{user.email}</strong> &middot; Changes save directly to your Firestore profile.
                </p>
                <div className="admin-grid-2">
                  <div className="ck-fields">
                    <div>
                      <label className="ck-label" htmlFor="admSelfName">Display name</label>
                      <input
                        id="admSelfName"
                        type="text"
                        className="ck-input"
                        value={adminProfileName}
                        onChange={(e) => setAdminProfileName(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="ck-label" htmlFor="admSelfPhone">Phone number</label>
                      <input
                        id="admSelfPhone"
                        type="tel"
                        className="ck-input"
                        placeholder="+91 98765 43210"
                        value={adminProfilePhone}
                        onChange={(e) => setAdminProfilePhone(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="ck-fields">
                    <div>
                      <label className="ck-label" htmlFor="admSelfPin">Default PIN code</label>
                      <input
                        id="admSelfPin"
                        type="text"
                        maxLength={6}
                        className="ck-input"
                        placeholder="560001"
                        value={adminProfilePin}
                        onChange={(e) => setAdminProfilePin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      />
                    </div>
                    <div>
                      <label className="ck-label" htmlFor="admSelfPref">Coffee preference</label>
                      <select
                        id="admSelfPref"
                        className="ck-input"
                        value={adminProfilePref}
                        onChange={(e) => setAdminProfilePref(e.target.value as "whole-bean" | "ground")}
                      >
                        <option value="whole-bean">Whole bean</option>
                        <option value="ground">Ground</option>
                      </select>
                    </div>
                  </div>
                </div>
                <div className="mt-4">
                  <button
                    type="submit"
                    className="acct-btn acct-btn-primary"
                    disabled={savingAdminProfile}
                  >
                    <CheckCircle2 size={15} aria-hidden="true" />
                    <span>{savingAdminProfile ? "Saving…" : "Save profile"}</span>
                  </button>
                </div>
              </form>

              <div className="admin-grid-2">
                <form className="admin-panel" onSubmit={handleAddAdmin}>
                  <h2 className="admin-panel-title">Grant admin access</h2>
                  <p className="admin-card-sub">
                    Primary owner is <strong>{ADMIN_BOOTSTRAP_EMAIL}</strong>. Additional verified
                    team accounts can be added by Firebase Auth UID.
                  </p>
                  <div className="ck-fields">
                    <div>
                      <label className="ck-label" htmlFor="admNewUid">Firebase Auth UID</label>
                      <input
                        id="admNewUid"
                        type="text"
                        className="ck-input"
                        placeholder="User UID from Firebase Authentication"
                        value={newAdminUid}
                        onChange={(e) => setNewAdminUid(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label className="ck-label" htmlFor="admNewEmail">Email address</label>
                      <input
                        id="admNewEmail"
                        type="email"
                        className="ck-input"
                        placeholder="team@daymark.in"
                        value={newAdminEmail}
                        onChange={(e) => setNewAdminEmail(e.target.value)}
                        required
                      />
                    </div>
                    <button type="submit" className="acct-btn acct-btn-primary w-fit">
                      Add admin member
                    </button>
                  </div>
                </form>

                <div className="admin-panel">
                  <h2 className="admin-panel-title">Authorized admin team</h2>
                  <div className="admin-orders-list">
                    <div className="admin-promo-item flex items-center justify-between gap-2">
                      <div>
                        <strong>{ADMIN_BOOTSTRAP_EMAIL}</strong>
                        <p className="admin-order-meta">Bootstrapped Owner (rules-enforced)</p>
                      </div>
                      <span className="admin-status-text is-sage">Owner</span>
                    </div>
                    {adminsList.map((adm) => (
                      <div className="admin-promo-item flex items-center justify-between gap-2" key={adm.uid}>
                        <div className="min-w-0">
                          <strong className="truncate block">{adm.email}</strong>
                          <p className="admin-order-meta truncate">UID: {adm.uid}</p>
                        </div>
                        <button
                          type="button"
                          className="remove-btn shrink-0"
                          onClick={async () => {
                            await removeAdminMember(adm.uid);
                            setAdminsList((prev) => prev.filter((a) => a.uid !== adm.uid));
                            showToast("Admin access revoked.");
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <AdminFactoryResetSection
                user={user}
                onResetComplete={(resetReport) => {
                  showToast(
                    `Factory Reset complete: ${resetReport.totalDeletedRecords} test records removed.`
                  );
                  void loadAdminWorkspace({ includeOrders: true });
                  void fetchAllPaymentsAdmin()
                    .then((res) => setPayments(res))
                    .catch(() => undefined);
                }}
              />
            </div>
          )}
        </main>
      </div>

      {/* Order Detail Modal */}
      {selectedOrder && (
        <AdminOrderDetailModal
          order={selectedOrder}
          products={products}
          onClose={() => setSelectedOrderId(null)}
          onUpdateOrder={handleOrderUpdate}
          onOpenRefund={(orderToRefund) => {
            setSelectedOrderId(null);
            setRefundTarget({ order: orderToRefund });
          }}
        />
      )}

      {/* Payment Detail Modal */}
      {selectedPayment && (
        <AdminPaymentDetailModal
          payment={selectedPayment}
          linkedOrder={
            (selectedPayment.orderId
              ? orders.find((o) => o.id === selectedPayment.orderId)
              : undefined) ||
            (selectedPayment.paymentId
              ? orders.find((o) => o.razorpayPaymentId === selectedPayment.paymentId)
              : undefined) ||
            (selectedPayment.razorpayOrderId
              ? orders.find((o) => o.razorpayOrderId === selectedPayment.razorpayOrderId)
              : undefined)
          }
          reconciling={reconcilingPaymentId === selectedPayment.id}
          onClose={() => setSelectedPaymentId(null)}
          onReconcile={handleReconcilePayment}
          onReconcileWithDiagnostics={handleReconcilePaymentWithDiagnostics}
          onRecoverPayment={(p) => {
            setSelectedPaymentId(null);
            setRecoveryTarget({ open: true, paymentId: p.paymentId, attemptId: p.id });
          }}
          onViewOrder={(orderId) => {
            setSelectedPaymentId(null);
            setSelectedOrderId(orderId);
          }}
        />
      )}

      {/* Recover Captured Razorpay Payment Modal */}
      {recoveryTarget?.open && user && (
        <AdminRecoverPaymentModal
          initialPaymentId={recoveryTarget.paymentId}
          existingAttemptId={recoveryTarget.attemptId}
          customers={customers}
          orders={orders}
          products={products}
          getIdToken={() => user.getIdToken(true)}
          onClose={() => setRecoveryTarget(null)}
          onViewOrder={(orderId) => {
            setRecoveryTarget(null);
            setSelectedOrderId(orderId);
          }}
          onRecovered={(recoveredOrder, savedPayment, alreadyExisted) => {
            setOrders((prev) =>
              prev.some((o) => o.id === recoveredOrder.id)
                ? prev.map((o) => (o.id === recoveredOrder.id ? recoveredOrder : o))
                : [recoveredOrder, ...prev]
            );
            setPayments((prev) =>
              prev.some((p) => p.id === savedPayment.id)
                ? prev.map((p) => (p.id === savedPayment.id ? savedPayment : p))
                : [savedPayment, ...prev]
            );
            setRecoveryTarget(null);
            setSelectedOrderId(recoveredOrder.id);
            showToast(
              alreadyExisted
                ? `Linked payment to existing order ${recoveredOrder.orderNumber}.`
                : `Recovered order ${recoveredOrder.orderNumber} and linked payment!`
            );
          }}
        />
      )}

      {/* Razorpay Refund Modal */}
      {refundTarget && user && (
        <AdminRefundModal
          order={refundTarget.order}
          payment={refundTarget.payment}
          getIdToken={() => user.getIdToken(true)}
          onClose={() => setRefundTarget(null)}
          onRefunded={(res) => {
            if (res.orderId) {
              setOrders((prev) =>
                prev.map((o) =>
                  o.id === res.orderId
                    ? {
                        ...o,
                        orderStatus: res.refundStatus === "processed" ? "refunded" : "refund_required",
                        paymentStatus: res.refundStatus === "processed" ? "Refunded" : "Refund Required",
                        stockDeducted: false,
                        refundId: res.refundId,
                        refundStatus: res.refundStatus,
                        refundAmount: res.refundAmount,
                        refundReason: res.refundReason,
                      }
                    : o
                )
              );
            }
            if (res.paymentAttemptId) {
              setPayments((prev) =>
                prev.map((p) =>
                  p.id === res.paymentAttemptId
                    ? {
                        ...p,
                        refundId: res.refundId,
                        refundStatus: res.refundStatus,
                        refundAmount: res.refundAmount,
                        refundReason: res.refundReason,
                      }
                    : p
                )
              );
            }
            setRefundTarget(null);
            showToast(
              `Refund ${res.refundId} submitted (${res.refundStatus}).`
            );
          }}
        />
      )}

      {/* Customer Detail Modal */}
      {selectedCustomer && (
        <AdminCustomerDetailModal
          customer={selectedCustomer}
          orders={getCustomerOrders(selectedCustomer)}
          onClose={() => setSelectedCustomer(null)}
          onSelectOrder={(order) => {
            setSelectedCustomer(null);
            setSelectedOrderId(order.id);
          }}
        />
      )}

      {/* Delete Product Confirmation Modal */}
      {confirmDeleteProduct && (
        <div
          className="admin-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="deleteProductTitle"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingProductId) {
              setConfirmDeleteProduct(null);
            }
          }}
        >
          <div className="admin-modal-card" style={{ maxWidth: 460 }}>
            <div className="admin-modal-head">
              <div>
                <p className="admin-modal-kicker">Confirm deletion</p>
                <h2 className="admin-modal-title" id="deleteProductTitle">
                  Delete {confirmDeleteProduct.name}?
                </h2>
              </div>
              <button
                type="button"
                className="admin-icon-btn"
                aria-label="Close confirmation dialog"
                disabled={Boolean(deletingProductId)}
                onClick={() => setConfirmDeleteProduct(null)}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            <div className="admin-modal-body">
              <div className="admin-delete-preview">
                <div
                  className="admin-prod-thumb-wrap shrink-0"
                  style={{ background: confirmDeleteProduct.bg }}
                >
                  <img
                    src={confirmDeleteProduct.image}
                    alt={confirmDeleteProduct.name}
                    className="admin-prod-thumb"
                  />
                </div>
                <div className="min-w-0">
                  <strong className="block truncate">{confirmDeleteProduct.name}</strong>
                  <p className="admin-order-meta mb-0">
                    {formatPrice(confirmDeleteProduct.price)} · {confirmDeleteProduct.category} · {confirmDeleteProduct.stock} bags
                  </p>
                </div>
              </div>
              <p className="mb-0 text-sm" style={{ color: "#5C5546" }}>
                This will permanently remove <strong>{confirmDeleteProduct.name}</strong> from Firestore and the storefront. This action cannot be undone.
              </p>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  className="btn-pill btn-pill-outline"
                  disabled={Boolean(deletingProductId)}
                  onClick={() => setConfirmDeleteProduct(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn-pill btn-pill-danger"
                  disabled={Boolean(deletingProductId)}
                  aria-busy={Boolean(deletingProductId)}
                  onClick={() => void handleDeleteProductConfirmed()}
                >
                  {deletingProductId ? (
                    <Loader2 size={15} className="admin-spin" aria-hidden="true" />
                  ) : (
                    <Trash2 size={15} aria-hidden="true" />
                  )}
                  <span>{deletingProductId ? "Deleting…" : "Delete product"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
