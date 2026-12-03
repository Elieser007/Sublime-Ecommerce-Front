/**
 * attribute-volume-matrix — lógica pura para la UI unificada
 * atributo × volumen (artboard 02-cards-variedad).
 *
 * Datos: tiers/cantidad (`product_price`) + modifiers por variedad
 * (`attribute_value_price`, global) + overrides por volumen (tabla aditiva
 * `attribute_volume_price`).
 *
 * Regla de precio del contrato:
 *   tier  = getTierForQuantity(tiers, qty)
 *   mod(value) = override(value, tier.min_quantity) ?? global(value)
 *   unit  = max(0, tier.price + Σ mods)
 * Items/dispositivos sin `volume_modifiers` conservan el comportamiento
 * actual (modifier global). Estas funciones calculan cobertura, precio y
 * formato sin tocar el DOM, para testearlas con vitest y reutilizarlas en
 * carrito, WhatsApp, bake SSG y AttributeManager.
 */

export interface VolumeTier {
  id: string;
  min_quantity: number;
  price: number;
  is_active?: number | boolean;
}

export interface AssignedValue {
  id: string;
  label: string;
  price_modifier: number;
  /** Módulo que declara el valor. Agrupa el producto cartesiano de la
   *  cobertura (`getCoverage`); sin él todos los valores caen en un grupo. */
  module_id?: string;
  /** Nombre legible del módulo, solo para el texto de cobertura. */
  module_name?: string;
  /** Overrides por volumen (additive table attribute_volume_price).
   *  Ausente/vacío = comportamiento actual (modifier global). */
  volume_modifiers?: VolumeModifier[];
}

/** Fila de `attribute_volume_price`: override del modifier global para un
 *  par (variedad, volumen) de un producto. */
export interface VolumeModifier {
  value_id: string;
  min_quantity: number;
  price_modifier: number;
}

/** Valor de atributo tal como lo consumen carrito/PDP/bake. */
export interface ModifierValue {
  value_id?: string;
  price_modifier?: number;
  volume_modifiers?: VolumeModifier[];
}

/** Tier mínimo que necesita la regla de precio (`getTierForQuantity`). */
export interface ApplicableTier {
  min_quantity: number;
  price: number;
}

export function formatGs(n: number): string {
  const v = Number(n) || 0;
  return `₲${v.toLocaleString('es-PY')}`;
}

/** Solo tiers activos y válidos, ordenados por cantidad. */
export function activeTiers(tiers: VolumeTier[]): VolumeTier[] {
  return (tiers || [])
    .filter((t) => (t.is_active === undefined || t.is_active === 1 || t.is_active === true) && Number(t.min_quantity) > 0 && Number.isFinite(Number(t.price)))
    .sort((a, b) => a.min_quantity - b.min_quantity);
}

/** Precio final computable hoy: tier + modifier, nunca negativo. */
export function finalPrice(tierPrice: number, modifier: number): number {
  const t = Number.isFinite(Number(tierPrice)) ? Number(tierPrice) : 0;
  const m = Number.isFinite(Number(modifier)) ? Number(modifier) : 0;
  return Math.max(0, t + m);
}

/**
 * Normaliza el payload de `volume_modifiers` (API admin/público, JSON
 * string de un proxy, o basura): filas inválidas se descartan. Nunca lanza.
 */
export function normalizeVolumeModifiers(raw: unknown, ownerValueId = ''): VolumeModifier[] {
  let parsed: unknown = raw;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];

  const owner = typeof ownerValueId === 'string' ? ownerValueId : '';
  const out: VolumeModifier[] = [];
  for (const row of parsed) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    // El API público anida los overrides dentro de cada valor (sin value_id);
    // el admin los devuelve planos (con value_id). Se aceptan ambas formas:
    // sin value_id heredan el dueño que pasa el llamador.
    const valueId = typeof r.value_id === 'string' && r.value_id ? r.value_id : owner;
    const minQuantity = Number(r.min_quantity);
    const priceModifier = Number(r.price_modifier);
    if (!valueId) continue;
    if (!Number.isInteger(minQuantity) || minQuantity <= 0) continue;
    if (!Number.isFinite(priceModifier)) continue;
    out.push({ value_id: valueId, min_quantity: minQuantity, price_modifier: priceModifier });
  }
  return out;
}

