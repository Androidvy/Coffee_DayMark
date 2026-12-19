import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  LogOut,
  MapPin,
  Package,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserRound,
} from "lucide-react";
import type { DeliveryStatus } from "../../shared/shippingTypes";
import { formatPrice, INDIAN_STATES } from "../data/products";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import {
  deleteUserAddress,
  fetchCustomerOrders,
  fetchUserAddresses,
  saveUserAddress,
  type AdminOrderRecord,
  type CustomerAddress,
} from "../services/firebaseStore";
import { ArrowRightIcon } from "../components/Icons";
import {
  buildInvalidSessionLoginUrl,
  classifyInvalidAuthError,
} from "../utils/authSession";

type AccountTab = "orders" | "addresses" | "profile";

const ORDER_STEPS: DeliveryStatus[] = [
  "Order Placed",
  "Roasted & Packed",
  "Dispatched",
  "Out for Delivery",
  "Delivered",
];

export function AccountPage() {
  const { search, navigate, showToast, setSavedPincode } = useCart();
  const {
    user,
    authReady,
    isVerified,
    isAdmin,
    profile,
    loginWithGoogle,
    resendVerificationEmail,
    refreshAuthUser,
    forceInvalidateSession,
    logout,
    updateProfileData,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<AccountTab>("orders");
  const [orders, setOrders] = useState<AdminOrderRecord[]>([]);
  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [loadingData, setLoadingData] = useState(false);

  const [profForm, setProfForm] = useState({
    displayName: "",
    phone: "",
    defaultPincode: "",
    coffeePreference: "whole-bean" as "whole-bean" | "ground",
  });
  const [savingProf, setSavingProf] = useState(false);

  const [addrFormOpen, setAddrFormOpen] = useState(false);
  const [savingAddr, setSavingAddr] = useState(false);
  const [addrForm, setAddrForm] = useState<Omit<CustomerAddress, "userId">>({
    id: "",
    label: "Home",
    firstName: "",
    lastName: "",
    phone: "",
    address: "",
    apartment: "",
    city: "",
    state: "Karnataka",
    postal: "",
    isDefault: true,
  });

  useRevealObserver(`account-${Boolean(user)}-${isVerified}-${activeTab}`);

  useEffect(() => {
    if (profile || user) {
      setProfForm({
        displayName: profile?.displayName || user?.displayName || "",
        phone: profile?.phone || "",
        defaultPincode: profile?.defaultPincode || "",
        coffeePreference: profile?.coffeePreference === "ground" ? "ground" : "whole-bean",
      });
    }
  }, [profile, user]);

  const loadAccountData = useCallback(async () => {
    if (!user || !isVerified) return;
    setLoadingData(true);
    try {
      const [custOrders, custAddrs] = await Promise.all([
        fetchCustomerOrders(user.uid),
        fetchUserAddresses(user.uid),
      ]);
      setOrders(custOrders);
      setAddresses(custAddrs);
    } catch (err) {
      const invalidAuth = classifyInvalidAuthError(err);
      if (invalidAuth) {
        await forceInvalidateSession();
        showToast(invalidAuth.message);
        navigate(buildInvalidSessionLoginUrl("/account", invalidAuth.code), { replace: true });
        return;
      }
      showToast(err instanceof Error ? err.message : "Could not load account data.");
    } finally {
      setLoadingData(false);
    }
  }, [user, isVerified, showToast, forceInvalidateSession, navigate]);

  useEffect(() => {
    void loadAccountData();
  }, [loadAccountData]);

  useEffect(() => {
    const params = new URLSearchParams(search);
    if (params.get("verified") !== "1" || !authReady || !user) return;
    void refreshAuthUser()
      .then((verified) => {
        if (verified) {
          showToast("Email verified! Welcome to DAYMARK.");
        }
      })
      .catch(() => undefined)
      .finally(() => {
        navigate("/account", { replace: true });
      });
  }, [search, authReady, user, refreshAuthUser, showToast, navigate]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProf(true);
    try {
      await updateProfileData(profForm);
      if (/^[1-9][0-9]{5}$/.test(profForm.defaultPincode.trim())) {
        setSavedPincode(profForm.defaultPincode.trim());
      }
      showToast("Profile updated.");
    } catch (err) {
      const invalidAuth = classifyInvalidAuthError(err);
      if (invalidAuth) {
        await forceInvalidateSession();
        showToast(invalidAuth.message);
        navigate(buildInvalidSessionLoginUrl("/account", invalidAuth.code), { replace: true });
        return;
      }
      showToast(err instanceof Error ? err.message : "Could not update profile.");
    } finally {
      setSavingProf(false);
    }
  };

  const handleSaveAddress = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSavingAddr(true);
    try {
      const saved = await saveUserAddress(user.uid, addrForm);
      setAddresses((prev) => {
        const exists = prev.some((a) => a.id === saved.id);
        return exists ? prev.map((a) => (a.id === saved.id ? saved : a)) : [saved, ...prev];
      });
      setAddrFormOpen(false);
      setAddrForm({
        id: "",
        label: "Home",
        firstName: "",
        lastName: "",
        phone: "",
        address: "",
        apartment: "",
        city: "",
        state: "Karnataka",
        postal: "",
        isDefault: false,
      });
      showToast("Address saved to your account.");
    } catch (err) {
      const invalidAuth = classifyInvalidAuthError(err);
      if (invalidAuth) {
        await forceInvalidateSession();
        showToast(invalidAuth.message);
        navigate(buildInvalidSessionLoginUrl("/account", invalidAuth.code), { replace: true });
        return;
      }
      showToast(err instanceof Error ? err.message : "Could not save address.");
    } finally {
      setSavingAddr(false);
    }
  };

  const handleDeleteAddress = async (addressId: string) => {
    if (!user) return;
    try {
      await deleteUserAddress(user.uid, addressId);
      setAddresses((prev) => prev.filter((a) => a.id !== addressId));
      showToast("Address removed.");
    } catch (err) {
      const invalidAuth = classifyInvalidAuthError(err);
      if (invalidAuth) {
        await forceInvalidateSession();
        showToast(invalidAuth.message);
        navigate(buildInvalidSessionLoginUrl("/account", invalidAuth.code), { replace: true });
        return;
      }
      showToast(err instanceof Error ? err.message : "Could not delete address.");
    }
  };

  if (!authReady) {
    return (
      <main className="route-fallback">
        <div className="dm-container">
          <div className="route-fallback-bar" />
        </div>
      </main>
    );
  }

  if (!user) {
    return (
      <main id="accountPage">
        <section className="ck-hero">
          <div className="dm-container">
            <h1 className="ck-title fade-up">Customer account.</h1>
            <p className="approach-text mt-2">
              Sign in to view your order history, manage saved delivery addresses, and sync your bag.
            </p>
          </div>
        </section>
        <section className="ck-wrap">
          <div className="dm-container">
            <div className="auth-card reveal">
              <h2 className="admin-card-title">You are not signed in</h2>
              <p className="admin-card-sub">
                Sign in with Google or your DAYMARK email and password to access your account.
              </p>
              <div className="ck-fields">
                <button
                  type="button"
                  className="btn-pill btn-pill-dark w-full justify-center"
                  onClick={() => navigate("/login")}
                >
                  Sign in
                  <ArrowRightIcon />
                </button>
                <button
                  type="button"
                  className="btn-pill btn-pill-outline w-full justify-center"
                  onClick={() => navigate("/signup")}
                >
                  Create an account
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main id="accountPage">
      <section className="ck-hero">
        <div className="dm-container">
          <nav className="breadcrumb-dm fade-up" aria-label="Breadcrumb">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                navigate("/");
              }}
            >
              Home
            </a>
            <span aria-hidden="true">/</span>
            <span aria-current="page">My account</span>
          </nav>

          <div className="admin-hero-row">
            <div>
              <h1 className="ck-title fade-up delay-1">
                {profile?.displayName || user.displayName || "My DAYMARK Account"}
              </h1>
              <p className="approach-text mt-2">{user.email}</p>
            </div>

            <div className="flex flex-wrap gap-3">
              {isAdmin && (
                <button
                  type="button"
                  className="btn-pill btn-pill-dark"
                  onClick={() => navigate("/admin")}
                >
                  <ShieldCheck size={16} aria-hidden="true" />
                  <span>Open Admin Dashboard</span>
                </button>
              )}
              <button
                type="button"
                className="btn-pill btn-pill-outline"
                onClick={async () => {
                  await logout();
                  showToast("Signed out.");
                  navigate("/");
                }}
              >
                <LogOut size={16} aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className="ck-wrap">
        <div className="dm-container">
          {!isVerified ? (
            <div className="admin-card" style={{ maxWidth: "42rem" }}>
              <h2 className="admin-card-title">Verify your email to unlock Firestore orders &amp; addresses</h2>
              <p className="admin-card-sub">
                We sent a verification link to <strong>{user.email}</strong>. Click the link in your inbox,
                then refresh your status below (or continue with Google for instant verification).
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  className="btn-pill btn-pill-dark"
                  onClick={async () => {
                    try {
                      const verified = await refreshAuthUser();
                      if (verified) {
                        showToast("Email verified!");
                      } else {
                        showToast("Email is still unverified. Check your inbox and spam folder.");
                      }
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : "Could not refresh verification status.");
                    }
                  }}
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  <span>I&apos;ve verified — Refresh</span>
                </button>
                <button
                  type="button"
                  className="btn-pill btn-pill-outline"
                  onClick={async () => {
                    try {
                      await resendVerificationEmail();
                      showToast("Verification email resent.");
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : "Could not resend email.");
                    }
                  }}
                >
                  Resend email
                </button>
                <button
                  type="button"
                  className="btn-pill btn-pill-outline"
                  onClick={async () => {
                    try {
                      await loginWithGoogle();
                      showToast("Verified via Google.");
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : "Google sign-in failed.");
                    }
                  }}
                >
                  Continue with Google
                </button>
              </div>
            </div>
          ) : (
            <div className="admin-workspace">
              <div className="admin-toolbar">
                <div className="admin-tabs" role="tablist" aria-label="Account sections">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "orders"}
                    className={`filter-chip${activeTab === "orders" ? " is-active" : ""}`}
                    onClick={() => setActiveTab("orders")}
                  >
                    <Package size={15} aria-hidden="true" />
                    Orders ({orders.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "addresses"}
                    className={`filter-chip${activeTab === "addresses" ? " is-active" : ""}`}
                    onClick={() => setActiveTab("addresses")}
                  >
                    <MapPin size={15} aria-hidden="true" />
                    Addresses ({addresses.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "profile"}
                    className={`filter-chip${activeTab === "profile" ? " is-active" : ""}`}
                    onClick={() => setActiveTab("profile")}
                  >
                    <UserRound size={15} aria-hidden="true" />
                    Profile
                  </button>
                </div>

                <button
                  type="button"
                  className="btn-pill btn-pill-outline"
                  onClick={() => void loadAccountData()}
                  disabled={loadingData}
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  <span>{loadingData ? "Refreshing…" : "Refresh"}</span>
                </button>
              </div>

              {activeTab === "orders" && (
                <div className="admin-orders-list">
                  {orders.length === 0 ? (
                    <div className="admin-card">
                      <h2 className="admin-card-title">No orders placed yet</h2>
                      <p className="admin-card-sub">
                        Once you place an order, you can track roasting, dispatch, and courier delivery stages here.
                      </p>
                      <button
                        type="button"
                        className="btn-pill btn-pill-dark"
                        onClick={() => navigate("/shop")}
                      >
                        Shop coffee
                        <ArrowRightIcon />
                      </button>
                    </div>
                  ) : (
                    orders.map((order) => {
                      const activeStepIdx = Math.max(0, ORDER_STEPS.indexOf(order.deliveryStatus));
                      return (
                        <article key={order.id} className="admin-card">
                          <div className="admin-order-top justify-between">
                            <div className="flex flex-wrap items-center gap-2">
                              <strong>{order.orderNumber}</strong>
                              <span className="admin-badge is-ok">{order.deliveryStatus}</span>
                              {order.trackingNumber && (
                                <span className="admin-badge">AWB: {order.trackingNumber}</span>
                              )}
                            </div>
                            <strong className="tabular-nums">{formatPrice(order.finalTotal)}</strong>
                          </div>

                          <p className="admin-order-meta">
                            Placed {new Date(order.createdAt).toLocaleDateString("en-IN", { dateStyle: "medium" })} ·{" "}
                            {order.courierName} · Est. {order.estimatedDeliveryLabel}
                          </p>
                          <p className="admin-order-meta">
                            Items: {order.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}
                          </p>
                          <p className="admin-order-meta">
                            Deliver to: {order.address.firstName} {order.address.lastName}, {order.address.address},{" "}
                            {order.address.city}, {order.address.state} {order.address.postal}
                          </p>

                          <div className="order-track-bar mt-3" aria-label={`Order status: ${order.deliveryStatus}`}>
                            {ORDER_STEPS.map((step, i) => (
                              <div
                                key={step}
                                className={`order-track-step${i <= activeStepIdx ? " is-done" : ""}`}
                              >
                                <span className="order-track-dot" aria-hidden="true">
                                  {i <= activeStepIdx ? <CheckCircle2 size={14} /> : i + 1}
                                </span>
                                <span className="order-track-label">{step}</span>
                              </div>
                            ))}
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>
              )}

              {activeTab === "addresses" && (
                <div>
                  <div className="flex items-center justify-between gap-3 mb-4">
                    <h2 className="admin-card-title mb-0">Saved delivery addresses</h2>
                    <button
                      type="button"
                      className="btn-pill btn-pill-dark"
                      onClick={() => setAddrFormOpen((o) => !o)}
                    >
                      <Plus size={16} aria-hidden="true" />
                      <span>{addrFormOpen ? "Cancel" : "Add address"}</span>
                    </button>
                  </div>

                  {addrFormOpen && (
                    <form className="admin-card mb-5" onSubmit={handleSaveAddress}>
                      <h3 className="admin-card-title">New delivery address</h3>
                      <div className="ck-fields ck-fields-2">
                        <div>
                          <label className="ck-label" htmlFor="addrLabel">Label</label>
                          <input
                            id="addrLabel"
                            type="text"
                            className="ck-input"
                            placeholder="Home / Studio / Office"
                            value={addrForm.label}
                            onChange={(e) => setAddrForm((a) => ({ ...a, label: e.target.value }))}
                            required
                          />
                        </div>
                        <div>
                          <label className="ck-label" htmlFor="addrPhone">Mobile (10 digits)</label>
                          <input
                            id="addrPhone"
                            type="tel"
                            maxLength={10}
                            className="ck-input"
                            value={addrForm.phone}
                            onChange={(e) =>
                              setAddrForm((a) => ({ ...a, phone: e.target.value.replace(/\D/g, "") }))
                            }
                          />
                        </div>
                        <div>
                          <label className="ck-label" htmlFor="addrFirst">First name</label>
                          <input
                            id="addrFirst"
                            type="text"
                            className="ck-input"
                            value={addrForm.firstName}
                            onChange={(e) => setAddrForm((a) => ({ ...a, firstName: e.target.value }))}
                            required
                          />
                        </div>
                        <div>
                          <label className="ck-label" htmlFor="addrLast">Last name</label>
                          <input
                            id="addrLast"
                            type="text"
                            className="ck-input"
                            value={addrForm.lastName}
                            onChange={(e) => setAddrForm((a) => ({ ...a, lastName: e.target.value }))}
                            required
                          />
                        </div>
                      </div>
                      <div className="mt-3">
                        <label className="ck-label" htmlFor="addrLine">Street address</label>
                        <input
                          id="addrLine"
                          type="text"
                          className="ck-input"
                          value={addrForm.address}
                          onChange={(e) => setAddrForm((a) => ({ ...a, address: e.target.value }))}
                          required
                        />
                      </div>
                      <div className="mt-3">
                        <label className="ck-label" htmlFor="addrApt">Apartment / Landmark (optional)</label>
                        <input
                          id="addrApt"
                          type="text"
                          className="ck-input"
                          value={addrForm.apartment}
                          onChange={(e) => setAddrForm((a) => ({ ...a, apartment: e.target.value }))}
                        />
                      </div>
                      <div className="ck-fields ck-fields-addr mt-3">
                        <div>
                          <label className="ck-label" htmlFor="addrCity">City</label>
                          <input
                            id="addrCity"
                            type="text"
                            className="ck-input"
                            value={addrForm.city}
                            onChange={(e) => setAddrForm((a) => ({ ...a, city: e.target.value }))}
                            required
                          />
                        </div>
                        <div>
                          <label className="ck-label" htmlFor="addrState">State</label>
                          <select
                            id="addrState"
                            className="ck-input"
                            value={addrForm.state}
                            onChange={(e) => setAddrForm((a) => ({ ...a, state: e.target.value }))}
                          >
                            {INDIAN_STATES.map((st) => (
                              <option key={st} value={st}>{st}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="ck-label" htmlFor="addrPin">PIN code</label>
                          <input
                            id="addrPin"
                            type="text"
                            maxLength={6}
                            inputMode="numeric"
                            className="ck-input"
                            placeholder="560001"
                            value={addrForm.postal}
                            onChange={(e) =>
                              setAddrForm((a) => ({ ...a, postal: e.target.value.replace(/\D/g, "") }))
                            }
                            required
                          />
                        </div>
                      </div>
                      <div className="mt-3 flex items-center justify-between flex-wrap gap-3">
                        <label className="admin-check">
                          <input
                            type="checkbox"
                            checked={addrForm.isDefault}
                            onChange={(e) =>
                              setAddrForm((a) => ({ ...a, isDefault: e.target.checked }))
                            }
                          />
                          <span>Set as default checkout address</span>
                        </label>
                        <button type="submit" className="btn-pill btn-pill-dark" disabled={savingAddr}>
                          {savingAddr ? "Saving…" : "Save address"}
                        </button>
                      </div>
                    </form>
                  )}

                  {addresses.length === 0 ? (
                    <div className="admin-card">
                      <p className="admin-card-sub mb-0">
                        No saved addresses yet. Add an address above for faster checkout.
                      </p>
                    </div>
                  ) : (
                    <div className="admin-grid-2">
                      {addresses.map((addr) => (
                        <article key={addr.id} className="admin-card">
                          <div className="flex items-center justify-between gap-2 mb-2">
                            <div className="flex items-center gap-2">
                              <strong>{addr.label}</strong>
                              {addr.isDefault && <span className="admin-badge is-ok">Default</span>}
                            </div>
                            <button
                              type="button"
                              className="remove-btn"
                              onClick={() => void handleDeleteAddress(addr.id)}
                            >
                              <Trash2 size={14} className="inline mr-1" aria-hidden="true" />
                              Delete
                            </button>
                          </div>
                          <p className="mb-1">
                            {addr.firstName} {addr.lastName}
                          </p>
                          <p className="admin-order-meta">
                            {addr.address}
                            {addr.apartment ? `, ${addr.apartment}` : ""}
                          </p>
                          <p className="admin-order-meta">
                            {addr.city}, {addr.state} — {addr.postal}
                          </p>
                          {addr.phone && <p className="admin-order-meta">+91 {addr.phone}</p>}
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activeTab === "profile" && (
                <form className="admin-card" style={{ maxWidth: "36rem" }} onSubmit={handleSaveProfile}>
                  <h2 className="admin-card-title">Account details</h2>
                  <div className="ck-fields">
                    <div>
                      <label className="ck-label" htmlFor="profEmail">Email (verified)</label>
                      <input
                        id="profEmail"
                        type="email"
                        className="ck-input"
                        value={user.email || ""}
                        disabled
                      />
                    </div>
                    <div>
                      <label className="ck-label" htmlFor="profName">Full name</label>
                      <input
                        id="profName"
                        type="text"
                        className="ck-input"
                        value={profForm.displayName}
                        onChange={(e) => setProfForm((p) => ({ ...p, displayName: e.target.value }))}
                      />
                    </div>
                    <div>
                      <label className="ck-label" htmlFor="profPhone">Mobile number</label>
                      <input
                        id="profPhone"
                        type="tel"
                        maxLength={10}
                        className="ck-input"
                        value={profForm.phone}
                        onChange={(e) =>
                          setProfForm((p) => ({ ...p, phone: e.target.value.replace(/\D/g, "") }))
                        }
                      />
                    </div>
                    <div>
                      <label className="ck-label" htmlFor="profPin">Default delivery PIN code</label>
                      <input
                        id="profPin"
                        type="text"
                        maxLength={6}
                        inputMode="numeric"
                        className="ck-input"
                        placeholder="560001"
                        value={profForm.defaultPincode}
                        onChange={(e) =>
                          setProfForm((p) => ({
                            ...p,
                            defaultPincode: e.target.value.replace(/\D/g, ""),
                          }))
                        }
                      />
                    </div>
                    <div>
                      <span className="ck-label">Coffee grind preference</span>
                      <div className="auth-pref-grid">
                        <button
                          type="button"
                          className={`auth-pref-btn${profForm.coffeePreference === "whole-bean" ? " is-selected" : ""}`}
                          onClick={() =>
                            setProfForm((p) => ({ ...p, coffeePreference: "whole-bean" }))
                          }
                        >
                          <span>Whole bean</span>
                        </button>
                        <button
                          type="button"
                          className={`auth-pref-btn${profForm.coffeePreference === "ground" ? " is-selected" : ""}`}
                          onClick={() =>
                            setProfForm((p) => ({ ...p, coffeePreference: "ground" }))
                          }
                        >
                          <span>Ground</span>
                        </button>
                      </div>
                    </div>
                    <button type="submit" className="btn-pill btn-pill-dark" disabled={savingProf}>
                      {savingProf ? "Saving…" : "Save profile"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
