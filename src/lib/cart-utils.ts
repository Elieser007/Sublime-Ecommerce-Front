import type { PriceTier } from './public-api';
import { getTierForQuantity, formatTierLabel } from './price-utils';
import {
  explicitTierPrice,
  normalizeVolumeModifiers,
  sumModifiers,
  type VolumeModifier,
} from './attribute-volume-matrix';

export type CartAttributeValue = string | { value_id: string } | null | undefined;

export type SelectedAttributes = Record<string, {
  value_id: string;
  label: string;
  raw_value: string;
  price_modifier?: number;
  /** Overrides por volumen de la matriz (ausente en items viejos = global). */
  volume_modifiers?: VolumeModifier[];
  type_name?: string;
}>;

export interface CartItem {
  id: string;
  composite_key?: string;
  name: string;
  price: number;
  image: string;
  quantity: number;
  price_tiers?: PriceTier[];
  selected_tier_id?: string;
  selected_tier_price?: number;
  selected_tier_min_qty?: number;
  selected_attributes?: SelectedAttributes;
  /**
   * Mundo cerrado (F1 C6/C8, S1): identidad de la tupla DECLARADA que originó
   * el item. Se escribe al agregar (o al validar contra el backend) y es lo que
   * el carrito compara contra las combinaciones activas del producto.
   */
  configuration_id?: string | null;
  configuration_value_ids?: string[];
  configuration_labels?: string[];
  /** Precios explícitos de la tupla por volumen (Fase 3, S2). Vacío/ausente = fórmula. */
  configuration_explicit_tiers?: { min_quantity: number; price: number }[];
  /** Stock declarado de la tupla al momento de validar (null = sin control). */
  stock?: number | null;
  /** false = la tupla ya no está declarada/activa o no alcanza el stock. */
  purchasable?: boolean;
  /** Razón del bloqueo: "not_declared" | "stock_out". */
  unavailable_reason?: CartBlockReason;
}

function escapeKeySegment(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/~/g, '\\~').replace(/=/g, '\\=');
}

function unescapeKeySegment(s: string): string {
  return s.replace(/\\=/g, '=').replace(/\\~/g, '~').replace(/\\:/g, ':').replace(/\\\\/g, '\\');
}

function escapeForMatch(s: string): string {
  return escapeKeySegment(s);
}

function parseEscapedPairs(segment: string): string[] {
  const pairs: string[] = [];
  let current = '';
  let i = 0;
  while (i < segment.length) {
    if (segment[i] === '\\' && i + 1 < segment.length) {
      current += segment[i] + segment[i + 1];
      i += 2;
    } else if (segment[i] === '~') {
      pairs.push(current);
      current = '';
      i++;
    } else {
      current += segment[i];
      i++;
    }
  }
  if (current) pairs.push(current);
  return pairs;
}

function findUnescapedColon(s: string): number {
  let i = 0;
  while (i < s.length) {
    if (s[i] === '\\' && i + 1 < s.length) {
      i += 2;
    } else if (s[i] === ':') {
      return i;
    } else {
      i++;
    }
  }
  return -1;
}

export function getCartKey(productId: string, attributes?: Record<string, CartAttributeValue>): string {
  if (!attributes || Object.keys(attributes).length === 0) return escapeKeySegment(productId);
  const parts = Object.keys(attributes)
    .sort()
    .map(k => {
      const v = attributes[k];
      const valueId = typeof v === 'object' && v !== null ? v.value_id : v;
      return valueId ? `${escapeKeySegment(k)}=${escapeKeySegment(String(valueId))}` : null;
    })
    .filter(Boolean);
  return parts.length > 0 ? `${escapeKeySegment(productId)}:${parts.join('~')}` : escapeKeySegment(productId);
}

export function hasAttribute(compositeKey: string, moduleId: string): boolean {
  const idx = findUnescapedColon(compositeKey);
  if (idx === -1) return false;
  const segment = compositeKey.slice(idx + 1);
  return parseEscapedPairs(segment).some(p => p.startsWith(`${escapeForMatch(moduleId)}=`));
}

export function getAttributeValue(compositeKey: string, moduleId: string): string | null {
  const idx = findUnescapedColon(compositeKey);
  if (idx === -1) return null;
  const segment = compositeKey.slice(idx + 1);
  const prefix = `${escapeForMatch(moduleId)}=`;
  for (const p of parseEscapedPairs(segment)) {
    if (p.startsWith(prefix)) return unescapeKeySegment(p.slice(prefix.length));
  }
  return null;
}

