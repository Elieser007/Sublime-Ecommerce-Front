/**
 * admin-analytics.test.ts — unit tests for the pure analytics dashboard logic.
 *
 * Covers the frozen API contracts S9 (overview), S10 (products) and the
 * presentation helpers S15 requires: funnel steps + conversion math,
 * per-product conversion, SVG series geometry, date-range/days handling
 * and delta/number formatting.
 *
 * Every assertion is an observable output (returned value or formatted
 * string); no internal state is inspected.
 */

import { describe, it, expect } from "vitest";
import {
  ANALYTICS_DAYS,
  DEFAULT_ANALYTICS_DAYS,
  normalizeDays,
  buildDaysQuery,
  buildAnalyticsUrl,
  utcDay,
  formatDayLabel,
  buildDateRange,
  formatInteger,
  formatGuaranies,
  formatPercent,
  formatVitalValue,
  ratioToPercent,
  buildFunnelSteps,
  funnelConversions,
  computeProductConversions,
  decorateProducts,
  rankProducts,
  buildPolylinePoints,
  buildBars,
  computeDelta,
  formatDelta,
  seriesDayDelta,
  describeDegradedBlocks,
  isAnalyticsConfigured,
  isBlockAvailable,
  isBlockDegraded,
} from "./admin-analytics";

// ─── days range (S9/S10 ?days=7|30|90) ────────────────────────

describe("normalizeDays", () => {
  it("exposes the supported windows and a default of 30", () => {
    expect(ANALYTICS_DAYS).toEqual([7, 30, 90]);
    expect(DEFAULT_ANALYTICS_DAYS).toBe(30);
  });

  it("accepts the three supported windows", () => {
    expect(normalizeDays(7)).toBe(7);
    expect(normalizeDays("30")).toBe(30);
    expect(normalizeDays(90)).toBe(90);
  });

  it("falls back to the default when the value is missing or not a number", () => {
    expect(normalizeDays(undefined)).toBe(30);
    expect(normalizeDays(null)).toBe(30);
    expect(normalizeDays("")).toBe(30);
    expect(normalizeDays("abc")).toBe(30);
    expect(normalizeDays(Number.NaN)).toBe(30);
  });

  it("clamps an out-of-range number to the nearest supported window", () => {
    expect(normalizeDays("45")).toBe(30);
    expect(normalizeDays(500)).toBe(90);
    expect(normalizeDays(1)).toBe(7);
    expect(normalizeDays(0)).toBe(7);
  });
});

describe("buildDaysQuery / buildAnalyticsUrl", () => {
  it("builds the days query string from a normalized value", () => {
    expect(buildDaysQuery(7)).toBe("days=7");
    expect(buildDaysQuery("90")).toBe("days=90");
    expect(buildDaysQuery(999)).toBe("days=90");
    expect(buildDaysQuery(undefined)).toBe("days=30");
  });

  it("builds the full admin endpoint URL", () => {
    expect(buildAnalyticsUrl("https://api.example.com", "overview", 7)).toBe(
      "https://api.example.com/api/admin/analytics/overview?days=7"
    );
    expect(buildAnalyticsUrl("https://api.example.com/", "products", 30)).toBe(
      "https://api.example.com/api/admin/analytics/products?days=30"
    );
    expect(buildAnalyticsUrl("http://localhost:8787", "overview", 90)).toBe(
      "http://localhost:8787/api/admin/analytics/overview?days=90"
    );
  });
});

// ─── dates as UTC calendar days ───────────────────────────────

describe("utcDay / formatDayLabel", () => {
  it("renders the UTC calendar day, never the local one", () => {
    expect(utcDay("2024-05-01T23:30:00Z")).toBe("2024-05-01");
    expect(utcDay(new Date("2024-05-01T23:30:00Z"))).toBe("2024-05-01");
    expect(utcDay("2024-05-01")).toBe("2024-05-01");
  });

  it("returns an empty string for an unparsable date", () => {
    expect(utcDay("nope")).toBe("");
  });

  it("formats a day label from the UTC calendar day", () => {
    expect(formatDayLabel("2024-05-01")).toBe("01/05");
    expect(formatDayLabel("2024-05-01T23:59:59Z")).toBe("01/05");
    expect(formatDayLabel("2024-05-01", { withYear: true })).toBe("01/05/2024");
  });
});

