import { formatPrice, ROAST_LABELS } from "../data/products";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import { ArrowRightIcon } from "../components/Icons";
import { ResilientImage } from "../components/ResilientImage";

const PHILOSOPHY = [
  {
    num: "01",
    title: "Start with the bean",
    text: "Flavor is decided long before roasting. We begin with coffees that taste good on their own.",
  },
  {
    num: "02",
    title: "Source with care",
    text: "We source for sweetness and choose coffees we can talk about openly.",
  },
  {
    num: "03",
    title: "Roast in small batches",
    text: "Small batches let us taste as we go and adjust the roast until it tastes right.",
  },
  {
    num: "04",
    title: "Keep it consistent",
    text: "Every batch is roasted with the same care, so each cup tastes like the one before.",
  },
];

const SOURCING_PRINCIPLES = [
  {
    num: "01",
    title: "Start with the bean",
    text: "Flavor is decided long before roasting. We begin with coffees that taste good on their own.",
  },
  {
    num: "02",
    title: "Source for sweetness",
    text: "We source for sweetness and choose coffees we can talk about openly.",
  },
  {
    num: "03",
    title: "Honest sourcing",
    text: "We tell you what we know about each coffee, and we say so when we don't know.",
  },
  {
    num: "04",
    title: "Right on the bag",
    text: "We put everything you need to know right on the bag—origin, tasting notes, and roast profile.",
  },
];

const ROAST_PILLARS = [
  {
    num: "01",
    title: "Roast in small batches",
    text: "We roast in small batches so each coffee is handled with attention. Small batches let us taste as we go and adjust the roast until it tastes right.",
  },
  {
    num: "02",
    title: "Keep it consistent",
    text: "Every batch is roasted with the same care, so each cup tastes like the one before.",
  },
  {
    num: "03",
    title: "Quality over quantity",
    text: "We would rather roast a few coffees well than many coffees carelessly.",
  },
  {
    num: "04",
    title: "Roasted to order",
    text: "Your bag is roasted for your order, not sitting on a shelf.",
  },
];

const VALUES = [
  {
    num: "01",
    title: "Quality over quantity",
    text: "We would rather roast a few coffees well than many coffees carelessly.",
  },
  {
    num: "02",
    title: "Honest sourcing",
    text: "We tell you what we know about each coffee, and we say so when we don't know.",
  },
  {
    num: "03",
    title: "Freshness",
    text: "Roasting to order means your coffee reaches you while it still tastes its best.",
  },
  {
    num: "04",
    title: "Better everyday coffee",
    text: "Good coffee should be part of an ordinary morning, not a special occasion.",
  },
];

const BREW_STEPS = [
  {
    num: "01",
    title: "Measure your coffee",
    text: "Weigh your coffee before you grind it, so each cup is repeatable.",
  },
  {
    num: "02",
    title: "Wet the grounds",
    text: "Pour a little hot water over the grounds and let them bloom for a moment.",
  },
  {
    num: "03",
    title: "Pour, then taste",
    text: "Pour the rest slowly and evenly. Taste, then adjust the grind or pour speed next time.",
  },
];