export function sanitizeQuantity(qty: number): number {
  return Number.isFinite(qty) && qty >= 1 ? qty : 1;
}

// ─── MUNDO CERRADO: VALIDACIÓN DEL CARRITO (F1 C8, S1) ─────
// El carrito vive en LocalStorage, así que al cargarlo hay que revalidarlo
// contra las combinaciones que el backend declara HOY: una tupla que se
// desactivó, se borró o se quedó sin stock deja de ser comprable. Se marca el
// item (no se borra solo) y queda excluido del total y del WhatsApp.

/** Una combinación declarada tal como la sirve el backend. */
export interface DeclaredConfiguration {
  id: string;
  value_ids: string[];
  labels?: Array<string | { value_id: string; label: string }>;
  stock: number | null;
}

/** Mundo del producto según GET /api/public/products/:id/variants. */
export interface ProductWorld {
  mode: "closed" | "legacy";
  configurations: DeclaredConfiguration[];
}

export type CartBlockReason = "legacy" | "not_declared" | "stock_out" | null;

export interface CartValidation {
  purchasable: boolean;
  reason: CartBlockReason;
  stock: number | null;
  configuration: DeclaredConfiguration | null;
}

/** Etiquetas de una tupla declarada (tolera labels planos y objetos). */
export function declaredLabels(configuration: DeclaredConfiguration | null | undefined): string[] {
  const labels = configuration?.labels;
  if (!Array.isArray(labels)) return [];
  return labels
    .map((label) => (typeof label === "string" ? label : label?.label))
    .filter((label): label is string => typeof label === 'string' && label.length > 0);
}

/**
 * Ids de valores que identifican la tupla del item. Se guardan explícitamente
 * al agregar (`configuration_value_ids`); los items agregados antes de esta
 * feature los exponen igual vía `selected_attributes`, así que no se pierden.
 */
