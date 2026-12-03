/**
 * variant-filter — mundo cerrado (F1 C8, S1).
 *
 * "Solo existe lo declarado": la tienda ofrece únicamente las combinaciones
 * que el admin declaró (tuplas activas). Un producto sin filas declaradas es
 * legacy y conserva el comportamiento anterior (open world).
 *
 * Fixture (producto combo: Moda × Talle):
 *   mod-color: val-negro, val-blanco, val-gris (gris NO declarado)
 *   mod-size:  val-s, val-m, val-l
 *   tuplas activas: negro+S (stock 3), negro+M (stock 0), blanco+S (stock null)
 */

import { describe, it, expect } from "vitest";
import {
  isClosedWorld,
  configurationLabels,
  getSelectedValueIds,
  findDeclaredConfiguration,
  resolveClosedWorldModules,
  resolveClosedWorldState,
  resolveConfigurationPrice,
  type BakedConfiguration,
  type BakedModule,
} from "./variant-filter";

const MODULES: BakedModule[] = [
  {
    module_id: "mod-color",
    name: "Color",
    slug: "color",
    frontend_component: "ColorSelector",
    sort_order: 1,
    values: [
      { value_id: "val-negro", label: "Negro", raw_value: "negro", hex_color: "#000", price_modifier: 0, available: true },
      { value_id: "val-blanco", label: "Blanco", raw_value: "blanco", hex_color: "#fff", price_modifier: 0, available: true },
      { value_id: "val-gris", label: "Gris", raw_value: "gris", hex_color: "#888", price_modifier: 500, available: true },
    ],
  },
  {
    module_id: "mod-size",
    name: "Talle",
    slug: "talle",
    frontend_component: "SizeSelector",
    sort_order: 2,
    values: [
      { value_id: "val-s", label: "S", raw_value: "S", hex_color: null, price_modifier: 0, available: true },
      { value_id: "val-m", label: "M", raw_value: "M", hex_color: null, price_modifier: 1000, available: true },
      { value_id: "val-l", label: "L", raw_value: "L", hex_color: null, price_modifier: 2000, available: true },
    ],
  },
];

const CONFIGS: BakedConfiguration[] = [
  {
    id: "cfg-negro-s",
    value_ids: ["val-negro", "val-s"],
    labels: [
      { value_id: "val-negro", label: "Negro" },
      { value_id: "val-s", label: "S" },
    ],
    stock: 3,
  },
  {
    id: "cfg-negro-m",
    value_ids: ["val-negro", "val-m"],
    labels: [
      { value_id: "val-negro", label: "Negro" },
      { value_id: "val-m", label: "M" },
    ],
    stock: 0,
  },
  {
    id: "cfg-blanco-s",
    value_ids: ["val-blanco", "val-s"],
    labels: [
      { value_id: "val-blanco", label: "Blanco" },
      { value_id: "val-s", label: "S" },
    ],
    stock: null,
  },
];

const availableIds = (modules: BakedModule[], moduleId: string) =>
  modules.find((m) => m.module_id === moduleId)?.values.filter((v) => v.available).map((v) => v.value_id) ?? [];

describe("isClosedWorld", () => {
  it("is false without declared configurations (legacy open world)", () => {
    expect(isClosedWorld([])).toBe(false);
    expect(isClosedWorld(undefined)).toBe(false);
    expect(isClosedWorld(null)).toBe(false);
  });

  it("is true as soon as one active tuple is declared", () => {
    expect(isClosedWorld(CONFIGS)).toBe(true);
  });
});

describe("configurationLabels", () => {
  it("normalizes the catalog bake shape ({value_id,label} objects)", () => {
    expect(configurationLabels(CONFIGS[0])).toEqual(["Negro", "S"]);
  });

  it("accepts the /variants shape (plain label strings)", () => {
    expect(configurationLabels({ ...CONFIGS[0], labels: ["Negro", "S"] })).toEqual(["Negro", "S"]);
  });

  it("is empty for a missing configuration", () => {
    expect(configurationLabels(null)).toEqual([]);
  });
});

