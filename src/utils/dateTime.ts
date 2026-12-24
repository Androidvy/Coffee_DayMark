/**
 * Shared Asia/Kolkata (IST) Date, Time & Activity Timestamp Utilities.
 * Zero external dependencies — uses standard Intl.DateTimeFormat for exact
 * weekday, 12-hour time with seconds, and +05:30 ISO representation.
 * Never fabricates a missing timestamp: returns "Not Available" for empty/invalid inputs.
 */

export const IST_TIMEZONE = "Asia/Kolkata";
export const IST_TIMEZONE_LABEL = "Asia/Kolkata (IST)";
export const IST_OFFSET_MS = 330 * 60 * 1000; // UTC+05:30
export const NOT_AVAILABLE = "Not Available";

export type TimestampInput =
  | string
  | number
  | Date
  | { toMillis?: () => number; toDate?: () => Date; seconds?: number; nanoseconds?: number }
  | null
  | undefined;

export type DateRangePreset =
  | "all"
  | "today"
  | "yesterday"
  | "last_7"
  | "last_30"
  | "custom";

export interface FormattedIstFull {
  date: string;
  day: string;
  time: string;
  seconds: string;
  timezone: string;
  isoIst: string;
  available: boolean;
}

/**
 * Safely extracts epoch milliseconds from ISO strings, Date objects, epoch ms,
 * or Firestore Timestamp-like objects. Returns null when missing/invalid.
 */
export function parseTimestampMs(value: TimestampInput): number | null {
  if (value === null || value === undefined || value === "") return null;

  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    // Heuristic: values under 1e11 are treated as Unix seconds (before year 5138 if ms would be 1973).
    return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
  }

  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : null;
  }

  if (typeof value === "object") {
    if (typeof value.toMillis === "function") {
      try {
        const ms = value.toMillis();
        return Number.isFinite(ms) ? ms : null;
      } catch {
        return null;
      }
    }
    if (typeof value.toDate === "function") {
      try {
        const ms = value.toDate().getTime();
        return Number.isFinite(ms) ? ms : null;
      } catch {
        return null;
      }
    }
    if (typeof value.seconds === "number" && Number.isFinite(value.seconds)) {
      const nanos =
        typeof value.nanoseconds === "number" && Number.isFinite(value.nanoseconds)
          ? value.nanoseconds
          : 0;
      return Math.round(value.seconds * 1000 + nanos / 1e6);
    }
  }

  return null;
}

const istDateLongFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: IST_TIMEZONE,
  day: "2-digit",
  month: "long",
  year: "numeric",
});

const istDateShortFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: IST_TIMEZONE,
  day: "2-digit",
  month: "short",
  year: "numeric",
});

const istWeekdayFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: IST_TIMEZONE,
  weekday: "long",
});

const istTimePartsFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: IST_TIMEZONE,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: true,
});

const istKeyPartsFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: IST_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function extractTimeParts(ms: number): {
  hour: string;
  minute: string;
  second: string;
  dayPeriod: string;
} {
  const parts = istTimePartsFmt.formatToParts(new Date(ms));
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  return {
    hour: (map.hour || "00").padStart(2, "0"),
    minute: (map.minute || "00").padStart(2, "0"),
    second: (map.second || "00").padStart(2, "0"),
    dayPeriod: (map.dayPeriod || "").toUpperCase(),
  };
}

/** e.g. "24 December 2026" */
export function formatIstDate(value: TimestampInput): string {
  const ms = parseTimestampMs(value);
  if (ms === null) return NOT_AVAILABLE;
  return istDateLongFmt.format(new Date(ms));
}

/** e.g. "24 Dec 2026" */
export function formatIstDateShort(value: TimestampInput): string {
  const ms = parseTimestampMs(value);
  if (ms === null) return NOT_AVAILABLE;
  return istDateShortFmt.format(new Date(ms));
}

/** e.g. "Thursday" */
export function formatIstDay(value: TimestampInput): string {
  const ms = parseTimestampMs(value);
  if (ms === null) return NOT_AVAILABLE;
  return istWeekdayFmt.format(new Date(ms));
}

/** e.g. "03:48:25 PM" */
export function formatIstTime(value: TimestampInput): string {
  const ms = parseTimestampMs(value);
  if (ms === null) return NOT_AVAILABLE;
  const { hour, minute, second, dayPeriod } = extractTimeParts(ms);
  return `${hour}:${minute}:${second} ${dayPeriod}`.trim();
}