describe("buildDateRange", () => {
  it("ends today (UTC) and starts days-1 earlier", () => {
    expect(buildDateRange(7, new Date("2024-03-10T23:30:00Z"))).toEqual({
      from: "2024-03-04",
      to: "2024-03-10",
      days: 7,
    });
  });

  it("crosses month boundaries", () => {
    expect(buildDateRange(7, new Date("2024-03-05T12:00:00Z"))).toEqual({
      from: "2024-02-28",
      to: "2024-03-05",
      days: 7,
    });
  });

  it("normalizes the requested window", () => {
    expect(buildDateRange("abc", new Date("2024-03-10T00:00:00Z"))).toEqual({
      from: "2024-02-10",
      to: "2024-03-10",
      days: 30,
    });
  });
});

// ─── number / amount formatting ───────────────────────────────

describe("formatInteger", () => {
  it("groups thousands with dots", () => {
    expect(formatInteger(0)).toBe("0");
    expect(formatInteger(999)).toBe("999");
    expect(formatInteger(1250)).toBe("1.250");
    expect(formatInteger(1250000)).toBe("1.250.000");
  });

  it("rounds decimals and keeps the sign", () => {
    expect(formatInteger(1234.6)).toBe("1.235");
    expect(formatInteger(-1500)).toBe("-1.500");
  });

  it("never renders NaN", () => {
    expect(formatInteger(Number.NaN)).toBe("0");
    expect(formatInteger(Number.POSITIVE_INFINITY)).toBe("0");
  });
});

describe("formatGuaranies", () => {
  it("formats Guaraní amounts with the house prefix", () => {
    expect(formatGuaranies(1250000)).toBe("₲ 1.250.000");
    expect(formatGuaranies(0)).toBe("₲ 0");
    expect(formatGuaranies(45000)).toBe("₲ 45.000");
  });

  it("rounds decimals and keeps negative amounts readable", () => {
    expect(formatGuaranies(1234.6)).toBe("₲ 1.235");
    expect(formatGuaranies(-5000)).toBe("₲ -5.000");
  });

  it("never renders NaN", () => {
    expect(formatGuaranies(Number.NaN)).toBe("₲ 0");
    expect(formatGuaranies(Number.POSITIVE_INFINITY)).toBe("₲ 0");
  });
});

describe("formatPercent", () => {
  it("renders one decimal with a comma separator", () => {
    expect(formatPercent(45.5)).toBe("45,5%");
    expect(formatPercent(0)).toBe("0,0%");
    expect(formatPercent(100)).toBe("100,0%");
    expect(formatPercent(33.333)).toBe("33,3%");
  });

  it("renders a dash when the value is unknown", () => {
    expect(formatPercent(Number.NaN)).toBe("—");
    expect(formatPercent(null)).toBe("—");
    expect(formatPercent(undefined)).toBe("—");
  });
});

describe("formatVitalValue", () => {
  it("renders CLS as a unitless value with two decimals", () => {
    expect(formatVitalValue("CLS", 0.1)).toBe("0,10");
  });

  it("renders millisecond metrics grouped with the ms unit", () => {
    expect(formatVitalValue("LCP", 2400)).toBe("2.400 ms");
    expect(formatVitalValue("TTFB", 512.4)).toBe("512 ms");
  });

  it("renders a dash when the value is unknown", () => {
    expect(formatVitalValue("INP", Number.NaN)).toBe("—");
  });
});

describe("ratioToPercent", () => {
  it("turns a 0..1 ratio into a percentage number", () => {
    expect(ratioToPercent(0.455)).toBe(45.5);
    expect(ratioToPercent(1)).toBe(100);
    expect(ratioToPercent(0)).toBe(0);
  });

  it("never treats a value above 1 as a percentage: the wire contract is a ratio", () => {
    // S9 freezes conversions as ratios in 0..1. A backend that regressed to
    // percentages would render an obviously wrong 100%, not a plausible 45,5%.
    expect(ratioToPercent(45.5)).toBe(100);
    expect(ratioToPercent(180)).toBe(100);
    expect(ratioToPercent(1.0001)).toBe(100);
  });

  it("treats unknown or negative ratios as zero", () => {
    expect(ratioToPercent(null)).toBe(0);
    expect(ratioToPercent(undefined)).toBe(0);
    expect(ratioToPercent(Number.NaN)).toBe(0);
    expect(ratioToPercent(-0.2)).toBe(0);
  });
});

// ─── funnel (S9) ──────────────────────────────────────────────