export function getItemConfigurationValueIds(item: CartItem): string[] {
  if (Array.isArray(item?.configuration_value_ids) && item.configuration_value_ids.length > 0) {
    return item.configuration_value_ids.filter((v) => typeof v === 'string' && v.length > 0);
  }
  const attrs = item?.selected_attributes;
  if (!attrs) return [];
  return Object.values(attrs)
    .map((attr) => attr?.value_id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
}

/**
 * Busca la combinación declarada que coincide con el conjunto de value ids
 * (mismo criterio que el backend: el orden no importa, un id repetido nunca
 * es una tupla válida). Devuelve null si no está declarada.
 */
export function matchDeclaredConfiguration(
  configurations: DeclaredConfiguration[],
  valueIds: string[]
): DeclaredConfiguration | null {
  const unique = new Set(valueIds);
  if (unique.size === 0 || unique.size !== valueIds.length) return null;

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
 * Valida un item del carrito contra el mundo del producto.
 *
 * - Sin identidad de tupla (producto simple / item viejo) → comprable (legacy).
 * - Sin mundo autoritativo (`undefined`: fetch falló o el producto no se pudo
 *   consultar) → se conserva el estado previo; nunca se bloquea por ignorancia.
 * - Mundo legacy (producto sin combinaciones declaradas) → comprable.
 * - Mundo cerrado → solo una tupla ACTIVA declarada con stock suficiente.
 */
export function validateCartItem(
  item: CartItem,
  world: ProductWorld | undefined
): CartValidation {
  const valueIds = getItemConfigurationValueIds(item);
  if (valueIds.length === 0) {
    return { purchasable: true, reason: 'legacy', stock: null, configuration: null };
  }

  if (!world) {
    const previousStock = typeof item.stock === 'number' ? item.stock : null;
    return {
      purchasable: item.purchasable !== false,
      reason: item.unavailable_reason ?? null,
      stock: previousStock,
      configuration: null,
    };
  }

  if (world.mode !== 'closed') {
    return { purchasable: true, reason: 'legacy', stock: null, configuration: null };
  }

  const configuration = matchDeclaredConfiguration(world.configurations || [], valueIds);
  if (!configuration) {
    return { purchasable: false, reason: 'not_declared', stock: null, configuration: null };
  }

  const stock = configuration.stock ?? null;
  const stockOk =
    stock === null || (Number.isFinite(stock) && stock >= sanitizeQuantity(item.quantity));
  return {
    purchasable: stockOk,
    reason: stockOk ? null : 'stock_out',
    stock,
    configuration,
  };
}

/**
 * Aplica la validación a todo el carrito y devuelve los items marcados.
 * El item NO se borra: se marca `purchasable: false` con la razón, para que la
 * UI lo muestre y el cliente decida quitarlo. Los items de productos sin mundo
 * autoritativo quedan intactos.
 */
export function applyCartValidation(
  cart: CartItem[],
  worlds: Record<string, ProductWorld | undefined>
): CartItem[] {
  return cart.map((item) => {
    const world = worlds[item.id];
    if (!world) return item;

    const validation = validateCartItem(item, world);
    const configuration = validation.configuration;
    const valueIds = configuration ? configuration.value_ids : getItemConfigurationValueIds(item);

    return {
      ...item,
      ...(configuration
        ? {
            configuration_id: configuration.id,
            configuration_value_ids: configuration.value_ids,
            configuration_labels: declaredLabels(configuration),
          }
        : {}),
      ...(valueIds.length > 0 ? { configuration_value_ids: valueIds } : {}),
      stock: validation.stock,
      purchasable: validation.purchasable,
      ...(validation.reason && validation.reason !== 'legacy'
        ? { unavailable_reason: validation.reason }
        : { unavailable_reason: undefined }),
    };
  });
}

/** Un item es comprable salvo que la validación lo haya marcado. */
export function isPurchasableItem(item: CartItem): boolean {
  return item?.purchasable !== false;
}

/** Items que entran en el total y en el pedido de WhatsApp. */
export function getPurchasableItems(cart: CartItem[]): CartItem[] {
  return (cart || []).filter(isPurchasableItem);
}

/**
 * Persiste el carrito validado. `cart.js` sigue siendo el dueño de las
 * mutaciones (add/remove), pero la validación necesita escribir las marcas que
 * después leen el resumen y el carrito. Nunca lanza: sin LocalStorage (SSR,
 * modo privado) simplemente no persiste.
 */
export function saveCartItems(cart: CartItem[]): void {
  try {
    localStorage.setItem('cart', JSON.stringify(cart));
  } catch { /* ignore in non-browser environments */ }
}

/** Snapshot de la tupla declarada que se guarda con el item. */
export interface ConfigurationSnapshot {
  configuration_id: string;
  configuration_value_ids: string[];
  configuration_labels: string[];
  configuration_explicit_tiers?: { min_quantity: number; price: number }[];
  stock: number | null;
}

/**
 * Escribe el snapshot de la tupla declarada en la línea recién agregada.
 *
 * `addToCartWithOptions` (cart.js) sólo copia los campos conocidos del item, y
 * la identidad de la combinación no está entre ellos: el PDP la persiste acá
 * inmediatamente después de agregar, usando la MISMA composite key.
 */
export function persistConfigurationSnapshot(
  productId: string,
  attributes: Record<string, CartAttributeValue> | undefined,
  snapshot: ConfigurationSnapshot
): boolean {
  try {
    const raw = JSON.parse(localStorage.getItem('cart') || '[]');
    if (!Array.isArray(raw)) return false;

    const key = getCartKey(productId, attributes);
    let changed = false;
    const next = raw.map((item: any) => {
      if (!item || (item.composite_key || item.id) !== key) return item;
      changed = true;
      return {
        ...item,
        configuration_id: snapshot.configuration_id,
        configuration_value_ids: snapshot.configuration_value_ids,
        configuration_labels: snapshot.configuration_labels,
        ...(snapshot.configuration_explicit_tiers !== undefined
          ? { configuration_explicit_tiers: snapshot.configuration_explicit_tiers }
          : {}),
        stock: snapshot.stock,
      };
    });

    if (changed) saveCartItems(next);
    return changed;
  } catch {
    return false;
  }
}

export function sanitizePrice(p: number): number {
  return Number.isFinite(p) ? p : 0;
}

/**
 * Volumen (min_quantity del tier aplicable) que gobierna la matriz. Cuando no
 * hay tier aplicable se usa un valor que nunca matchea un override (≤ 0), de
 * modo que el modifier global actual sea el que manda.
 */
function getMatrixTierQty(item: CartItem): number {
  const tier = getApplicableTier(item);
  if (tier) return tier.min_quantity;
  const stored = Number(item.selected_tier_min_qty);
  return Number.isInteger(stored) ? stored : 0;
}

/**
 * Modifiers de los atributos seleccionados resueltos con la matriz
 * variedad × volumen: override del volumen aplicable ?? modifier global.
 * Items viejos (sin `volume_modifiers`) conservan su comportamiento actual.
 */
function getSurcharges(item: CartItem): number {
  if (!item.selected_attributes) return 0;
  const tierQty = getMatrixTierQty(item);
  return sumModifiers(Object.values(item.selected_attributes), tierQty);
}

export function getApplicableTier(item: CartItem): PriceTier | null {
  if (!item.price_tiers || item.price_tiers.length === 0) return null;
  return getTierForQuantity(item.price_tiers, sanitizeQuantity(item.quantity));
}

export function getEffectivePrice(item: CartItem): number {
  // Fase 3 (S2): precio explícito de la combinación manda sobre todo.
  const explicit = explicitTierPrice(item.configuration_explicit_tiers, getMatrixTierQty(item));
  if (explicit !== null) return explicit;

  const surcharges = getSurcharges(item);

  let tierUnit: number;
  if (item.price_tiers && item.price_tiers.length > 0) {
    const tier = getApplicableTier(item);
    tierUnit = tier ? tier.price : sanitizePrice(item.price);
  } else {
    tierUnit = Number.isFinite(item.selected_tier_price)
      ? (item.selected_tier_price as number)
      : sanitizePrice(item.price);
  }

  return Math.max(0, tierUnit + surcharges);
}

export function getItemTotal(item: CartItem): number {
  return getEffectivePrice(item) * sanitizeQuantity(item.quantity);
}

export function getCartTierBadge(item: CartItem): { label: string; active: boolean } | null {
  if (!item.price_tiers || item.price_tiers.length === 0) return null;
  const tier = getApplicableTier(item);
  if (!tier) return null;
  const cheapestPrice = Math.min(...item.price_tiers.map((t) => t.price));
  return { label: formatTierLabel(tier), active: tier.price === cheapestPrice };
}

export function reevalTier(item: CartItem): CartItem {
  if (!item.price_tiers || item.price_tiers.length === 0) return item;

  const tier = getTierForQuantity(item.price_tiers, item.quantity);

  return {
    ...item,
    selected_tier_id: tier?.id,
    selected_tier_price: tier?.price ?? undefined,
    selected_tier_min_qty: tier?.min_quantity,
  };
}

export function isHashKey(compositeKey: string | undefined): boolean {
  if (!compositeKey) return false;
  if (compositeKey.includes(':')) return false;
  const lastDash = compositeKey.lastIndexOf('-');
  if (lastDash === -1) return false;
  const suffix = compositeKey.slice(lastDash + 1);
  return /^[0-9a-f]{6,}$/.test(suffix);
}

export function migrateCart(cart: CartItem[]): CartItem[] {
  let changed = false;
  const migrated = cart.map((item) => {
    let next = item;

    const needsMigration = !item.composite_key || isHashKey(item.composite_key);
    if (needsMigration) {
      next = {
        ...next,
        composite_key: getCartKey(item.id, item.selected_attributes),
        price_tiers: item.price_tiers || [],
      };
    }

    // Matriz variedad × volumen: normaliza los overrides por atributo. Los
    // items viejos (sin la clave) quedan intactos y siguen usando el global.
    if (next.selected_attributes) {
      let attrsChanged = false;
      const attrs: SelectedAttributes = {};
      for (const [moduleId, attr] of Object.entries(next.selected_attributes)) {
        if (attr && attr.volume_modifiers !== undefined) {
          const normalized = normalizeVolumeModifiers(attr.volume_modifiers, String((attr as any)?.value_id ?? ''));
          if (JSON.stringify(normalized) !== JSON.stringify(attr.volume_modifiers)) {
            attrsChanged = true;
          }
          attrs[moduleId] = { ...attr, volume_modifiers: normalized };
        } else {
          attrs[moduleId] = attr;
        }
      }
      if (attrsChanged) next = { ...next, selected_attributes: attrs };
    }

    const qty = sanitizeQuantity(next.quantity);
    if (qty !== next.quantity) {
      next = { ...next, quantity: qty };
    }

    if (next.price_tiers && next.price_tiers.length > 0) {
      const refreshed = reevalTier(next);
      if (
        refreshed.selected_tier_id !== next.selected_tier_id ||
        refreshed.selected_tier_price !== next.selected_tier_price ||
        refreshed.selected_tier_min_qty !== next.selected_tier_min_qty
      ) {
        next = refreshed;
      }
    }

    if (next !== item) changed = true;
    return next;
  });
  if (changed) {
    try {
      localStorage.setItem('cart', JSON.stringify(migrated));
    } catch { /* ignore in non-browser environments */ }
  }
  return migrated;
}
