/**
 * Variant Selection Logic — Pure functions for VariantSelector
 *
 * These functions drive the client-side variant selection behavior:
 * - Price calculation (base + modifiers)
 * - Selection completeness check
 *
 * Used by: src/pages/products/[slug].astro (renderVariantSelector) and
 * src/components/variant-modal.js (live <variant-selector> consumers).
 */

// ─── TYPES ────────────────────────────────────────────────

export interface AttributeModule {
  id: string;
  module_id: string;
  name: string;
  slug: string;
  frontend_component: string;
  sort_order: number;
}

export interface ModuleValue {
  value_id: string;
  label: string;
  raw_value: string;
  hex_color: string | null;
  price_modifier: number;
  available: boolean;
}

export interface ModuleWithValues extends AttributeModule {
  values: ModuleValue[];
}

// ─── PRICE CALCULATION ────────────────────────────────────

/**
 * Compute final price: base_price + sum of selected value modifiers.
 * Price must never go below 0.
 *
 * @param basePrice - Product base price in Guaraníes
 * @param selectedModifiers - Array of price modifiers from selected values
 * @returns Final price (minimum 0)
 */
export function computeFinalPrice(basePrice: number, selectedModifiers: number[]): number {
  const total = selectedModifiers.reduce((sum, mod) => sum + mod, basePrice);
  return Math.max(0, total);
}

// ─── STOCK GATE ───────────────────────────────────────────

/**
 * Mundo cerrado (F1 C8, S1): ¿el stock declarado de la tupla alcanza para la
 * cantidad pedida?
 *
 * `stock === null` significa **sin control de stock** (el admin no lo declaró):
 * siempre alcanza. Un valor corrupto (NaN, no finito) NO es "sin control": no
 * se vende, porque un stock ilegible no puede autorizar una venta.
 *
 * @param stock - unidades declaradas para la combinación (null = sin control)
 * @param quantity - cantidad pedida (se sanea: 0/negativo/inválido cuenta como 1)
 */
export function isStockSufficient(
  stock: number | null | undefined,
  quantity: number
): boolean {
  if (stock === null || stock === undefined) return true;
  if (typeof stock !== "number" || !Number.isFinite(stock)) return false;
  const qty = Number.isFinite(quantity) && quantity >= 1 ? Math.floor(quantity) : 1;
  return stock >= qty;
}

// ─── SELECTION COMPLETENESS ───────────────────────────────

/**
 * Check if the current selection can be purchased (mundo cerrado).
 *
 * A module with at least one available value is required to have a selection.
 * A module with values but NO available value is *blocked* (e.g. every child
 * filtered out by the current allowlists): the combination does not exist, so
 * the selection is incomplete and add-to-cart stays disabled. F0 C5 replaced
 * the old "all-unavailable module is absent" rule, which turned a fully
 * blocked module into a false "complete".
 *
 * Only modules with zero values impose no requirement. Values without an
 * explicit `available` flag are treated as selectable (legacy payloads).
 *
 * @param modules - All modules with their values
 * @param selectedAttributes - Map of moduleId → valueId
 * @returns true if every module with values is selectable and selected
 */
export function isSelectionComplete(
  modules: ModuleWithValues[],
  selectedAttributes: Map<string, string>
): boolean {
  if (modules.length === 0) return true;

  return modules.every((mod) => {
    // No values declared for the module → nothing to require.
    if (mod.values.length === 0) return true;
    // A fully blocked module makes the combination non-existent: blocked.
    const hasSelectableValue = mod.values.some((v) => v.available !== false);
    if (!hasSelectableValue) return false;
    return selectedAttributes.has(mod.module_id);
  });
}