describe("buildFunnelSteps", () => {
  const funnel = {
    steps: [
      { name: "product_view", events: 100, sessions: 80 },
      { name: "add_to_cart", events: 25, sessions: 20 },
      { name: "checkout_whatsapp", events: 5, sessions: 5 },
    ],
    conversion: { viewToCart: 0.25, cartToCheckout: 0.2 },
  };

  it("keeps the steps in API order with their counts", () => {
    const steps = buildFunnelSteps(funnel);
    expect(steps.map((s) => s.name)).toEqual([
      "product_view",
      "add_to_cart",
      "checkout_whatsapp",
    ]);
    expect(steps.map((s) => s.events)).toEqual([100, 25, 5]);
    expect(steps.map((s) => s.sessions)).toEqual([80, 20, 5]);
  });

  it("computes the conversion from the previous step as a percentage", () => {
    const steps = buildFunnelSteps(funnel);
    expect(steps.map((s) => s.conversionFromPrevious)).toEqual([null, 25, 20]);
  });

  it("returns zero conversion instead of NaN when the previous step has no events", () => {
    const steps = buildFunnelSteps({
      steps: [
        { name: "product_view", events: 0, sessions: 0 },
        { name: "add_to_cart", events: 5, sessions: 4 },
      ],
      conversion: { viewToCart: 0, cartToCheckout: 0 },
    });
    expect(steps[0].conversionFromPrevious).toBeNull();
    expect(steps[1].conversionFromPrevious).toBe(0);
  });

  it("caps the per-step conversion at 100% when a later step has more events", () => {
    // A deep link straight to add-to-cart legitimately skips product_view, so
    // the event ratio can exceed 1. The summary line uses clamped session
    // ratios, so an uncapped step row would contradict it in the same panel.
    const steps = buildFunnelSteps({
      steps: [
        { name: "product_view", events: 10, sessions: 10 },
        { name: "add_to_cart", events: 15, sessions: 12 },
      ],
      conversion: { viewToCart: 1, cartToCheckout: 0 },
    });
    expect(steps[1].conversionFromPrevious).toBe(100);
  });

  it("returns an empty list for a missing funnel", () => {
    expect(buildFunnelSteps(null)).toEqual([]);
    expect(buildFunnelSteps(undefined)).toEqual([]);
    expect(buildFunnelSteps({ steps: [] })).toEqual([]);
  });
});

describe("funnelConversions", () => {
  it("converts the S9 conversion ratios into percentages", () => {
    expect(
      funnelConversions({ conversion: { viewToCart: 0.25, cartToCheckout: 0.2 } })
    ).toEqual({ viewToCart: 25, cartToCheckout: 20 });
  });

  it("returns zeros for a missing funnel or missing conversion block", () => {
    expect(funnelConversions(null)).toEqual({ viewToCart: 0, cartToCheckout: 0 });
    expect(funnelConversions({ steps: [] })).toEqual({
      viewToCart: 0,
      cartToCheckout: 0,
    });
  });
});

// ─── product conversions (S10) ────────────────────────────────

describe("computeProductConversions", () => {
  it("computes views→cart and cart→sold as percentages", () => {
    expect(
      computeProductConversions({ views: 200, adds: 50, unitsSold: 10 })
    ).toEqual({ viewToCart: 25, cartToSold: 20 });
  });

  it("returns zero instead of NaN when a denominator is zero", () => {
    expect(
      computeProductConversions({ views: 0, adds: 0, unitsSold: 3 })
    ).toEqual({ viewToCart: 0, cartToSold: 0 });
    expect(
      computeProductConversions({ views: 10, adds: 0, unitsSold: 0 })
    ).toEqual({ viewToCart: 0, cartToSold: 0 });
  });

  it("can exceed nothing but keeps one decimal", () => {
    expect(
      computeProductConversions({ views: 3, adds: 1, unitsSold: 1 })
    ).toEqual({ viewToCart: 33.3, cartToSold: 100 });
  });
});

