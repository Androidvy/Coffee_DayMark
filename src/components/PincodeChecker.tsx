import { FormEvent, useEffect, useState } from "react";
import { MapPin, PackageCheck, Truck } from "lucide-react";
import type { ShippingCalculationResult } from "../../shared/shippingTypes";
import { formatPrice, formatWeightGrams } from "../data/products";
import { useCart } from "../context/CartContext";
import { checkPincodeApi } from "../services/shippingApi";

interface PincodeCheckerProps {
  items?: { id: string; qty: number }[];
  compact?: boolean;
  heading?: string;
}

export function PincodeChecker({
  items,
  compact = false,
  heading = "Check delivery & shipping charge",
}: PincodeCheckerProps) {
  const { products, cartLines, savedPincode, setSavedPincode } = useCart();
  const [pinInput, setPinInput] = useState(savedPincode);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ShippingCalculationResult | null>(null);

  useEffect(() => {
    if (savedPincode && !pinInput) {
      setPinInput(savedPincode);
    }
  }, [savedPincode, pinInput]);

  const effectiveItems =
    items && items.length > 0
      ? items
      : cartLines.length > 0
        ? cartLines.map((l) => ({ id: l.product.id, qty: l.qty }))
        : [{ id: products[0]?.id || "first-light", qty: 1 }];

  const runCheck = async (targetPin: string) => {
    const clean = targetPin.replace(/\D/g, "").slice(0, 6);
    if (!/^[1-9][0-9]{5}$/.test(clean)) {
      setResult(null);
      setError("Enter a valid 6-digit Indian PIN code (e.g. 560001, 400001, 110001).");
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const data = await checkPincodeApi({
        pincode: clean,
        items: effectiveItems,
        paymentMethod: "prepaid",
        products,
      });
      setResult(data);
      setSavedPincode(clean);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : "Could not check delivery PIN code right now.");
    } finally {
      setLoading(false);
    }
  };

  // Re-evaluate automatically when cart changes if a valid PIN result was already shown
  useEffect(() => {
    if (result && result.destinationPincode && /^[1-9][0-9]{5}$/.test(result.destinationPincode)) {
      runCheck(result.destinationPincode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(effectiveItems)]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    runCheck(pinInput);
  };

  return (
    <div className={`pin-checker${compact ? " pin-checker-compact" : ""}`}>
      <div className="pin-checker-head">
        <MapPin size={16} aria-hidden="true" />
        <span>{heading}</span>
      </div>

      <form className="pin-checker-form" onSubmit={handleSubmit} noValidate>
        <label htmlFor={compact ? "pinCheckCompact" : "pinCheckFull"} className="sr-only">
          6-digit delivery PIN code
        </label>
        <input
          id={compact ? "pinCheckCompact" : "pinCheckFull"}
          type="text"
          inputMode="numeric"
          maxLength={6}
          className="ck-input pin-checker-input"
          placeholder="Enter 6-digit PIN code"
          value={pinInput}
          onChange={(e) => setPinInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
        />
        <button
          type="submit"
          className="btn-pill btn-pill-dark pin-checker-btn"
          disabled={loading}
        >
          {loading ? "Checking…" : "Check"}
        </button>
      </form>

      {error && (
        <p className="pin-checker-msg is-error" role="alert">
          {error}
        </p>
      )}

      {result && !result.serviceable && (
        <div className="pin-checker-result is-unavailable" role="status">
          <p className="pin-result-status">Delivery unavailable for PIN {result.destinationPincode}</p>
          <p className="pin-result-sub">
            {result.unavailableReason || "We do not currently deliver to this PIN code."}
          </p>
        </div>
      )}

      {result && result.serviceable && (
        <div className="pin-checker-result is-available" role="status">
          <div className="pin-result-row">
            <span className="pin-result-status">
              <Truck size={15} aria-hidden="true" />
              {result.qualifiesForFreeShipping ? (
                <strong>FREE SHIPPING</strong>
              ) : (
                <strong>Shipping {formatPrice(result.shippingCharge)}</strong>
              )}
            </span>
            <span className="pin-result-eta">Est. delivery: {result.estimatedDeliveryLabel}</span>
          </div>

          <p className="pin-result-meta">
            <span>{result.zoneLabel}</span>
            <span> · Pickup {result.pickupPincode}</span>
            <span> · Chargeable {formatWeightGrams(result.weightBreakdown.chargeableWeightGrams)}</span>
          </p>

          {result.codAvailable ? (
            <p className="pin-result-cod">
              <PackageCheck size={14} aria-hidden="true" />
              COD available on orders up to ₹5,000 (+{formatPrice(result.courierOptions[0]?.codFee ?? 0)} COD fee)
            </p>
          ) : (
            <p className="pin-result-cod is-muted">
              Prepaid only ({result.codUnavailableReason || "COD unavailable for this PIN"})
            </p>
          )}

          {result.apiNotice && <p className="pin-result-notice">{result.apiNotice}</p>}
        </div>
      )}
    </div>
  );
}
