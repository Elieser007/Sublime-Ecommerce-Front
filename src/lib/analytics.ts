/**
 * analytics.ts — cookieless, vendor-free client event tracker (S13).
 *
 * Design constraints, all mandatory:
 * - `track()` is a COMPLETE no-op until `initAnalytics()` is called. Modules
 *   that report events (cart.js, wishlist.js) are imported by existing unit
 *   tests; importing this file must therefore have no observable effect.
 * - Never throws and never blocks rendering: every storage, network and
 *   `sendBeacon` call is wrapped, and a failure degrades to sending nothing.
 * - No cookies, no localStorage, no fingerprint, no PII. The only persisted
 *   value is a random per-tab uuid in `sessionStorage`.
 * - `navigator.doNotTrack === '1'` or `navigator.globalPrivacyControl` means
 *   do nothing AT ALL (no session id, no listeners, no network).
 * - Batching: flush at 10 queued events, 2s after the first enqueue, and on
 *   `pagehide` / `visibilitychange:hidden`, via `navigator.sendBeacon` with a
 *   `fetch` keepalive fallback.
 * - Delivery: `POST {getApiUrl()}/api/public/events` (S8) with
 *   `{ e: [...] }` payloads using the frozen S8 short keys (S6 meanings).
 */

import { getApiUrl } from './api-url';

/** S7 whitelist. Anything else is dropped client-side: the endpoint would 400. */
const ALLOWED_EVENTS = new Set<string>([
  'product_view',
  'add_to_cart',
  'remove_from_cart',
  'search',
  'wishlist_add',
  'checkout_whatsapp',
]);

/** S8 endpoint, resolved against the backend base from `getApiUrl()`. */
const EVENTS_PATH = '/api/public/events';

/**
 * sessionStorage key for the tab-scoped id. Namespaced to Sublime so it can
 * never collide with another app on the same origin.
 */
const SESSION_STORAGE_KEY = 'sublime.analytics.session';

/** Flush thresholds (S13). */
const MAX_QUEUE = 10;
const FLUSH_DELAY_MS = 2000;
/** Backend hard cap per request (S4/S8): never build a larger batch. */
const MAX_BATCH = 50;

/**
 * Wire field caps, mirroring `eventSchema` in the Worker's routes/events.ts.
 * The endpoint rejects the WHOLE batch when a single event is invalid, so an
 * over-long search term would otherwise discard every event queued with it.
 * Clamping here keeps the batch deliverable instead of dropping it.
 */
const MAX_PATH = 512;
const MAX_SLUG = 200;
const MAX_TERM = 200;

function clampString(value: string, limit: number): string {
  return value.length > limit ? value.slice(0, limit) : value;
}

/**
 * Caller-facing props. Long names here, short keys on the wire (S8): the
 * mapping lives in `buildEvent()` and nowhere else.
 */
interface AnalyticsProps {
  /** Override the current `location.pathname` (rarely needed). */
  path?: string;
  productSlug?: string;
  categorySlug?: string;
  searchTerm?: string;
  quantity?: number;
  unitPrice?: number;
  value?: number;
  searchResults?: number;
}

/** S8 wire shape: `n,t,p,s` plus optional short keys, no long names, no PII. */
interface WireEvent {
  n: string;
  t: number;
  p: string;
  s: string;
  ps?: string;
  cs?: string;
  st?: string;
  q?: number;
  up?: number;
  v?: number;
  sr?: number;
}

