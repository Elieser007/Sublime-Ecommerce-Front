/**
 * Variant Dependency Filter — client-side port of the backend's
 * GET /api/public/products/:id/variants availability semantics.
 *
 * The backend returns ALL values plus the full dependency graph when called
 * without ?selected=. This module reproduces that filter logic exactly so the
 * storefront can resolve value availability and final price purely in the
 * browser — zero runtime /variants requests on catalog pages (SSG).
 *
 * Filter semantics (ported 1:1 from the backend):
 * - For a child module, relevantDeps = dependencies where child_module_id === module
 * - A value is available unless SOME selected parent module/value has
 *   restriction rows and none of them allow it:
 *   - depsForThisValue = relevantDeps where parent_module_id/value matches a selection
 *   - no deps for a given parent → that parent imposes no restriction
 *   - otherwise isAllowed = some dep whose child_value_id equals the value id
 * - F0 C2 (mundo cerrado): a wildcard row (`child_value_id NULL`) no longer
 *   means "the whole child module is allowed". The backend migrates those
 *   rows away; defensively, here they simply declare nothing, so a parent
 *   whose only rows are wildcards offers no child value at all.
 * - Only directly-selected parents constrain. No transitive chains.
 */

// ─── TYPES (backend response shape) ────────────────────────

import { selectedModifier, type VolumeModifier } from './attribute-volume-matrix';
import { isStockSufficient } from './variant-logic';

export interface BakedModuleValue {
  value_id: string;
  label: string;
  raw_value: string;
  hex_color: string | null;
  price_modifier: number;
  /** Overrides por volumen (attribute_volume_price). Ausente = comportamiento
   *  actual (modifier global). */
  volume_modifiers?: VolumeModifier[];
  available: boolean;
}

export interface BakedModule {
  module_id: string;
  name: string;
  slug: string;
  frontend_component: string;
  sort_order: number;
  values: BakedModuleValue[];
}

export interface VariantDependency {
  parent_module_id: string;
  parent_value_id: string;
  child_module_id: string;
  child_value_id: string | null;
}

export type SelectedValues = Map<string, string> | Record<string, string>;

// ─── MUNDO CERRADO (F1 C8, S1) ─────────────────────────────
// "Solo existe lo declarado": la tienda nunca ofrece lo que el admin no
// declaró. Una combinación existe porque hay una fila ACTIVA en
// `product_configuration` — no porque sea construible desde los valores
// asignados (mundo abierto, comportamiento legacy).
//
// Dos shapes llegan al front con los mismos datos:
// - bake SSG (GET /api/public/catalog): {id, value_ids, labels[{value_id,label}],
//   stock} — SIN precios, porque el catálogo ya trae `price_modifier` /
//   `volume_modifiers` por valor y `price_tiers` por producto.
// - GET /api/public/products/:id/variants: el mismo shape + `base_unit_price` y
//   `price_tiers[].unit_price` ya resueltos server-side.
// El precio se toma de `price_tiers[].unit_price` cuando existe; si no, se
// deriva con la MISMA fórmula que usa el backend para hornearlo
// (max(0, tier.price + Σ mod)).

/** Etiqueta de un valor declarado (shape del bake). */
export interface ConfigurationLabel {
  value_id: string;
  label: string;
}

/** Precio de un tier para una tupla declarada (shape de /variants). */
export interface ConfigurationPriceTier {
  min_quantity: number;
  tier_price: number;
  price_modifier: number;
  unit_price: number;
}

/**
 * Una combinación DECLARADA por el admin. El SSG hornea solo las activas.
 * `stock: null` = sin control de stock.
 */
export interface BakedConfiguration {
  id: string;
  /** Orden canónico server-side (module.sort_order, module.id). */
  value_ids: string[];
  /** Bake: [{value_id,label}] en orden canónico. /variants: labels planos. */
  labels?: Array<string | ConfigurationLabel>;
  stock: number | null;
  /** Precio unitario de la tupla a cantidad 1 (solo /variants). */
  base_unit_price?: number;
  /** Precios por volumen ya calculados server-side (solo /variants). */
  price_tiers?: ConfigurationPriceTier[];
}

/** Razón por la que una selección no se puede comprar (null = se puede). */
export type PurchaseBlockReason = "incomplete" | "undeclared" | "stock_out";

/** Estado resuelto de una selección en mundo cerrado. */
export interface ClosedWorldState {
  /** Módulos con allowlist declarada aplicada (solo lo ofrecido). */
  modules: BakedModule[];
  /** Tupla declarada que coincide EXACTAMENTE con la selección. */
  configuration: BakedConfiguration | null;
  selectionComplete: boolean;
  stock: number | null;
  purchasable: boolean;
  reason: PurchaseBlockReason | null;
}

