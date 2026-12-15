import { FormEvent, useState } from "react";
import { formatPrice, FREE_SHIPPING_LABEL, INDIAN_STATES } from "../data/products";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import { ArrowLeftIcon, ArrowRightIcon } from "../components/Icons";
import { ResilientImage } from "../components/ResilientImage";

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
  const { cartLines, itemCount, subtotal, shippingLabel, navigate, placeDemoOrder, showToast } =
    useCart();
  const empty = cartLines.length === 0;
  useRevealObserver(`checkout-${empty}`);

  const [form, setForm] = useState<FormState>({
    email: "",
    phone: "",
    firstName: "",
    lastName: "",
    address: "",
    apartment: "",
    city: "",
    state: "",
    postal: "",
  });
  const [errors, setErrors] = useState<FormErrors>({});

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
    if (!/^[1-9][0-9]{5}$/.test(form.postal.trim())) {
      next.postal = "Enter a valid 6-digit PIN code.";
    }
    return next;
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (empty) {
      showToast("Your bag is empty.");
      return;
    }
    const nextErrors = validate();
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      showToast("Please check the highlighted fields.");
      return;
    }

    placeDemoOrder({
      email: form.email.trim(),
      phone: form.phone.trim() || undefined,
      address: {
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        address: form.address.trim(),
        apartment: form.apartment.trim() || undefined,
        city: form.city.trim(),
        state: form.state.trim(),
        postal: form.postal.trim(),
      },
    });
  };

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

                  <fieldset className="ck-section reveal">
                    <legend className="ck-legend">Shipping method</legend>
                    <label className="ck-option">
                      <input type="radio" name="shipping" value="standard" defaultChecked />
                      <span>
                        <span className="ck-option-title">Standard shipping</span>
                        <span className="ck-option-text">
                          Free on orders {FREE_SHIPPING_LABEL}. Roasted Monday–Thursday and shipped
                          at peak freshness.
                        </span>
                      </span>
                    </label>
                  </fieldset>

                  <p className="ck-note reveal">
                    Demo checkout: no real payment is processed; submitting creates a local order
                    confirmation preview.
                  </p>

                  <div className="ck-submit reveal">
                    <button
                      type="submit"
                      className="btn-pill btn-pill-dark w-full justify-center"
                    >
                      Place order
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
                    <span className="bag-count">
                      {itemCount} item{itemCount === 1 ? "" : "s"}
                    </span>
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
                          <span className="ck-item-notes">{product.category}</span>
                        </span>
                        <span className="ck-item-total">{formatPrice(product.price * qty)}</span>
                      </li>
                    ))}
                  </ul>

                  <div className="ck-totals">
                    <div className="summary-row">
                      <span>Subtotal</span>
                      <span>{formatPrice(subtotal)}</span>
                    </div>
                    <div className="summary-row">
                      <span>Shipping</span>
                      <span>{shippingLabel}</span>
                    </div>
                    <div className="summary-row summary-total">
                      <span>Total</span>
                      <span>{formatPrice(subtotal)}</span>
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
