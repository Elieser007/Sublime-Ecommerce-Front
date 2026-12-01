/**
 * analytics.test.ts — client tracker contract (S13).
 *
 * Freezes the behaviour the S14 call sites rely on:
 * - `track()` is inert until `initAnalytics()` runs, so importing the module
 *   (Transitively: cart.js, wishlist.js) changes nothing in existing tests.
 * - Batching: 10 queued events, 2s after the FIRST enqueue, pagehide and
 *   visibilitychange:hidden, delivered with `sendBeacon` (+ fetch keepalive).
 * - Privacy: one tab-scoped uuid in `sessionStorage` only, no cookies, no
 *   localStorage, no PII; DNT/GPC mean truly nothing happens.
 * - Robustness: never throws — every storage/network failure degrades to no-op.
 *
 * Browser fakes come from test/browser-env.ts (installed by test/setup.ts).
 * `navigator` and `sessionStorage` are not part of that shared set (Node has no
 * sessionStorage), so this file stubs only those two via `vi.stubGlobal`.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { windowMock, documentMock, localStorageMock, resetBrowserEnv } from '../../test/browser-env';
import { getApiUrl } from './api-url';

type AnalyticsModule = typeof import('./analytics');

/** S7 whitelist — the only names the tracker may ever emit. */
const WHITELIST = [
  'product_view',
  'add_to_cart',
  'remove_from_cart',
  'search',
  'wishlist_add',
  'checkout_whatsapp',
] as const;

const EVENTS_PATH = '/api/public/events';

let analytics: AnalyticsModule;
/** `sendBeacon` implementation; tests swap it to simulate success/failure. */
let sendBeaconImpl: (url: string, body: Blob) => boolean;
let sendBeacon: ReturnType<typeof vi.fn>;
let sessionStore: Record<string, string>;
let sessionStorageFake: {
  getItem: ReturnType<typeof vi.fn>;
  setItem: ReturnType<typeof vi.fn>;
  removeItem: ReturnType<typeof vi.fn>;
};

/**
 * Install a fake `sessionStorage`. `throwOnAccess` models a privacy-restricted
 * browser (Safari private mode / blocked storage).
 */
function makeSessionStorage(throwOnAccess = false) {
  const store: Record<string, string> = {};
  sessionStore = store;
  sessionStorageFake = {
    getItem: vi.fn((key: string) => {
      if (throwOnAccess) throw new Error('SecurityError: storage is blocked');
      return store[key] ?? null;
    }),
    setItem: vi.fn((key: string, value: string) => {
      if (throwOnAccess) throw new Error('SecurityError: storage is blocked');
      store[key] = String(value);
    }),
    removeItem: vi.fn((key: string) => {
      if (throwOnAccess) throw new Error('SecurityError: storage is blocked');
      delete store[key];
    }),
  };
  vi.stubGlobal('sessionStorage', sessionStorageFake);
  return sessionStorageFake;
}

function stubNavigator(extra: Record<string, unknown> = {}) {
  vi.stubGlobal('navigator', {
    sendBeacon,
    doNotTrack: null,
    ...extra,
  });
}

/** `track()` a name `count` times with a minimal, realistic prop set. */
function trackTimes(count: number, name: string = 'product_view') {
  for (let i = 0; i < count; i += 1) {
    analytics.track(name, { productSlug: 'remera-negra' });
  }
}

/** Read and parse the JSON body handed to the Nth-from-last `sendBeacon`. */
async function beaconBody(callIndex = 0): Promise<{ e: Array<Record<string, unknown>> }> {
  const call = sendBeacon.mock.calls[callIndex];
  const blob = call[1] as Blob;
  return JSON.parse(await blob.text());
}

/** Handler registered on `target` for `type`, if any. */
function listenerFor(target: { addEventListener: ReturnType<typeof vi.fn> }, type: string) {
  const entry = target.addEventListener.mock.calls.find(([eventType]) => eventType === type);
  return entry?.[1] as (() => void) | undefined;
}

beforeEach(async () => {
  vi.useRealTimers();
  vi.resetModules();
  vi.unstubAllGlobals();
  resetBrowserEnv();

  sendBeaconImpl = () => true;
  sendBeacon = vi.fn((url: string, body: Blob) => sendBeaconImpl(url, body));
  stubNavigator();
  makeSessionStorage();

  // Fresh module instance per test: the tracker holds module-level queue state.
  analytics = await import('./analytics');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  delete (documentMock as { visibilityState?: string }).visibilityState;
});