/** e.g. "25" */
export function formatIstSeconds(value: TimestampInput): string {
  const ms = parseTimestampMs(value);
  if (ms === null) return NOT_AVAILABLE;
  return extractTimeParts(ms).second;
}

/** e.g. "2026-12-24T15:48:25.000+05:30" */
export function formatIstIsoOffset(value: TimestampInput): string {
  const ms = parseTimestampMs(value);
  if (ms === null) return NOT_AVAILABLE;
  const shifted = new Date(ms + IST_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const mo = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  const h = String(shifted.getUTCHours()).padStart(2, "0");
  const mi = String(shifted.getUTCMinutes()).padStart(2, "0");
  const s = String(shifted.getUTCSeconds()).padStart(2, "0");
  const millis = String(shifted.getUTCMilliseconds()).padStart(3, "0");
  return `${y}-${mo}-${d}T${h}:${mi}:${s}.${millis}+05:30`;
}

/** e.g. "24 December 2026, Thursday, 03:48:25 PM IST" */
export function formatIstDateTime(value: TimestampInput): string {
  const ms = parseTimestampMs(value);
  if (ms === null) return NOT_AVAILABLE;
  return `${formatIstDate(ms)}, ${formatIstDay(ms)}, ${formatIstTime(ms)} IST`;
}

/** e.g. "24 Dec 2026 · 03:48:25 PM IST" */
export function formatIstCompact(value: TimestampInput): string {
  const ms = parseTimestampMs(value);
  if (ms === null) return NOT_AVAILABLE;
  return `${formatIstDateShort(ms)} · ${formatIstTime(ms)} IST`;
}

/** e.g. "Thursday · 24 Dec 2026 · 03:48:25 PM IST" */
export function formatIstActivityStamp(value: TimestampInput): string {
  const ms = parseTimestampMs(value);
  if (ms === null) return NOT_AVAILABLE;
  return `${formatIstDay(ms)} · ${formatIstDateShort(ms)} · ${formatIstTime(ms)} IST`;
}

/** Returns structured IST breakdown with full precision and timezone label. */
export function formatIstFull(value: TimestampInput): FormattedIstFull {
  const ms = parseTimestampMs(value);
  if (ms === null) {
    return {
      date: NOT_AVAILABLE,
      day: NOT_AVAILABLE,
      time: NOT_AVAILABLE,
      seconds: NOT_AVAILABLE,
      timezone: IST_TIMEZONE_LABEL,
      isoIst: NOT_AVAILABLE,
      available: false,
    };
  }
  const parts = extractTimeParts(ms);
  return {
    date: formatIstDate(ms),
    day: formatIstDay(ms),
    time: `${parts.hour}:${parts.minute}:${parts.second} ${parts.dayPeriod}`.trim(),
    seconds: parts.second,
    timezone: IST_TIMEZONE_LABEL,
    isoIst: formatIstIsoOffset(ms),
    available: true,
  };
}

/** Returns "YYYY-MM-DD" in Asia/Kolkata timezone, or "" when invalid. */
export function getIstDateKey(value: TimestampInput): string {
  const ms = parseTimestampMs(value);
  if (ms === null) return "";
  const parts = istKeyPartsFmt.formatToParts(new Date(ms));
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  if (!map.year || !map.month || !map.day) return "";
  return `${map.year}-${map.month}-${map.day}`;
}

function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return "";
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + deltaDays));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Checks whether a timestamp falls within an IST calendar-day preset range.
 * For "today", "yesterday", "last_7", "last_30", and "custom", missing timestamps
 * return false (never falsely matched).
 */
export function isWithinIstDatePreset(
  value: TimestampInput,
  preset: DateRangePreset,
  customStart?: string,
  customEnd?: string,
  nowMs: number = Date.now(),
): boolean {
  if (preset === "all") return true;
  const key = getIstDateKey(value);
  if (!key) return false;

  const todayKey = getIstDateKey(nowMs);
  if (!todayKey) return false;

  if (preset === "today") return key === todayKey;
  if (preset === "yesterday") return key === addDaysToDateKey(todayKey, -1);
  if (preset === "last_7") {
    const startKey = addDaysToDateKey(todayKey, -6);
    return key >= startKey && key <= todayKey;
  }
  if (preset === "last_30") {
    const startKey = addDaysToDateKey(todayKey, -29);
    return key >= startKey && key <= todayKey;
  }
  if (preset === "custom") {
    const start = (customStart || "").trim();
    const end = (customEnd || "").trim();
    if (start && key < start) return false;
    if (end && key > end) return false;
    return true;
  }
  return true;
}