// ─── HELPERS ───────────────────────────────────────────────

function toSelectionMap(selected: SelectedValues): Map<string, string> {
  return selected instanceof Map ? selected : new Map(Object.entries(selected));
}

function isValueAllowed(
  moduleId: string,
  valueId: string,
  dependencies: VariantDependency[],
  selected: Map<string, string>
): boolean {
  const relevantDeps = dependencies.filter((d) => d.child_module_id === moduleId);
  if (relevantDeps.length === 0) return true;

  for (const [parentModuleId, parentValueId] of selected) {
    // A module never constrains its own values.
    if (parentModuleId === moduleId) continue;

    const depsForThisValue = relevantDeps.filter(
      (d) => d.parent_module_id === parentModuleId && d.parent_value_id === parentValueId
    );

    // No restrictions declared for this parent value → no constraint from it.
    if (depsForThisValue.length === 0) continue;

    // Mundo cerrado (F0 C2): solo lo declarado explícitamente permite. Las
    // filas comodín (`child_value_id NULL`) ya no significan "todo vale".
    const isAllowed = depsForThisValue.some((d) => d.child_value_id === valueId);
    if (!isAllowed) return false;
  }

  return true;
}

/**
 * ¿El producto es de mundo cerrado? Lo es en cuanto el admin declaró al menos
 * una combinación (fila `product_configuration`). Sin filas, el producto es
 * pre-migración y conserva el contrato abierto anterior (igual que el backend).
 */
export function isClosedWorld(
  configurations: BakedConfiguration[] | null | undefined
): boolean {
  return Array.isArray(configurations) && configurations.length > 0;
}

/** Etiquetas legibles de una tupla declarada, tolerando ambos shapes. */
export function configurationLabels(
  configuration: BakedConfiguration | null | undefined
): string[] {
  const labels = configuration?.labels;
  if (!Array.isArray(labels)) return [];
  return labels
    .map((label) => (typeof label === "string" ? label : label?.label))
    .filter((label): label is string => typeof label === "string" && label.length > 0);
}

/** Ids de los valores seleccionados (identidad de la tupla en mundo cerrado). */
export function getSelectedValueIds(selected: SelectedValues): string[] {
  return [...toSelectionMap(selected).values()];
}

/**
 * Resuelve la selección contra las tuplas declaradas.
 *
 * La identidad de una combinación es el CONJUNTO de value ids (mismo criterio
 * que `matchConfiguration` del backend), así que el orden de selección es
 * irrelevante. Una selección vacía o parcial nunca coincide.
 */
export function findDeclaredConfiguration(
  configurations: BakedConfiguration[],
  selected: SelectedValues
): BakedConfiguration | null {
  const valueIds = getSelectedValueIds(selected);
  if (valueIds.length === 0) return null;
  const unique = new Set(valueIds);
  if (unique.size !== valueIds.length) return null;

  for (const configuration of configurations) {
    const declared = new Set(configuration.value_ids || []);
    if (declared.size !== unique.size) continue;
    let same = true;
    for (const id of unique) {
      if (!declared.has(id)) {
        same = false;
        break;
      }
    }
    if (same) return configuration;
  }
  return null;
}

/**
 * Aplica la allowlist declarada al grafo horneado.
 *
 * - Un valor que no aparece en ninguna tupla activa NO se ofrece (se elimina).
 * - Un módulo que se queda sin valores declarados se elimina entero.
 * - Un valor se ofrece (`available`) solo si existe una tupla activa que lo
 *   contiene junto con la selección actual de los demás módulos: es la
 *   navegación estándar de mundo cerrado, sin inventar combinaciones.
 */
export function resolveClosedWorldModules(
  modules: BakedModule[],
  configurations: BakedConfiguration[],
  selected: SelectedValues = {}
): BakedModule[] {
  const sel = toSelectionMap(selected);
  const selectedIds = [...sel.values()];

  const declaredValueIds = new Set<string>();
  for (const configuration of configurations) {
    for (const id of configuration.value_ids || []) declaredValueIds.add(id);
  }

  return modules
    .map((mod) => {
      const values = mod.values
        .filter((value) => declaredValueIds.has(value.value_id))
        .map((value) => {
          const required = [...selectedIds, value.value_id];
          const available = configurations.some((configuration) => {
            const declared = configuration.value_ids || [];
            return required.every((id) => declared.includes(id));
          });
          return { ...value, available };
        });
      return { ...mod, values };
    })
    .filter((mod) => mod.values.length > 0);
}

