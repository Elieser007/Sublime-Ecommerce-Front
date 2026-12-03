/**
 * Variant Logic Tests — TDD
 *
 * Tests for computeFinalPrice and isSelectionComplete functions.
 */

import { describe, it, expect } from "vitest";
import {
  computeFinalPrice,
  isSelectionComplete,
  isStockSufficient,
  ModuleWithValues,
} from "./variant-logic";

// ─── Test Fixtures ──────────────────────────────────────────────────
function createModule(
  id: string,
  name: string,
  values: { value_id: string; label: string; raw_value: string; available: boolean }[]
): ModuleWithValues {
  return {
    id,
    module_id: id,
    name,
    slug: `slug-${id}`,
    frontend_component: "SizeSelector",
    sort_order: 0,
    values: values.map((v) => ({
      ...v,
      hex_color: null,
      price_modifier: 0,
    })),
  };
}

// ════════════════════════════════════════════════════════════════════
//  COMPUTE FINAL PRICE
// ════════════════════════════════════════════════════════════════════
describe("computeFinalPrice", () => {
  it("returns base price when no modifiers", () => {
    expect(computeFinalPrice(10000, [])).toBe(10000);
  });

  it("adds positive modifiers", () => {
    expect(computeFinalPrice(10000, [500, 1000])).toBe(11500);
  });

  it("subtracts negative modifiers", () => {
    expect(computeFinalPrice(10000, [-500, -1000])).toBe(8500);
  });

  it("never goes below 0", () => {
    expect(computeFinalPrice(1000, [-5000])).toBe(0);
  });
});

// ════════════════════════════════════════════════════════════════════
//  SELECTION COMPLETENESS
// ════════════════════════════════════════════════════════════════════
describe("isSelectionComplete", () => {
  it("returns true for empty modules", () => {
    expect(isSelectionComplete([], new Map())).toBe(true);
  });

  it("returns true when all modules with values have selection", () => {
    const modules = [
      createModule("m1", "Color", [
        { value_id: "v1", label: "Red", raw_value: "#FF0000", available: true },
      ]),
    ];
    const selected = new Map([["m1", "v1"]]);

    expect(isSelectionComplete(modules, selected)).toBe(true);
  });

  it("returns false when module with values has no selection", () => {
    const modules = [
      createModule("m1", "Color", [
        { value_id: "v1", label: "Red", raw_value: "#FF0000", available: true },
      ]),
    ];
    const selected = new Map<string, string>();

    expect(isSelectionComplete(modules, selected)).toBe(false);
  });

  it("a fully blocked module blocks the purchase (mundo cerrado)", () => {
    // F0 C5: si un módulo no tiene ningún valor disponible, la combinación no
    // existe: no es "completo", es un producto no comprable.
    const modules = [
      createModule("m1", "Color", [
        { value_id: "v1", label: "Red", raw_value: "#FF0000", available: false },
        { value_id: "v2", label: "Blue", raw_value: "#0000FF", available: false },
      ]),
    ];

    expect(isSelectionComplete(modules, new Map<string, string>())).toBe(false);
  });

  it("a blocked module blocks even when the selectable one is chosen", () => {
    const modules = [
      createModule("m1", "Color", [
        { value_id: "v1", label: "Red", raw_value: "#FF0000", available: true },
      ]),
      createModule("m2", "Size", [
        { value_id: "v3", label: "S", raw_value: "S", available: false },
        { value_id: "v4", label: "M", raw_value: "M", available: false },
      ]),
    ];

    expect(isSelectionComplete(modules, new Map<string, string>())).toBe(false);
    expect(isSelectionComplete(modules, new Map([["m1", "v1"]]))).toBe(false);
  });

  it("a module with no values at all imposes no requirement", () => {
    const modules = [createModule("m1", "Color", [])];

    expect(isSelectionComplete(modules, new Map<string, string>())).toBe(true);
  });

  it("a module with a single available value still requires a selection", () => {
    const modules = [
      createModule("m1", "Color", [
        { value_id: "v1", label: "Red", raw_value: "#FF0000", available: false },
        { value_id: "v2", label: "Blue", raw_value: "#0000FF", available: true },
      ]),
    ];

    expect(isSelectionComplete(modules, new Map<string, string>())).toBe(false);
    expect(isSelectionComplete(modules, new Map([["m1", "v2"]]))).toBe(true);
  });

  it("treats values without an explicit available flag as selectable (legacy parity)", () => {
    const modules = [
      createModule("m1", "Color", [
        { value_id: "v1", label: "Red", raw_value: "#FF0000", available: false },
      ]),
    ];
    // Force a value with no `available` field — it must count as available.
    const legacyModules = [
      { ...modules[0], values: [{ value_id: "v1", label: "Red", raw_value: "#FF0000", hex_color: null, price_modifier: 0 }] },
    ] as unknown as ModuleWithValues[];

    expect(isSelectionComplete(legacyModules, new Map<string, string>())).toBe(false);
    expect(isSelectionComplete(legacyModules, new Map([["m1", "v1"]]))).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
//  STOCK GATE (F1 C8, S1)
// ════════════════════════════════════════════════════════════════════
describe("isStockSufficient", () => {
  it("treats null/undefined stock as uncontrolled (always enough)", () => {
    expect(isStockSufficient(null, 999)).toBe(true);
    expect(isStockSufficient(undefined, 999)).toBe(true);
  });

  it("requires the declared stock to cover the quantity", () => {
    expect(isStockSufficient(3, 3)).toBe(true);
    expect(isStockSufficient(3, 4)).toBe(false);
  });

  it("blocks a stock-0 tuple", () => {
    expect(isStockSufficient(0, 1)).toBe(false);
  });

  it("treats a corrupt stock value as not sellable", () => {
    expect(isStockSufficient(Number.NaN, 1)).toBe(false);
  });

  it("sanitizes the quantity (0/negative counts as 1)", () => {
    expect(isStockSufficient(1, 0)).toBe(true);
    expect(isStockSufficient(1, -5)).toBe(true);
  });
});
