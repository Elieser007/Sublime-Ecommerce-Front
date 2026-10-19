# AGENTS.md — Sublime E-commerce Frontend

## Project Overview

Astro SSG frontend for a medium-business e-commerce. Dark theme, CMYK accent palette, sharp corners, Swiss-inspired functionalism. All public pages are pre-rendered at build time; admin pages use client-side auth guards.

**Deployment**: Cloudflare Pages (auto-deploys from `main`). Build command: `pnpm build`, output: `dist/`. Legacy Spanish routes (`/producto/*`, `/deseos`, `/admin/nuevo`) 301-redirect to English routes via `public/_redirects` (copied to `dist/` by Pages; `astro dev` ignores it — new code must target English routes only).

## Stack

| Layer | Tech | Notes |
|-------|------|-------|
| Framework | Astro 7.x | `output: 'static'` — no adapter, no SSR |
| Language | TypeScript strict | extends `astro/tsconfigs/strict` |
| Auth | Better Auth | Client-side via `better-auth/client` |
| CSS | LightningCSS | `minify: false`, `errorRecovery: true` |
| Unit tests | vitest 4.x | `src/**/*.test.ts` |
| E2E tests | Playwright | `e2e/` directory, Chromium only |
| Package manager | pnpm | Node >= 22.12.0 |

## Commands

```bash
pnpm dev          # Astro dev server (localhost:4321)
pnpm build        # Static build → dist/
pnpm preview      # Preview production build
pnpm test         # vitest run (unit tests)
pnpm exec playwright test   # E2E tests (auto-starts dev server)
```

## Folder Structure

