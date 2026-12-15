/* ==========================================================================
   DAYMARK — Shared behaviour for Home and Shop pages
   ========================================================================== */

(() => {
  "use strict";

  document.documentElement.classList.add("js-ready");

  // ---- Config -----------------------------------------------------------------
  const CART_KEY = "daymark-cart";
  // Free-shipping threshold in rupees. Set to a number (for example 500) once confirmed.
  // While null, no order is treated as free and shipping shows "Calculated at checkout".
  const FREE_SHIPPING_THRESHOLD = null;
  const isFree = (amount) => FREE_SHIPPING_THRESHOLD !== null && amount >= FREE_SHIPPING_THRESHOLD;

  // ---- Product data (edit here to change the lineup) --------------------------
  // roast: "light" | "medium" | "decaf"   (used by the Shop filters)
  // bg:    card background behind the bag photo
  // image: product photo (uses the same frame on every card)
  const PRODUCTS = [
    { id: "first-light", name: "First Light", category: "House Blend", notes: "Milk chocolate · orange zest", price: 220, roast: "medium", bg: "#F9CB55", image: "images/first-light.png" },
    { id: "afterglow",   name: "Afterglow",   category: "Colombia",    notes: "Cherry · brown sugar",         price: 657, roast: "light",  bg: "#EE9D94", image: "images/afterglow.png" },
    { id: "canopy",      name: "Canopy",      category: "Ethiopia",    notes: "Peach · bergamot",             price: 852, roast: "medium", bg: "#B9CCAB", image: "images/canopy.png" },
    { id: "night-shift", name: "Night Shift", category: "Decaf Blend", notes: "Cocoa · toasted almond",       price: 658, roast: "decaf",  bg: "#C9BDE6", image: "images/night-shift.png" },
  ];
  const PRODUCT_MAP = new Map(PRODUCTS.map((p) => [p.id, p]));

  // ---- Helpers ----------------------------------------------------------------
  const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
  const formatPrice = (n) => currency.format(n);

  const escapeHtml = (str) =>
    String(str).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---- Scroll reveal ----------------------------------------------------------
  const revealIO =
    !reduceMotion && "IntersectionObserver" in window
      ? new IntersectionObserver(
          (entries) => {
            entries.forEach((entry) => {
              if (entry.isIntersecting) {
                entry.target.classList.add("is-visible");
                revealIO.unobserve(entry.target);
              }
            });
          },
          { threshold: 0.15, rootMargin: "0px 0px -40px 0px" }
        )
      : null;

  const observeReveals = (root) => {
    root.querySelectorAll(".reveal:not(.is-visible)").forEach((el) => {
      if (revealIO) revealIO.observe(el);
      else el.classList.add("is-visible");
    });
  };

  // ---- Product cards ----------------------------------------------------------
  const productCard = (p, index) => `
    <div class="col-12 col-sm-6 col-lg-3 reveal" style="--reveal-delay: ${index * 0.1}s">
      <article class="product-card" data-id="${p.id}">
        <a class="product-visual" href="product.html?id=${p.id}" style="background:${p.bg}" aria-label="View ${escapeHtml(p.name)}">
          <img src="${p.image}" width="309" height="260" loading="lazy"
               alt="DAYMARK ${escapeHtml(p.name)} ${escapeHtml(p.category)} coffee bag">
        </a>
        <p class="product-meta">${escapeHtml(p.category)}</p>
        <h3 class="product-name"><a href="product.html?id=${p.id}">${escapeHtml(p.name)}</a></h3>
        <p class="product-notes">${escapeHtml(p.notes)}</p>
        <div class="product-footer">
          <span class="product-price">${formatPrice(p.price)}</span>
          <button class="add-btn" type="button" aria-label="Add ${escapeHtml(p.name)} to bag">+</button>
        </div>
      </article>
    </div>`;

  // ---- Grid rendering with optional shop filter and sort ---------------------
  const grid = document.getElementById("productGrid");
  const resultCountEl = document.getElementById("resultCount");
  const sortSelect = document.getElementById("sortSelect");

  const shopState = { filter: "all", sort: "featured" };

  const SORTERS = {
    featured: (a, b) => PRODUCTS.indexOf(a) - PRODUCTS.indexOf(b),
    "price-asc": (a, b) => a.price - b.price,
    "price-desc": (a, b) => b.price - a.price,
    "name-asc": (a, b) => a.name.localeCompare(b.name),
  };

  const renderGrid = () => {
    if (!grid) return;
    const visible = PRODUCTS
      .filter((p) => shopState.filter === "all" || p.roast === shopState.filter)
      .sort(SORTERS[shopState.sort] || SORTERS.featured);

    grid.innerHTML = visible.map(productCard).join("");
    observeReveals(grid);

    if (resultCountEl) {
      resultCountEl.textContent = `${visible.length} coffee${visible.length === 1 ? "" : "s"}`;
    }
  };

  renderGrid();

  // Shop filter chips
  const filterButtons = document.querySelectorAll("[data-filter]");
  filterButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      shopState.filter = btn.dataset.filter;
      filterButtons.forEach((b) => {
        const active = b === btn;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-pressed", String(active));
      });
      renderGrid();
    });
  });

  // Shop sort dropdown
  if (sortSelect) {
    sortSelect.addEventListener("change", () => {
      shopState.sort = sortSelect.value;
      renderGrid();
    });
  }

  // ---- Cart state (persisted to localStorage) ---------------------------------
  let cart = loadCart();

  function loadCart() {
    try {
      const raw = window.localStorage.getItem(CART_KEY);
      const data = raw ? JSON.parse(raw) : {};
      const clean = {};
      Object.entries(data).forEach(([id, qty]) => {
        const n = Math.floor(Number(qty));
        if (PRODUCT_MAP.has(id) && n > 0) clean[id] = Math.min(n, 99);
      });
      return clean;
    } catch {
      return {};
    }
  }

  function saveCart() {
    try {
      window.localStorage.setItem(CART_KEY, JSON.stringify(cart));
    } catch {
      /* storage unavailable: cart still works for this session */
    }
  }

  const cartLines = () =>
    Object.entries(cart).map(([id, qty]) => ({ product: PRODUCT_MAP.get(id), qty }));
  const itemCount = () => Object.values(cart).reduce((sum, q) => sum + q, 0);
  const subtotal = () => cartLines().reduce((sum, l) => sum + l.product.price * l.qty, 0);

  // ---- DOM references ---------------------------------------------------------
  const countEl = document.getElementById("cartCount");
  const bagBtn = document.querySelector(".bag-link");
  const itemsEl = document.getElementById("cartItems");
  const emptyEl = document.getElementById("cartEmpty");
  const subtotalEl = document.getElementById("cartSubtotal");
  const shippingEl = document.getElementById("cartShipping");
  const totalEl = document.getElementById("cartTotal");
  const checkoutBtn = document.getElementById("checkoutBtn");
  const drawerEl = document.getElementById("cartDrawer");
  const toastEl = document.getElementById("cartToast");
  const toastBody = document.getElementById("cartToastBody");
  const toast = toastEl && window.bootstrap ? new bootstrap.Toast(toastEl, { delay: 2200 }) : null;

  // Full shopping bag page (cart.html)
  const bagItemsEl = document.getElementById("bagItems");
  const bagEmptyEl = document.getElementById("bagEmpty");
  const bagSummaryEl = document.getElementById("bagSummary");
  const bagCountEl = document.getElementById("bagCount");
  const bagSubtotalEl = document.getElementById("bagSubtotal");
  const bagShippingEl = document.getElementById("bagShipping");
  const bagTotalEl = document.getElementById("bagTotal");
  const bagCheckoutBtn = document.getElementById("bagCheckoutBtn");

  const showToast = (message) => {
    if (!toast || !toastBody) return;
    toastBody.textContent = message;
    toast.show();
  };

  // ---- Cart rendering ---------------------------------------------------------
  const renderBadge = () => {
    if (countEl) countEl.textContent = itemCount();
    if (bagBtn) {
      bagBtn.classList.remove("bump");
      void bagBtn.offsetWidth; // restart the animation
      bagBtn.classList.add("bump");
    }
  };

  const renderLine = ({ product, qty }) => `
    <li class="cart-line" data-id="${product.id}">
      <div class="cart-thumb" style="background:${product.bg}">
        <img src="${product.image}" alt="" width="76" height="76" loading="lazy">
      </div>
      <div>
        <h3 class="cart-name">${escapeHtml(product.name)}</h3>
        <p class="cart-notes">${formatPrice(product.price)} · ${escapeHtml(product.category)}</p>
        <div class="qty" role="group" aria-label="Quantity for ${escapeHtml(product.name)}">
          <button type="button" data-action="dec" aria-label="Decrease quantity">&minus;</button>
          <output aria-live="polite">${qty}</output>
          <button type="button" data-action="inc" aria-label="Increase quantity">+</button>
        </div>
      </div>
      <div class="cart-line-right">
        <span class="cart-line-total">${formatPrice(product.price * qty)}</span>
        <button type="button" class="remove-btn" data-action="remove">Remove</button>
      </div>
    </li>`;

  const renderBagLine = ({ product, qty }) => `
    <li class="bag-line" data-id="${product.id}">
      <a class="bag-thumb" href="product.html?id=${product.id}" style="background:${product.bg}" aria-label="View ${escapeHtml(product.name)}">
        <img src="${product.image}" alt="" width="110" height="110" loading="lazy">
      </a>
      <div class="bag-info">
        <h3 class="bag-name"><a href="product.html?id=${product.id}">${escapeHtml(product.name)}</a></h3>
        <p class="bag-notes">${escapeHtml(product.category)} · ${escapeHtml(product.notes)}</p>
        <div class="qty qty-lg" role="group" aria-label="Quantity for ${escapeHtml(product.name)}">
          <button type="button" data-action="dec" aria-label="Decrease quantity">&minus;</button>
          <output aria-live="polite">${qty}</output>
          <button type="button" data-action="inc" aria-label="Increase quantity">+</button>
        </div>
      </div>
      <div class="bag-line-right">
        <span class="bag-line-total">${formatPrice(product.price * qty)}</span>
        <span class="bag-unit">${formatPrice(product.price)} each</span>
        <button type="button" class="remove-btn" data-action="remove">Remove</button>
      </div>
    </li>`;

  const renderCart = () => {
    const lines = cartLines();
    const sub = subtotal();
    const empty = lines.length === 0;
    const count = itemCount();
    const shipping = empty
      ? "—"
      : isFree(sub)
        ? "Free"
        : "Calculated at checkout";

    // Drawer
    if (itemsEl) {
      itemsEl.hidden = empty;
      itemsEl.innerHTML = lines.map(renderLine).join("");
    }
    if (emptyEl) emptyEl.hidden = !empty;
    if (checkoutBtn) checkoutBtn.disabled = empty;
    if (subtotalEl) subtotalEl.textContent = formatPrice(sub);
    if (shippingEl) shippingEl.textContent = shipping;
    if (totalEl) totalEl.textContent = formatPrice(sub);

    // Full bag page
    if (bagItemsEl) {
      bagItemsEl.hidden = empty;
      bagItemsEl.innerHTML = lines.map(renderBagLine).join("");
    }
    if (bagEmptyEl) bagEmptyEl.hidden = !empty;
    if (bagSummaryEl) bagSummaryEl.hidden = empty;
    if (bagCountEl) bagCountEl.textContent = `${count} item${count === 1 ? "" : "s"}`;
    if (bagSubtotalEl) bagSubtotalEl.textContent = formatPrice(sub);
    if (bagShippingEl) bagShippingEl.textContent = shipping;
    if (bagTotalEl) bagTotalEl.textContent = formatPrice(sub);
    if (bagCheckoutBtn) bagCheckoutBtn.disabled = empty;

    renderCheckout();
    renderBadge();
  };

  // ---- Cart actions -----------------------------------------------------------
  const setQty = (id, qty) => {
    if (qty <= 0) delete cart[id];
    else cart[id] = Math.min(qty, 99);
    saveCart();
    renderCart();
  };

  const addItem = (id, btn) => {
    const product = PRODUCT_MAP.get(id);
    if (!product) return;

    setQty(id, (cart[id] || 0) + 1);

    if (btn) {
      btn.classList.add("is-added");
      btn.textContent = "✓";
      clearTimeout(btn._resetTimer);
      btn._resetTimer = setTimeout(() => {
        btn.classList.remove("is-added");
        btn.textContent = "+";
      }, 1200);
    }
    showToast(`${product.name} added to bag.`);
  };

  if (grid) {
    grid.addEventListener("click", (e) => {
      const btn = e.target.closest(".add-btn");
      if (!btn) return;
      addItem(btn.closest(".product-card").dataset.id, btn);
    });
  }

  const handleLineAction = (e) => {
    const control = e.target.closest("[data-action]");
    if (!control) return;
    const id = control.closest("[data-id]").dataset.id;
    const current = cart[id] || 0;

    switch (control.dataset.action) {
      case "inc":
        setQty(id, current + 1);
        break;
      case "dec":
        setQty(id, current - 1);
        break;
      case "remove":
        setQty(id, 0);
        showToast(`${PRODUCT_MAP.get(id).name} removed from bag.`);
        break;
    }
  };

  if (itemsEl) itemsEl.addEventListener("click", handleLineAction);
  if (bagItemsEl) bagItemsEl.addEventListener("click", handleLineAction);

  if (bagCheckoutBtn) {
    bagCheckoutBtn.addEventListener("click", () => {
      if (cartLines().length) window.location.href = "checkout.html";
    });
  }

  if (checkoutBtn) {
    checkoutBtn.addEventListener("click", () => {
      if (cartLines().length) window.location.href = "checkout.html";
    });
  }

  if (drawerEl) drawerEl.addEventListener("show.bs.offcanvas", renderCart);

  window.addEventListener("storage", (e) => {
    if (e.key === CART_KEY) {
      cart = loadCart();
      renderCart();
    }
  });

  // ---- Product detail page (product.html) ------------------------------------
  const detailEl = document.getElementById("productDetail");
  if (detailEl) {
    const ROAST_LABEL = { light: "Light roast", medium: "Medium roast", decaf: "Decaf" };
    const params = new URLSearchParams(window.location.search);
    const product = PRODUCT_MAP.get(params.get("id"));
    const contentEl = document.getElementById("detailContent");
    const notFoundEl = document.getElementById("detailNotFound");
    const setText = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };

    if (!product) {
      if (contentEl) contentEl.hidden = true;
      if (notFoundEl) notFoundEl.hidden = false;
      document.title = "Product not found | DAYMARK";
    } else {
      let qty = 1;
      document.title = `${product.name} | DAYMARK`;
      setText("detailCrumb", product.name);
      setText("detailCategory", product.category);
      setText("detailName", product.name);
      setText("detailNotes", product.notes);
      setText("detailPrice", formatPrice(product.price));
      setText("detailRoast", ROAST_LABEL[product.roast] || "");

      const visual = document.getElementById("detailVisual");
      if (visual) visual.style.background = product.bg;
      const img = document.getElementById("detailImage");
      if (img) {
        img.src = product.image;
        img.alt = `DAYMARK ${product.name} ${product.category} coffee bag`;
      }

      const qtyOut = document.getElementById("detailQty");
      const decBtn = detailEl.querySelector('[data-detail-qty="dec"]');
      const incBtn = detailEl.querySelector('[data-detail-qty="inc"]');
      const renderQty = () => {
        if (qtyOut) qtyOut.textContent = qty;
        if (decBtn) decBtn.disabled = qty <= 1;
        if (incBtn) incBtn.disabled = qty >= 99;
      };
      renderQty();

      detailEl.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-detail-qty]");
        if (btn) {
          qty = Math.min(99, Math.max(1, qty + (btn.dataset.detailQty === "inc" ? 1 : -1)));
          renderQty();
          return;
        }
        const add = e.target.closest("#addDetailBtn");
        if (add) {
          setQty(product.id, (cart[product.id] || 0) + qty);
          add.classList.add("is-added");
          const label = add.querySelector(".btn-label");
          if (label) label.textContent = "Added to bag";
          clearTimeout(add._resetTimer);
          add._resetTimer = setTimeout(() => {
            add.classList.remove("is-added");
            if (label) label.textContent = "Add to bag";
          }, 1400);
          showToast(`${qty} × ${product.name} added to bag.`);
        }
      });
    }
  }

  // ---- Checkout page (checkout.html) ------------------------------------------
  const ckEl = document.getElementById("checkoutPage");
  function renderCheckout() {
    if (!ckEl) return;
    const lines = cartLines();
    const sub = subtotal();
    const empty = lines.length === 0;
    const count = itemCount();

    const ckEmpty = document.getElementById("ckEmpty");
    const ckContent = document.getElementById("ckContent");
    const ckItems = document.getElementById("ckItems");
    const setText = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };

    if (ckEmpty) ckEmpty.hidden = !empty;
    if (ckContent) ckContent.hidden = empty;
    if (ckItems) {
      ckItems.innerHTML = lines
        .map(
          ({ product, qty }) => `
        <li class="ck-item">
          <span class="ck-thumb" style="background:${product.bg}">
            <img src="${product.image}" alt="" width="64" height="64" loading="lazy">
            <span class="ck-qty">${qty}</span>
          </span>
          <span class="ck-item-info">
            <span class="ck-item-name">${escapeHtml(product.name)}</span>
            <span class="ck-item-notes">${escapeHtml(product.category)}</span>
          </span>
          <span class="ck-item-total">${formatPrice(product.price * qty)}</span>
        </li>`
        )
        .join("");
    }
    setText("ckCount", `${count} item${count === 1 ? "" : "s"}`);
    setText("ckSubtotal", formatPrice(sub));
    setText("ckShipping", empty ? "—" : isFree(sub) ? "Free" : "Calculated at checkout");
    setText("ckTotal", formatPrice(sub));

    const placeBtn = document.getElementById("placeOrderBtn");
    if (placeBtn) placeBtn.disabled = empty;
  }

  if (ckEl) {
    const form = document.getElementById("checkoutForm");
    if (form) {
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        if (cartLines().length === 0) {
          showToast("Your bag is empty.");
          return;
        }
        if (!form.checkValidity()) {
          form.reportValidity();
          return;
        }
        // No payment provider is connected yet, so the order is not placed.
        showToast("Payment is not connected yet. Your details were not sent.");
      });
    }
    renderCheckout();
  }

  // ---- Order confirmation page (order-confirmation.html) ----------------------
  // Reads the most recent order saved under LAST_ORDER_KEY. Nothing writes this
  // key yet because no payment provider is connected; the page shows an empty
  // state until a real order is saved there.
  const ocEl = document.getElementById("orderPage");
  if (ocEl) {
    const LAST_ORDER_KEY = "daymark-last-order";
    let order = null;
    try {
      order = JSON.parse(window.localStorage.getItem(LAST_ORDER_KEY) || "null");
    } catch {
      order = null;
    }

    const ocEmpty = document.getElementById("ocEmpty");
    const ocContent = document.getElementById("ocContent");
    const setText = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };

    const items = order && Array.isArray(order.items)
      ? order.items
          .map((i) => ({ product: PRODUCT_MAP.get(i.id), qty: Math.max(1, Math.floor(Number(i.qty)) || 1) }))
          .filter((i) => i.product)
      : [];

    if (!order || items.length === 0) {
      if (ocEmpty) ocEmpty.hidden = false;
      if (ocContent) ocContent.hidden = true;
    } else {
      if (ocEmpty) ocEmpty.hidden = true;
      if (ocContent) ocContent.hidden = false;

      const sub = items.reduce((s, { product, qty }) => s + product.price * qty, 0);
      const count = items.reduce((s, { qty }) => s + qty, 0);
      const addr = order.address || {};
      const addressLines = [
        [addr.firstName, addr.lastName].filter(Boolean).join(" "),
        addr.address,
        addr.apartment,
        [addr.city, addr.state, addr.postal].filter(Boolean).join(", "),
      ].filter(Boolean);

      setText("ocNumber", order.orderNumber ? `Order ${order.orderNumber}` : "Order confirmed");
      setText("ocEmail", order.email ? `We sent a confirmation to ${order.email}.` : "");
      setText("ocCount", `${count} item${count === 1 ? "" : "s"}`);
      setText("ocSubtotal", formatPrice(sub));
      setText("ocShipping", isFree(sub) ? "Free" : "Calculated at checkout");
      setText("ocTotal", formatPrice(sub));

      const addrEl = document.getElementById("ocAddress");
      if (addrEl) addrEl.innerHTML = addressLines.map((l) => `<span>${escapeHtml(l)}</span>`).join("");

      const itemsEl2 = document.getElementById("ocItems");
      if (itemsEl2) {
        itemsEl2.innerHTML = items
          .map(
            ({ product, qty }) => `
          <li class="oc-item">
            <a class="oc-thumb" href="product.html?id=${product.id}" style="background:${product.bg}" aria-label="View ${escapeHtml(product.name)}">
              <img src="${product.image}" alt="" width="72" height="72" loading="lazy">
            </a>
            <div class="oc-item-info">
              <a class="oc-item-name" href="product.html?id=${product.id}">${escapeHtml(product.name)}</a>
              <span class="oc-item-notes">${qty} × ${formatPrice(product.price)}</span>
            </div>
            <span class="oc-item-total">${formatPrice(product.price * qty)}</span>
          </li>`
          )
          .join("");
      }
    }
  }

  // ---- Reveal the rest of the page -------------------------------------------
  observeReveals(document);

  // ---- Header shadow on scroll ------------------------------------------------
  const header = document.querySelector(".site-header");
  const onScroll = () => header && header.classList.toggle("is-scrolled", window.scrollY > 8);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // ---- Close mobile menu after tapping a link ---------------------------------
  const navCollapse = document.getElementById("mainNav");
  const closeMobileMenu = () => {
    if (navCollapse && navCollapse.classList.contains("show") && window.bootstrap) {
      bootstrap.Collapse.getOrCreateInstance(navCollapse).hide();
    }
  };
  document.querySelectorAll("#mainNav .nav-link, #mainNav .bag-link").forEach((el) =>
    el.addEventListener("click", closeMobileMenu)
  );

  // ---- Footer year ------------------------------------------------------------
  const yearEl = document.getElementById("year");
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  // ---- Initial paint ----------------------------------------------------------
  renderCart();
})();
