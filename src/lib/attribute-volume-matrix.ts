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

export interface Coverage {
  total: number;
  ok: number;
  missing: number;
  hasTiers: boolean;
  hasValues: boolean;
}

/**
 * Con el modelo actual no hay huecos calculables: cada par
 * (valor × tier) tiene precio final. Hay "hueco" solo si faltan
 * tiers o valores, o si un tier tiene precio inválido.
 */
export function getCoverage(tiers: VolumeTier[], values: AssignedValue[]): Coverage {
  const at = activeTiers(tiers);
  const total = at.length * (values || []).length;
  let ok = 0;
  if (at.length > 0 && (values || []).length > 0) {
    ok = total; // todo par computa finalPrice sin excepción
  }
  return {
    total,
    ok,
    missing: total - ok,
    hasTiers: at.length > 0,
    hasValues: (values || []).length > 0,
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