```
src/
├── pages/                    # File-based routing
│   ├── index.astro           # / — Product catalog (SSG, fetch at build)
│   ├── home.astro            # /home — Hero + featured products
│   ├── cart.astro            # /cart — Shopping cart (LocalStorage)
│   ├── wishlist.astro        # /wishlist — Wishlist (LocalStorage)
│   ├── login.astro           # /login — Email/password + OAuth (Google, Facebook)
│   ├── register.astro        # /register — Registration form
│   ├── dashboard.astro       # /dashboard — Protected user dashboard
│   ├── products/
│   │   └── [slug].astro      # /products/:slug — Product detail (SSG via getStaticPaths)
│   └── admin/                # Protected admin panel
│       ├── index.astro       # Product list (placeholder data)
│       ├── products.astro    # Product management (API-driven)
│       ├── new.astro         # Create product (AdminProductForm component)
│       ├── categories.astro  # Category management
│       ├── users.astro       # User management
│       ├── orders.astro      # Order management
│       ├── promotions.astro  # Promotion management
│       ├── branches.astro    # Branch management
│       └── attribute-modules.astro  # Attribute module management
├── layouts/
│   ├── BaseLayout.astro      # Main layout: Header + Footer + global CSS
│   └── AdminLayout.astro     # Wraps BaseLayout + auth guard (requireAuth)
├── components/
│   ├── Header.astro          # Fixed header: logo, search, cart/wishlist/user icons
│   ├── Footer.astro          # CMYK bar + brand info
│   ├── Logo.astro            # SVG logo component
│   ├── Button.astro          # Button system (primary/secondary/ghost variants)
│   ├── Input.astro           # Form input component
│   ├── Chip.astro            # Tag/chip component
│   ├── CartSummary.astro     # Cart page summary sidebar
│   ├── CategoryFilter.astro  # Category filter component
│   ├── ProductGallery.astro  # Image gallery for product detail
│   ├── ImageUploader.astro   # Image upload with canvas processing
│   ├── PromotionWall.astro   # Dynamic promotion renderer by display type
│   ├── VolumePriceBadge.astro    # Volume pricing badge
│   ├── VolumePriceSelector.astro # Volume tier selector (select dropdown)
│   ├── PriceTierList.astro       # Price tier list display
│   ├── product-card.js      # <product-card> Web Component (Shadow DOM)
│   ├── promo/                # Promotion display type components
│   │   ├── HeroPromo.astro
│   │   ├── CarouselPromo.astro
│   │   ├── TilesPromo.astro
│   │   ├── SplitPromo.astro
│   │   ├── BannerPromo.astro
│   │   ├── RibbonPromo.astro
│   │   └── index.ts
│   ├── admin/                # Admin-specific components
│   │   ├── DataTable.astro
│   │   ├── AttributeManager.astro
│   │   ├── DependencyForm.astro
│   │   ├── Badge.astro
│   │   └── TableAction.astro
│   ├── AdminSidebar.astro    # Admin navigation sidebar
│   ├── AdminTable.astro      # Admin product table
│   └── AdminProductForm.astro # Product create/edit form
├── lib/                      # Utility functions (client-side)
│   ├── public-api.ts         # Public API client (fetchProducts, fetchCategoryTree, formatPrice, etc.)
│   ├── auth-client.ts        # Better Auth client setup
│   ├── auth-guard.ts         # requireAuth() — redirects to /login on 401
│   ├── cart.js               # LocalStorage cart (getCart, addToCart, addToCartWithOptions, etc.)
│   ├── wishlist.js           # LocalStorage wishlist (getWishlist, addToWishlist, removeFromWishlist, updateWishlistBadge, etc.)
│   ├── image.ts              # Canvas image processing (resize ≤1000x1000, WebP 80%)
│   ├── image-types.ts        # GalleryImage, UploadResult types
│   ├── image-utils.ts        # Generic image CRUD (upload, associate, replace, delete)
│   ├── whatsapp.ts           # WhatsApp checkout (buildCartMessage, generateWhatsAppUrl)
│   ├── format.ts             # formatPrice (Guaraníes, es-PY locale)
│   ├── filter.ts             # filterByPrice, filterBySearch
│   ├── sort.ts               # sortProducts (price-asc, price-desc, name, default)
│   ├── pagination.ts         # paginateProducts (24 per page)
│   ├── price-utils.ts        # Volume pricing (getBestVolumeBadge, getTierPrice, etc.)
│   ├── variant-logic.ts      # Variant selection (computeFinalPrice, filterAvailableOptions)
│   ├── escape-html.ts        # XSS prevention (escapeHtml, sanitizeUrl)
│   ├── admin-products.ts     # Admin product list + gallery upload logic
│   ├── admin-gallery.ts      # Admin gallery state (add, remove, reorder, setPrimary)
│   ├── gallery-utils.ts      # Gallery navigation (getNextImage, getPrevImage, etc.)
│   ├── product-form.ts       # Product form API calls (create, associate, upload)
│   ├── promo-grid.ts         # Pure grid math (drag/resize/collisions/placement)
│   ├── promo-editor.ts       # Visual editor local store (dirty, history, payload)
│   ├── promo-canvas.ts       # Canvas renderer (percent tiles, grid lines, sizing)
│   ├── promo-preview.ts      # Live preview HTML builder (posX/posY tiles)
│   └── user-avatar.ts        # User avatar upload state
├── styles/
│   ├── global.css            # Design system: CSS custom properties, typography, grid, reset
│   └── admin-shared.css      # Shared admin panel styles (layout, forms, tables, modals, responsive)
├── __tests__/                # Unit tests (vitest)
│   ├── admin-*.test.ts       # Admin feature tests (gallery, products, responsive, sidebar)
│   ├── product-*.test.ts     # Product feature tests (gallery, form)
│   ├── catalog-fetch.test.ts # Catalog fetch logic tests
│   ├── getStaticPaths.test.ts # getStaticPaths tests
│   ├── gallery-utils.test.ts # Gallery navigation tests
│   ├── promo-grid.test.ts    # Promo grid math tests
│   ├── promo-editor.test.ts  # Promo editor store tests
│   ├── promo-canvas.test.ts  # Promo canvas renderer tests
│   ├── promo-preview.test.ts # Promo preview builder tests
│   ├── admin-promo-editor.test.ts # Promo editor page wiring tests
│   ├── admin-promo-image.test.ts  # Promo image pipeline tests
│   ├── route-sweep.test.ts   # English-route sweep tests (legacy paths forbidden)
│   ├── redirects.test.ts     # _redirects rules tests
│   ├── wishlist-page.test.ts # Wishlist page + Header wiring marker tests
│   ├── token-compliance.test.ts # Token compliance tests
│   └── user-avatar.test.ts   # Avatar tests
└── components/
    ├── __tests__/            # Component-level tests
    ├── PriceTierList.test.ts
    ├── VolumePriceBadge.test.ts
    └── VolumePriceSelector.test.ts
e2e/                          # Playwright E2E tests
├── catalog.spec.ts           # Catalog browsing, sort, filter, search, pagination, mobile panels
├── cart.spec.ts              # Cart page, quantity, remove, summary, mobile
├── detail-volume.spec.ts     # Product detail volume-tier UI (seeded camiseta-gimnasio)
├── wishlist.spec.ts          # Wishlist page: rows, remove, add-to-cart, badge (seeded localStorage)
├── responsive.spec.ts        # Responsive layout tests
└── admin/                    # Admin flows (auth.setup storageState, seeded Back D1)
    ├── helpers.ts            # Shared login, seeded-state expectations, reseedE2E()
    └── flows/*.spec.ts       # Products, orders, promotions, users, branches, categories, attributes, uploads, deploy
```