/**
 * Regla del contrato: `mod(value) = override(value, tier.min_quantity) ?? global(value)`.
 * Un override `0` es válido y gana al global; sin fila para ese volumen
 * (o con filas inválidas) se devuelve el modifier global actual.
 */
export function selectedModifier(
  valueId: string,
  tierQty: number,
  globalMod: number,
  overrides?: VolumeModifier[] | null
): number {
  const global = Number(globalMod);
  const fallback = Number.isFinite(global) ? global : 0;
  const tier = Number(tierQty);
  if (!Number.isInteger(tier) || tier <= 0) return fallback;

  for (const row of normalizeVolumeModifiers(overrides, valueId)) {
    if (row.value_id === valueId && row.min_quantity === tier) return row.price_modifier;
  }
  return fallback;
}

/** Σ de los modifiers resueltos (matriz) de los valores seleccionados. */
export function sumModifiers(values: ModifierValue[], tierQty: number): number {
  return (values || []).reduce(
    (sum, v) =>
      sum +
      selectedModifier(
        String(v?.value_id ?? ''),
        tierQty,
        Number(v?.price_modifier) || 0,
        v?.volume_modifiers
      ),
    0
  );
}

/** `unit = max(0, tier.price + Σ mods)` para la variedad/volumen aplicable. */
export function unitPriceForTier(
  tierPrice: number,
  tierQty: number,
  values: ModifierValue[]
): number {
  return finalPrice(tierPrice, sumModifiers(values, tierQty));
}

/** Allowlist de combinaciones: fila de `attribute_dependencies` tras la
 *  migración de F0 C2 (sin comodín `child_value_id NULL`). */
export interface CoverageDependency {
  parent_module_id: string;
  parent_value_id: string;
  child_module_id: string;
  child_value_id: string | null;
}

export interface Coverage {
  /** Producto cartesiano de los valores asignados (todas las combinaciones
   *  posibles de los módulos del producto). */
  total: number;
  /** Tuplas que las allowlists actuales permiten ("declaradas"). */
  ok: number;
  /** Tuplas del cartesiano que ninguna allowlist declara. */
  missing: number;
  /** El producto tiene al menos un volumen activo (dimensión de precio). */
  hasTiers: boolean;
  hasValues: boolean;
  /** Etiquetas legibles de las combinaciones no declaradas (máx 20). */
  undeclared: string[];
  /** `true` si el cartesiano superó el tope de enumeración y los conteos son
   *  parciales (productos absurdamente grandes). */
  truncated: boolean;
}

/** Tope de tuplas enumeradas: evita explotar el render del admin. */
const COVERAGE_MAX_TUPLES = 4000;
/** Tope de combinaciones listadas como "falta declarar". */
const COVERAGE_MAX_UNDECLARED = 20;

/** Un grupo de valores por módulo (orden de aparición preservado). */
type CoverageGroup = { key: string; name: string; values: AssignedValue[] };

function coverageGroups(values: AssignedValue[]): CoverageGroup[] {
  const groups = new Map<string, CoverageGroup>();
  for (const v of values || []) {
    if (!v || !v.id) continue;
    const key = v.module_id ?? '';
    const group = groups.get(key) ?? {
      key,
      name: v.module_name ?? v.module_id ?? '',
      values: [],
    };
    group.values.push(v);
    groups.set(key, group);
  }
  return [...groups.values()].filter((g) => g.values.length > 0);
}

function tupleLabel(group: CoverageGroup, value: AssignedValue): string {
  return group.name ? `${group.name}: ${value.label}` : value.label;
}

/**
 * Una tupla es válida solo si ninguna allowlist la excluye. Por cada par
 * (módulo padre, valor padre) elegido en la tupla: si hay filas para un
 * módulo hijo presente en la tupla, el valor elegido debe estar entre los
 * `child_value_id` explícitos. Las filas comodín (`child_value_id NULL`) no
 * declaran nada (F0 C2): dejan el conjunto permitido vacío.
 */
