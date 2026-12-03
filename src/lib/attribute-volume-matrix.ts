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