describe('inert until initAnalytics()', () => {
  it('sends nothing when track() runs before initAnalytics()', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    trackTimes(10);
    analytics.flush();
    await Promise.resolve();

    expect(sendBeacon).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    // No session id is minted either: importing the module has no effect.
    expect(sessionStorageFake.setItem).not.toHaveBeenCalled();
  });

  it('keeps the existing cart/wishlist unit tests inert', async () => {
    // These are the real modules the S14 wiring calls track() from; with no
    // init they must still be pure LocalStorage effects.
    const { addToCart } = await import('./cart');
    const { addToWishlist } = await import('./wishlist');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    addToCart({ id: '1', name: 'Remera', price: 100000, image: '', quantity: 2 });
    addToWishlist({ id: '1', slug: 'remera', name: 'Remera', price: 100000, image: '' });

    expect(sendBeacon).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is idempotent: repeated initAnalytics() registers one listener per event', () => {
    analytics.initAnalytics();
    analytics.initAnalytics();
    analytics.initAnalytics();

    expect(
      windowMock.addEventListener.mock.calls.filter(([type]) => type === 'pagehide'),
    ).toHaveLength(1);
    expect(
      documentMock.addEventListener.mock.calls.filter(([type]) => type === 'visibilitychange'),
    ).toHaveLength(1);
  });
});

describe('batching', () => {
  it('does not send while the queue is below 10', async () => {
    analytics.initAnalytics();
    trackTimes(9);

    expect(sendBeacon).not.toHaveBeenCalled();
  });

  it('flushes the whole queue when it reaches 10 events', async () => {
    analytics.initAnalytics();
    trackTimes(9);
    trackTimes(1);

    expect(sendBeacon).toHaveBeenCalledTimes(1);
    const body = await beaconBody();
    expect(body.e).toHaveLength(10);
    expect(body.e.map((event) => event.n)).toEqual(Array(10).fill('product_view'));
  });

  it('starts a fresh batch after a flush', async () => {
    analytics.initAnalytics();
    trackTimes(10);
    trackTimes(1);
    expect(sendBeacon).toHaveBeenCalledTimes(1);

    analytics.flush();
    expect(sendBeacon).toHaveBeenCalledTimes(2);
    const second = await beaconBody(1);
    expect(second.e).toHaveLength(1);
  });

  it('flushes on a 2s timer after the first enqueue', async () => {
    vi.useFakeTimers();
    analytics.initAnalytics();

    analytics.track('search', { searchTerm: 'remera', searchResults: 2 });
    vi.advanceTimersByTime(1999);
    expect(sendBeacon).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    const body = await beaconBody();
    expect(body.e).toHaveLength(1);
    expect(body.e[0].st).toBe('remera');
    expect(body.e[0].sr).toBe(2);
  });

  it('measures the 2s timer from the first enqueue, not the last', async () => {
    vi.useFakeTimers();
    analytics.initAnalytics();

    analytics.track('search', { searchTerm: 'a', searchResults: 1 });
    vi.advanceTimersByTime(1500);
    analytics.track('product_view', { productSlug: 'p' });
    vi.advanceTimersByTime(500);

    expect(sendBeacon).toHaveBeenCalledTimes(1);
    const body = await beaconBody();
    expect(body.e).toHaveLength(2);
  });

  it('flushes on pagehide', async () => {
    analytics.initAnalytics();
    trackTimes(2);
    expect(sendBeacon).not.toHaveBeenCalled();

    const handler = listenerFor(windowMock, 'pagehide');
    expect(handler).toBeTypeOf('function');
    handler?.();

    expect(sendBeacon).toHaveBeenCalledTimes(1);
    const body = await beaconBody();
    expect(body.e).toHaveLength(2);
  });

  it('flushes on visibilitychange only when the page becomes hidden', async () => {
    analytics.initAnalytics();
    trackTimes(2);

    const handler = listenerFor(documentMock, 'visibilitychange');
    expect(handler).toBeTypeOf('function');

    (documentMock as unknown as { visibilityState: string }).visibilityState = 'visible';
    handler?.();
    expect(sendBeacon).not.toHaveBeenCalled();

    (documentMock as unknown as { visibilityState: string }).visibilityState = 'hidden';
    handler?.();
    expect(sendBeacon).toHaveBeenCalledTimes(1);
  });

  it('flush() is a safe no-op when the queue is empty', () => {
    analytics.initAnalytics();
    expect(() => analytics.flush()).not.toThrow();
    expect(sendBeacon).not.toHaveBeenCalled();
  });
});