export function ApproachPage() {
  const { navigate, products, siteContent } = useCart();
  useRevealObserver("approach");

  return (
    <main id="approachPage">
      {/* Hero */}
      <section className="approach-hero">
        <div className="dm-container">
          <div className="dm-grid-2">
            <div>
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
                <span aria-current="page">Our approach</span>
              </nav>
              <p className="eyebrow eyebrow-muted fade-up delay-1">Our Approach</p>
              <h1 className="approach-title fade-up delay-2">
                Good coffee,
                <br />
                no guesswork.
              </h1>
              <p className="approach-text approach-text-lg fade-up delay-3">
                We source for sweetness, roast in small batches, and put everything you need to know
                right on the bag.
              </p>
              <div className="benefit-hero-actions fade-up delay-3">
                <a
                  href="/shop"
                  className="btn-pill"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/shop");
                  }}
                >
                  Find your coffee
                  <ArrowRightIcon />
                </a>
                <a
                  href="#sourcing"
                  className="back-link whitespace-nowrap shrink-0"
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById("sourcing")?.scrollIntoView({ behavior: "smooth" });
                  }}
                >
                  Sourcing
                  <ArrowRightIcon />
                </a>
                <a
                  href="#roasting"
                  className="back-link whitespace-nowrap shrink-0"
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById("roasting")?.scrollIntoView({ behavior: "smooth" });
                  }}
                >
                  Roasting
                  <ArrowRightIcon />
                </a>
              </div>
            </div>

            <div>
              <div className="photo-frame photo-hero fade-in" style={{ aspectRatio: "680 / 485" }}>
                <ResilientImage
                  src="/assets/aistudio/Morning_ritual_photography_3a84bc89.webp"
                  fallbackSrc="/images/morning-ritual.svg"
                  width={680}
                  height={485}
                  loading="eager"
                  fetchPriority="high"
                  alt="A cup of DAYMARK coffee held over a warm wooden table in morning light"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Philosophy */}
      <section className="approach-section">
        <div className="dm-container">
          <div className="section-intro reveal">
            <p className="eyebrow eyebrow-muted">Our philosophy</p>
            <h2 className="section-title">Better starts at the bean.</h2>
            <p className="section-copy">
              Every cup begins with the coffee itself. We choose beans we want to drink, roast them
              with care, and share what we know so you can enjoy them at home.
            </p>
          </div>
          <ul className="dm-grid-4 principle-list">
            {PHILOSOPHY.map((item, idx) => (
              <li
                key={item.num}
                className="reveal"
                style={{ "--reveal-delay": `${idx * 0.1}s` } as React.CSSProperties}
              >
                <div className="principle-col">
                  <span className="principle-num">{item.num}</span>
                  <h3 className="principle-title">{item.title}</h3>
                  <p className="principle-text">{item.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Responsibly sourced (integrated section) */}
      <section className="approach-section approach-section-sand" id="sourcing">
        <div className="dm-container">
          <div className="dm-grid-2 items-start">
            <div className="reveal">
              <p className="eyebrow eyebrow-muted">Responsibly sourced</p>
              <h2 className="section-title">Know where it starts.</h2>
              <p className="section-copy">
                Knowing where a coffee comes from helps us choose better and explain it clearly.
                Each DAYMARK blend has its own character, shaped by the origin it comes from.
              </p>

              <p className="origin-heading">The origin lineup</p>
              <div className="origin-grid">
                {products.map((p, idx) => (
                  <div
                    key={p.id}
                    className="reveal"
                    style={{ "--reveal-delay": `${idx * 0.08}s` } as React.CSSProperties}
                  >
                    <a
                      className="origin-card"
                      href={`/product?id=${p.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        navigate(`/product?id=${p.id}`);
                      }}
                    >
                      <span className="origin-tag">{p.category}</span>
                      <span className="origin-name">{p.name}</span>
                      <span className="origin-notes">{p.notes}</span>
                    </a>
                  </div>
                ))}
              </div>
            </div>

            <div className="reveal" style={{ "--reveal-delay": ".12s" } as React.CSSProperties}>
              <div className="photo-pair">
                <div className="photo-frame photo-farm" style={{ aspectRatio: "478 / 365" }}>
                  <ResilientImage
                    src="/assets/aistudio/Coffee_farm_photography_3379d7b6.webp"
                    fallbackSrc="/images/coffee-farm.svg"
                    width={478}
                    height={365}
                    alt="Rows of coffee plants on green hillsides below misty mountains"
                    loading="lazy"
                  />
                </div>
                <div className="photo-frame photo-beans" style={{ aspectRatio: "230 / 365" }}>
                  <ResilientImage
                    src="/assets/aistudio/Green_coffee_bean_photography_3900e8ad.webp"
                    fallbackSrc="/images/green-coffee-beans.svg"
                    width={230}
                    height={365}
                    alt="Hands holding unroasted green coffee beans over a burlap sack"
                    loading="lazy"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="approach-subsection reveal">
            <p className="origin-heading" style={{ marginTop: 0 }}>
              How we choose every coffee
            </p>
            <ul className="dm-grid-4 principle-list">
              {SOURCING_PRINCIPLES.map((item, idx) => (
                <li
                  key={item.num}
                  className="reveal"
                  style={{ "--reveal-delay": `${idx * 0.08}s` } as React.CSSProperties}
                >
                  <div className="principle-col">
                    <span className="principle-num">{item.num}</span>
                    <h3 className="principle-title">{item.title}</h3>
                    <p className="principle-text">{item.text}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Small-batch roasting (integrated section) */}
      <section className="approach-section" id="roasting">
        <div className="dm-container">
          <div className="dm-grid-2">
            <div className="reveal">
              <div className="photo-frame" style={{ aspectRatio: "676 / 392" }}>
                <ResilientImage
                  src="/assets/aistudio/Small-batch_roaster_photography_1fb11278.webp"
                  fallbackSrc="/images/small-batch-roaster.svg"
                  width={676}
                  height={392}
                  alt="Roasted coffee beans tumbling out of a drum roaster"
                  loading="lazy"
                />
              </div>
            </div>

            <div className="lg:pl-6 reveal" style={{ "--reveal-delay": ".12s" } as React.CSSProperties}>
              <p className="eyebrow eyebrow-muted">Small-batch roasting</p>
              <h2 className="section-title">Roast for flavor.</h2>
              <p className="section-copy">
                We roast in small batches so each coffee is handled with attention. Small batches
                let us taste as we go and adjust the roast until it tastes right. Every bag is
                packed as 12 oz (340 g) whole bean coffee.
              </p>

              <div className="freshness">
                <p className="freshness-label">Freshness</p>
                <p className="freshness-text">{siteContent.roastScheduleNote}</p>
              </div>

              <div className="roast-panel">
                <p className="roast-panel-label">Roasted to order</p>
                <p className="roast-panel-text">
                  Your bag is roasted for your order, not sitting on a shelf.
                </p>
                <a
                  href="/shop"
                  className="back-link"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/shop");
                  }}
                >
                  See the lineup
                  <ArrowRightIcon />
                </a>
              </div>
            </div>
          </div>

          <div className="approach-subsection reveal">
            <p className="origin-heading" style={{ marginTop: 0 }}>
              In the roastery
            </p>
            <ul className="dm-grid-4 principle-list">
              {ROAST_PILLARS.map((item, idx) => (
                <li
                  key={item.num}
                  className="reveal"
                  style={{ "--reveal-delay": `${idx * 0.08}s` } as React.CSSProperties}
                >
                  <div className="principle-col">
                    <span className="principle-num">{item.num}</span>
                    <h3 className="principle-title">{item.title}</h3>
                    <p className="principle-text">{item.text}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="approach-subsection reveal">
            <div className="section-intro">
              <p className="eyebrow eyebrow-muted">Roast lineup</p>
              <h3 className="section-title" style={{ fontSize: "clamp(1.75rem, 3.2vw, 2.5rem)" }}>
                Four coffees, three roast profiles.
              </h3>
              <p className="section-copy">
                We keep our lineup focused so every coffee receives the same attention—from light
                and bright single-origin roasts to balanced medium blends and decaf.
              </p>
            </div>

            <div className="roast-cards-grid roast-cards-grid-4">
              {products.map((product) => (
                <a
                  key={product.id}
                  href={`/product?id=${product.id}`}
                  className="roast-card"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(`/product?id=${product.id}`);
                  }}
                >
                  <div>
                    <div className="roast-card-top">
                      <span className="origin-tag" style={{ marginBottom: 0 }}>
                        {ROAST_LABELS[product.roast]}
                      </span>
                      <span className="roast-card-price">{formatPrice(product.price)}</span>
                    </div>
                    <h4 className="origin-name" style={{ margin: ".35rem 0 .25rem" }}>
                      {product.name}
                    </h4>
                    <p className="origin-notes" style={{ margin: 0 }}>
                      {product.category} · {product.notes}
                    </p>
                  </div>
                  <span className="back-link" style={{ marginTop: "1rem", minHeight: "36px" }}>
                    View coffee
                    <ArrowRightIcon />
                  </span>
                </a>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Pour-over guide */}
      <section className="approach-section approach-section-sand">
        <div className="dm-container">
          <div className="dm-grid-2">
            <div className="reveal">
              <div className="photo-frame" style={{ aspectRatio: "600 / 326" }}>
                <ResilientImage
                  src="/images/brewing.svg"
                  fallbackSrc="/images/brewing.svg"
                  width={600}
                  height={326}
                  alt="Pour-over coffee being brewed with a gooseneck kettle in warm sunlight"
                  loading="lazy"
                />
              </div>
            </div>

            <div className="lg:pl-6 reveal" style={{ "--reveal-delay": ".12s" } as React.CSSProperties}>
              <p className="eyebrow eyebrow-muted">Coffee made simple</p>
              <h2 className="section-title">A pour-over, step by step.</h2>
              <p className="section-copy">
                A pour-over is a simple way to taste a coffee clearly. Three steps are all it takes.
              </p>

              <ol className="steps">
                {BREW_STEPS.map((step) => (
                  <li className="step" key={step.num}>
                    <span className="step-num">{step.num}</span>
                    <div>
                      <h3 className="step-title">{step.title}</h3>
                      <p className="step-text">{step.text}</p>
                    </div>
                  </li>
                ))}
              </ol>

              <div className="brew-tip brew-tip-light">
                <p className="brew-tip-label">Dial it in</p>
                <p className="brew-tip-text">
                  If the cup tastes sour, try a finer grind or slower pour. If it tastes bitter, try
                  a coarser grind or a faster pour.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Brand values */}
      <section className="approach-section">
        <div className="dm-container">
          <div className="section-intro reveal">
            <p className="eyebrow eyebrow-muted">What guides Daymark</p>
            <h2 className="section-title">Our values.</h2>
          </div>
          <ul className="dm-grid-4 principle-list">
            {VALUES.map((item, idx) => (
              <li
                key={item.num}
                className="reveal"
                style={{ "--reveal-delay": `${idx * 0.1}s` } as React.CSSProperties}
              >
                <div className="principle-col">
                  <span className="principle-num">{item.num}</span>
                  <h3 className="principle-title">{item.title}</h3>
                  <p className="principle-text">{item.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Shop invitation */}
      <section className="approach-invite">
        <div className="dm-container">
          <div className="approach-invite-grid reveal">
            <div>
              <p className="eyebrow eyebrow-muted">Shop the Daymark lineup</p>
              <h2 className="invite-title">Find your new regular.</h2>
              <p className="invite-copy">
                Four distinct coffees, roasted fresh and packed for your morning ritual.
              </p>
            </div>
            <div className="approach-invite-cta">
              <a
                href="/shop"
                className="btn-pill"
                onClick={(e) => {
                  e.preventDefault();
                  navigate("/shop");
                }}
              >
                Shop coffee
                <ArrowRightIcon />
              </a>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
