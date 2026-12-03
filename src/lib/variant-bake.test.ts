/**
 * SSG bake — declared combinations (F1 C8, S1).
 *
 * The backend freezes `configurations` (active declared tuples) into the
 * catalog payload. The front must READ them: rebuilding allowlists from
 * assigned values is exactly the open-world behavior S1 removes.
 *
 * Fixture mirrors the real catalog row (see
 * Sublime-Ecommerce-Back/src/routes/public.ts CATALOG_CONFIGURATIONS_SUBQUERY).
 */

import { describe, it, expect } from "vitest";
import { resolveProductGraph } from "./catalog-batch";
import { getCatalogBuildData, resetCatalogCache, EMPTY_VARIANTS_DATA } from "./catalog-build";

const CONFIG_ROWS = [
  {
    id: "cfg-1",
    value_ids: ["val-negro", "val-s"],
    labels: [
      { value_id: "val-negro", label: "Negro" },
      { value_id: "val-s", label: "S" },
    ],
    stock: 3,
  },
  {
    id: "cfg-2",
    value_ids: ["val-blanco", "val-s"],
    labels: [
      { value_id: "val-blanco", label: "Blanco" },
      { value_id: "val-s", label: "S" },
    ],
    stock: null,
  },
];

const baseProduct = (extra: Record<string, unknown> = {}) => ({
  id: "p1",
  base_price: 100000,
  has_attribute_modules: 1,
  available_modules: [
    {
      module_id: "mod-color",
      name: "Color",
      slug: "color",
      frontend_component: "ColorSelector",
      sort_order: 1,
      values: [
        { value_id: "val-negro", label: "Negro", raw_value: "negro", hex_color: "#000", price_modifier: 0, available: 1 },
        { value_id: "val-blanco", label: "Blanco", raw_value: "blanco", hex_color: "#fff", price_modifier: 0, available: 1 },
      ],
    },
  ],
  dependencies: [],
  ...extra,
});

describe("resolveProductGraph — configurations", () => {
  it("carries the baked declared combinations through the graph", () => {
    const graph = resolveProductGraph(baseProduct({ configurations: CONFIG_ROWS }));

    expect(graph.configurations).toEqual(CONFIG_ROWS);
    expect(graph.bakeFailed).toBe(false);
  });

  it("tolerates the aggregate arriving as a JSON string", () => {
    const graph = resolveProductGraph(baseProduct({ configurations: JSON.stringify(CONFIG_ROWS) }));
    expect(graph.configurations).toEqual(CONFIG_ROWS);
  });

  it("degrades a corrupt/absent configurations aggregate to [] (legacy mode)", () => {
    expect(resolveProductGraph(baseProduct()).configurations).toEqual([]);
    expect(resolveProductGraph(baseProduct({ configurations: "not-json" })).configurations).toEqual([]);
    expect(resolveProductGraph(baseProduct({ configurations: { nope: true } })).configurations).toEqual([]);
  });

  it("does not turn a corrupted graph into a legacy product (bakeFailed stays loud)", () => {
    const graph = resolveProductGraph(baseProduct({ available_modules: null, configurations: CONFIG_ROWS }));
    expect(graph.configurations).toEqual([]);
    expect(graph.bakeFailed).toBe(true);
  });
});

describe("getCatalogBuildData — configurations reach the page payload", () => {
  const catalogRow = (id: string, configurations: unknown) => ({
    ...baseProduct({ configurations }),
    id,
    name: `Producto ${id}`,
    slug: `producto-${id}`,
  });

  it("exposes configurations per product in variantsByProduct", async () => {
    resetCatalogCache();
    const fetchMock = async (url: string) => ({
      ok: true,
      json: async () => ({
        data: url.includes("offset=0") ? [catalogRow("p1", CONFIG_ROWS), catalogRow("p2", [])] : [],
      }),
    });
    const original = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      const data = await getCatalogBuildData("http://localhost:8787");
      expect(data.variantsByProduct.get("p1")!.configurations).toEqual(CONFIG_ROWS);
      expect(data.variantsByProduct.get("p2")!.configurations).toEqual([]);
    } finally {
      globalThis.fetch = original;
      resetCatalogCache();
    }
  });
});

describe("EMPTY_VARIANTS_DATA", () => {
  it("declares no combinations (legacy fallback)", () => {
    expect(EMPTY_VARIANTS_DATA.configurations).toEqual([]);
    expect(EMPTY_VARIANTS_DATA.hasConfigurations).toBe(false);
  });
});

// ─── C10: has_configurations decide el mundo ───────────────────────
describe("bake — flag has_configurations (C10)", () => {
  it("cerrado sin oferta viaja como hasConfigurations: true + configurations: []", () => {
    const graph = resolveProductGraph(
      baseProduct({ configurations: [], has_configurations: 1 })
    );
    expect(graph.hasConfigurations).toBe(true);
    expect(graph.configurations).toEqual([]);
  });

  it("legacy viaja como hasConfigurations: false", () => {
    const graph = resolveProductGraph(baseProduct({ has_configurations: 0 }));
    expect(graph.hasConfigurations).toBe(false);
  });

  it("variantsByProduct propaga el flag por producto", async () => {
    resetCatalogCache();
    const fetchMock = async (url: string) => ({
      ok: true,
      json: async () => ({
        data: url.includes("offset=0")
          ? [
              { ...baseProduct({ configurations: [], has_configurations: 1 }), id: "p1", name: "A", slug: "a" },
              { ...baseProduct({ has_configurations: 0 }), id: "p2", name: "B", slug: "b" },
            ]
          : [],
      }),
    });
    const original = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      const data = await getCatalogBuildData("http://localhost:8787");
      expect(data.variantsByProduct.get("p1")!.hasConfigurations).toBe(true);
      expect(data.variantsByProduct.get("p1")!.configurations).toEqual([]);
      expect(data.variantsByProduct.get("p2")!.hasConfigurations).toBe(false);
    } finally {
      globalThis.fetch = original;
      resetCatalogCache();
    }
  });
});
