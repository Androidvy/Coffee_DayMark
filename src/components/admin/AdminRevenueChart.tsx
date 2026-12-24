import { useMemo, useState } from "react";
import { BarChart3 } from "lucide-react";
import { formatPrice } from "../../data/products";
import type { AdminOrderRecord } from "../../services/firebaseStore";

import { getIstDateKey } from "../../utils/dateTime";

export type ChartGranularity = "daily" | "weekly" | "monthly";
export type ChartMetric = "revenue" | "orders";

interface ChartBucket {
  key: string;
  label: string;
  fullLabel: string;
  revenue: number;
  orders: number;
}

function keyToUtcNoon(dateKey: string): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1, 12, 0, 0));
}

function utcNoonToKey(dt: Date): string {
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function startOfIstIsoWeek(dateKey: string): Date {
  const day = keyToUtcNoon(dateKey);
  const offset = (day.getUTCDay() + 6) % 7; // Mon = 0 .. Sun = 6
  day.setUTCDate(day.getUTCDate() - offset);
  return day;
}

const fmtUtcShortDay = new Intl.DateTimeFormat("en-IN", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
});

const fmtUtcFullDay = new Intl.DateTimeFormat("en-IN", {
  timeZone: "UTC",
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});

const fmtUtcRangeEnd = new Intl.DateTimeFormat("en-IN", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  year: "numeric",
});

const fmtUtcMonthShort = new Intl.DateTimeFormat("en-IN", {
  timeZone: "UTC",
  month: "short",
});

const fmtUtcMonthFull = new Intl.DateTimeFormat("en-IN", {
  timeZone: "UTC",
  month: "long",
  year: "numeric",
});

function buildBuckets(orders: AdminOrderRecord[], granularity: ChartGranularity): ChartBucket[] {
  const todayIstKey = getIstDateKey(Date.now());
  const buckets: ChartBucket[] = [];
  const map = new Map<string, ChartBucket>();

  if (granularity === "daily") {
    const todayNoon = keyToUtcNoon(todayIstKey);
    for (let i = 13; i >= 0; i--) {
      const dt = new Date(todayNoon);
      dt.setUTCDate(todayNoon.getUTCDate() - i);
      const key = utcNoonToKey(dt);
      const bucket: ChartBucket = {
        key,
        label: fmtUtcShortDay.format(dt).replace(" ", "\u00A0"),
        fullLabel: `${fmtUtcFullDay.format(dt)} (IST)`,
        revenue: 0,
        orders: 0,
      };
      buckets.push(bucket);
      map.set(key, bucket);
    }
    orders.forEach((order) => {
      const key = getIstDateKey(order.createdAt);
      if (!key) return;
      const b = map.get(key);
      if (b) {
        b.revenue += order.finalTotal || 0;
        b.orders += 1;
      }
    });
  } else if (granularity === "weekly") {
    const thisWeek = startOfIstIsoWeek(todayIstKey);
    for (let i = 7; i >= 0; i--) {
      const ws = new Date(thisWeek);
      ws.setUTCDate(thisWeek.getUTCDate() - i * 7);
      const we = new Date(ws);
      we.setUTCDate(ws.getUTCDate() + 6);
      const key = utcNoonToKey(ws);
      const bucket: ChartBucket = {
        key,
        label: fmtUtcShortDay.format(ws).replace(" ", "\u00A0"),
        fullLabel: `${fmtUtcShortDay.format(ws)} – ${fmtUtcRangeEnd.format(we)} (IST)`,
        revenue: 0,
        orders: 0,
      };
      buckets.push(bucket);
      map.set(key, bucket);
    }
    orders.forEach((order) => {
      const orderKey = getIstDateKey(order.createdAt);
      if (!orderKey) return;
      const ws = startOfIstIsoWeek(orderKey);
      const key = utcNoonToKey(ws);
      const b = map.get(key);
      if (b) {
        b.revenue += order.finalTotal || 0;
        b.orders += 1;
      }
    });
  } else {
    const [curYear, curMonth] = todayIstKey.split("-").map(Number);
    for (let i = 5; i >= 0; i--) {
      const dt = new Date(Date.UTC(curYear, (curMonth || 1) - 1 - i, 1, 12, 0, 0));
      const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
      const bucket: ChartBucket = {
        key,
        label: fmtUtcMonthShort.format(dt),
        fullLabel: `${fmtUtcMonthFull.format(dt)} (IST)`,
        revenue: 0,
        orders: 0,
      };
      buckets.push(bucket);
      map.set(key, bucket);
    }
    orders.forEach((order) => {
      const orderKey = getIstDateKey(order.createdAt);
      if (!orderKey) return;
      const key = orderKey.slice(0, 7);
      const b = map.get(key);
      if (b) {
        b.revenue += order.finalTotal || 0;
        b.orders += 1;
      }
    });
  }

  return buckets;
}