/**
 * Estado completo de una selección en mundo cerrado: qué se ofrece, qué tupla
 * declarada coincide y si se puede comprar.
 *
 * Una tupla declarada sin stock NO se deselecciona ni se oculta: se bloquea la
 * compra (`reason: "stock_out"`). Una tupla inexistente o inactiva tampoco se
 * ofrece: se reporta `undeclared` en vez de adivinar un precio.
 */
export function resolveClosedWorldState(
  modules: BakedModule[],
  configurations: BakedConfiguration[],
  selected: SelectedValues = {},
  quantity: number = 1
): ClosedWorldState {
  const sel = toSelectionMap(selected);
  const resolvedModules = resolveClosedWorldModules(modules, configurations, sel);
  const configuration = findDeclaredConfiguration(configurations, sel);

  if (!configuration) {
    // Selección parcial = el cliente todavía no terminó de elegir; una
    // selección completa que no coincide con ninguna tupla declarada es una
    // combinación inexistente o inactiva (nunca se adivina un precio).
    const partial = resolvedModules.some((mod) => !sel.has(mod.module_id));
    return {
      modules: resolvedModules,
      configuration: null,
      selectionComplete: false,
      stock: null,
      purchasable: false,
      reason: sel.size === 0 || partial ? "incomplete" : "undeclared",
    };
  }

  const stock = configuration.stock ?? null;
  const purchasable = isStockSufficient(stock, quantity);
  return {
    modules: resolvedModules,
    configuration,
    selectionComplete: true,
    stock,
    purchasable,
    reason: purchasable ? null : "stock_out",
  };
}

/**
 * Precio unitario server-side de la tupla para una cantidad, si el payload lo
 * trae (GET /variants). Devuelve `null` cuando no hay precio horneado (el shape
 * del catálogo SSG), y el caller deriva el precio con la misma fórmula local.
 */
export function resolveConfigurationPrice(
  configuration: BakedConfiguration | null | undefined,
  quantity: number
): number | null {
  if (!configuration) return null;
  const tiers = (configuration.price_tiers || []) as ConfigurationPriceTier[];
  const priced = tiers
    .filter((tier) => typeof tier?.unit_price === "number")
    .sort((a, b) => a.min_quantity - b.min_quantity);

  if (priced.length === 0) {
    return typeof configuration.base_unit_price === "number"
      ? configuration.base_unit_price
      : null;
  }

  const qty = Number.isFinite(quantity) && quantity > 0 ? quantity : 0;
  let applicable: ConfigurationPriceTier | null = null;
  for (const tier of priced) {
    if (tier.min_quantity <= qty) applicable = tier;
    else break;
  }
  if (applicable) return applicable.unit_price;
  return typeof configuration.base_unit_price === "number"
    ? configuration.base_unit_price
    : null;
}

// ─── PUBLIC API ────────────────────────────────────────────

/**
 * Compute each value's `available` flag given the current selections.
 * Returns new module/value objects — the input is never mutated.
 * Values that the backend would have filtered out are kept but flagged
 * `available: false` so the <variant-selector> UI can disable them.
 */
export function resolveAvailable(
  modules: BakedModule[],
  dependencies: VariantDependency[],
  selected: SelectedValues = {}
): BakedModule[] {
  const sel = toSelectionMap(selected);
  return modules.map((mod) => ({
    ...mod,
    values: mod.values.map((value) => ({
      ...value,
      available: isValueAllowed(mod.module_id, value.value_id, dependencies, sel),
    })),
  }));
}

/**
 * Final price = basePrice (already tier-adjusted by the caller) plus the sum
 * of the price_modifier of every selected value. Never below 0.
 *
 * `tierQty` (min_quantity del tier aplicable) activa la matriz variedad ×
 * volumen: `mod(value) = override(value, tier.min_quantity) ?? global(value)`.
 * Sin `tierQty` se conserva el comportamiento actual (solo modifier global).
 */
export function resolveFinalPrice(
  basePrice: number,
  modules: BakedModule[],
  selected: SelectedValues = {},
  tierQty: number = 0
): number {
  const sel = toSelectionMap(selected);
  let total = basePrice;
  for (const [moduleId, valueId] of sel) {
    const mod = modules.find((m) => m.module_id === moduleId);
    const value = mod?.values.find((v) => v.value_id === valueId);
    if (value && typeof value.price_modifier === "number") {
      total += selectedModifier(
        value.value_id,
        tierQty,
        value.price_modifier,
        value.volume_modifiers
      );
    }
  }
  return Math.max(0, total);
}