describe("decorateProducts / rankProducts", () => {
  const rows = [
    { slug: "b", name: "B", views: 10, adds: 5, unitsSold: 5, revenue: 50000 },
    { slug: "a", name: "A", views: 100, adds: 20, unitsSold: 2, revenue: 20000 },
  ];

  it("adds computed conversion percentages to every row", () => {
    const decorated = decorateProducts(rows);
    expect(decorated.map((r) => r.slug)).toEqual(["b", "a"]);
    expect(decorated[0].viewToCart).toBe(50);
    expect(decorated[0].cartToSold).toBe(100);
    expect(decorated[1].viewToCart).toBe(20);
    expect(decorated[1].cartToSold).toBe(10);
  });

  it("drops nothing and tolerates a missing product list", () => {
    expect(decorateProducts(null)).toEqual([]);
    expect(decorateProducts(undefined)).toEqual([]);
    expect(decorateProducts([])).toEqual([]);
  });

  it("ranks by views then revenue without mutating the input", () => {
    const ranked = rankProducts(rows);
    expect(ranked.map((r) => r.slug)).toEqual(["a", "b"]);
    expect(rows.map((r) => r.slug)).toEqual(["b", "a"]);
  });

  it("breaks a views+revenue tie by slug so the order is deterministic", () => {
    // The backend sorts by (views desc, revenue desc, slug asc); without the
    // tiebreaker the rendered table would depend on sort stability alone.
    const tied = [
      { slug: "zebra", name: "Z", views: 7, adds: 1, unitsSold: 1, revenue: 100 },
      { slug: "alfa", name: "A", views: 7, adds: 1, unitsSold: 1, revenue: 100 },
      { slug: "mango", name: "M", views: 7, adds: 1, unitsSold: 1, revenue: 100 },
    ];
    expect(rankProducts(tied).map((r) => r.slug)).toEqual(["alfa", "mango", "zebra"]);
    expect(rankProducts([...tied].reverse()).map((r) => r.slug)).toEqual([
      "alfa",
      "mango",
      "zebra",
    ]);
  });
});

// ─── SVG series geometry ──────────────────────────────────────

describe("buildPolylinePoints", () => {
  it("returns an empty string for an empty series", () => {
    expect(buildPolylinePoints([], 100, 50)).toBe("");
  });

  it("draws an all-zero series on the baseline without NaN", () => {
    expect(buildPolylinePoints([0, 0, 0], 100, 50)).toBe("0,50 50,50 100,50");
  });

  it("scales the series to the given box", () => {
    expect(buildPolylinePoints([10, 5, 0], 100, 50)).toBe("0,0 50,25 100,50");
  });

  it("centers a single point", () => {
    expect(buildPolylinePoints([10], 100, 50)).toBe("50,0");
  });

  it("accepts an explicit shared maximum", () => {
    expect(buildPolylinePoints([5, 10], 100, 50, 20)).toBe("0,37.5 100,25");
  });

  it("treats negative and non-finite values as zero", () => {
    expect(buildPolylinePoints([-5, 10], 100, 50)).toBe("0,50 100,0");
    expect(buildPolylinePoints([Number.NaN, 10], 100, 50)).toBe("0,50 100,0");
  });

  it("returns an empty string when the box has no size", () => {
    expect(buildPolylinePoints([1, 2], 0, 50)).toBe("");
    expect(buildPolylinePoints([1, 2], 100, 0)).toBe("");
  });

  it("clamps a value above the shared maximum inside the box", () => {
    expect(buildPolylinePoints([20, 5], 100, 50, 10)).toBe("0,0 100,25");
  });
});

describe("buildBars", () => {
  it("returns no bars for an empty series", () => {
    expect(buildBars([], 100, 50)).toEqual([]);
  });

  it("lays the bars out inside the box", () => {
    expect(buildBars([1, 2], 100, 50, 0)).toEqual([
      { x: 0, y: 25, width: 50, height: 25 },
      { x: 50, y: 0, width: 50, height: 50 },
    ]);
  });

  it("honors the gap between bars", () => {
    expect(buildBars([1, 1], 100, 50, 10)).toEqual([
      { x: 0, y: 0, width: 45, height: 50 },
      { x: 55, y: 0, width: 45, height: 50 },
    ]);
  });

  it("renders an all-zero series as zero-height bars on the baseline", () => {
    expect(buildBars([0, 0], 100, 40, 0)).toEqual([
      { x: 0, y: 40, width: 50, height: 0 },
      { x: 50, y: 40, width: 50, height: 0 },
    ]);
  });

  it("accepts an explicit shared maximum and ignores negatives", () => {
    expect(buildBars([-1, 10], 100, 40, 0, 20)).toEqual([
      { x: 0, y: 40, width: 50, height: 0 },
      { x: 50, y: 20, width: 50, height: 20 },
    ]);
  });

  it("returns no bars when the box has no size", () => {
    expect(buildBars([1], 0, 40)).toEqual([]);
  });

  it("clamps a bar above the shared maximum to the box height", () => {
    expect(buildBars([20], 100, 40, 0, 10)).toEqual([
      { x: 0, y: 0, width: 100, height: 40 },
    ]);
  });
});