export function AdminRevenueChart({
  orders,
  loading,
}: {
  orders: AdminOrderRecord[];
  loading: boolean;
}) {
  const [granularity, setGranularity] = useState<ChartGranularity>("weekly");
  const [metric, setMetric] = useState<ChartMetric>("revenue");
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const chartData = useMemo(() => {
    const buckets = buildBuckets(orders, granularity);
    const maxVal = Math.max(
      1,
      ...buckets.map((b) => (metric === "revenue" ? b.revenue : b.orders))
    );
    const totalRevenue = buckets.reduce((sum, b) => sum + b.revenue, 0);
    const totalOrders = buckets.reduce((sum, b) => sum + b.orders, 0);
    let peakKey = "";
    let peakVal = 0;
    buckets.forEach((b) => {
      const v = metric === "revenue" ? b.revenue : b.orders;
      if (v > peakVal) {
        peakVal = v;
        peakKey = b.key;
      }
    });
    return { buckets, maxVal, totalRevenue, totalOrders, peakKey, hasData: totalOrders > 0 };
  }, [orders, granularity, metric]);

  const activeBucket = useMemo(
    () => chartData.buckets.find((b) => b.key === activeKey) || null,
    [chartData.buckets, activeKey]
  );

  const rangeLabel =
    granularity === "daily"
      ? "Last 14 days"
      : granularity === "weekly"
        ? "Last 8 weeks"
        : "Last 6 months";

  return (
    <section className="admin-panel" aria-label="Revenue and orders analytics">
      <div className="admin-panel-head">
        <div>
          <h2 className="admin-panel-title">Revenue &amp; Orders</h2>
          <p className="admin-panel-sub">
            {rangeLabel} &middot;{" "}
            <span className="tabular-nums font-semibold text-[#26231B]">
              {formatPrice(chartData.totalRevenue)}
            </span>{" "}
            across{" "}
            <span className="tabular-nums font-semibold text-[#26231B]">
              {chartData.totalOrders}
            </span>{" "}
            {chartData.totalOrders === 1 ? "order" : "orders"}
          </p>
        </div>

        <div className="admin-chart-controls">
          <div className="admin-seg-switch" role="group" aria-label="Chart timeframe">
            {(["daily", "weekly", "monthly"] as ChartGranularity[]).map((g) => (
              <button
                key={g}
                type="button"
                className={granularity === g ? "is-active" : ""}
                onClick={() => {
                  setGranularity(g);
                  setActiveKey(null);
                }}
              >
                {g === "daily" ? "Daily" : g === "weekly" ? "Weekly" : "Monthly"}
              </button>
            ))}
          </div>

          <div className="admin-seg-switch" role="group" aria-label="Chart metric">
            <button
              type="button"
              className={metric === "revenue" ? "is-active" : ""}
              onClick={() => setMetric("revenue")}
            >
              Revenue
            </button>
            <button
              type="button"
              className={metric === "orders" ? "is-active" : ""}
              onClick={() => setMetric("orders")}
            >
              Orders
            </button>
          </div>
        </div>
      </div>

      {/* Live interactive selection bar */}
      <div className="admin-chart-tooltip-bar" aria-live="polite">
        {activeBucket ? (
          <span>
            <strong>{activeBucket.fullLabel}:</strong>{" "}
            <span className="tabular-nums">{formatPrice(activeBucket.revenue)}</span> &middot;{" "}
            <span className="tabular-nums">{activeBucket.orders}</span>{" "}
            {activeBucket.orders === 1 ? "order" : "orders"}
          </span>
        ) : chartData.hasData ? (
          <span>Hover or tap any bar to inspect revenue and order volume for that period.</span>
        ) : (
          <span>No orders recorded in this period yet.</span>
        )}
      </div>

      {loading && orders.length === 0 ? (
        <div className="admin-chart-skeleton" aria-busy="true" aria-label="Loading chart">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div className="admin-skel-bar" key={idx} style={{ height: `${30 + ((idx * 17) % 60)}%` }} />
          ))}
        </div>
      ) : !chartData.hasData ? (
        <div className="admin-empty-compact">
          <BarChart3 size={28} strokeWidth={1.6} aria-hidden="true" />
          <p className="mb-0">
            No orders found for {rangeLabel.toLowerCase()}. Switch timeframe or wait for new checkout orders.
          </p>
        </div>
      ) : (
        <div className="admin-chart-scroll">
          <div
            key={`${granularity}-${metric}`}
            className="admin-chart-bars"
            style={{
              gridTemplateColumns: `repeat(${chartData.buckets.length}, minmax(${granularity === "daily" ? "38px" : "48px"}, 1fr))`,
            }}
          >
            {chartData.buckets.map((bar, idx) => {
              const val = metric === "revenue" ? bar.revenue : bar.orders;
              const heightPct =
                val > 0 ? Math.max(10, Math.round((val / chartData.maxVal) * 100)) : 4;
              const isPeak = val > 0 && bar.key === chartData.peakKey;
              const isSelected = activeKey === bar.key;
              return (
                <button
                  key={bar.key}
                  type="button"
                  className={`admin-chart-col${isSelected ? " is-selected" : ""}`}
                  style={{ "--bar-idx": idx } as React.CSSProperties}
                  onMouseEnter={() => setActiveKey(bar.key)}
                  onFocus={() => setActiveKey(bar.key)}
                  onMouseLeave={() => setActiveKey((cur) => (cur === bar.key ? null : cur))}
                  onClick={() => setActiveKey(bar.key)}
                  aria-label={`${bar.fullLabel}: ${formatPrice(bar.revenue)}, ${bar.orders} orders`}
                >
                  <span className="admin-chart-val tabular-nums">
                    {val > 0
                      ? metric === "revenue"
                        ? val >= 1000
                          ? `₹${(val / 1000).toFixed(1).replace(/\.0$/, "")}k`
                          : formatPrice(val)
                        : val
                      : ""}
                  </span>
                  <div className="admin-chart-track">
                    <div
                      className={`admin-chart-fill${isPeak ? " is-peak" : ""}${val === 0 ? " is-empty" : ""}${isSelected ? " is-selected" : ""}`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                  <span className="admin-chart-day">{bar.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
