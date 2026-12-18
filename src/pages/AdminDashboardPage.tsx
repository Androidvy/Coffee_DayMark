import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Archive,
  ArrowRight,
  Bell,
  Calendar,
  CheckCircle2,
  Database,
  FileText,
  FolderTree,
  ImagePlus,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Package,
  Pencil,
  Plus,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Trash2,
  Truck,
  UserRound,
  Users,
  X,
} from "lucide-react";
import type {
  DeliveryStatus,
  DeliveryZoneKey,
  PaymentMethod,
  ShippingCalculationResult,
  ShippingSettings,
} from "../../shared/shippingTypes";
import { formatPrice, formatWeightGrams, INDIAN_STATES, type RoastType } from "../data/products";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import { ADMIN_BOOTSTRAP_EMAIL, toSlugId } from "../lib/firebase";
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
  seedStarterReviewsToFirestore,
  updateOrderStatusAdmin,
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

export type DashboardTab =
  | "overview"
  | "products"
  | "orders"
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
  const { user, authReady, isVerified, isAdmin, logout } = useAuth();

  const [activeTab, setActiveTab] = useState<DashboardTab>(defaultTab);
  const [inventorySubTab, setInventorySubTab] = useState<InventorySubTab>("products");
  const [shippingSubTab, setShippingSubTab] = useState<ShippingSubTab>("general");
  const [chartMetric, setChartMetric] = useState<"revenue" | "orders">("revenue");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  // Admin Workspace State
  const [loadingAdminData, setLoadingAdminData] = useState(false);
  const [seedingCatalog, setSeedingCatalog] = useState(false);
  const [seedingStatus, setSeedingStatus] = useState<string>("");

  // Orders & Customers & Reviews & Admins
  const [orders, setOrders] = useState<AdminOrderRecord[]>([]);
  const [orderFilter, setOrderFilter] = useState<"all" | DeliveryStatus>("all");
  const [trackingDrafts, setTrackingDrafts] = useState<Record<string, string>>({});
  const [customers, setCustomers] = useState<CustomerProfile[]>([]);
  const [adminReviews, setAdminReviews] = useState<ReviewRecord[]>([]);
  const [adminsList, setAdminsList] = useState<AdminMemberRecord[]>([]);
  const [newAdminUid, setNewAdminUid] = useState("");
  const [newAdminEmail, setNewAdminEmail] = useState("");

  // Products CRUD
  const [editingProduct, setEditingProduct] = useState<CatalogProduct | null>(null);
  const [savingProduct, setSavingProduct] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [multiUploadLabel, setMultiUploadLabel] = useState<string | null>(null);
  const [extraImageUrlInput, setExtraImageUrlInput] = useState("");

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

  const loadAdminWorkspace = useCallback(async () => {
    if (!user || !isVerified || !isAdmin) return;
    setLoadingAdminData(true);
    try {
      const [ordersRes, customersRes, reviewsRes, adminsRes, shippingRes] = await Promise.all([
        fetchAllOrdersAdmin().catch(() => []),
        fetchAllCustomersAdmin().catch(() => []),
        fetchAllReviewsAdmin().catch(() => []),
        fetchAdminsList().catch(() => []),
        fetchFrontendShippingSettings(),
      ]);
      setOrders(ordersRes);
      const nextTracking: Record<string, string> = {};
      ordersRes.forEach((o) => {
        nextTracking[o.id] = o.trackingNumber || "";
      });
      setTrackingDrafts(nextTracking);
      setCustomers(customersRes);
      setAdminReviews(reviewsRes);
      setAdminsList(adminsRes);
      setShippingDraft(shippingRes);
      setBlockedText(shippingRes.blockedPincodes.join(", "));
    } finally {
      setLoadingAdminData(false);
    }
  }, [user, isVerified, isAdmin]);

  useEffect(() => {
    if (authReady && !user) {
      const target = defaultTab === "shipping" ? "/admin/shipping" : "/admin";
      navigate(`/login?redirect=${encodeURIComponent(target)}`);
    }
  }, [authReady, user, defaultTab, navigate]);

  useEffect(() => {
    if (user && isVerified && isAdmin) {
      void loadAdminWorkspace();
    } else {
      setOrders([]);
      setCustomers([]);
      setAdminReviews([]);
      setAdminsList([]);
      setShippingDraft(null);
      setEditingProduct(null);
    }
  }, [user, isVerified, isAdmin, loadAdminWorkspace]);

  const todayLabel = useMemo(
    () =>
      new Date().toLocaleDateString("en-IN", {
        month: "short",
        day: "numeric",
      }),
    []
  );

  // KPI Metrics & Weekly Trend
  const stats = useMemo(() => {
    const revenue = orders.reduce((sum, o) => sum + (o.finalTotal || 0), 0);
    const avgOrder = orders.length > 0 ? Math.round(revenue / orders.length) : 0;
    const lowStockProducts = products.filter((p) => !p.isAvailable || p.stock <= 8);
    const pendingOrders = orders.filter((o) => o.deliveryStatus !== "Delivered").length;
    return {
      productCount: products.length,
      lowStock: lowStockProducts.length,
      lowStockProducts,
      orderCount: orders.length,
      pendingOrders,
      revenue,
      avgOrder,
      customerCount: customers.length,
    };
  }, [orders, products, customers]);

  const weeklyBars = useMemo(() => {
    const labels = ["M", "T", "W", "T", "F", "S", "S"];
    const buckets = labels.map((label, idx) => ({ label, dayIndex: idx, revenue: 0, orders: 0 }));

    orders.forEach((order) => {
      const dt = new Date(order.createdAt);
      if (Number.isNaN(dt.getTime())) return;
      const monIdx = (dt.getDay() + 6) % 7; // Convert Sun=0..Sat=6 -> Mon=0..Sun=6
      buckets[monIdx].revenue += order.finalTotal || 0;
      buckets[monIdx].orders += 1;
    });

    const maxVal = Math.max(
      1,
      ...buckets.map((b) => (chartMetric === "revenue" ? b.revenue : b.orders))
    );
    let peakIdx = 0;
    buckets.forEach((b, i) => {
      const v = chartMetric === "revenue" ? b.revenue : b.orders;
      const best = chartMetric === "revenue" ? buckets[peakIdx].revenue : buckets[peakIdx].orders;
      if (v > best) peakIdx = i;
    });

    return { buckets, maxVal, peakIdx };
  }, [orders, chartMetric]);

  const filteredOrders = useMemo(() => {
    if (orderFilter === "all") return orders;
    return orders.filter((o) => o.deliveryStatus === orderFilter);
  }, [orders, orderFilter]);

  const customerOrderStats = useMemo(() => {
    const map = new Map<string, { count: number; total: number }>();
    orders.forEach((o) => {
      if (!o.userId) return;
      const cur = map.get(o.userId) || { count: 0, total: 0 };
      cur.count += 1;
      cur.total += o.finalTotal || 0;
      map.set(o.userId, cur);
    });
    return map;
  }, [orders]);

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
    setUploadProgress(5);
    try {
      const oldStoragePath = editingProduct.storagePath;
      const { url, storagePath } = await uploadImageToStorage(file, "products", (pct) =>
        setUploadProgress(pct)
      );
      if (oldStoragePath && oldStoragePath !== storagePath) {
        await deleteImageFromStorage(oldStoragePath).catch(() => undefined);
      }
      setEditingProduct({
        ...editingProduct,
        image: url,
        storagePath,
      });
      showToast("Product image uploaded to Firebase Storage.");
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
    const uploadedUrls: string[] = [];
    const uploadedPaths: string[] = [];

    try {
      for (let i = 0; i < batchFiles.length; i++) {
        setMultiUploadLabel(`Uploading ${i + 1}/${batchFiles.length}…`);
        const res = await uploadImageToStorage(batchFiles[i], "products");
        uploadedUrls.push(res.url);
        uploadedPaths.push(res.storagePath);
      }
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
      showToast(`Uploaded ${uploadedUrls.length} gallery image${uploadedUrls.length === 1 ? "" : "s"} to Storage.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to upload additional images.");
    } finally {
      setMultiUploadLabel(null);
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

  const handleSaveProduct = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingProduct || !editingProduct.name.trim()) {
      showToast("Enter a coffee product name.");
      return;
    }
    setSavingProduct(true);
    try {
      await saveProductAdmin(editingProduct);
      await refreshStorefront();
      setEditingProduct(null);
      showToast(`Saved "${editingProduct.name}" to Firestore.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not save product.");
    } finally {
      setSavingProduct(false);
    }
  };

  const handleToggleProductAvailability = async (prod: CatalogProduct) => {
    if (prod.stock <= 0 && !prod.isAvailable) {
      showToast("Increase stock above 0 before marking available.");
      setEditingProduct(prod);
      return;
    }
    try {
      await saveProductAdmin({
        ...prod,
        isAvailable: !prod.isAvailable,
      });
      showToast(
        `${prod.name} marked ${!prod.isAvailable ? "available" : "unavailable"} on Shop.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not update availability.");
    }
  };

  const handleDeleteProduct = async (prod: CatalogProduct) => {
    try {
      await deleteProductAdmin(prod.id, prod.storagePath, prod.additionalStoragePaths);
      await refreshStorefront();
      showToast(`Deleted "${prod.name}".`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not delete product.");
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

  const handleOrderUpdate = async (order: AdminOrderRecord, nextStatus: DeliveryStatus) => {
    const tracking = trackingDrafts[order.id] ?? order.trackingNumber ?? "";
    try {
      await updateOrderStatusAdmin(order.id, nextStatus, tracking);
      setOrders((prev) =>
        prev.map((o) =>
          o.id === order.id ? { ...o, deliveryStatus: nextStatus, trackingNumber: tracking } : o
        )
      );
      showToast(`Order ${order.orderNumber} updated to ${nextStatus}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not update order status.");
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
    return (
      <main className="route-fallback">
        <div className="dm-container">
          <div className="route-fallback-bar" />
        </div>
      </main>
    );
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
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="admin-sidebar-foot">
          <div className="admin-roastery-box">
            <span className="admin-roastery-label">Roastery Status</span>
            <p className="admin-roastery-value">
              <span className="admin-status-dot" aria-hidden="true" />
              <span>
                {hasFirestoreCatalog ? "Firestore Live" : "Default Catalog"} · Mon–Thu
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

          {/* 1. DASHBOARD OVERVIEW TAB matching image_876d4f18.png */}
          {activeTab === "overview" && (
            <div className="admin-dash-stack">
              <div className="admin-dash-hero">
                <div>
                  <p className="admin-eyebrow">01 / Daily Overview</p>
                  <h1 className="admin-hero-title">Morning pulse.</h1>
                </div>
                <div className="admin-date-pill">
                  <Calendar size={15} aria-hidden="true" />
                  <span>Today, {todayLabel}</span>
                </div>
              </div>

              {/* 4 KPI Cards */}
              <div className="admin-kpi-grid">
                <div className="admin-panel admin-kpi-card">
                  <span className="admin-kpi-label">Total Revenue</span>
                  <div className="admin-kpi-bottom">
                    <span className="admin-kpi-value tabular-nums">{formatPrice(stats.revenue)}</span>
                    <span className="admin-pill-badge is-sage">Firestore</span>
                  </div>
                </div>

                <div className="admin-panel admin-kpi-card">
                  <span className="admin-kpi-label">Orders</span>
                  <div className="admin-kpi-bottom">
                    <span className="admin-kpi-value tabular-nums">{stats.orderCount}</span>
                    <span className="admin-pill-badge is-sage">
                      {stats.pendingOrders} active
                    </span>
                  </div>
                </div>

                <div className="admin-panel admin-kpi-card">
                  <span className="admin-kpi-label">Avg. Order</span>
                  <div className="admin-kpi-bottom">
                    <span className="admin-kpi-value tabular-nums">{formatPrice(stats.avgOrder)}</span>
                    <span className="admin-pill-badge is-sage">Prepaid &amp; COD</span>
                  </div>
                </div>

                <div className="admin-panel admin-kpi-card">
                  <span className="admin-kpi-label">Low Stock</span>
                  <div className="admin-kpi-bottom">
                    <span className="admin-kpi-value tabular-nums">
                      {stats.lowStock} {stats.lowStock === 1 ? "blend" : "blends"}
                    </span>
                    <span className={`admin-pill-badge ${stats.lowStock > 0 ? "is-alert" : "is-sage"}`}>
                      {stats.lowStock > 0 ? "Alert" : "Healthy"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Weekly Trend + Recent Orders Split */}
              <div className="admin-dash-split">
                <section className="admin-panel" aria-label="Weekly Revenue and Orders Trend">
                  <div className="admin-panel-head">
                    <div>
                      <p className="admin-eyebrow">02 / Weekly Trend</p>
                      <h2 className="admin-panel-title">Revenue &amp; Orders</h2>
                    </div>

                    <div className="admin-seg-switch" role="group" aria-label="Metric toggle">
                      <button
                        type="button"
                        className={chartMetric === "revenue" ? "is-active" : ""}
                        onClick={() => setChartMetric("revenue")}
                      >
                        Revenue
                      </button>
                      <button
                        type="button"
                        className={chartMetric === "orders" ? "is-active" : ""}
                        onClick={() => setChartMetric("orders")}
                      >
                        Orders
                      </button>
                    </div>
                  </div>

                  <div className="admin-chart-bars">
                    {weeklyBars.buckets.map((bar, idx) => {
                      const val = chartMetric === "revenue" ? bar.revenue : bar.orders;
                      const heightPct = val > 0 ? Math.max(16, Math.round((val / weeklyBars.maxVal) * 100)) : 12;
                      const isPeak = val > 0 && idx === weeklyBars.peakIdx;
                      return (
                        <div className="admin-chart-col" key={`${bar.label}-${idx}`}>
                          <span className="admin-chart-val tabular-nums">
                            {val > 0 ? (chartMetric === "revenue" ? formatPrice(val) : val) : "—"}
                          </span>
                          <div className="admin-chart-track">
                            <div
                              className={`admin-chart-fill${isPeak ? " is-peak" : ""}${val === 0 ? " is-empty" : ""}`}
                              style={{ height: `${heightPct}%` }}
                            />
                          </div>
                          <span className="admin-chart-day">{bar.label}</span>
                        </div>
                      );
                    })}
                  </div>
                </section>

                <section className="admin-panel admin-fulfillment-panel" aria-label="Recent Orders">
                  <div className="admin-panel-head">
                    <div>
                      <p className="admin-eyebrow">03 / Fulfillment</p>
                      <h2 className="admin-panel-title">Recent Orders</h2>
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
                    {orders.length === 0 ? (
                      <p className="admin-card-sub mb-0">
                        No Firestore orders yet. Orders placed via checkout appear here automatically.
                      </p>
                    ) : (
                      orders.slice(0, 4).map((o) => (
                        <div className="admin-recent-row" key={o.id}>
                          <div>
                            <strong className="admin-recent-num">{o.orderNumber}</strong>
                            <span className="admin-recent-customer">
                              {o.address.firstName} {o.address.lastName}
                            </span>
                          </div>
                          <span className={`admin-pill-badge ${getOrderBadgeClass(o.deliveryStatus)}`}>
                            {o.deliveryStatus}
                          </span>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="admin-panel-foot">
                    <span>Roasted Monday–Thursday · PIN dispatch</span>
                    <Truck size={15} aria-hidden="true" />
                  </div>
                </section>
              </div>

              {/* Bottom Roastery Stock Snapshot */}
              <section className="admin-panel" aria-label="Roastery Inventory Snapshot">
                <div className="admin-panel-head">
                  <div>
                    <p className="admin-eyebrow">04 / Roastery Stock</p>
                    <h2 className="admin-panel-title">Inventory Snapshot</h2>
                  </div>
                  <span className="admin-order-meta">12 oz bags</span>
                </div>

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
                          setEditingProduct(prod);
                          setInventorySubTab("products");
                          selectTab("products");
                        }}
                      >
                        <div className="admin-stock-top">
                          <strong>{prod.name}</strong>
                          <span className={low ? "admin-stock-count is-low" : "admin-stock-count"}>
                            {low && <span className="admin-pill-badge is-alert mr-1.5">Low</span>}
                            {prod.stock} bags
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
              </section>
            </div>
          )}

          {/* 2. INVENTORY (PRODUCTS + CATEGORIES + STORAGE IMAGES) TAB */}
          {activeTab === "products" && (
            <div className="admin-dash-stack">
              <div className="admin-dash-hero">
                <div>
                  <p className="admin-eyebrow">02 / Catalog &amp; Storage</p>
                  <h1 className="admin-hero-title">Inventory.</h1>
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
                        onClick={() =>
                          setEditingProduct(
                            createEmptyProduct(
                              products.length + 1,
                              categories[0]?.name || "House Blend",
                              origins[0]?.name || "House Blend"
                            )
                          )
                        }
                      >
                        <Plus size={16} aria-hidden="true" />
                        <span>Add coffee</span>
                      </button>
                    )}
                  </div>
                </div>

                {inventorySubTab === "products" ? (
                  <>
                    {editingProduct && (
                      <form className="admin-panel" onSubmit={handleSaveProduct}>
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                          <div>
                            <h2 className="admin-panel-title mb-0">
                              {editingProduct.id ? `Edit ${editingProduct.name}` : "New coffee product"}
                            </h2>
                            {editingProduct.createdAt && (
                              <p className="admin-order-meta mt-1 mb-0">
                                Created: {new Date(editingProduct.createdAt).toLocaleDateString("en-IN", {
                                  day: "numeric",
                                  month: "short",
                                  year: "numeric",
                                })}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            className="remove-btn"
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
                                    setEditingProduct({
                                      ...editingProduct,
                                      stock: nextStock,
                                      isAvailable: nextStock > 0 ? editingProduct.isAvailable : false,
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
                                    checked={editingProduct.isAvailable}
                                    onChange={(e) =>
                                      setEditingProduct({ ...editingProduct, isAvailable: e.target.checked })
                                    }
                                  />
                                  <span>Available for purchase</span>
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
                                      <img src={imgUrl} alt={`Additional view ${idx + 1}`} />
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

                        <div className="mt-4 flex justify-end gap-3">
                          <button type="submit" className="btn-pill btn-pill-dark" disabled={savingProduct}>
                            {savingProduct ? "Saving…" : "Save product to Firestore"}
                          </button>
                        </div>
                      </form>
                    )}

                    <div className="admin-orders-list">
                      {products.map((prod) => {
                        const low = !prod.isAvailable || prod.stock <= 8;
                        const extraCount = prod.additionalImages?.length || 0;
                        return (
                          <div className="admin-order-row" key={prod.id}>
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="admin-prod-thumb-wrap" style={{ background: prod.bg }}>
                                <img src={prod.image} alt={prod.name} className="admin-prod-thumb" />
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
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <button
                                type="button"
                                className="btn-pill btn-pill-outline"
                                onClick={() => void handleToggleProductAvailability(prod)}
                              >
                                {prod.isAvailable ? "Mark unavailable" : "Mark available"}
                              </button>
                              <button
                                type="button"
                                className="btn-pill btn-pill-outline"
                                onClick={() => setEditingProduct(prod)}
                              >
                                <Pencil size={14} aria-hidden="true" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                className="remove-btn"
                                onClick={() => void handleDeleteProduct(prod)}
                              >
                                <Trash2 size={14} className="inline mr-1" aria-hidden="true" />
                                Delete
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
                  <p className="admin-eyebrow">03 / Fulfillment</p>
                  <h1 className="admin-hero-title">Orders.</h1>
                </div>
                <select
                  aria-label="Filter orders by status"
                  className="sort-select"
                  value={orderFilter}
                  onChange={(e) => setOrderFilter(e.target.value as "all" | DeliveryStatus)}
                >
                  <option value="all">All statuses ({orders.length})</option>
                  {DELIVERY_STATUSES.map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </div>

              <div className="admin-panel">
                {filteredOrders.length === 0 ? (
                  <p className="admin-card-sub mb-0">No matching orders found in Firestore.</p>
                ) : (
                  <div className="admin-orders-list">
                    {filteredOrders.map((order) => (
                      <div className="admin-order-row" key={order.id}>
                        <div>
                          <div className="admin-order-top">
                            <strong>{order.orderNumber}</strong>
                            <span className={`admin-pill-badge ${getOrderBadgeClass(order.deliveryStatus)}`}>
                              {order.deliveryStatus}
                            </span>
                            <span className="admin-pill-badge is-neutral">
                              PIN {order.address.postal} · {order.zoneLabel}
                            </span>
                          </div>
                          <p className="admin-order-meta">
                            {order.address.firstName} {order.address.lastName} ({order.email}) ·{" "}
                            {order.address.city}, {order.address.state}
                          </p>
                          <p className="admin-order-meta">
                            Items: {order.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}
                          </p>
                          <p className="admin-order-meta tabular-nums">
                            Subtotal {formatPrice(order.productSubtotal)}
                            {order.discountAmount > 0 ? ` · Discount −${formatPrice(order.discountAmount)}` : ""}
                            {" · "}Shipping{" "}
                            {order.rateSource === "free_shipping" ? "FREE" : formatPrice(order.shippingCharge)}
                            {order.codFee > 0 ? ` · COD ${formatPrice(order.codFee)}` : ""}
                            {" · "}
                            <strong>Total {formatPrice(order.finalTotal)}</strong>
                          </p>
                        </div>

                        <div className="admin-order-actions ck-fields">
                          <div>
                            <label className="ck-label" htmlFor={`trk-${order.id}`}>
                              AWB / Tracking ID
                            </label>
                            <input
                              id={`trk-${order.id}`}
                              type="text"
                              className="ck-input"
                              placeholder="AWB number"
                              value={trackingDrafts[order.id] ?? ""}
                              onChange={(e) =>
                                setTrackingDrafts((prev) => ({ ...prev, [order.id]: e.target.value }))
                              }
                            />
                          </div>
                          <div>
                            <label className="ck-label" htmlFor={`status-${order.id}`}>
                              Delivery status
                            </label>
                            <select
                              id={`status-${order.id}`}
                              className="ck-input"
                              value={order.deliveryStatus}
                              onChange={(e) =>
                                void handleOrderUpdate(order, e.target.value as DeliveryStatus)
                              }
                            >
                              {DELIVERY_STATUSES.map((st) => (
                                <option key={st} value={st}>{st}</option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 4. CUSTOMERS TAB */}
          {activeTab === "customers" && (
            <div className="admin-dash-stack">
              <div className="admin-dash-hero">
                <div>
                  <p className="admin-eyebrow">04 / Directory</p>
                  <h1 className="admin-hero-title">Customers.</h1>
                </div>
              </div>

              <div className="admin-panel">
                {customers.length === 0 ? (
                  <p className="admin-card-sub mb-0">No customer profiles created yet.</p>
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
                        </tr>
                      </thead>
                      <tbody>
                        {customers.map((c) => {
                          const cStat = customerOrderStats.get(c.uid) || { count: 0, total: 0 };
                          return (
                            <tr key={c.uid}>
                              <td><strong>{c.displayName || "—"}</strong></td>
                              <td>{c.email}</td>
                              <td>{c.coffeePreference === "ground" ? "Ground" : "Whole bean"}</td>
                              <td className="tabular-nums">{c.defaultPincode || "—"}</td>
                              <td className="tabular-nums">{cStat.count}</td>
                              <td className="tabular-nums">{formatPrice(cStat.total)}</td>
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
                  <p className="admin-eyebrow">05 / Storefront Copy</p>
                  <h1 className="admin-hero-title">Website Content.</h1>
                </div>
                <button
                  type="button"
                  className="btn-pill btn-pill-dark"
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
              </form>
            </div>
          )}

          {/* 6. REVIEWS TAB */}
          {activeTab === "reviews" && (
            <div className="admin-dash-stack">
              <div className="admin-dash-hero">
                <div>
                  <p className="admin-eyebrow">06 / Customer Feedback</p>
                  <h1 className="admin-hero-title">Reviews.</h1>
                </div>
                {adminReviews.length === 0 && (
                  <button
                    type="button"
                    className="btn-pill btn-pill-dark"
                    onClick={async () => {
                      await seedStarterReviewsToFirestore();
                      await Promise.all([refreshStorefront(), loadAdminWorkspace()]);
                      showToast("Starter customer reviews seeded to Firestore.");
                    }}
                  >
                    Seed starter reviews
                  </button>
                )}
              </div>

              <div className="admin-panel">
                {adminReviews.length === 0 ? (
                  <p className="admin-card-sub mb-0">No Firestore customer reviews stored yet.</p>
                ) : (
                  <div className="admin-orders-list">
                    {adminReviews.map((rev) => (
                      <div className="admin-order-row" key={rev.id}>
                        <div>
                          <div className="admin-order-top">
                            <strong>{rev.title}</strong>
                            <span className="admin-pill-badge is-sage">{rev.rating}/5 Stars</span>
                            <span className="admin-pill-badge is-neutral">{rev.productName}</span>
                          </div>
                          <p className="admin-order-meta">&ldquo;{rev.quote}&rdquo;</p>
                          <p className="admin-order-meta">
                            {rev.author} ({rev.city}) · {rev.brewMethod}
                          </p>
                        </div>
                        <button
                          type="button"
                          className="remove-btn shrink-0"
                          onClick={async () => {
                            await deleteReviewAdmin(rev.id);
                            setAdminReviews((prev) => prev.filter((r) => r.id !== rev.id));
                            await refreshStorefront();
                            showToast("Review removed.");
                          }}
                        >
                          <Trash2 size={14} className="inline mr-1" aria-hidden="true" />
                          Delete
                        </button>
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
                  <p className="admin-eyebrow">07 / Courier &amp; Zones</p>
                  <h1 className="admin-hero-title">Shipping Rules.</h1>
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
                  <p className="admin-eyebrow">08 / Security &amp; Session</p>
                  <h1 className="admin-hero-title">Account.</h1>
                </div>
                <button
                  type="button"
                  className="btn-pill btn-pill-outline"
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
                    <button type="submit" className="btn-pill btn-pill-dark">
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
                      <span className="admin-pill-badge is-sage">Owner</span>
                    </div>
                    {adminsList.map((adm) => (
                      <div className="admin-promo-item flex items-center justify-between gap-2" key={adm.uid}>
                        <div>
                          <strong>{adm.email}</strong>
                          <p className="admin-order-meta">UID: {adm.uid}</p>
                        </div>
                        <button
                          type="button"
                          className="remove-btn"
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
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
