/**
 * Admin Analytics — pure logic for the /admin/analytics dashboard.
 *
 * No DOM, no fetch, no globals: everything here is deterministic and unit
 * tested (src/lib/admin-analytics.test.ts). The .astro page only renders
 * the strings/geometry produced here.
 *
 * API contracts are frozen by the feature spec:
 * - S9  GET /api/admin/analytics/overview?days=7|30|90
 * - S10 GET /api/admin/analytics/products?days=7|30|90
 * - S11 missing credentials → HTTP 200, configured:false, block null + name in degraded
 */

// ─── Days window (S9/S10) ───────────────────────────────────

/** Supported query windows, exactly as the backend accepts them. */
export const ANALYTICS_DAYS = [7, 30, 90] as const;
export type AnalyticsDays = (typeof ANALYTICS_DAYS)[number];
export const DEFAULT_ANALYTICS_DAYS: AnalyticsDays = 30;

/**
 * Normalize any incoming `days` value into a supported window.
 * Empty/garbage falls back to the default; a number outside the set is
 * clamped to the nearest supported window (ties go to the smaller one).
 */
export function normalizeDays(value: unknown): AnalyticsDays {
  const parsed =
    typeof value === "number" ? value : Number.parseInt(String(value ?? "").trim(), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_ANALYTICS_DAYS;

  const supported: readonly number[] = ANALYTICS_DAYS;
  if (supported.includes(parsed)) return parsed as AnalyticsDays;

  return ANALYTICS_DAYS.reduce<AnalyticsDays>(
    (best, candidate) =>
      Math.abs(candidate - parsed) < Math.abs(best - parsed) ? candidate : best,
    DEFAULT_ANALYTICS_DAYS
  );
}

/** `days=30` — the query string fragment both endpoints share. */
export function buildDaysQuery(days: unknown): string {
  return `days=${normalizeDays(days)}`;
}

/** Full admin endpoint URL for one of the two analytics reads. */
export function buildAnalyticsUrl(
  baseUrl: string,
  endpoint: "overview" | "products",
  days: unknown
): string {
  const base = (baseUrl || "").trim().replace(/\/+$/, "");
  return `${base}/api/admin/analytics/${endpoint}?${buildDaysQuery(days)}`;
}

// ─── Dates (always UTC calendar days) ───────────────────────

function toDate(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === "number") {
    const fromNumber = new Date(value);
    return Number.isNaN(fromNumber.getTime()) ? null : fromNumber;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** `YYYY-MM-DD` for the API date, read in UTC so it never shifts. */
export function utcDay(value: unknown): string {
  const date = toDate(value);
  if (!date) return "";
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/** `01/05` (or `01/05/2024`) from the UTC calendar day. */
export function formatDayLabel(
  value: unknown,
  options: { withYear?: boolean } = {}
): string {
  const date = toDate(value);
  if (!date) return "";
  const day = `${pad2(date.getUTCDate())}/${pad2(date.getUTCMonth() + 1)}`;
  return options.withYear ? `${day}/${date.getUTCFullYear()}` : day;
}

export interface DateRange {
  from: string;
  to: string;
  days: AnalyticsDays;
}

/**
 * Inclusive UTC range ending today: `from` is `days - 1` days before `to`.
 * `now` is injectable so tests stay deterministic.
 */
export function buildDateRange(days: unknown, now: Date | string = new Date()): DateRange {
  const normalized = normalizeDays(days);
  const end = toDate(now) ?? new Date();
  const endUtcMidnight = Date.UTC(
    end.getUTCFullYear(),
    end.getUTCMonth(),
    end.getUTCDate()
  );
  const start = new Date(endUtcMidnight - (normalized - 1) * 86_400_000);
  return { from: utcDay(start), to: utcDay(end), days: normalized };
}

// ─── Number / amount formatting ─────────────────────────────

const round1 = (value: number): number => Math.round(value * 10) / 10;
const round2 = (value: number): number => Math.round(value * 100) / 100;
const finiteOrZero = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;
const clamp = (value: number, min: number, max: number): number =>
  value < min ? min : value > max ? max : value;

/** Thousands separators with dots: 1250000 → "1.250.000". */
export function formatInteger(value: unknown): string {
  const rounded = Math.round(finiteOrZero(value));
  const digits = String(Math.abs(rounded));
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return rounded < 0 ? `-${grouped}` : grouped;
}

/** Guaraní amounts are integers: "₲ 1.250.000". */
export function formatGuaranies(value: unknown): string {
  return `₲ ${formatInteger(value)}`;
}

/** One decimal, comma separator, dash when unknown: "45,5%". */
export function formatPercent(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `${value.toFixed(1).replace(".", ",")}%`;
}

/** Web Vitals: CLS is unitless, the rest are milliseconds. */
export function formatVitalValue(metric: string, value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  if ((metric || "").toUpperCase() === "CLS") {
    return value.toFixed(2).replace(".", ",");
  }
  return `${formatInteger(value)} ms`;
}

/**
 * S9 `conversion` values are ratios in 0..1, and only ratios. A value above 1
 * is out of contract, so it renders as 100% — an implausible enough number to
 * be visible — instead of being silently reinterpreted as a percentage, which
 * would make a backend regression look plausible.
 */
export function ratioToPercent(ratio: number | null | undefined): number {
  if (typeof ratio !== "number" || !Number.isFinite(ratio) || ratio < 0) return 0;
  return round1(Math.min(1, ratio) * 100);
}

// ─── S9 funnel ──────────────────────────────────────────────

export interface FunnelStepApi {
  name: string;
  events: number;
  sessions: number;
}

export interface FunnelBlock {
  steps?: FunnelStepApi[];
  conversion?: { viewToCart?: number | null; cartToCheckout?: number | null };
}

export interface FunnelStepView extends FunnelStepApi {
  /** Percentage of the previous step's events; null for the first step. */
  conversionFromPrevious: number | null;
}

/**
 * Turn the S9 funnel into display rows. Step-to-step conversion is computed
 * from the event counts; a previous step with 0 events yields 0, never NaN.
 */
export function buildFunnelSteps(
  funnel: FunnelBlock | null | undefined
): FunnelStepView[] {
  const steps = Array.isArray(funnel?.steps) ? funnel.steps : [];
  return steps.map((step, index) => {
    const events = finiteOrZero(step?.events);
    const sessions = finiteOrZero(step?.sessions);
    const name = typeof step?.name === "string" ? step.name : "";

    if (index === 0) {
      return { name, events, sessions, conversionFromPrevious: null };
    }

    const previousEvents = finiteOrZero(steps[index - 1]?.events);
    // Capped at 100 because a session can legitimately skip a step (a deep link
    // straight to add-to-cart), which makes the event ratio exceed 1. The
    // summary line in the same panel uses clamped session ratios, so an
    // uncapped step row would contradict it.
    const conversion =
      previousEvents > 0
        ? Math.min(100, round1((events / previousEvents) * 100))
        : 0;
    return { name, events, sessions, conversionFromPrevious: conversion };
  });
}

/** S9 `conversion` ratios rendered as percentages. */
export function funnelConversions(
  funnel: FunnelBlock | null | undefined
): { viewToCart: number; cartToCheckout: number } {
  return {
    viewToCart: ratioToPercent(funnel?.conversion?.viewToCart),
    cartToCheckout: ratioToPercent(funnel?.conversion?.cartToCheckout),
  };
}

// ─── S10 products ───────────────────────────────────────────

export interface ProductApi {
  slug: string;
  name: string;
  views: number;
  adds: number;
  unitsSold: number;
  revenue: number;
  viewToCart?: number | null;
  cartToSold?: number | null;
}

export interface ProductView extends ProductApi {
  /** Recomputed locally as a percentage so the table never shows NaN. */
  viewToCart: number;
  cartToSold: number;
}

export interface ProductConversions {
  viewToCart: number;
  cartToSold: number;
}

/** views→cart and cart→sold as percentages; 0 instead of NaN on a zero denominator. */
export function computeProductConversions(
  counts: Pick<ProductApi, "views" | "adds" | "unitsSold">
): ProductConversions {
  const views = finiteOrZero(counts?.views);
  const adds = finiteOrZero(counts?.adds);
  const unitsSold = finiteOrZero(counts?.unitsSold);

  return {
    viewToCart: views > 0 ? round1((adds / views) * 100) : 0,
    cartToSold: adds > 0 ? round1((unitsSold / adds) * 100) : 0,
  };
}

/** Add the computed conversions to every product row, preserving API order. */
export function decorateProducts(
  products: ProductApi[] | null | undefined
): ProductView[] {
  if (!Array.isArray(products)) return [];
  return products.map((product) => {
    const views = finiteOrZero(product?.views);
    const adds = finiteOrZero(product?.adds);
    const unitsSold = finiteOrZero(product?.unitsSold);
    return {
      slug: typeof product?.slug === "string" ? product.slug : "",
      name: typeof product?.name === "string" ? product.name : "",
      views,
      adds,
      unitsSold,
      revenue: finiteOrZero(product?.revenue),
      ...computeProductConversions({ views, adds, unitsSold }),
    };
  });
}

/** Copy sorted by views, then revenue, then slug — all descending/ascending as
 * the backend does, so a tie cannot depend on sort stability. */
export function rankProducts(products: ProductApi[] | null | undefined): ProductView[] {
  return decorateProducts(products).sort(
    (a, b) =>
      b.views - a.views ||
      b.revenue - a.revenue ||
      a.slug.localeCompare(b.slug)
  );
}

// ─── SVG series geometry ────────────────────────────────────

const nonNegative = (value: unknown): number =>
  Math.max(0, finiteOrZero(value));

function seriesScale(values: number[], maxValue?: number): number {
  if (typeof maxValue === "number" && Number.isFinite(maxValue) && maxValue > 0) {
    return maxValue;
  }
  return values.reduce((max, value) => (value > max ? value : max), 0);
}

/**
 * `<polyline points>` for a numeric series inside `width` × `height`.
 * Empty series → "" (no path). All-zero series → flat baseline (no NaN).
 * Coordinates are rounded to 2 decimals so the markup is stable.
 */
export function buildPolylinePoints(
  values: number[],
  width: number,
  height: number,
  maxValue?: number
): string {
  if (!Array.isArray(values) || values.length === 0) return "";
  if (!(width > 0) || !(height > 0)) return "";

  const clean = values.map(nonNegative);
  const max = seriesScale(clean, maxValue);
  const lastIndex = clean.length - 1;

  return clean
    .map((value, index) => {
      const x = lastIndex === 0 ? width / 2 : (index * width) / lastIndex;
      const y =
        max > 0 ? clamp(height - (value / max) * height, 0, height) : height;
      return `${round2(x)},${round2(y)}`;
    })
    .join(" ");
}

export interface BarGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * `<rect>` geometry for a bar series inside `width` × `height`.
 * Empty series or a zero-sized box → [] (nothing to draw). An all-zero
 * series produces zero-height bars sitting on the baseline.
 */
export function buildBars(
  values: number[],
  width: number,
  height: number,
  gap = 1,
  maxValue?: number
): BarGeometry[] {
  if (!Array.isArray(values) || values.length === 0) return [];
  if (!(width > 0) || !(height > 0)) return [];

  const clean = values.map(nonNegative);
  const max = seriesScale(clean, maxValue);
  const step = Math.max(0, finiteOrZero(gap));
  const barWidth = Math.max(0, (width - step * (clean.length - 1)) / clean.length);

  return clean.map((value, index) => {
    const barHeight =
      max > 0 ? clamp((value / max) * height, 0, height) : 0;
    return {
      x: round2(index * (barWidth + step)),
      y: round2(height - barHeight),
      width: round2(barWidth),
      height: round2(barHeight),
    };
  });
}

// ─── Deltas ─────────────────────────────────────────────────

export type DeltaDirection = "up" | "down" | "flat";

export interface Delta {
  direction: DeltaDirection;
  /** Signed percentage change; null when there is no base to compare against. */
  percent: number | null;
}

export function computeDelta(current: unknown, previous: unknown): Delta {
  const now = finiteOrZero(current);
  const before = finiteOrZero(previous);

  if (before > 0) {
    const percent = round1(((now - before) / before) * 100);
    const direction: DeltaDirection =
      percent > 0 ? "up" : percent < 0 ? "down" : "flat";
    return { direction, percent };
  }

  if (now > 0) return { direction: "up", percent: null };
  return { direction: "flat", percent: 0 };
}

/** "+20,0%", "-20,0%", "0,0%" or "—" when there is no baseline. */
export function formatDelta(delta: Delta): string {
  if (!delta || delta.percent === null || delta.percent === undefined) return "—";
  if (delta.percent > 0) return `+${formatPercent(delta.percent)}`;
  if (delta.percent < 0) return `-${formatPercent(Math.abs(delta.percent))}`;
  return formatPercent(0);
}

/**
 * Day-over-day delta of one metric in a daily series (last day vs the one
 * before it). With fewer than two points there is nothing to compare.
 */
export function seriesDayDelta<
  T extends object = Record<string, unknown>,
>(series: readonly T[] | null | undefined, metric: keyof T & string): Delta {
  if (!Array.isArray(series) || series.length < 2) {
    return { direction: "flat", percent: 0 };
  }
  const last = series[series.length - 1] as Record<PropertyKey, unknown>;
  const previous = series[series.length - 2] as Record<PropertyKey, unknown>;
  return computeDelta(last?.[metric], previous?.[metric]);
}

// ─── S9 / S10 payload shapes (frozen by the feature spec) ───

export interface TrafficSeriesPoint {
  date: string;
  pageviews: number;
  visits: number;
}

export interface PathCount {
  path: string;
  pageviews: number;
}

export interface ReferrerCount {
  host: string;
  pageviews: number;
}

export interface DeviceCount {
  type: string;
  visits: number;
}

export interface CountryCount {
  name: string;
  visits: number;
}

export interface VitalStat {
  metric: string;
  p75: number;
}

/**
 * Search terms are not part of the frozen S9 `traffic` block yet, so they are
 * optional here: the page reports the block as unavailable instead of zero.
 */
export interface SearchTermCount {
  term: string;
  count: number;
}

export interface TrafficBlock {
  pageviews?: number;
  visits?: number;
  series?: TrafficSeriesPoint[];
  topPaths?: PathCount[];
  referrers?: ReferrerCount[];
  devices?: DeviceCount[];
  countries?: CountryCount[];
  vitals?: VitalStat[];
  searches?: SearchTermCount[];
  zeroResultSearches?: SearchTermCount[];
}

export interface OrderSeriesPoint {
  date: string;
  count: number;
  revenue: number;
}

export interface OrdersBlock {
  total?: number;
  revenue?: number;
  series?: OrderSeriesPoint[];
  byStatus?: Array<{ status: string; count: number }>;
}

export interface OverviewPayload extends AnalyticsEnvelope {
  range?: { from: string; to: string; days: number };
  traffic?: TrafficBlock | null;
  funnel?: FunnelBlock | null;
  orders?: OrdersBlock | null;
}

export interface ProductsPayload extends AnalyticsEnvelope {
  range?: { from: string; to: string; days: number };
  products?: ProductApi[];
}

// ─── S11 configuration / degradation ────────────────────────

export const ANALYTICS_BLOCK_LABELS: Record<string, string> = {
  traffic: "Tráfico",
  funnel: "Embudo",
  orders: "Pedidos",
  products: "Productos",
  analytics: "Analítica",
};

/** Spanish labels for the `degraded` list; unknown names are shown verbatim. */
export function describeDegradedBlocks(degraded: unknown): string[] {
  if (!Array.isArray(degraded)) return [];
  return degraded
    .filter((name): name is string => typeof name === "string" && name.length > 0)
    .map((name) => ANALYTICS_BLOCK_LABELS[name] ?? name);
}

export interface AnalyticsEnvelope {
  configured?: boolean;
  degraded?: string[];
}

/** S11: `configured:false` means the backend has no analytics credentials. */
export function isAnalyticsConfigured(
  payload: AnalyticsEnvelope | null | undefined
): boolean {
  return payload?.configured !== false;
}

/** Is this block name listed in the S11 `degraded` array? */
export function isBlockDegraded(
  payload: AnalyticsEnvelope | null | undefined,
  block: string
): boolean {
  const degraded = Array.isArray(payload?.degraded) ? payload!.degraded! : [];
  return degraded.includes(block);
}

/**
 * A block is usable only when the backend is configured and did not degrade it.
 * D1 blocks (orders, units sold) stay usable when analytics is unconfigured:
 * use isBlockDegraded() for those.
 */
export function isBlockAvailable(
  payload: AnalyticsEnvelope | null | undefined,
  block: string
): boolean {
  if (!payload) return false;
  if (!isAnalyticsConfigured(payload)) return false;
  return !isBlockDegraded(payload, block);
}