// ─── deltas ───────────────────────────────────────────────────

describe("computeDelta / formatDelta", () => {
  it("computes a signed percentage change", () => {
    expect(computeDelta(120, 100)).toEqual({ direction: "up", percent: 20 });
    expect(computeDelta(80, 100)).toEqual({ direction: "down", percent: -20 });
    expect(computeDelta(100, 100)).toEqual({ direction: "flat", percent: 0 });
  });

  it("reports growth from zero without a percentage", () => {
    expect(computeDelta(5, 0)).toEqual({ direction: "up", percent: null });
    expect(computeDelta(0, 0)).toEqual({ direction: "flat", percent: 0 });
  });

  it("formats the delta for display", () => {
    expect(formatDelta(computeDelta(120, 100))).toBe("+20,0%");
    expect(formatDelta(computeDelta(80, 100))).toBe("-20,0%");
    expect(formatDelta(computeDelta(100, 100))).toBe("0,0%");
    expect(formatDelta(computeDelta(5, 0))).toBe("—");
  });
});

// ─── degradation / configuration (S11) ────────────────────────

describe("describeDegradedBlocks", () => {
  it("maps the known block names to Spanish labels", () => {
    expect(describeDegradedBlocks(["traffic", "orders"])).toEqual([
      "Tráfico",
      "Pedidos",
    ]);
    expect(describeDegradedBlocks(["funnel"])).toEqual(["Embudo"]);
  });

  it("keeps unknown names and tolerates a missing list", () => {
    expect(describeDegradedBlocks(["custom_block"])).toEqual(["custom_block"]);
    expect(describeDegradedBlocks(null)).toEqual([]);
    expect(describeDegradedBlocks(undefined)).toEqual([]);
  });
});

describe("isAnalyticsConfigured / isBlockAvailable", () => {
  it("reads the S11 configured flag", () => {
    expect(isAnalyticsConfigured({ configured: false })).toBe(false);
    expect(isAnalyticsConfigured({ configured: true })).toBe(true);
    expect(isAnalyticsConfigured(null)).toBe(true);
  });

  it("marks a block unavailable when it is degraded or analytics is unconfigured", () => {
    expect(
      isBlockAvailable({ configured: true, degraded: ["traffic"] }, "traffic")
    ).toBe(false);
    expect(isBlockAvailable({ configured: false, degraded: [] }, "traffic")).toBe(
      false
    );
    expect(isBlockAvailable({ configured: true, degraded: [] }, "traffic")).toBe(
      true
    );
    expect(isBlockAvailable({ configured: true }, "funnel")).toBe(true);
    expect(isBlockAvailable(null, "traffic")).toBe(false);
  });
});

// ─── day-over-day deltas from a series ────────────────────────

describe("seriesDayDelta", () => {
  it("compares the last day against the previous one", () => {
    const series = [
      { date: "2024-05-01", pageviews: 50 },
      { date: "2024-05-02", pageviews: 100 },
      { date: "2024-05-03", pageviews: 150 },
    ];
    expect(seriesDayDelta(series, "pageviews")).toEqual({
      direction: "up",
      percent: 50,
    });
  });

  it("reports flat when there is no previous day", () => {
    expect(seriesDayDelta([{ pageviews: 10 }], "pageviews")).toEqual({
      direction: "flat",
      percent: 0,
    });
    expect(seriesDayDelta([], "pageviews")).toEqual({ direction: "flat", percent: 0 });
    expect(seriesDayDelta(null, "pageviews")).toEqual({ direction: "flat", percent: 0 });
  });

  it("ignores missing or non-numeric metrics", () => {
    const series = [{ pageviews: 10 }, { pageviews: "n/a" }];
    expect(seriesDayDelta(series, "pageviews")).toEqual({
      direction: "down",
      percent: -100,
    });
  });
});

describe("isBlockDegraded", () => {
  it("reads the degraded list independently of `configured`", () => {
    expect(isBlockDegraded({ configured: false, degraded: ["orders"] }, "orders")).toBe(
      true
    );
    expect(isBlockDegraded({ configured: true, degraded: ["traffic"] }, "orders")).toBe(
      false
    );
    expect(isBlockDegraded({ configured: true, degraded: [] }, "orders")).toBe(false);
    expect(isBlockDegraded({ configured: true }, "orders")).toBe(false);
    expect(isBlockDegraded(null, "orders")).toBe(false);
  });
});