let initialized = false;
let queue: WireEvent[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
/**
 * Session id cache. Also the fallback when sessionStorage is unavailable:
 * events still work for the page lifetime, nothing is persisted.
 */
let sessionIdCache: string | null = null;

/* -------------------------------------------------------------------------- */
/* Environment probes — every one of them tolerates a missing browser.         */
/* -------------------------------------------------------------------------- */

function nav(): Navigator | undefined {
  try {
    return typeof navigator === 'undefined' ? undefined : navigator;
  } catch {
    return undefined;
  }
}

/** True when the user explicitly opted out of tracking (S13). */
function optedOut(): boolean {
  try {
    const n = nav() as (Navigator & { globalPrivacyControl?: boolean }) | undefined;
    if (!n) return false;
    if (n.doNotTrack === '1') return true;
    if (n.globalPrivacyControl === true) return true;
  } catch {
    // A getter that throws is not consent to track.
  }
  return false;
}

/** Current page path; `/` when there is no usable location. */
function currentPath(): string {
  try {
    const pathname = (globalThis as { window?: Window }).window?.location?.pathname;
    if (typeof pathname === 'string' && pathname.length > 0) return pathname;
  } catch {
    // fall through
  }
  return '/';
}

/** Random uuid, preferring crypto; never throws. */
function randomId(): string {
  try {
    const cryptoApi = (globalThis as { crypto?: Crypto }).crypto;
    if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
      return cryptoApi.randomUUID();
    }
    if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
      const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // fall through to the non-crypto id
  }
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * The tab-scoped session id (S1: sessionStorage only).
 * Cached in memory so a blocked storage does not mint a new id per event.
 */
function sessionId(): string {
  if (sessionIdCache) return sessionIdCache;
  try {
    const storage = typeof sessionStorage === 'undefined' ? undefined : sessionStorage;
    const existing = storage?.getItem(SESSION_STORAGE_KEY);
    if (existing) {
      sessionIdCache = existing;
      return existing;
    }
    const created = randomId();
    storage?.setItem(SESSION_STORAGE_KEY, created);
    sessionIdCache = created;
    return created;
  } catch {
    sessionIdCache = randomId();
    return sessionIdCache;
  }
}

/* -------------------------------------------------------------------------- */
/* Payload construction                                                        */
/* -------------------------------------------------------------------------- */

function putString(event: WireEvent, key: 'ps' | 'cs' | 'st', value: unknown): void {
  // Empty strings are meaningful (S14: category slug is '' when the payload
  // does not expose one), so only non-strings are dropped.
  if (typeof value !== 'string') return;
  event[key] = clampString(value, key === 'st' ? MAX_TERM : MAX_SLUG);
}

function putNumber(event: WireEvent, key: 'q' | 'up' | 'v' | 'sr', value: unknown): void {
  // The backend schema requires nonnegative finite numbers; a negative value
  // would poison the batch exactly like an over-long string.
  if (typeof value === 'number' && Number.isFinite(value)) event[key] = Math.max(0, value);
}

/** Map caller props onto the frozen S8 short keys. */
function buildEvent(name: string, props: AnalyticsProps): WireEvent {
  const event: WireEvent = {
    n: name,
    t: Date.now(),
    p: clampString(
      typeof props.path === 'string' && props.path.length > 0 ? props.path : currentPath(),
      MAX_PATH
    ),
    s: sessionId(),
  };

  putString(event, 'ps', props.productSlug);
  putString(event, 'cs', props.categorySlug);
  putString(event, 'st', props.searchTerm);
  putNumber(event, 'q', props.quantity);
  putNumber(event, 'up', props.unitPrice);
  putNumber(event, 'v', props.value);
  putNumber(event, 'sr', props.searchResults);

  return event;
}

/* -------------------------------------------------------------------------- */
/* Delivery                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Send one batch, best effort.
 * `sendBeacon` first (survives page unload); a declined or throwing beacon
 * falls back to `fetch` with `keepalive`. Failures are swallowed by design.
 */
function sendBatch(batch: WireEvent[]): void {
  let url: string;
  let body: string;
  try {
    // getApiUrl() throws in a production build without PUBLIC_API_URL; an
    // unconfigured backend must not break the store, so drop the batch.
    url = `${getApiUrl()}${EVENTS_PATH}`;
    body = JSON.stringify({ e: batch });
  } catch {
    return;
  }

  try {
    const n = nav();
    if (n && typeof n.sendBeacon === 'function') {
      if (n.sendBeacon(url, new Blob([body], { type: 'application/json' }))) return;
    }
  } catch {
    // Beacon unavailable or blocked: fall through to fetch.
  }

  try {
    const fetchImpl = (globalThis as { fetch?: typeof fetch }).fetch;
    if (typeof fetchImpl !== 'function') return;
    const pending = fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
      // S1: cookieless. Never attach credentials to an analytics request.
      credentials: 'omit',
    });
    // A rejected keepalive request is expected (offline, tab closing): swallow
    // it so it can never surface as an unhandled rejection.
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
  } catch {
    // Never throw: analytics is not worth a broken page.
  }
}

function clearFlushTimer(): void {
  if (flushTimer === null) return;
  try {
    clearTimeout(flushTimer);
  } catch {
    // ignore
  }
  flushTimer = null;
}

/** Arm the 2s timer. It measures from the FIRST enqueue of the batch. */
function scheduleFlush(): void {
  if (flushTimer !== null) return;
  try {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flush();
    }, FLUSH_DELAY_MS);
  } catch {
    flushTimer = null;
  }
}

/* -------------------------------------------------------------------------- */
/* Public API (S13)                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Start the tracker. Idempotent: the layout script may run again on every
 * ClientRouter navigation.
 */
export function initAnalytics(): void {
  if (initialized) return;
  initialized = true;

  // Opted out means do nothing at all: no id, no listeners, no network.
  if (optedOut()) return;

  try {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', flush);
    }
  } catch {
    // ignore
  }

  try {
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
  } catch {
    // ignore
  }
}

/**
 * Queue one event. Inert before initAnalytics(); drops names outside the S7
 * whitelist; never throws.
 */
export function track(name: string, props: AnalyticsProps = {}): void {
  try {
    if (!initialized) return;
    if (optedOut()) return;
    if (typeof name !== 'string' || !ALLOWED_EVENTS.has(name)) return;

    queue.push(buildEvent(name, props || {}));

    if (queue.length >= MAX_QUEUE) {
      // Flush synchronously so a burst never grows past one request.
      flush();
    } else {
      scheduleFlush();
    }
  } catch {
    // Never throw: the store must keep working even if tracking cannot.
  }
}

/** Send everything queued right now. Safe to call at any time. */
export function flush(): void {
  try {
    clearFlushTimer();
    if (!initialized) return;
    if (queue.length === 0) return;

    const batch = queue.splice(0, MAX_BATCH);
    sendBatch(batch);

    if (queue.length > 0) scheduleFlush();
  } catch {
    // ignore
  }
}

function handleVisibilityChange(): void {
  try {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      flush();
    }
  } catch {
    // ignore
  }
}
