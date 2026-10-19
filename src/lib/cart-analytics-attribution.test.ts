/**
 * cart-analytics-attribution.test.ts — per-product attribution (S10 + S14).
 *
 * S10 builds `adds` per product by joining Analytics Engine events to the
 * product table on the slug, so `add_to_cart` / `remove_from_cart` are useless
 * for the dashboard when they travel without `ps`. The three real UI paths
 * (product card → variant modal, product detail page, wishlist) each know the
 * slug, but they hand the cart different objects, so the cart persists it on
 * the line: that is the only way `removeFromCart` can still attribute a product
 * after the line and every caller-local copy of it are gone.
 *
 * Browser fakes come from test/browser-env.ts (installed by test/setup.ts).
 * `navigator` and `sessionStorage` are added here because Node has neither.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resetBrowserEnv } from '../../test/browser-env';
import { getCartKey } from './cart-utils';

type AnalyticsModule = typeof import('./analytics');

let analytics: AnalyticsModule;
let sendBeacon: ReturnType<typeof vi.fn>;
let sessionStore: Record<string, string>;

/** Read and parse the JSON body handed to the Nth `sendBeacon` call. */
async function beaconBody(callIndex = 0): Promise<{ e: Array<Record<string, unknown>> }> {
  const call = sendBeacon.mock.calls[callIndex];
  const blob = call[1] as Blob;
  return JSON.parse(await blob.text());
}

/** Only events with the given name, in delivery order. */
async function eventsNamed(
  name: string,
  callIndex = 0
): Promise<Array<Record<string, unknown>>> {
  const body = await beaconBody(callIndex);
  return body.e.filter((event) => event.n === name);
}

beforeEach(async () => {
  vi.resetModules();
  vi.unstubAllGlobals();
  resetBrowserEnv();

  sessionStore = {};
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => sessionStore[key] ?? null,
    setItem: (key: string, value: string) => {
      sessionStore[key] = String(value);
    },
    removeItem: (key: string) => {
      delete sessionStore[key];
    },
  });

  sendBeacon = vi.fn(() => true);
  vi.stubGlobal('navigator', { sendBeacon, doNotTrack: null });

  // Fresh module instances: the tracker holds module-level queue state, and
  // cart.js must import the same instance this test initialises.
  analytics = await import('./analytics');
  analytics.initAnalytics();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('add_to_cart carries the product slug', () => {
  it('attributes a simple addToCart by slug', async () => {
    const { addToCart } = await import('./cart');

    addToCart({ id: '1', slug: 'remera-negra', name: 'Remera', price: 100000, image: '' });
    analytics.flush();

    const [event] = await eventsNamed('add_to_cart');
    expect(event.ps).toBe('remera-negra');
    expect(event.q).toBe(1);
    expect(event.up).toBe(100000);
  });

  it('attributes a variant addToCartWithOptions by slug', async () => {
    const { addToCartWithOptions } = await import('./cart');

    addToCartWithOptions({
      id: '1',
      slug: 'remera-negra',
      name: 'Remera',
      price: 100000,
      image: '',
      quantity: 3,
      selected_attributes: { 'mod-color': 'negro' },
    });
    analytics.flush();

    const [event] = await eventsNamed('add_to_cart');
    expect(event.ps).toBe('remera-negra');
    expect(event.q).toBe(3);
  });
});

describe('the cart line persists the slug', () => {
  it('stores the slug so later reads can attribute the product', async () => {
    const { addToCart, getCart } = await import('./cart');

    addToCart({ id: '1', slug: 'remera-negra', name: 'Remera', price: 100000, image: '' });

    expect(getCart()[0].slug).toBe('remera-negra');
  });

  it('backfills the slug on a line that was stored without one', async () => {
    const { addToCart, getCart } = await import('./cart');

    addToCart({ id: '1', name: 'Remera', price: 100000, image: '' });
    expect(getCart()[0].slug).toBeUndefined();

    addToCart({ id: '1', slug: 'remera-negra', name: 'Remera', price: 100000, image: '' });

    expect(getCart()[0].slug).toBe('remera-negra');
  });

  it('attaches the slug to an options line that was stored without one', async () => {
    const { addToCartWithOptions, getCart } = await import('./cart');

    const base = { id: '1', name: 'Remera', price: 100000, image: '' };
    addToCartWithOptions(base);
    addToCartWithOptions({ ...base, slug: 'remera-negra' });

    expect(getCart()[0].slug).toBe('remera-negra');
    expect(getCart()).toHaveLength(1);
  });
});

describe('remove_from_cart attributes without a caller that knows the slug', () => {
  it('reports the persisted slug when a line is removed', async () => {
    const { addToCart, removeFromCart } = await import('./cart');

    addToCart({ id: '1', slug: 'remera-negra', name: 'Remera', price: 100000, image: '', quantity: 2 });
    analytics.flush();

    // removeFromCart only ever receives the composite key.
    removeFromCart(getCartKey('1'));
    analytics.flush();

    const [event] = await eventsNamed('remove_from_cart', 1);
    expect(event.ps).toBe('remera-negra');
    expect(event.q).toBe(2);
  });
});

describe('a line without a slug still reports', () => {
  it('emits the event with an empty slug instead of dropping it', async () => {
    const { addToCart } = await import('./cart');

    addToCart({ id: '1', name: 'Remera', price: 100000, image: '' });
    analytics.flush();

    const [event] = await eventsNamed('add_to_cart');
    expect(event.n).toBe('add_to_cart');
    expect(event.ps ?? '').toBe('');
  });
});

describe('value semantics stay checkable in SQL', () => {
  it('reports value as the resulting quantity times the unit price', async () => {
    const { addToCart } = await import('./cart');

    addToCart({ id: '1', slug: 'remera-negra', name: 'Remera', price: 100000, image: '', quantity: 2 });
    analytics.flush();

    const [event] = await eventsNamed('add_to_cart');
    expect(event.v).toBe((event.q as number) * (event.up as number));
  });
});