function tuplePermitted(tuple: Map<string, string>, deps: CoverageDependency[]): boolean {
  for (const [parentModuleId, parentValueId] of tuple) {
    const byChild = new Map<string, Set<string>>();
    for (const d of deps) {
      if (!d || d.parent_module_id !== parentModuleId || d.parent_value_id !== parentValueId) continue;
      // Un módulo nunca se restringe a sí mismo; el hijo debe estar en la tupla.
      if (d.child_module_id === parentModuleId || !tuple.has(d.child_module_id)) continue;
      const allowed = byChild.get(d.child_module_id) ?? new Set<string>();
      if (d.child_value_id) allowed.add(String(d.child_value_id));
      byChild.set(d.child_module_id, allowed);
    }
    for (const [childModuleId, allowed] of byChild) {
      if (!allowed.has(String(tuple.get(childModuleId)))) return false;
    }
  }
  return true;
}

/**
 * Cobertura real del mundo cerrado: tuplas PERMITIDAS por las allowlists
 * actuales contra el producto cartesiano de los valores asignados al producto.
 *
 * Ya no hay "✓" ficticio: `ok === total` solo si cada combinación posible está
 * declarada. `undeclared` devuelve las combinaciones que faltan declarar, para
 * que el admin vea qué le queda por cargar.
 *
 * Los volúmenes no multiplican el conteo: el resultado se mide en tuplas de
 * valores (la dimensión de precio la cubre `hasTiers`).
 */
export function getCoverage(
  tiers: VolumeTier[],
  values: AssignedValue[],
  dependencies: CoverageDependency[] = []
): Coverage {
  const at = activeTiers(tiers);
  const groups = coverageGroups(values);
  const deps = (dependencies || []).filter((d) => !!d);
  const result: Coverage = {
    total: 0,
    ok: 0,
    missing: 0,
    hasTiers: at.length > 0,
    hasValues: groups.length > 0,
    undeclared: [],
    truncated: false,
  };
  if (groups.length === 0) return result;

  const undeclared: string[] = [];
  let total = 0;
  let ok = 0;

  const walk = (index: number, tuple: Map<string, string>, labels: string[]): void => {
    if (total >= COVERAGE_MAX_TUPLES) {
      result.truncated = true;
      return;
    }
    if (index === groups.length) {
      total++;
      if (tuplePermitted(tuple, deps)) {
        ok++;
      } else if (undeclared.length < COVERAGE_MAX_UNDECLARED) {
        undeclared.push(labels.join(' + '));
      }
      return;
    }
    const group = groups[index];
    for (const value of group.values) {
      tuple.set(group.key, String(value.id));
      labels.push(tupleLabel(group, value));
      walk(index + 1, tuple, labels);
      labels.pop();
      tuple.delete(group.key);
      if (result.truncated) return;
    }
  };
  walk(0, new Map<string, string>(), []);

  return {
    ...result,
    total,
    ok,
    missing: total - ok,
    undeclared,
  };
}

/**
 * F1 C7 — combinaciones declaradas (mundo cerrado).
 *
 * Una `product_configuration` dice que esa tupla EXISTE y cuánto stock hay.
 * La identidad de la tupla es el conjunto de `value_ids` (orden canónico:
 * el backend la guarda ordenada por módulo). Todo lo que no está declarado
 * no existe en la tienda.
 */
export interface ProductConfiguration {
  id: string;
  product_id?: string;
  value_ids: string[];
  /** `null` = sin control de cantidad (nunca se agota). */
  stock: number | null;
  is_active: number | boolean;
  values?: Array<{ id: string; label: string; module_id?: string; module_name?: string }>;
}

/** Ids únicos y ordenados: la identidad canónica de una tupla. */
export function canonicalValueIds(valueIds: unknown): string[] {
  const list = Array.isArray(valueIds) ? valueIds : [];
  return [...new Set(list.filter((id): id is string => typeof id === 'string' && id !== ''))].sort();
}

/** Clave de identidad de una tupla (misma combinación sin importar el orden). */
export function configurationKey(valueIds: unknown): string {
  return canonicalValueIds(valueIds).join('|');
}

/** Índice clave canónica → fila declarada (la última gana en duplicados). */
export function indexConfigurations(
  configs?: ProductConfiguration[] | null
): Map<string, ProductConfiguration> {
  const map = new Map<string, ProductConfiguration>();
  for (const c of configs || []) {
    if (!c || typeof c.id !== 'string') continue;
    const key = configurationKey(c.value_ids);
    if (!key) continue;
    map.set(key, c);
  }
  return map;
}