describe('payload', () => {
  it('uses exactly the S8 short keys and the S6 field meanings', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-02T03:04:05.000Z'));
    const now = Date.now();

    analytics.initAnalytics();
    analytics.track('add_to_cart', {
      path: '/products/remera-negra',
      productSlug: 'remera-negra',
      categorySlug: 'indumentaria',
      searchTerm: 'remera',
      quantity: 2,
      unitPrice: 135000,
      value: 270000,
      searchResults: 3,
    });
    analytics.flush();

    const body = await beaconBody();
    expect(body.e[0]).toEqual({
      n: 'add_to_cart',
      t: now,
      p: '/products/remera-negra',
      s: expect.any(String),
      ps: 'remera-negra',
      cs: 'indumentaria',
      st: 'remera',
      q: 2,
      up: 135000,
      v: 270000,
      sr: 3,
    });
  });

  it('clamps over-long fields to the backend caps instead of poisoning the batch', async () => {
    // The endpoint rejects the WHOLE batch on one invalid event, so an
    // over-long search term would silently discard up to 10 queued events.
    analytics.initAnalytics();
    analytics.track('search', {
      path: `/${'a'.repeat(2000)}`,
      productSlug: 'p'.repeat(500),
      categorySlug: 'c'.repeat(500),
      searchTerm: 'x'.repeat(500),
      quantity: -3,
      unitPrice: -1,
      value: -1,
      searchResults: -5,
    });
    analytics.flush();

    const event = (await beaconBody()).e[0];
    expect(event.p).toHaveLength(512);
    expect(event.ps).toHaveLength(200);
    expect(event.cs).toHaveLength(200);
    expect(event.st).toHaveLength(200);
    // The backend schema requires nonnegative numbers.
    expect(event.q).toBe(0);
    expect(event.up).toBe(0);
    expect(event.v).toBe(0);
    expect(event.sr).toBe(0);
  });

  it('omits optional keys instead of sending undefined', async () => {
    vi.useFakeTimers();
    analytics.initAnalytics();
    analytics.track('product_view', { productSlug: 'remera' });
    analytics.flush();

    const body = await beaconBody();
    expect(Object.keys(body.e[0]).sort()).toEqual(['n', 'p', 'ps', 's', 't']);
  });

  it('keeps an empty category slug rather than dropping the key', async () => {
    analytics.initAnalytics();
    analytics.track('product_view', { productSlug: 'remera', categorySlug: '' });
    analytics.flush();

    const body = await beaconBody();
    expect(body.e[0].cs).toBe('');
  });

  it('falls back to "/" when no path is available', async () => {
    analytics.initAnalytics();
    analytics.track('wishlist_add', { productSlug: 'remera' });
    analytics.flush();

    const body = await beaconBody();
    expect(body.e[0].p).toBe('/');
  });

  it('accepts exactly the S7 whitelist', async () => {
    analytics.initAnalytics();
    for (const name of WHITELIST) analytics.track(name, { productSlug: 'remera' });
    analytics.flush();

    const body = await beaconBody();
    expect(body.e.map((event) => event.n)).toEqual([...WHITELIST]);
  });

  it('drops unknown event names client-side', async () => {
    analytics.initAnalytics();
    for (let i = 0; i < 12; i += 1) analytics.track('pageview', { productSlug: 'remera' });
    analytics.flush();

    expect(sendBeacon).not.toHaveBeenCalled();
  });

  it('carries no PII: no email, phone, user id or IP fields', async () => {
    analytics.initAnalytics();
    analytics.track('checkout_whatsapp', { value: 540000 });
    analytics.flush();

    const body = await beaconBody();
    const allowedKeys = new Set(['n', 't', 'p', 's', 'ps', 'cs', 'st', 'q', 'up', 'v', 'sr']);
    for (const event of body.e) {
      for (const key of Object.keys(event)) expect(allowedKeys.has(key)).toBe(true);
    }
  });
});