## Architecture

### SSG Data Flow

1. **Build time**: `fetch()` calls in frontmatter hit `PUBLIC_API_URL` (default `http://localhost:8787`)
2. **Static HTML**: All product data is embedded in the generated HTML
3. **Client-side JS**: `<script>` tags handle interactivity (filters, cart, variants)

### API Communication

- **Public pages** (`/`, `/products/:slug`): Fetch at build time via `fetch()` in frontmatter. No runtime API calls.
- **Admin pages**: Runtime fetch to `PUBLIC_API_URL` with `credentials: "include"` for auth cookies.
- **Auth**: Better Auth client connects to Hono backend. Login/register via `POST /api/auth/sign-in/email` or OAuth social providers. Session check via `GET /api/me`.

### State Management

- **Cart**: LocalStorage (`cart` key). `cart.js` is the single source of truth. Events: `storage`, `cart-updated`.
- **Wishlist**: LocalStorage (`wishlist` key). `wishlist.js` is the single source of truth. Events: `storage`, `wishlist-updated`; badge `#wishlist-count` synced via `updateWishlistBadge()`.
- **Product detail variants**: Client-side fetch to `/api/public/products/:id/variants` on selection change.
- **No global state library** — vanilla JS with DOM manipulation.

### Component Patterns

- **Astro components**: Server-rendered, `<script>` tags for client-side behavior.
- **Web Components**: `<product-card>` uses Shadow DOM for encapsulation. Defined in `product-card.js`, registered via `customElements.define()`.
- **`is:inline` scripts**: Used for runtime config injection (e.g., `window.__PRODUCT_DATA__`).
- **Scoped styles**: Each component has its own `<style>` block. `:global()` used for styles that escape component boundaries.

### Image Handling

- **Upload**: `image.ts` processes images client-side via `<canvas>` API — resize to ≤1000x1000, convert to WebP at 80% quality.
- **Storage**: Images go to R2 via backend's `POST /api/upload`. No-overwrite policy (unique filenames).
- **Display**: `getProductImageUrl()` returns the URL or `/placeholder-product.svg` fallback.

## Design System

- **Theme**: Dark background (`#000000`), light text (`#e2e2e2`)
- **Palette**: CMYK accents — Primary (Cyan `#82cfff`), Secondary (Magenta `#ffb0cc`), Tertiary (Yellow `#d5ca00`)
- **Typography**: Anton (display), Hanken Grotesk (body), Space Mono (mono/labels)
- **Spacing**: 8px grid system via CSS custom properties (`--space-xs` through `--space-4xl`)
- **Layout**: `--margin-mobile: 16px`, `--margin-desktop: 64px`, `--max-width: 1280px`
- **Border radius**: 0px (sharp corners by design)
- **Responsive breakpoints**: 640px (tablet), 768px (desktop), 1024px (large desktop)
- **Accessibility**: `focus-visible` outlines, skip links, aria attributes, reduced motion support, 44px touch targets on mobile

## Testing

### Unit Tests (vitest)

- **Location**: `src/**/*.test.ts` and `src/__tests__/*.test.ts`
- **Run**: `pnpm test`
- **TDD**: RED → GREEN → TRIANGULATE → REFACTOR
- **Globals**: Enabled (`globals: true` in vitest.config.ts)
- **Environment**: Node — no jsdom, `window`/`document`/`localStorage` do not exist. `test/setup.ts` (`setupFiles`) installs the shared fakes from `test/browser-env.ts` for every test file. Never re-declare them per file: import `localStorageMock`, `dispatchEventMock` or `registerElement()` from `test/browser-env.ts` and call `resetBrowserEnv()` in `beforeEach`.
- **Not faked centrally**: `fetch` and `history` — stub them per file with `vi.stubGlobal` (see `src/lib/modalStack.test.ts`, `src/lib/auth-guard.test.ts`).

### E2E Tests (Playwright)

