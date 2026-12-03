/**
 * Cart utility — LocalStorage-based cart for Sublime E-commerce
 *
 * Single source of truth for cart operations.
 * Used by ProductCard, Header, CartSummary, ProductDetail, etc.
 */

import { formatPrice } from './format.ts';
import { getCartKey, reevalTier, migrateCart, getEffectivePrice, getItemTotal } from './cart-utils';
import { track } from './analytics';

export { formatPrice };

const CART_KEY = 'cart';

/**
 * Unified upper bound for customer quantity selectors.
 * The library is the enforcement point: every write path clamps here.
 */
export const MAX_QUANTITY = 9999;

/**
 * Get the full cart array from LocalStorage.
 * Auto-migrates old items (adds composite_key and price_tiers).
 * @returns {Array} cart items
 */
export function getCart() {
  try {
    const raw = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
    return migrateCart(raw);
  } catch {
    return [];
  }
}

/**
 * Save cart array to LocalStorage
 * @param {Array} cart
 */
function saveCart(cart) {
  localStorage.setItem(CART_KEY, JSON.stringify(cart));
  window.dispatchEvent(new Event('storage'));
}

/**
 * Report a cart mutation (S14).
 *
 * `cart.js` is the single choke point every UI path shares (product card,
 * variant modal, detail page, cart page), so add/remove analytics live here
 * and nowhere else. `track()` is inert until the layout calls
 * `initAnalytics()`, so the existing unit tests see no behavioural change.
 *
 * @param {'add_to_cart'|'remove_from_cart'} name
 * @param {Object} item - resulting (or removed) cart line
 * @param {string} [productSlug] - slug when the caller knows it; cart lines
 *   only persist ids, so it is often absent and then omitted from the payload
 */
function trackCartMutation(name, item, productSlug) {
  if (!item) return;
  const unitPrice = getEffectivePrice(item);
  track(name, {
    productSlug: productSlug || item.slug,
    quantity: item.quantity,
    unitPrice,
    // Line value after the mutation: quantity x effective (tier) unit price.
    value: getItemTotal(item),
  });
}

/**
 * Add a product to the cart (or increment quantity if exists).
 * Simple version — no variant attributes or tier pricing.
 * @param {Object} product - { id, slug?, name, price, image, quantity? }
 * @returns {Array} updated cart
 */
export function addToCart(product) {
  const cart = getCart();
  const existing = cart.find((item) => item.id === product.id);

  if (existing) {
    existing.quantity = Math.min(MAX_QUANTITY, existing.quantity + (product.quantity || 1));
    if (product.slug && !existing.slug) existing.slug = product.slug;
  } else {
    cart.push({
      id: product.id,
      composite_key: getCartKey(product.id),
      name: product.name,
      price: product.price,
      image: product.image,
      quantity: Math.min(MAX_QUANTITY, product.quantity || 1),
      // Persisted so remove_from_cart can still attribute the product to a
      // slug after the line is gone, even when its caller does not know it.
      ...(product.slug ? { slug: product.slug } : {}),
    });
  }

  saveCart(cart);
  trackCartMutation('add_to_cart', cart.find((item) => item.id === product.id), product.slug);
  return cart;
}

/**
 * Add a product with options (variant attributes, tier pricing).
 * Matches duplicates by composite_key (id + hash of attributes).
 * Used by the product detail page where variants and tier pricing matter.
 *
 * @param {Object} product - { id, name, price, image, quantity?, price_tiers?, selected_tier_id?, selected_tier_price?, selected_tier_min_qty?, selected_attributes? }
 * @returns {Array} updated cart
 */
export function addToCartWithOptions(product) {
  const cart = getCart();
  const compositeKey = getCartKey(product.id, product.selected_attributes);

  const existing = cart.find((item) => item.composite_key === compositeKey);

  if (existing) {
    existing.quantity = Math.min(MAX_QUANTITY, existing.quantity + (product.quantity || 1));
    if (product.slug && !existing.slug) existing.slug = product.slug;
    if (product.selected_tier_id) {
      existing.selected_tier_id = product.selected_tier_id;
      existing.selected_tier_price = product.selected_tier_price;
      existing.selected_tier_min_qty = product.selected_tier_min_qty;
    }
    if (product.configuration_explicit_tiers) {
      existing.configuration_explicit_tiers = product.configuration_explicit_tiers;
    }
    if (product.price_tiers) {
      existing.price_tiers = product.price_tiers;
    }
    // Matriz variedad × volumen (S9): refrescar los atributos para que los
    // overrides recién cargados viajen con el item (items viejos, sin
    // volume_modifiers, conservan el modifier global).
    if (product.selected_attributes) {
      existing.selected_attributes = product.selected_attributes;
    }
  } else {
    cart.push({
      id: product.id,
      composite_key: compositeKey,
      name: product.name,
      price: product.price,
      image: product.image,
      quantity: Math.min(MAX_QUANTITY, product.quantity || 1),
      ...(product.slug ? { slug: product.slug } : {}),
      ...(product.price_tiers ? { price_tiers: product.price_tiers } : {}),
      ...(product.selected_tier_id ? {
        selected_tier_id: product.selected_tier_id,
        selected_tier_price: product.selected_tier_price,
        selected_tier_min_qty: product.selected_tier_min_qty,
      } : {}),
      ...(product.selected_attributes ? { selected_attributes: product.selected_attributes } : {}),
      ...(product.configuration_explicit_tiers ? { configuration_explicit_tiers: product.configuration_explicit_tiers } : {}),
    });
  }

  saveCart(cart);
  trackCartMutation('add_to_cart', cart.find((item) => item.composite_key === compositeKey), product.slug);
  return cart;
}

/**
 * Get total item count in cart
 * @returns {number}
 */
export function getCartCount() {
  return getCart().reduce((sum, item) => sum + item.quantity, 0);
}

/**
 * Update quantity for a cart item by composite_key.
 * Re-evaluates tier pricing after quantity change.
 * @param {string} compositeKey
 * @param {number} quantity - new quantity (minimum 1)
 * @returns {Array} updated cart
 */
export function updateCartQuantity(compositeKey, quantity) {
  const cart = getCart();
  const item = cart.find((i) => i.composite_key === compositeKey);
  if (item) {
    item.quantity = Math.min(MAX_QUANTITY, Math.max(1, quantity));
    const reevaluated = reevalTier(item);
    Object.assign(item, reevaluated);
    saveCart(cart);
  }
  return cart;
}

/**
 * Remove a product from the cart by composite_key.
 * @param {string} compositeKey
 * @returns {Array} updated cart
 */
export function removeFromCart(compositeKey) {
  const cart = getCart();
  const removed = cart.find((item) => item.composite_key === compositeKey);
  const remaining = cart.filter((item) => item.composite_key !== compositeKey);
  saveCart(remaining);
  trackCartMutation('remove_from_cart', removed);
  return remaining;
}

/**
 * Clear all items from the cart.
 * @returns {Array} empty cart
 */
export function clearCart() {
  localStorage.removeItem(CART_KEY);
  window.dispatchEvent(new Event('storage'));
  return [];
}

/**
 * Update the header cart badge count and visibility.
 */
export function updateCartBadge() {
  const count = getCartCount();
  const badge = document.getElementById('cart-count');
  if (badge) {
    badge.textContent = count.toString();
    badge.style.display = count > 0 ? '' : 'none';
  }
}