describe('privacy', () => {
  it('keeps one tab-scoped uuid in sessionStorage and never touches localStorage', async () => {
    analytics.initAnalytics();
    trackTimes(2);
    analytics.flush();

    const body = await beaconBody();
    expect(body.e[0].s).toBe(body.e[1].s);
    expect(String(body.e[0].s)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

    const keys = Object.keys(sessionStore);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toContain('sublime');
    expect(localStorageMock.setItem).not.toHaveBeenCalled();
  });

  it('does nothing at all when doNotTrack is "1"', async () => {
    stubNavigator({ doNotTrack: '1' });

    analytics.initAnalytics();
    trackTimes(12);
    analytics.flush();

    expect(sendBeacon).not.toHaveBeenCalled();
    expect(sessionStorageFake.setItem).not.toHaveBeenCalled();
    expect(windowMock.addEventListener).not.toHaveBeenCalled();
    expect(documentMock.addEventListener).not.toHaveBeenCalled();
  });

  it('does nothing at all when globalPrivacyControl is set', async () => {
    stubNavigator({ globalPrivacyControl: true });

    analytics.initAnalytics();
    trackTimes(12);
    analytics.flush();

    expect(sendBeacon).not.toHaveBeenCalled();
    expect(sessionStorageFake.setItem).not.toHaveBeenCalled();
    expect(documentMock.addEventListener).not.toHaveBeenCalled();
  });
});

describe('failure tolerance', () => {
  it('never throws when navigator.sendBeacon throws, and falls back to fetch', async () => {
    sendBeaconImpl = () => {
      throw new Error('sendBeacon is not allowed');
    };
    const fetchMock = vi.fn(() => Promise.resolve({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    analytics.initAnalytics();
    analytics.track('search', { searchTerm: 'remera', searchResults: 0 });

    expect(() => analytics.flush()).not.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${getApiUrl()}${EVENTS_PATH}`);
    expect(init).toMatchObject({ method: 'POST', keepalive: true });
  });

  it('falls back to a keepalive fetch when sendBeacon declines the payload', () => {
    sendBeaconImpl = () => false;
    const fetchMock = vi.fn(() => Promise.resolve({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    analytics.initAnalytics();
    analytics.track('search', { searchTerm: 'remera', searchResults: 0 });
    analytics.flush();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never propagates a rejected fetch', async () => {
    sendBeaconImpl = () => false;
    const fetchMock = vi.fn(() => Promise.reject(new Error('offline')));
    vi.stubGlobal('fetch', fetchMock);

    analytics.initAnalytics();
    analytics.track('search', { searchTerm: 'remera', searchResults: 0 });

    expect(() => analytics.flush()).not.toThrow();
    // Let the rejection settle: an unhandled rejection would fail this file.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never throws when sessionStorage is blocked', async () => {
    makeSessionStorage(true);

    analytics.initAnalytics();
    expect(() => trackTimes(10)).not.toThrow();

    expect(sendBeacon).toHaveBeenCalledTimes(1);
    const body = await beaconBody();
    expect(body.e).toHaveLength(10);
    expect(typeof body.e[0].s).toBe('string');
    expect(String(body.e[0].s).length).toBeGreaterThan(0);
  });

  it('never throws when sessionStorage does not exist', async () => {
    vi.stubGlobal('sessionStorage', undefined);

    analytics.initAnalytics();
    expect(() => trackTimes(10)).not.toThrow();

    expect(sendBeacon).toHaveBeenCalledTimes(1);
    const body = await beaconBody();
    expect(typeof body.e[0].s).toBe('string');
  });

  it('never throws when sendBeacon and fetch are both unavailable', () => {
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('fetch', undefined);

    analytics.initAnalytics();
    expect(() => {
      trackTimes(10);
      analytics.flush();
    }).not.toThrow();
  });
});

describe('endpoint', () => {
  it('posts to the public events endpoint built from getApiUrl()', async () => {
    analytics.initAnalytics();
    analytics.track('product_view', { productSlug: 'remera' });
    analytics.flush();

    expect(sendBeacon.mock.calls[0][0]).toBe(`${getApiUrl()}${EVENTS_PATH}`);
    expect(sendBeacon.mock.calls[0][1]).toBeInstanceOf(Blob);
  });

  it('resolves the base URL at flush time from PUBLIC_API_URL', async () => {
    vi.stubEnv('PUBLIC_API_URL', 'https://api.sublime.test/');

    analytics.initAnalytics();
    analytics.track('product_view', { productSlug: 'remera' });
    analytics.flush();

    expect(sendBeacon.mock.calls[0][0]).toBe(`https://api.sublime.test${EVENTS_PATH}`);
  });
});