/** Una combinación del producto cartesiano, lista para pintar una fila. */
export interface ValueTuple {
  /** Clave canónica: permite cruzarla con `indexConfigurations`. */
  key: string;
  value_ids: string[];
  /** Etiquetas legibles "Módulo: Valor" en el orden de los módulos. */
  labels: string[];
}

/**
 * Enumera el producto cartesiano de los valores asignados al producto: cada
 * elemento es una combinación declarable. Tope defensivo para no explotar el
 * render de un producto absurdo (mismo tope que la cobertura).
 */
export function enumerateValueTuples(
  values: AssignedValue[],
  maxTuples = COVERAGE_MAX_TUPLES
): { tuples: ValueTuple[]; truncated: boolean } {
  const groups = coverageGroups(values);
  const tuples: ValueTuple[] = [];
  const limit = Number.isFinite(maxTuples) && maxTuples > 0 ? maxTuples : COVERAGE_MAX_TUPLES;
  let truncated = false;
  if (groups.length === 0) return { tuples, truncated };

  const walk = (index: number, ids: string[], labels: string[]): void => {
    if (truncated) return;
    if (index === groups.length) {
      if (tuples.length >= limit) {
        truncated = true;
        return;
      }
      tuples.push({ key: configurationKey(ids), value_ids: [...ids], labels: [...labels] });
      return;
    }
    const group = groups[index];
    for (const value of group.values) {
      ids.push(String(value.id));
      labels.push(tupleLabel(group, value));
      walk(index + 1, ids, labels);
      labels.pop();
      ids.pop();
      if (truncated) return;
    }
  };
  walk(0, [], []);
  return { tuples, truncated };
}

/** Estado que ve el admin/tienda para una combinación declarada. */
export type ConfigurationStatus = 'active' | 'sold_out' | 'inactive';

/**
 * Estado visual: desactivada gana; `stock === 0` es "sin stock" (declarada
 * pero no vendible); `stock === null` es activa sin control de cantidad.
 */
export function configurationStatus(
  config: Pick<ProductConfiguration, 'is_active' | 'stock'>
): ConfigurationStatus {
  if (!config || !(config.is_active === 1 || config.is_active === true)) return 'inactive';
  if (config.stock !== null && Number(config.stock) === 0) return 'sold_out';
  return 'active';
}

/**
 * Stock tipeado por el admin: vacío = `null` (sin control), entero ≥ 0 = tope.
 * Devuelve `ok:false` sin lanzar ante basura, para que la UI avise y repinte.
 */
export function parseStockInput(
  raw: unknown
): { ok: true; stock: number | null } | { ok: false; stock: null; error: string } {
  const invalid = { ok: false as const, stock: null, error: 'Stock inválido: usá un entero ≥ 0 o dejalo vacío (sin control).' };
  if (raw === null || raw === undefined) return { ok: true, stock: null };
  const text = String(raw).trim();
  if (text === '') return { ok: true, stock: null };
  if (!/^\d+$/.test(text)) return invalid;
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n < 0) return invalid;
  return { ok: true, stock: n };
}

/** Cobertura del mundo cerrado: combinaciones declaradas ACTIVAS vs cartesiano. */
export interface ConfigurationCoverage extends Coverage {
  /** `configurations` = cuenta filas declaradas; `legacy` = fallback por
   *  allowlists para productos viejos que todavía no tienen ninguna fila. */
  source: 'configurations' | 'legacy';
  /** Combinaciones del cartesiano con fila declarada (activa o no). */
  declared: number;
  /** Declaradas y activas: lo que la tienda puede ofrecer. */
  active: number;
  /** Declaradas pero desactivadas por el admin. */
  inactive: number;
  /** Activas con `stock === 0`: declaradas pero no vendibles. */
  soldOut: number;
}

/**
 * Cobertura real de F1: `active` (declaradas y activas) contra el producto
 * cartesiano de valores asignados. Si el producto todavía no tiene ninguna
 * combinación declarada (datos viejos), cae a la cobertura vieja por
 * allowlists (`getCoverage`) y lo informa con `source: 'legacy'`.
 */
