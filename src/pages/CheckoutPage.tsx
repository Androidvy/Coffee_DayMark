import { FormEvent, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Info, Lock, MapPin, Package, RefreshCw, Truck } from "lucide-react";
import type { PaymentMethod, ShippingCalculationResult } from "../../shared/shippingTypes";
import { formatPrice, formatWeightGrams, INDIAN_STATES } from "../data/products";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import { fetchUserAddresses, type CustomerAddress } from "../services/firebaseStore";
import { ArrowLeftIcon, ArrowRightIcon } from "../components/Icons";
import { ResilientImage } from "../components/ResilientImage";
import { calculateShippingApi, submitOrderApi } from "../services/shippingApi";
import {
  AuthSessionError,
  buildInvalidSessionLoginUrl,
  classifyInvalidAuthError,
} from "../utils/authSession";

interface FormState {
  email: string;
  phone: string;
  firstName: string;
  lastName: string;
  address: string;
  apartment: string;
  city: string;
  state: string;
  postal: string;
}

type FormErrors = Partial<Record<keyof FormState, string>>;

export function CheckoutPage() {
  const {
    products,
    cartLines,
    itemCount,
    subtotal,
    freeShippingThreshold,
    freeShippingLabel,
    shippingConfig,
    savedPincode,
    setSavedPincode,
    navigate,
    completeOrder,
    showToast,
  } = useCart();
  const {
    user,
    isVerified,
    profile,
    loginWithGoogle,
    resendVerificationEmail,
    refreshAuthUser,
    verifyActiveAuthSession,
    forceInvalidateSession,
  } = useAuth();

  const empty = cartLines.length === 0;
  useRevealObserver(`checkout-${empty}`);

  const [form, setForm] = useState<FormState>({
    email: user?.email || "",
    phone: profile?.phone || "",
    firstName: "",
    lastName: "",
    address: "",
    apartment: "",
    city: "",
    state: "",
    postal: savedPincode || profile?.defaultPincode || "",
  });
  const [errors, setErrors] = useState<FormErrors>({});
  const [savedAddresses, setSavedAddresses] = useState<CustomerAddress[]>([]);

  const [promoInput, setPromoInput] = useState("");
  const [appliedPromo, setAppliedPromo] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("prepaid");
  const [selectedCourierId, setSelectedCourierId] = useState("");
  const [quote, setQuote] = useState<ShippingCalculationResult | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Hydrate contact & saved addresses for verified signed-in user
  useEffect(() => {
    if (!user) return;
    setForm((prev) => ({
      ...prev,
      email: prev.email || user.email || "",
      phone: prev.phone || profile?.phone || "",
      postal: prev.postal || profile?.defaultPincode || "",
    }));

    if (isVerified) {
      fetchUserAddresses(user.uid)
        .then((addrs) => {
          setSavedAddresses(addrs);
          const def = addrs.find((a) => a.isDefault) || addrs[0];
          if (def) {
            setForm((prev) => {
              if (prev.address) return prev;
              return {
                ...prev,
                firstName: def.firstName,
                lastName: def.lastName,
                phone: def.phone || prev.phone,
                address: def.address,
                apartment: def.apartment || "",
                city: def.city,
                state: def.state,
                postal: def.postal,
              };
            });
          }
        })
        .catch(() => undefined);
    }
  }, [user, isVerified, profile]);

  const itemPayload = cartLines.map((l) => ({ id: l.product.id, qty: l.qty }));
  const itemKey = JSON.stringify(itemPayload);
  const cleanPostal = form.postal.replace(/\D/g, "").slice(0, 6);
  const validPinLength = cleanPostal.length === 6;

  useEffect(() => {
    if (empty) {
      setQuote(null);
      return;
    }

    let cancelled = false;
    const pinToCheck = validPinLength ? cleanPostal : "";
    if (validPinLength) {
      setSavedPincode(cleanPostal);
    }

    setQuoteLoading(true);
    setQuoteError(null);

    calculateShippingApi({
      items: itemPayload,
      destinationPincode: pinToCheck,
      discountCode: appliedPromo,
      paymentMethod,
      selectedCourierId: selectedCourierId || undefined,
      products,
    })
      .then((res) => {
        if (cancelled) return;
        setQuote(res);
        if (res.selectedCourierId && res.selectedCourierId !== selectedCourierId) {
          setSelectedCourierId(res.selectedCourierId);
        }
        if (paymentMethod === "cod" && !res.codAvailable && res.destinationPincode) {
          setPaymentMethod("prepaid");
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setQuoteError(err instanceof Error ? err.message : "Could not calculate shipping rate.");
      })
      .finally(() => {
        if (!cancelled) setQuoteLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemKey, validPinLength ? cleanPostal : "", appliedPromo, paymentMethod, selectedCourierId, empty, products.length]);

  const updateField = (key: keyof FormState, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const applySavedAddress = (addr: CustomerAddress) => {
    setForm((prev) => ({
      ...prev,
      firstName: addr.firstName,
      lastName: addr.lastName,
      phone: addr.phone || prev.phone,
      address: addr.address,
      apartment: addr.apartment || "",
      city: addr.city,
      state: addr.state,
      postal: addr.postal,
    }));
    setErrors({});
  };

  const handleApplyPromo = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = promoInput.trim().toUpperCase();
    if (!trimmed) {
      setAppliedPromo("");
      return;
    }
    setAppliedPromo(trimmed);
  };

  const validate = (): FormErrors => {
    const next: FormErrors = {};
    if (!form.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      next.email = "Enter a valid email address.";
    }
    if (form.phone.trim() && !/^[6-9][0-9]{9}$/.test(form.phone.trim())) {
      next.phone = "Enter a valid 10-digit Indian mobile number.";
    }
    if (!form.firstName.trim()) next.firstName = "First name is required.";
    if (!form.lastName.trim()) next.lastName = "Last name is required.";
    if (!form.address.trim()) next.address = "Delivery address is required.";
    if (!form.city.trim()) next.city = "City is required.";
    if (!form.state.trim()) next.state = "Select a state or union territory.";
    if (!/^[1-9][0-9]{5}$/.test(cleanPostal)) {
      next.postal = "Enter a valid 6-digit Indian PIN code.";
    }
    return next;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (empty) {
      showToast("Your bag is empty.");
      return;
    }
    if (!user || !isVerified) {
      showToast("Please sign in with a verified account to place your order.");
      return;
    }
    const nextErrors = validate();
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      showToast("Please check the highlighted fields.");
      return;
    }
    if (quote && !quote.serviceable) {
      showToast(quote.unavailableReason || "Delivery is unavailable for this PIN code.");
      return;
    }

    setSubmitting(true);
    try {
      // Live check against Firebase Auth servers right before creating the order
      const authCheck = await verifyActiveAuthSession({ requireVerified: true });
      if (!authCheck.ok) {
        showToast(authCheck.message);
        if (authCheck.code !== "AUTH_UNVERIFIED") {
          navigate(buildInvalidSessionLoginUrl("/checkout", authCheck.code), { replace: true });
        }
        return;
      }

      const orderRecord = await submitOrderApi({
        uid: authCheck.user.uid,
        email: form.email.trim(),
        phone: form.phone.trim() || undefined,
        address: {
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          address: form.address.trim(),
          apartment: form.apartment.trim() || undefined,
          city: form.city.trim(),
          state: form.state.trim(),
          postal: cleanPostal,
        },
        items: itemPayload,
        discountCode: appliedPromo || undefined,
        paymentMethod,
        selectedCourierId: selectedCourierId || undefined,
        products,
      });
      completeOrder(orderRecord);
    } catch (err) {
      const invalidAuth =
        err instanceof AuthSessionError
          ? err
          : classifyInvalidAuthError(err);
      if (invalidAuth) {
        if (invalidAuth.code === "AUTH_UNVERIFIED") {
          showToast(invalidAuth.message);
        } else {
          await forceInvalidateSession();
          showToast(invalidAuth.message);
          navigate(buildInvalidSessionLoginUrl("/checkout", invalidAuth.code), { replace: true });
        }
        return;
      }
      showToast(err instanceof Error ? err.message : "Could not complete your order.");
    } finally {
      setSubmitting(false);
    }
  };

  const displaySubtotal = quote?.productSubtotal ?? subtotal;
  const displayDiscount = quote?.discountAmount ?? 0;
  const displayDiscounted = quote?.discountedSubtotal ?? Math.max(0, subtotal - displayDiscount);
  const qualifiesFree = quote
    ? quote.qualifiesForFreeShipping
    : displayDiscounted >= freeShippingThreshold;
  const amountRemaining = quote
    ? quote.amountForFreeShipping
    : Math.max(0, freeShippingThreshold - displayDiscounted);

  const selectedCourier =
    quote?.courierOptions.find((c) => c.id === quote.selectedCourierId) || quote?.courierOptions[0];

  const shippingDisplay = (() => {
    if (!validPinLength) {
      return qualifiesFree ? "FREE SHIPPING" : "Enter 6-digit PIN";
    }
    if (quoteLoading && !quote) return "Calculating…";
    if (!quote?.serviceable) return "Unavailable";
    if (qualifiesFree) return "FREE SHIPPING";
    return formatPrice(quote.shippingCharge);
  })();

  const finalTotal = quote?.finalTotal ?? displayDiscounted;

  return (
    <main id="checkoutPage">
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
            <a
              href="/cart"
              onClick={(e) => {
                e.preventDefault();
                navigate("/cart");
              }}
            >
              Shopping bag
            </a>
            <span aria-hidden="true">/</span>
            <span aria-current="page">Checkout</span>
          </nav>
          <h1 className="ck-title fade-up delay-1">Checkout.</h1>
        </div>
      </section>

      {empty ? (
        <section className="ck-wrap">
          <div className="dm-container">
            <div className="bag-empty">
              <p className="bag-empty-title">Your bag is empty.</p>
              <p className="bag-empty-text">Add a coffee to your bag before checking out.</p>
              <a
                href="/shop"
                className="btn-pill btn-pill-outline"
                onClick={(e) => {
                  e.preventDefault();
                  navigate("/shop");
                }}
              >
                Shop all coffee
                <ArrowRightIcon />
              </a>
            </div>
          </div>
        </section>
      ) : (
        <section className="ck-wrap">
          <div className="dm-container">
            <div className="ck-grid">
              <div>
                {!user && (
                  <div className="admin-card mb-6 reveal">
                    <div className="admin-auth-head">
                      <Lock size={18} aria-hidden="true" />
                      <h2>Sign in to place &amp; track your order</h2>
                    </div>
                    <p className="admin-card-sub mt-2">
                      Orders are saved to your DAYMARK account in Firestore so you can track roast &amp; delivery status anytime.
                    </p>
                    <div className="flex flex-wrap gap-3">
                      <button
                        type="button"
                        className="btn-pill btn-pill-dark"
                        onClick={async () => {
                          try {
                            await loginWithGoogle();
                            showToast("Signed in with Google.");
                          } catch (err) {
                            showToast(err instanceof Error ? err.message : "Sign-in failed.");
                          }
                        }}
                      >
                        Continue with Google
                        <ArrowRightIcon />
                      </button>
                      <button
                        type="button"
                        className="btn-pill btn-pill-outline"
                        onClick={() => navigate("/login")}
                      >
                        Email sign in / Register
                      </button>
                    </div>
                  </div>
                )}

                {user && !isVerified && (
                  <div className="admin-card mb-6 reveal">
                    <h2 className="admin-card-title">Verify your email before placing order</h2>
                    <p className="admin-card-sub">
                      Please click the verification link sent to <strong>{user.email}</strong> and refresh, or use Google Sign-In.
                    </p>
                    <div className="flex flex-wrap gap-3">
                      <button
                        type="button"
                        className="btn-pill btn-pill-dark"
                        onClick={async () => {
                          try {
                            const ok = await refreshAuthUser();
                            showToast(ok ? "Email verified!" : "Not verified yet — check your inbox.");
                          } catch (err) {
                            showToast(err instanceof Error ? err.message : "Could not refresh verification status.");
                          }
                        }}
                      >
                        <RefreshCw size={15} aria-hidden="true" />
                        <span>Refresh verification</span>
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
                            showToast("Signed in with Google.");
                          } catch (err) {
                            showToast(err instanceof Error ? err.message : "Google sign-in failed.");
                          }
                        }}
                      >
                        Continue with Google
                      </button>
                    </div>
                  </div>
                )}

                <form className="ck-form" onSubmit={handleSubmit} noValidate>
                  <fieldset className="ck-section reveal">
                    <legend className="ck-legend">Contact</legend>
                    <div className="ck-fields">
                      <div>
                        <label className="ck-label" htmlFor="ckEmail">
                          Email
                        </label>
                        <input
                          className={`ck-input${errors.email ? " is-invalid" : ""}`}
                          id="ckEmail"
                          name="email"
                          type="email"
                          autoComplete="email"
                          placeholder="you@example.com"
                          value={form.email}
                          onChange={(e) => updateField("email", e.target.value)}
                          required
                        />
                        {errors.email && <span className="ck-error">{errors.email}</span>}
                      </div>

                      <div>
                        <label className="ck-label" htmlFor="ckPhone">
                          Mobile number <span className="ck-optional">(optional)</span>
                        </label>
                        <div className="ck-phone">
                          <span className="ck-prefix" aria-hidden="true">
                            +91
                          </span>
                          <input
                            className={`ck-input${errors.phone ? " is-invalid" : ""}`}
                            id="ckPhone"
                            name="phone"
                            type="tel"
                            inputMode="numeric"
                            autoComplete="tel-national"
                            maxLength={10}
                            placeholder="10-digit mobile number"
                            value={form.phone}
                            onChange={(e) => updateField("phone", e.target.value.replace(/\D/g, ""))}
                          />
                        </div>
                        {errors.phone && <span className="ck-error">{errors.phone}</span>}
                      </div>
                    </div>
                  </fieldset>

                  <fieldset className="ck-section reveal">
                    <legend className="ck-legend">Delivery address</legend>

                    {savedAddresses.length > 0 && (
                      <div className="mb-3 flex flex-wrap gap-2">
                        {savedAddresses.map((addr) => (
                          <button
                            key={addr.id}
                            type="button"
                            className="filter-chip"
                            onClick={() => applySavedAddress(addr)}
                          >
                            <MapPin size={13} className="inline mr-1" aria-hidden="true" />
                            Use {addr.label} ({addr.postal})
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="ck-fields">
                      <div className="ck-fields ck-fields-2">
                        <div>
                          <label className="ck-label" htmlFor="ckFirst">
                            First name
                          </label>
                          <input
                            className={`ck-input${errors.firstName ? " is-invalid" : ""}`}
                            id="ckFirst"
                            name="firstName"
                            type="text"
                            autoComplete="given-name"
                            value={form.firstName}
                            onChange={(e) => updateField("firstName", e.target.value)}
                            required
                          />
                          {errors.firstName && <span className="ck-error">{errors.firstName}</span>}
                        </div>

                        <div>
                          <label className="ck-label" htmlFor="ckLast">
                            Last name
                          </label>
                          <input
                            className={`ck-input${errors.lastName ? " is-invalid" : ""}`}
                            id="ckLast"
                            name="lastName"
                            type="text"
                            autoComplete="family-name"
                            value={form.lastName}
                            onChange={(e) => updateField("lastName", e.target.value)}
                            required
                          />
                          {errors.lastName && <span className="ck-error">{errors.lastName}</span>}
                        </div>
                      </div>

                      <div>
                        <label className="ck-label" htmlFor="ckAddress">
                          Address
                        </label>
                        <input
                          className={`ck-input${errors.address ? " is-invalid" : ""}`}
                          id="ckAddress"
                          name="address"
                          type="text"
                          autoComplete="address-line1"
                          value={form.address}
                          onChange={(e) => updateField("address", e.target.value)}
                          required
                        />
                        {errors.address && <span className="ck-error">{errors.address}</span>}
                      </div>

                      <div>
                        <label className="ck-label" htmlFor="ckApt">
                          Apartment, suite, etc. <span className="ck-optional">(optional)</span>
                        </label>
                        <input
                          className="ck-input"
                          id="ckApt"
                          name="apartment"
                          type="text"
                          autoComplete="address-line2"
                          value={form.apartment}
                          onChange={(e) => updateField("apartment", e.target.value)}
                        />
                      </div>

                      <div className="ck-fields ck-fields-addr">
                        <div>
                          <label className="ck-label" htmlFor="ckCity">
                            City
                          </label>
                          <input
                            className={`ck-input${errors.city ? " is-invalid" : ""}`}
                            id="ckCity"
                            name="city"
                            type="text"
                            autoComplete="address-level2"
                            value={form.city}
                            onChange={(e) => updateField("city", e.target.value)}
                            required
                          />
                          {errors.city && <span className="ck-error">{errors.city}</span>}
                        </div>

                        <div>
                          <label className="ck-label" htmlFor="ckState">
                            State / Union territory
                          </label>
                          <select
                            className={`ck-input${errors.state ? " is-invalid" : ""}`}
                            id="ckState"
                            name="state"
                            autoComplete="address-level1"
                            value={form.state}
                            onChange={(e) => updateField("state", e.target.value)}
                            required
                          >
                            <option value="">Select state or union territory</option>
                            {INDIAN_STATES.map((stateName) => (
                              <option key={stateName} value={stateName}>
                                {stateName}
                              </option>
                            ))}
                          </select>
                          {errors.state && <span className="ck-error">{errors.state}</span>}
                        </div>

                        <div>
                          <label className="ck-label" htmlFor="ckZip">
                            PIN code
                          </label>
                          <input
                            className={`ck-input${errors.postal ? " is-invalid" : ""}`}
                            id="ckZip"
                            name="postal"
                            type="text"
                            inputMode="numeric"
                            autoComplete="postal-code"
                            maxLength={6}
                            placeholder="6-digit PIN code"
                            value={form.postal}
                            onChange={(e) => updateField("postal", e.target.value.replace(/\D/g, ""))}
                            required
                          />
                          {errors.postal && <span className="ck-error">{errors.postal}</span>}
                        </div>
                      </div>
                    </div>
                  </fieldset>

                  {/* Dynamic Shipping & Courier Options */}
                  <fieldset className="ck-section reveal">
                    <legend className="ck-legend">Shipping &amp; courier options</legend>

                    {quoteError && (
                      <div className="ck-alert is-error" role="alert">
                        <AlertCircle size={18} aria-hidden="true" />
                        <span>{quoteError}</span>
                      </div>
                    )}

                    {!validPinLength && (
                      <div className="ck-alert is-info">
                        <Info size={18} aria-hidden="true" />
                        <span>
                          Enter a valid 6-digit delivery PIN code above to verify serviceability from{" "}
                          <strong>
                            {shippingConfig.pickupCity} ({shippingConfig.pickupPincode})
                          </strong>{" "}
                          and calculate weight-based courier charges.
                        </span>
                      </div>
                    )}

                    {validPinLength && quote && !quote.serviceable && (
                      <div className="ck-alert is-error" role="alert">
                        <AlertCircle size={18} aria-hidden="true" />
                        <div>
                          <strong>Delivery unavailable for PIN {quote.destinationPincode}</strong>
                          <p className="mt-1 mb-0">{quote.unavailableReason}</p>
                        </div>
                      </div>
                    )}

                    {validPinLength && quote && quote.serviceable && (
                      <div className="ck-shipping-results">
                        <div className="ck-zone-bar">
                          <span className="ck-zone-tag">
                            <Truck size={15} aria-hidden="true" />
                            {quote.pickupPincode} &rarr; {quote.destinationPincode} · {quote.zoneLabel}
                          </span>
                          <span className="ck-source-pill">
                            {quote.rateSource === "free_shipping"
                              ? "Free Shipping Applied"
                              : "Zone & Weight Calculation"}
                          </span>
                        </div>

                        {qualifiesFree ? (
                          <div className="ck-alert is-success">
                            <CheckCircle2 size={18} aria-hidden="true" />
                            <div>
                              <strong>FREE SHIPPING unlocked ({freeShippingLabel})</strong>
                              <p className="mt-1 mb-0">
                                Your order meets the {formatPrice(freeShippingThreshold)} threshold.
                                Estimated delivery: <strong>{quote.estimatedDeliveryLabel}</strong>.
                              </p>
                            </div>
                          </div>
                        ) : (
                          <div className="ck-courier-list">
                            {quote.courierOptions.map((option) => {
                              const active = option.id === quote.selectedCourierId;
                              return (
                                <label
                                  key={option.id}
                                  className={`ck-option${active ? " is-selected" : ""}`}
                                >
                                  <input
                                    type="radio"
                                    name="shippingCourier"
                                    value={option.id}
                                    checked={active}
                                    onChange={() => setSelectedCourierId(option.id)}
                                  />
                                  <span className="ck-option-body">
                                    <span className="ck-option-top">
                                      <span className="ck-option-title">{option.name}</span>
                                      <span className="ck-option-price tabular-nums">
                                        {formatPrice(option.shippingCharge)}
                                      </span>
                                    </span>
                                    <span className="ck-option-text">
                                      {option.mode} · Est. delivery: {option.etdLabel}
                                      {option.codSupported ? " · COD available" : " · Prepaid only"}
                                    </span>
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}

                        {quote.apiNotice && (
                          <p className="ck-api-notice">{quote.apiNotice}</p>
                        )}
                      </div>
                    )}
                  </fieldset>

                  {/* Payment Method (Prepaid vs COD) */}
                  <fieldset className="ck-section reveal">
                    <legend className="ck-legend">Payment method</legend>
                    <div className="ck-courier-list">
                      <label className={`ck-option${paymentMethod === "prepaid" ? " is-selected" : ""}`}>
                        <input
                          type="radio"
                          name="paymentMethod"
                          value="prepaid"
                          checked={paymentMethod === "prepaid"}
                          onChange={() => setPaymentMethod("prepaid")}
                        />
                        <span className="ck-option-body">
                          <span className="ck-option-top">
                            <span className="ck-option-title">Prepaid (UPI / Card / NetBanking)</span>
                            <span className="ck-option-price tabular-nums">₹0 fee</span>
                          </span>
                          <span className="ck-option-text">
                            Instant confirmation with zero Cash on Delivery fee.
                          </span>
                        </span>
                      </label>

                      <label
                        className={`ck-option${paymentMethod === "cod" ? " is-selected" : ""}${
                          quote && !quote.codAvailable ? " is-disabled" : ""
                        }`}
                      >
                        <input
                          type="radio"
                          name="paymentMethod"
                          value="cod"
                          checked={paymentMethod === "cod"}
                          disabled={Boolean(quote && !quote.codAvailable)}
                          onChange={() => setPaymentMethod("cod")}
                        />
                        <span className="ck-option-body">
                          <span className="ck-option-top">
                            <span className="ck-option-title">Cash on Delivery (COD)</span>
                            <span className="ck-option-price tabular-nums">
                              {quote && !quote.codAvailable
                                ? "Unavailable"
                                : selectedCourier
                                  ? `+${formatPrice(selectedCourier.codFee)}`
                                  : "Fee calculated by PIN"}
                            </span>
                          </span>
                          <span className="ck-option-text">
                            {quote && !quote.codAvailable
                              ? quote.codUnavailableReason || "Not supported for this destination or order total."
                              : "Pay in cash or UPI upon delivery where courier COD is supported."}
                          </span>
                        </span>
                      </label>
                    </div>
                  </fieldset>

                  <p className="ck-note reveal">
                    Placing an order records your order in Cloud Firestore, updates roast inventory,
                    and assigns live delivery tracking to your account.
                  </p>

                  <div className="ck-submit reveal">
                    <button
                      type="submit"
                      className="btn-pill btn-pill-dark w-full justify-center"
                      disabled={
                        submitting ||
                        !user ||
                        !isVerified ||
                        (validPinLength && quote !== null && !quote.serviceable)
                      }
                    >
                      {submitting ? "Placing order…" : "Place order"}
                      <ArrowRightIcon />
                    </button>
                    <a
                      href="/cart"
                      className="back-link justify-center w-full mt-3"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate("/cart");
                      }}
                    >
                      <ArrowLeftIcon />
                      Return to shopping bag
                    </a>
                  </div>
                </form>
              </div>

              <div>
                <aside className="ck-summary reveal" aria-label="Order summary">
                  <div className="ck-summary-head">
                    <h2 className="bag-summary-title">Order summary</h2>
                    <span className="bag-count tabular-nums">
                      {itemCount} item{itemCount === 1 ? "" : "s"}
                    </span>
                  </div>

                  {/* Free shipping status meter */}
                  <div className="cart-shipping-meter cart-shipping-meter-inline mb-4" aria-live="polite">
                    <p className="cart-shipping-text">
                      {qualifiesFree ? (
                        <>
                          <strong>FREE SHIPPING</strong> ({freeShippingLabel})
                        </>
                      ) : (
                        <>
                          Add{" "}
                          <strong className="tabular-nums">{formatPrice(amountRemaining)}</strong>{" "}
                          more for FREE SHIPPING
                        </>
                      )}
                    </p>
                    <div className="cart-shipping-track" aria-hidden="true">
                      <div
                        className="cart-shipping-fill"
                        style={{
                          width: `${
                            freeShippingThreshold > 0
                              ? Math.min(100, Math.round((displayDiscounted / freeShippingThreshold) * 100))
                              : 100
                          }%`,
                        }}
                      />
                    </div>
                  </div>

                  <ul className="ck-items">
                    {cartLines.map(({ product, qty }) => (
                      <li className="ck-item" key={product.id}>
                        <span className="ck-thumb" style={{ background: product.bg }}>
                          <ResilientImage
                            src={product.image}
                            fallbackSrc={product.fallbackImage}
                            alt=""
                            width={64}
                            height={64}
                            loading="lazy"
                          />
                          <span className="ck-qty">{qty}</span>
                        </span>
                        <span className="ck-item-info">
                          <span className="ck-item-name">{product.name}</span>
                          <span className="ck-item-notes">
                            {product.category} · {formatWeightGrams(product.grossWeightGrams * qty)}
                          </span>
                        </span>
                        <span className="ck-item-total tabular-nums">
                          {formatPrice(product.price * qty)}
                        </span>
                      </li>
                    ))}
                  </ul>

                  {/* Discount / Promo Code */}
                  <form className="ck-promo-form" onSubmit={handleApplyPromo}>
                    <label htmlFor="ckPromoCode" className="ck-label">
                      Discount code
                    </label>
                    <div className="ck-promo-row">
                      <input
                        id="ckPromoCode"
                        type="text"
                        className="ck-input ck-promo-input"
                        placeholder="e.g. MORNING10 or FIRST100"
                        value={promoInput}
                        onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                      />
                      <button type="submit" className="btn-pill btn-pill-outline ck-promo-btn">
                        Apply
                      </button>
                    </div>
                    {quote?.discountNotice && (
                      <p
                        className={`ck-promo-msg${
                          quote.discountAmount > 0 ? " is-applied" : " is-invalid"
                        }`}
                      >
                        {quote.discountNotice}
                      </p>
                    )}
                    {appliedPromo && quote && quote.discountAmount > 0 && (
                      <button
                        type="button"
                        className="ck-promo-clear"
                        onClick={() => {
                          setPromoInput("");
                          setAppliedPromo("");
                        }}
                      >
                        Remove {appliedPromo}
                      </button>
                    )}
                  </form>

                  {/* Weight & Packaging Calculation */}
                  {quote?.weightBreakdown && (
                    <div className="ck-weight-box">
                      <div className="ck-weight-title">
                        <Package size={15} aria-hidden="true" />
                        <span>Shipment Weight Calculation</span>
                      </div>
                      <div className="ck-weight-rows">
                        <div className="ck-weight-row">
                          <span>Products + Packaging ({quote.weightBreakdown.boxName})</span>
                          <span className="tabular-nums">
                            {formatWeightGrams(quote.weightBreakdown.actualWeightGrams)}
                          </span>
                        </div>
                        <div className="ck-weight-row">
                          <span>
                            Volumetric ({quote.weightBreakdown.dimensionsCm.length}×
                            {quote.weightBreakdown.dimensionsCm.width}×
                            {quote.weightBreakdown.dimensionsCm.height} cm)
                          </span>
                          <span className="tabular-nums">
                            {formatWeightGrams(quote.weightBreakdown.volumetricWeightGrams)}
                          </span>
                        </div>
                        <div className="ck-weight-row is-chargeable">
                          <span>
                            Chargeable weight (
                            {quote.weightBreakdown.weightBasis === "volumetric"
                              ? "Volumetric higher"
                              : "Actual higher"}
                            )
                          </span>
                          <span className="tabular-nums">
                            {quote.weightBreakdown.chargeableKg.toFixed(2)} kg (
                            {quote.weightBreakdown.slabCount500g * 0.5} kg slab)
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Transparent Price Breakdown */}
                  <div className="ck-totals">
                    <div className="summary-row">
                      <span>Product Subtotal</span>
                      <span className="tabular-nums">{formatPrice(displaySubtotal)}</span>
                    </div>
                    <div className="summary-row">
                      <span>
                        Discount{quote?.discountCode ? ` (${quote.discountCode})` : ""}
                      </span>
                      <span className="tabular-nums">
                        {displayDiscount > 0 ? `−${formatPrice(displayDiscount)}` : formatPrice(0)}
                      </span>
                    </div>
                    <div className="summary-row">
                      <span>Shipping Charge</span>
                      <span className="tabular-nums">{shippingDisplay}</span>
                    </div>
                    <div className="summary-row">
                      <span>COD Fee</span>
                      <span className="tabular-nums">
                        {paymentMethod === "cod" && quote?.codAvailable
                          ? formatPrice(quote.codFee)
                          : formatPrice(0)}
                      </span>
                    </div>
                    <div className="summary-row summary-total">
                      <span>Final Order Total</span>
                      <span className="tabular-nums">{formatPrice(finalTotal)}</span>
                    </div>
                  </div>
                </aside>
              </div>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