describe("getSelectedValueIds", () => {
  it("returns the selected value ids regardless of container type", () => {
    expect(getSelectedValueIds({ "mod-color": "val-negro", "mod-size": "val-s" }).sort()).toEqual([
      "val-negro",
      "val-s",
    ]);
    expect(getSelectedValueIds(new Map([["mod-color", "val-negro"]])).sort()).toEqual(["val-negro"]);
  });
});

describe("findDeclaredConfiguration", () => {
  it("matches a declared tuple (order-insensitive)", () => {
    expect(findDeclaredConfiguration(CONFIGS, { "mod-size": "val-s", "mod-color": "val-negro" })?.id).toBe(
      "cfg-negro-s"
    );
  });

  it("returns null for an undeclared tuple (built from assigned values)", () => {
    expect(findDeclaredConfiguration(CONFIGS, { "mod-color": "val-gris", "mod-size": "val-l" })).toBeNull();
  });

  it("returns null for a partial selection", () => {
    expect(findDeclaredConfiguration(CONFIGS, { "mod-color": "val-negro" })).toBeNull();
    expect(findDeclaredConfiguration(CONFIGS, {})).toBeNull();
  });
});

describe("resolveClosedWorldModules", () => {
  it("drops values that no active tuple declares (never offered)", () => {
    const resolved = resolveClosedWorldModules(MODULES, CONFIGS, {});
    expect(resolved.find((m) => m.module_id === "mod-color")!.values.map((v) => v.value_id)).toEqual([
      "val-negro",
      "val-blanco",
    ]);
    // val-l only appears in an undeclared combination → the whole module loses it.
    expect(resolved.find((m) => m.module_id === "mod-size")!.values.map((v) => v.value_id)).toEqual([
      "val-s",
      "val-m",
    ]);
  });

  it("drops modules with no declared value at all", () => {
    const resolved = resolveClosedWorldModules(MODULES, [CONFIGS[0]], {});
    const sizeValues = resolved.find((m) => m.module_id === "mod-size")!.values.map((v) => v.value_id);
    expect(sizeValues).toEqual(["val-s"]);
  });

  it("only offers values compatible with the current selection", () => {
    const resolved = resolveClosedWorldModules(MODULES, CONFIGS, { "mod-color": "val-negro" });
    expect(availableIds(resolved, "mod-size")).toEqual(["val-s", "val-m"]);
    expect(availableIds(resolved, "mod-color")).toEqual(["val-negro"]);
  });

  it("disables a partially declared value that no tuple supports anymore", () => {
    const resolved = resolveClosedWorldModules(MODULES, CONFIGS, { "mod-size": "val-m" });
    // Only negro+M is declared for M.
    expect(availableIds(resolved, "mod-color")).toEqual(["val-negro"]);
  });
});

describe("resolveClosedWorldState", () => {
  it("purchasable only for an exactly declared tuple with enough stock", () => {
    const state = resolveClosedWorldState(MODULES, CONFIGS, { "mod-color": "val-negro", "mod-size": "val-s" }, 2);
    expect(state.configuration?.id).toBe("cfg-negro-s");
    expect(state.selectionComplete).toBe(true);
    expect(state.stock).toBe(3);
    expect(state.purchasable).toBe(true);
    expect(state.reason).toBeNull();
  });

  it("keeps the selection but blocks the purchase when stock is 0", () => {
    const state = resolveClosedWorldState(MODULES, CONFIGS, { "mod-color": "val-negro", "mod-size": "val-m" }, 1);
    expect(state.selectionComplete).toBe(true);
    expect(state.stock).toBe(0);
    expect(state.purchasable).toBe(false);
    expect(state.reason).toBe("stock_out");
  });

  it("treats stock null as uncontrolled → purchasable", () => {
    const state = resolveClosedWorldState(MODULES, CONFIGS, { "mod-color": "val-blanco", "mod-size": "val-s" }, 99);
    expect(state.stock).toBeNull();
    expect(state.purchasable).toBe(true);
  });

  it("blocks the purchase when the quantity exceeds the declared stock", () => {
    const state = resolveClosedWorldState(MODULES, CONFIGS, { "mod-color": "val-negro", "mod-size": "val-s" }, 4);
    expect(state.purchasable).toBe(false);
    expect(state.reason).toBe("stock_out");
  });

  it("reports an undeclared (inactive/inexistent) tuple instead of guessing a price", () => {
    const state = resolveClosedWorldState(MODULES, CONFIGS, { "mod-color": "val-gris", "mod-size": "val-l" }, 1);
    expect(state.configuration).toBeNull();
    expect(state.selectionComplete).toBe(false);
    expect(state.purchasable).toBe(false);
    expect(state.reason).toBe("undeclared");
  });

  it("reports an incomplete selection distinctly", () => {
    const state = resolveClosedWorldState(MODULES, CONFIGS, { "mod-color": "val-negro" }, 1);
    expect(state.purchasable).toBe(false);
    expect(state.reason).toBe("incomplete");
  });

  it("does not drop the selection when the declared tuple is out of stock", () => {
    const selected = { "mod-color": "val-negro", "mod-size": "val-m" };
    const state = resolveClosedWorldState(MODULES, CONFIGS, selected, 1);
    // A stock-0 tuple is still a declared tuple: the selector keeps it visible.
    expect(availableIds(state.modules, "mod-size")).toContain("val-m");
    expect(findDeclaredConfiguration(CONFIGS, selected)?.id).toBe("cfg-negro-m");
  });
});