export function getConfigurationCoverage(
  tiers: VolumeTier[],
  values: AssignedValue[],
  configs: ProductConfiguration[] | null | undefined,
  dependencies: CoverageDependency[] = []
): ConfigurationCoverage {
  const list = (configs || []).filter((c) => !!c);
  if (list.length === 0) {
    const legacy = getCoverage(tiers, values, dependencies);
    return {
      ...legacy,
      source: 'legacy',
      declared: legacy.ok,
      active: legacy.ok,
      inactive: 0,
      soldOut: 0,
    };
  }

  const index = indexConfigurations(list);
  const { tuples, truncated } = enumerateValueTuples(values);
  const undeclared: string[] = [];
  let declared = 0;
  let active = 0;
  let soldOut = 0;

  for (const tuple of tuples) {
    const row = index.get(tuple.key);
    if (row) {
      declared++;
      if (configurationStatus(row) !== 'inactive') {
        active++;
        if (configurationStatus(row) === 'sold_out') soldOut++;
      }
    }
    if (!row || configurationStatus(row) === 'inactive') {
      if (undeclared.length < COVERAGE_MAX_UNDECLARED) undeclared.push(tuple.labels.join(' + '));
    }
  }

  return {
    total: tuples.length,
    ok: active,
    missing: tuples.length - active,
    hasTiers: activeTiers(tiers).length > 0,
    hasValues: tuples.length > 0,
    undeclared,
    truncated,
    source: 'configurations',
    declared,
    active,
    inactive: declared - active,
    soldOut,
  };
}

/* ─── F1 (S2/S5): precio final por combinación × volumen ──────────────
 *
 * Contrato B1: `config_tier_price` guarda el precio FINAL de una
 * combinación declarada en un volumen. La fila explícita
 * (`GET/PUT/DELETE .../configurations/:configId/tiers`) tiene prioridad;
 * sin fila, el precio se calcula con la fórmula vigente
 * (`unit = tier + Σ extras`). Nunca un 0 de relleno: una fila inválida no
 * existe para la UI. */

/** Fila explícita de `config_tier_price`: precio final de la combinación
 *  en ese volumen (reemplaza el cálculo, no se le suma nada). */
export interface ExplicitTier {
  min_quantity: number;
  price: number;
}

/**
 * Normaliza `explicit_tiers` (respuesta B1, agregado del bake, JSON string
 * de un proxy o basura). Solo sobreviven filas con cantidad entera > 0 y
 * precio finito > 0 (S5: nada de ceros); en duplicados gana la última.
 * Orden ascendente por cantidad. Nunca lanza.
 */
export function normalizeExplicitTiers(raw: unknown): ExplicitTier[] {
  let parsed: unknown = raw;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];

  const byQty = new Map<number, number>();
  for (const row of parsed) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const qty = Number(r.min_quantity);
    const price = Number(r.price);
    if (!Number.isInteger(qty) || qty <= 0) continue;
    if (!Number.isFinite(price) || price < 0) continue;
    byQty.set(qty, price);
  }
  return [...byQty.entries()]
    .map(([min_quantity, price]) => ({ min_quantity, price }))
    .sort((a, b) => a.min_quantity - b.min_quantity);
}

/** Precio explícito de la combinación para ese volumen exacto, o `null`
 *  (sin fila = el caller usa el precio calculado). */
export function explicitTierPrice(raw: unknown, minQuantity: number): number | null {
  const qty = Number(minQuantity);
  if (!Number.isInteger(qty) || qty <= 0) return null;
  const row = normalizeExplicitTiers(raw).find((t) => t.min_quantity === qty);
  return row ? row.price : null;
}

/**
 * Precio unitario de la combinación en un volumen: el explícito manda;
 * sin fila se usa la fórmula actual (`tier + Σ extras`). Es el cálculo
 * offline del bake/PDP (sin backend).
 */
export function unitPriceForConfiguration(
  tierPrice: number,
  tierQty: number,
  values: ModifierValue[],
  explicitTiers?: unknown
): number {
  const explicit = explicitTierPrice(explicitTiers, tierQty);
  if (explicit !== null) return explicit;
  return unitPriceForTier(tierPrice, tierQty, values);
}