- **Location**: `e2e/*.spec.ts`
- **Run**: `pnpm exec playwright test`
- **Browser**: Chromium only
- **Config**: `playwright.config.ts` — auto-starts dev servers
- **Ports (configurable)**: `E2E_FRONT_PORT` (default 4321), `E2E_BACK_PORT` (default 8787).
  When the defaults are held by another project, move the whole matrix without editing the config:
  `E2E_FRONT_PORT=4322 E2E_BACK_PORT=8788 pnpm exec playwright test`.
  Astro dev is pointed at the backend via `PUBLIC_API_URL` injection (see `playwright.config.ts`
  runbook). Backend runbook (Back repo, once): `pnpm run db:migrate && pnpm run seed:e2e`.
  The frontend webServer entry runs astro dev in the FOREGROUND (`--ignore-lock`, which opts out
  of Astro 7's agent auto-daemonizing): Playwright owns the server process, so per-project runs
  chain back-to-back on the same ports with no zombie cleanup between invocations.
- **Device matrix**: the public surface (`catalog`, `cart`, `wishlist`, `detail-volume`, `home` specs)
  runs once per device project — `public-mobile` 375x812 (<640px: 1-col grid, drawers),
  `public-tablet` 700x800 (640-768px: 2-col grid + mobile drawer UI), `public-pc` 1280x800
  (>=1024px: sidebar, full header). Viewport-agnostic tests inherit the project viewport;
  form-factor-pinned tests declare their project via `e2e/device-gate.ts`. Viewport-only (no
  touch emulation) so media-query regimes stay deterministic. Single-run specs (`responsive`
  self-loops its own 4 viewports, `*-revisit` SPA-wiring suites) stay on the `chromium` project.
- **Admin/auth device matrix**: the authenticated surface (`e2e/admin/**/*.spec.ts`) runs once per
  device project too — `admin-mobile` 375x812, `admin-tablet` 700x800, `admin-pc` 1280x800 — all
  depending on `admin-setup`, so credentials are submitted once per suite and every flow reuses
  `e2e/admin/.auth/admin.json`. Invoke one device with
  `E2E_FRONT_PORT=4322 E2E_BACK_PORT=8788 pnpm exec playwright test --project=admin-mobile`;
  `pnpm run test:e2e:admin` still selects `e2e/admin` by path, forces `--workers=1` (shared seeded
  D1) and therefore now covers all three devices. `promo-editor-touch.spec.ts` pins its own
  hasTouch/isMobile 375x667 context (`TOUCH_CONTEXT`), so it runs exactly once on `admin-touch`
  instead of once per device.
- **Backend URL inside tests**: `playwright.config.ts` sets `E2E_BACKEND_URL` before the workers
  start; `e2e/admin/helpers.ts` reads it (falling back to `getApiUrl()`) so a run on
  `E2E_BACK_PORT` never reaches the default :8787 backend.
- **Load sensitivity (read before a red matrix)**: every admin spec file reseeds the shared
  local D1 in `beforeAll`, so a run writes the SQLite file that the run's own `wrangler dev` has
  open (measured `SQLITE_BUSY` / `D1_ERROR: … internal error` blips; see L13 in
  `odd/tasks/e2e-device-matrix.md`). On a busy machine, run **one device project per invocation**
  (`--project=admin-mobile`, then `admin-tablet`, then `admin-pc`, plus `admin-touch`) instead of all
  four at once, and re-run before believing a failure.
- **A silently dead backend is an environment incident, not a spec defect**: if the backend stops
  accepting connections mid-run, diagnose before editing tests. Incident signature: the browser logs
  `Failed to fetch` *before* wrangler writes anything, wrangler exits with an empty `✘ [ERROR]` and
  no shutdown message (crash log ends mid normal request), no `oom-kill` in `dmesg` and no coredump.
  Cause class seen in practice: **other agent sessions on the same machine** doing their own heavy
  `wrangler` / Playwright work. `wrangler dev`'s worker process is literally named `workerd`, so a
  broad `pkill -f workerd` / `pkill -f wrangler` (or a port cleanup) from a neighbour takes this
  run's backend down with it; the exact killer was never identified, only that it comes from
  outside. Because of this, the whole matrix is delivered **one project per invocation** (see L15).
  The `kj::… Broken pipe` lines, in contrast, are benign startup noise — a clean isolated boot
  prints them and then serves 200s.
- **CI**: JUnit reporter to `test-results/e2e.xml`, 2 retries

## Conventions

- **TypeScript strict mode** — no exceptions
- **Conventional commits** — `feat:`, `fix:`, `docs:`, `refactor:`, etc.
- **No comments in code** unless critical (XSS prevention, CSS scoping notes). Exception: `variant-selector.js` keeps its component-level contract docs (header, section dividers) and design-traceability comments such as the D1 renderer-reuse note in the `VariedadSelector` case — that Web Component predates this rule and its comments are part of the SDD design record (change `caramelos-variedad`). Same exception for `product-card.js` and `variant-modal.js`: their component-contract headers and design-record comments (SSG bake/bake-outcome wiring, modal-stack/back parity, availability filtering) predate this rule and are load-bearing contracts of the same Web Component family, so they stay documented. Same exception for the SSG catalog modules created by change `ssg-catalog-batch`: `src/lib/catalog-batch.ts`, `src/lib/catalog-build.ts`, `src/lib/variant-fallback.ts`, `src/lib/variant-filter.ts`, `src/lib/variant-logic.ts` keep their header doc blocks and JSDoc as the design record (pipeline guarantees, the bake-outcome signal rule, the SQLite aggregate-ORDER-BY invariant, and the availability/parity semantics), because those contracts are load-bearing for the SSG build and must stay documented. Same exception for `src/lib/gallery-lightbox.ts` (created by change `product-gallery-lightbox`): its header doc block and per-function JSDoc are the design record for the locked zoom/pan/navigation conventions (REQ-10..17, cursor-anchor math with stage-center origin, wheel direction rules), which must stay documented so future edits cannot silently flip them. Same exception for `number-input.js` and `src/lib/qty-width.ts` (created by change `quantity-9999-dynamic-width`): their component-contract header/JSDoc document the shared quantity-stepper contract (data-* attributes, `number-input:change` event, clamp semantics, dynamic digit-driven width) and the digit-width formula's fails-wide `String(value).length` semantics, which are load-bearing for the quantity UI family and must stay documented. Same exception for `src/lib/analytics.ts` and `src/lib/admin-analytics.ts` (created by change `admin-analytics`): their header doc blocks and JSDoc are the design record for the frozen S6 wire format, the S9/S10 payload shapes, and the presentation conventions the backend deliberately does not fix (Guaraní formatting with dots and no decimals, UTC calendar days without `Intl`, ratio-to-percent rounding, degradation labels), which must stay documented so a later edit cannot silently flip them. Likewise `src/lib/cart.js` and `src/lib/wishlist.js`: their pre-existing module header blocks predate this rule and are not retroactive violations — only comments a new change adds to them are governed by it. Separately, `src/lib/cart.js`, `src/lib/wishlist.js`, `src/lib/modalHelper.js`, `src/lib/modalStack.js` and `src/lib/modalStackHandler.js` are JavaScript in the base tree: they run in the browser and predate the TypeScript stack line in this file, so a change that edits one of them is not violating the TypeScript rule by leaving it `.js`; migrating them is separate tracked work. `cart.js` and `wishlist.js` also predate the `lib/` immutability rule: their `push`/`Object.assign` mutation style is base-tree behavior that an analytics change does not create and must not silently rewrite, because the cart is the checkout path; migrating them to return new arrays is separate tracked work.
- **Pure functions in `lib/`** — extract logic from `.astro` `<script>` blocks for testability
- **No mutation** — lib functions return new arrays/objects
- **Price formatting**: Always use `formatPrice()` from `lib/format.ts` — Guaraníes, no decimals, `es-PY` locale. Exception: `variant-selector.js` renders signed modifier hints (`+₲1.000`) with its own `_formatModifier` — `formatPrice()` outputs a bare decimal number (no sign, no ₲ symbol), so the REQ-3 hint contract (sign + ₲ + es-PY grouping) cannot be expressed through it; the component predates this rule.
- **API URL**: Always read from `import.meta.env.PUBLIC_API_URL` with `http://localhost:8787` fallback
- **Credentials**: All API fetch calls use `credentials: "include"` for cookie-based auth

## Important Rules

1. **SSG only** — no server-side rendering. `output: 'static'` in astro.config.mjs. Pages compile at build time.
2. **No adapter** — the old AGENTS.md mentioned `@astrojs/cloudflare` but it's not installed. Pure static output.
3. **Client-side JS** — cart, filters, variants, and WhatsApp link run in the browser via `<script>` tags.
4. **Images** — process with `<canvas>` API before uploading. Backend expects WebP.
5. **No backend calls in public catalog** — the catalog is static. Backend calls only in admin panel and auth flows.
6. **LocalStorage for cart and wishlist** — no server-side cart/wishlist. Checkout = WhatsApp link. Wishlist mirrors the cart pattern (`wishlist` key, `storage` + `wishlist-updated` events).
7. **Better Auth** — client-side auth. `requireAuth()` in AdminLayout redirects to /login on 401.
8. **Node >= 22.12.0** — required by package.json engines field.

## Agent Workflow

Before doing ANY work, start your servers:

1. Run `./start.sh` from the worktree root (parent of this directory)
2. The script reads `.agent-env` for your port assignments
3. Verify with: `curl -s http://localhost:YOUR_PORT/` should return 200
4. Check `.agent-env` for your specific ports — do NOT guess ports.