describe("resolveConfigurationPrice", () => {
  const priced: BakedConfiguration = {
    ...CONFIGS[0],
    base_unit_price: 100000,
    price_tiers: [
      { min_quantity: 6, tier_price: 90000, price_modifier: 0, unit_price: 91500 },
      { min_quantity: 12, tier_price: 80000, price_modifier: 0, unit_price: 81500 },
    ],
  };

  it("uses the server unit_price of the tier that applies to the quantity", () => {
    expect(resolveConfigurationPrice(priced, 6)).toBe(91500);
    expect(resolveConfigurationPrice(priced, 12)).toBe(81500);
    expect(resolveConfigurationPrice(priced, 30)).toBe(81500);
  });

  it("falls back to the base unit price below the first tier", () => {
    expect(resolveConfigurationPrice(priced, 1)).toBe(100000);
  });

  it("returns null when the payload has no server price (baked catalog shape)", () => {
    expect(resolveConfigurationPrice(CONFIGS[0], 1)).toBeNull();
    expect(resolveConfigurationPrice(null, 1)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
//  PDP WIRING — el selector público consume el bake, no reconstruye
//  allowlists (F1 C8, S1). Source-structure test (Button.test.ts pattern).
// ════════════════════════════════════════════════════════════════════
import { readFileSync } from "fs";
import { resolve } from "path";

const detailSource = readFileSync(
  resolve(__dirname, "../pages/products/[slug].astro"),
  "utf-8"
);

describe("[slug].astro — mundo cerrado", () => {
  it("reads the declared configurations from the baked payload", () => {
    expect(detailSource).toContain("bakedVariants?.configurations");
    // C10: el mundo se decide con el flag has_configurations del bake, no solo
    // por presencia de filas (cerrado sin oferta no es legacy).
    expect(detailSource).toContain("isClosedWorld(currentConfigurations, bakedVariants?.hasConfigurations)");
    expect(detailSource).toContain("isClosedWorld(declaredConfigurations, variantsData.hasConfigurations)");
  });

  it("resolves availability from the declared tuples when the world is closed", () => {
    expect(detailSource).toContain("resolveClosedWorldState(");
    expect(detailSource).toContain("currentClosedWorld");
  });

  it("prefers the server-side tuple price and only derives it locally otherwise", () => {
    expect(detailSource).toContain("resolveConfigurationPrice(");
  });

  it("persists the declared tuple identity on the cart line", () => {
    expect(detailSource).toContain("persistConfigurationSnapshot(");
    expect(detailSource).toContain("configuration_value_ids");
  });

  it("blocks add-to-cart and the WhatsApp link without a declared tuple", () => {
    expect(detailSource).toContain("if (!isPurchasableNow()) return;");
    expect(detailSource).toContain("if (currentClosedWorld && !isPurchasableNow())");
  });

  it("never lists undeclared values in the static variety price table", () => {
    expect(detailSource).toContain("declaredValueIds.has(value.value_id)");
  });
});