/** Fila de precio de una card para un volumen: base, extras y final. */
export interface ConfigurationTierPriceRow {
  min_quantity: number;
  /** Precio del volumen (reemplaza el base_price del producto). */
  base: number;
  /** Σ de extras de los valores de la combinación en este volumen. */
  extras: number;
  /** Fórmula vigente: `max(0, base + extras)`. */
  computed: number;
  /** Precio final explícito del admin para (combinación, volumen). */
  explicit: number | null;
  /** Lo que se cobra: `explicit ?? computed`. */
  unit: number;
}

/**
 * Resuelve las filas de una card (una por volumen activo) de una
 * combinación declarada. `values` son los valores de la combinación
 * (normalmente uno por módulo) y de ellos salen los extras.
 */
export function configurationTierPrices(
  tiers: VolumeTier[],
  values: ModifierValue[],
  explicitTiers?: unknown
): ConfigurationTierPriceRow[] {
  const explicitRows = normalizeExplicitTiers(explicitTiers);
  return activeTiers(tiers).map((tier) => {
    const base = Number(tier.price) || 0;
    const extras = sumModifiers(values, Number(tier.min_quantity));
    const computed = finalPrice(base, extras);
    const explicit = explicitTierPrice(explicitRows, Number(tier.min_quantity));
    return {
      min_quantity: Number(tier.min_quantity),
      base,
      extras,
      computed,
      explicit,
      unit: explicit !== null ? explicit : computed,
    };
  });
}

/**
 * Etiquetas legibles `Módulo: Valor` de una tupla, en el orden de los
 * módulos del producto (no en el orden en que vino el payload). Los ids
 * que no están asignados se muestran al final para no mentir por omisión.
 */
export function configurationLabels(valueIds: unknown, values: AssignedValue[]): string[] {
  const ids = canonicalValueIds(valueIds);
  const pending = new Set(ids);
  const labels: string[] = [];
  for (const group of coverageGroups(values)) {
    const match = group.values.find((v) => pending.has(String(v.id)));
    if (!match) continue;
    pending.delete(String(match.id));
    labels.push(tupleLabel(group, match));
  }
  for (const id of ids) {
    if (pending.has(id)) labels.push(id);
  }
  return labels;
}

/** Título de la card: `ModA: X + ModB: Y` en orden de módulos. */
export function configurationTitle(valueIds: unknown, values: AssignedValue[]): string {
  return configurationLabels(valueIds, values).join(' + ');
}

/** Una card = una combinación declarada del producto (S1). */
export interface ConfigurationCardModel {
  config: ProductConfiguration;
  /** Ids canónicos de la tupla. */
  value_ids: string[];
  labels: string[];
  title: string;
  status: ConfigurationStatus;
}

/** Cards por combinación declarada, ordenadas por título (determinista). */
export function configurationCards(
  configs: ProductConfiguration[] | null | undefined,
  values: AssignedValue[]
): ConfigurationCardModel[] {
  const known = new Set((values || []).map((v) => String(v.id)));
  const rows = (configs || [])
    .filter((config): config is ProductConfiguration => !!config && typeof config.id === 'string')
    .map((config) => {
      const value_ids = canonicalValueIds(config.value_ids);
      // Sin basura: una combinación con valores desasignados no se puede vender
      // (la tienda solo ofrece valores asignados), así que no se muestra.
      if (!value_ids.every((id) => known.has(String(id)))) return null;
      const labels = configurationLabels(value_ids, values);
      return {
        config,
        value_ids,
        labels,
        title: labels.join(' + '),
        status: configurationStatus(config),
      };
    })
    .filter((row): row is ConfigurationCardModel => row !== null);
  return rows.sort((a, b) => a.title.localeCompare(b.title, 'es'));
}

export function validateNewVolume(qty: unknown, price: unknown): string | null {
  const q = Number(qty);
  const p = Number(price);
  if (!Number.isInteger(q) || q <= 0) return 'Cantidad inválida (entero > 0)';
  if (!Number.isFinite(p) || p <= 0) return 'Precio base inválido (> 0)';
  return null;
}

export function validateNewVariety(label: unknown): string | null {
  const s = String(label ?? '').trim();
  if (!s) return 'Nombre de variedad requerido';
  if (s.length > 80) return 'Nombre demasiado largo (máx 80)';
  return null;
}
