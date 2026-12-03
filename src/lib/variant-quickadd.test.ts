/**
 * variant-filter — quick-add (modal de variantes) en mundo cerrado (F1 C10, S1).
 *
 * R2 de C8: el quick-add del catálogo/home resolvía disponibilidad con el grafo
 * viejo de dependencias. Ahora lee `configurations` del bake (mismo payload que
 * la PDP) y bloquea la compra cuando la tupla no es declarada-activa-con-stock.
 * Sin `configurations` el producto es legacy y el comportamiento es el anterior.
 *
 * Fixture (producto combo: Moda × Talle):
 *   val-negro + val-s  (stock 3)
 *   val-negro + val-m  (stock 0)
 *   val-blanco + val-s (stock null = sin control)
 *   val-gris NO está declarado; el grafo viejo además excluye val-gris cuando
 *   hay un padre seleccionado (para probar que en legacy sí se aplica).
 */

import { describe, it, expect } from "vitest";
import {
  normalizeConfigurations,
  quickAddVariantsPayload,
  resolveQuickAddState,
  quickAddBlockMessage,
  normalizeHasConfigurations,
  isClosedWorld,
  resolveClosedWorldState,
  type BakedConfiguration,
  type BakedModule,
  type VariantDependency,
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

/** Grafo viejo (mundo abierto): Algodón… negro permite S/M; el resto no limita. */
const DEPENDENCIES: VariantDependency[] = [
  { parent_module_id: "mod-color", parent_value_id: "val-negro", child_module_id: "mod-size", child_value_id: "val-s" },
  { parent_module_id: "mod-color", parent_value_id: "val-negro", child_module_id: "mod-size", child_value_id: "val-m" },
];

const CONFIGS: BakedConfiguration[] = [
  { id: "cfg-negro-s", value_ids: ["val-negro", "val-s"], labels: ["Negro", "S"], stock: 3 },
  { id: "cfg-negro-m", value_ids: ["val-negro", "val-m"], labels: ["Negro", "M"], stock: 0 },
  { id: "cfg-blanco-s", value_ids: ["val-blanco", "val-s"], labels: ["Blanco", "S"], stock: null },
];

describe("normalizeConfigurations", () => {
  it("acepta el array ya parseado del bake", () => {
    expect(normalizeConfigurations(CONFIGS)).toEqual(CONFIGS);
  });

  it("acepta el JSON string del atributo y descarta filas sin value_ids", () => {
    const raw = JSON.stringify([
      { id: "ok", value_ids: ["val-negro", "val-s"], stock: 1 },
      { id: "no-values" },
      { id: "empty", value_ids: [] },
      null,
    ]);
    expect(normalizeConfigurations(raw).map((c) => c.id)).toEqual(["ok"]);
  });

  it("degrada a [] con payload corrupto o ausente", () => {
    expect(normalizeConfigurations(undefined)).toEqual([]);
    expect(normalizeConfigurations(null)).toEqual([]);
    expect(normalizeConfigurations("not-json")).toEqual([]);
    expect(normalizeConfigurations({ nope: true })).toEqual([]);
  });
});

describe("quickAddVariantsPayload", () => {
  it("conserva el payload horneado tal cual cuando ya trae configurations", () => {
    const payload = { modules: MODULES, dependencies: DEPENDENCIES, configurations: CONFIGS };
    const merged = quickAddVariantsPayload(payload, []);
    expect(merged.configurations).toEqual(CONFIGS);
    expect(merged.modules).toBe(MODULES);
  });

  it("propaga las configurations del producto cuando el bake no las trae", () => {
    const merged = quickAddVariantsPayload({ modules: MODULES, dependencies: DEPENDENCIES }, CONFIGS);
    expect(merged.configurations).toEqual(CONFIGS);
  });

  it("sin payload y sin configurations del producto devuelve [] (legacy intacto)", () => {
    expect(quickAddVariantsPayload(null).configurations).toEqual([]);
    expect(quickAddVariantsPayload({ modules: MODULES }, undefined).configurations).toEqual([]);
  });
});

describe("resolveQuickAddState — legacy (sin configurations)", () => {
  it("no es mundo cerrado y usa el grafo viejo de dependencias", () => {
    const state = resolveQuickAddState(MODULES, DEPENDENCIES, [], { "mod-color": "val-negro" });
    expect(state.closedWorld).toBe(false);
    expect(state.configuration).toBeNull();
    const size = state.modules.find((m) => m.module_id === "mod-size")!;
    expect(size.values.filter((v) => v.available).map((v) => v.value_id)).toEqual(["val-s", "val-m"]);
    expect(state.selectionComplete).toBe(false);
    expect(state.purchasable).toBe(false);
    expect(state.reason).toBe("incomplete");
    expect(quickAddBlockMessage(state)).toBeNull();
  });

  it("con la selección completa es comprable (mismo contrato anterior)", () => {
    const state = resolveQuickAddState(MODULES, DEPENDENCIES, [], { "mod-color": "val-negro", "mod-size": "val-s" });
    expect(state.closedWorld).toBe(false);
    expect(state.selectionComplete).toBe(true);
    expect(state.purchasable).toBe(true);
    expect(state.reason).toBeNull();
    expect(quickAddBlockMessage(state)).toBeNull();
  });

  it("un producto legacy con stock nunca se bloquea por stock", () => {
    const state = resolveQuickAddState(MODULES, DEPENDENCIES, null, { "mod-color": "val-blanco", "mod-size": "val-l" }, 999);
    expect(state.closedWorld).toBe(false);
    expect(state.stock).toBeNull();
    expect(state.purchasable).toBe(true);
  });
});

describe("resolveQuickAddState — mundo cerrado", () => {
  it("una tupla declarada con stock alcanza para la cantidad pedida", () => {
    const state = resolveQuickAddState(MODULES, DEPENDENCIES, CONFIGS, { "mod-color": "val-negro", "mod-size": "val-s" }, 3);
    expect(state.closedWorld).toBe(true);
    expect(state.configuration?.id).toBe("cfg-negro-s");
    expect(state.stock).toBe(3);
    expect(state.purchasable).toBe(true);
    expect(state.reason).toBeNull();
    expect(quickAddBlockMessage(state)).toBeNull();
  });

  it("stock declarado 0 bloquea el quick-add y no deselecciona la tupla", () => {
    const state = resolveQuickAddState(MODULES, DEPENDENCIES, CONFIGS, { "mod-color": "val-negro", "mod-size": "val-m" }, 1);
    expect(state.configuration?.id).toBe("cfg-negro-m");
    expect(state.purchasable).toBe(false);
    expect(state.reason).toBe("stock_out");
    const size = state.modules.find((m) => m.module_id === "mod-size")!;
    expect(size.values.find((v) => v.value_id === "val-m")!.available).toBe(true);
    expect(quickAddBlockMessage(state)).toBe("Sin stock para esta combinación.");
  });

  it("cantidad mayor al stock bloquea con el stock restante", () => {
    const state = resolveQuickAddState(MODULES, DEPENDENCIES, CONFIGS, { "mod-color": "val-negro", "mod-size": "val-s" }, 5);
    expect(state.purchasable).toBe(false);
    expect(state.reason).toBe("stock_out");
    expect(quickAddBlockMessage(state)).toBe("Stock insuficiente: quedan 3 u.");
  });

  it("una combinación NO declarada se bloquea (nunca se inventa)", () => {
    const state = resolveQuickAddState(MODULES, DEPENDENCIES, CONFIGS, { "mod-color": "val-gris", "mod-size": "val-s" }, 1);
    expect(state.configuration).toBeNull();
    expect(state.selectionComplete).toBe(false);
    expect(state.purchasable).toBe(false);
    expect(state.reason).toBe("undeclared");
    expect(quickAddBlockMessage(state)).toBe("Esta combinación no está disponible.");
    // En cerrado, gris no se ofrece: el grafo viejo ya no manda.
    const color = state.modules.find((m) => m.module_id === "mod-color")!;
    expect(color.values.map((v) => v.value_id)).toEqual(["val-negro", "val-blanco"]);
  });

  it("stock null = sin control de stock", () => {
    const state = resolveQuickAddState(MODULES, DEPENDENCIES, CONFIGS, { "mod-color": "val-blanco", "mod-size": "val-s" }, 999);
    expect(state.stock).toBeNull();
    expect(state.purchasable).toBe(true);
  });

  it("selección parcial no se reporta como no declarada", () => {
    const state = resolveQuickAddState(MODULES, DEPENDENCIES, CONFIGS, { "mod-color": "val-negro" }, 1);
    expect(state.purchasable).toBe(false);
    expect(state.reason).toBe("incomplete");
    expect(quickAddBlockMessage(state)).toBeNull();
  });
});

// ─── CONTRATO C10: has_configurations ──────────────────────────────
// GET /api/public/catalog trae `has_configurations` (1/0) por producto. Es la
// autoridad del mundo: 0 = legacy; 1 con configurations:[] = CERRADO SIN
// OFERTA (ninguna tupla activa, no se cae al legacy); 1 con items = activas.

describe("normalizeHasConfigurations", () => {
  it("normaliza 1/0 y true/false; ausente o corrupto = desconocido", () => {
    expect(normalizeHasConfigurations(1)).toBe(true);
    expect(normalizeHasConfigurations(true)).toBe(true);
    expect(normalizeHasConfigurations(0)).toBe(false);
    expect(normalizeHasConfigurations(false)).toBe(false);
    expect(normalizeHasConfigurations(undefined)).toBeNull();
    expect(normalizeHasConfigurations(null)).toBeNull();
    expect(normalizeHasConfigurations("1")).toBeNull();
  });
});

describe("isClosedWorld — flag del backend", () => {
  it("el flag manda sobre la presencia de filas", () => {
    expect(isClosedWorld([], true)).toBe(true);
    expect(isClosedWorld([], 1)).toBe(true);
    expect(isClosedWorld(CONFIGS, false)).toBe(false);
    expect(isClosedWorld(CONFIGS, 0)).toBe(false);
  });

  it("sin flag conserva la heurística (payloads viejos)", () => {
    expect(isClosedWorld(CONFIGS)).toBe(true);
    expect(isClosedWorld([])).toBe(false);
    expect(isClosedWorld(undefined)).toBe(false);
  });
});

describe("cerrado SIN oferta (has_configurations=1, configurations=[]) ", () => {
  it("resolveClosedWorldState no ofrece nada y no cae al mundo abierto", () => {
    const state = resolveClosedWorldState(MODULES, [], {}, 1);
    expect(state.modules).toEqual([]);
    expect(state.configuration).toBeNull();
    expect(state.purchasable).toBe(false);
    expect(state.reason).toBe("no_offer");
  });

  it("el quick-add queda cerrado y bloqueado aunque haya módulos", () => {
    const state = resolveQuickAddState(MODULES, DEPENDENCIES, [], {}, 1, true);
    expect(state.closedWorld).toBe(true);
    expect(state.purchasable).toBe(false);
    expect(state.reason).toBe("no_offer");
    expect(state.modules).toEqual([]);
    expect(quickAddBlockMessage(state)).toBe(
      "No hay combinaciones disponibles para este producto."
    );
  });

  it("has_configurations=0 es legacy aunque haya filas (flag autoridad)", () => {
    const state = resolveQuickAddState(
      MODULES,
      DEPENDENCIES,
      CONFIGS,
      { "mod-color": "val-negro", "mod-size": "val-s" },
      1,
      0
    );
    expect(state.closedWorld).toBe(false);
    expect(state.purchasable).toBe(true);
  });
});

describe("quickAddVariantsPayload — flag", () => {
  it("conserva hasConfigurations del bake cerrado sin oferta", () => {
    const merged = quickAddVariantsPayload({ modules: MODULES, configurations: [], hasConfigurations: true }, []);
    expect(merged.hasConfigurations).toBe(true);
    expect(merged.configurations).toEqual([]);
  });

  it("normaliza el flag crudo has_configurations del producto", () => {
    expect(quickAddVariantsPayload({ modules: MODULES }, undefined, 1).hasConfigurations).toBe(true);
    expect(quickAddVariantsPayload({ modules: MODULES, has_configurations: 0 }, CONFIGS, 1).hasConfigurations).toBe(
      false
    );
  });

  it("sin flag deja el payload legacy sin la clave", () => {
    const merged = quickAddVariantsPayload({ modules: MODULES }, undefined);
    expect("hasConfigurations" in merged).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
//  ADMIN — retiro del editor legacy (C10, S2)
//  Source-structure test (mismo patrón que variant-closed.test.ts): el editor
//  viejo de exclusiones solo existe para productos legacy; con ≥1 fila de
//  configuración se oculta por completo, no colapsado.
// ════════════════════════════════════════════════════════════════════
import { readFileSync } from "fs";
import { resolve } from "path";

const matrizSource = readFileSync(
  resolve(__dirname, "../pages/admin/matriz.astro"),
  "utf-8"
);

describe("matriz.astro — retiro del editor legacy", () => {
  it("un producto con configuraciones oculta el editor viejo entero", () => {
    expect(matrizSource).toContain("function syncLegacyEditor()");
    expect(matrizSource).toContain("const shouldHide = configs.length > 0;");
    expect(matrizSource).toContain("box.hidden = shouldHide;");
  });

  it("el bloque legado por card no se renderiza cuando hay configuraciones", () => {
    expect(matrizSource).toContain("if (configs.length > 0) return '';");
  });

  it("recarga de configuraciones re-renderiza las cards si cambia la visibilidad", () => {
    expect(matrizSource).toContain("if (await loadConfigs()) renderCards();");
  });

  it("el CSS oculta el detalle legado con [hidden]", () => {
    const css = readFileSync(resolve(__dirname, "../styles/admin-shared.css"), "utf-8");
    expect(css).toContain(".mx-legacy[hidden]");
  });
});

// ════════════════════════════════════════════════════════════════════
//  QUICK-ADD UI — modal + card consumen el núcleo cerrado
//  El modal es JS plano de Web Component (sin DOM tests en el repo), así que
//  se verifica su cableado por estructura y el comportamiento por el núcleo.
// ════════════════════════════════════════════════════════════════════
const modalSource = readFileSync(
  resolve(__dirname, "../components/variant-modal.js"),
  "utf-8"
);
const cardSource = readFileSync(
  resolve(__dirname, "../components/product-card.js"),
  "utf-8"
);

describe("variant-modal — quick-add cerrado", () => {
  it("resuelve disponibilidad con el núcleo cerrado, no con el grafo viejo", () => {
    expect(modalSource).toContain("resolveQuickAddState(");
    expect(modalSource).toContain("const resolved = this._quickAddState().modules;");
    // El grafo viejo ya no se consulta directo desde el modal.
    expect(modalSource).not.toContain("resolveAvailable(");
  });

  it("lee configurations y el flag has_configurations del bake", () => {
    expect(modalSource).toContain("baked?.configurations");
    expect(modalSource).toContain("baked?.hasConfigurations");
  });

  it("bloquea la confirmación con mensaje cuando la tupla no es comprable", () => {
    expect(modalSource).toContain("quickAddBlockMessage(this._quickAddState())");
    expect(modalSource).toContain("_flashConfirmError(blockMessage)");
    expect(modalSource).toContain("No hay combinaciones disponibles para este producto.");
  });
});

describe("product-card — propagación del mundo", () => {
  it("el payload del quick-add garantiza configurations + flag del producto", () => {
    expect(cardSource).toContain("quickAddVariantsPayload(");
    expect(cardSource).toContain("product.configurations");
    expect(cardSource).toContain("product.has_configurations ?? product.hasConfigurations");
  });
});
