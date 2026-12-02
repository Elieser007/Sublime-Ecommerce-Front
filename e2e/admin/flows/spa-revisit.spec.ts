/**
 * Admin E2E — SPA revisit wiring (ClientRouter regression).
 *
 * `<ClientRouter />` executes each bundled component `<script>` at most once
 * per document session (Astro dedupes by script `src`), while sidebar
 * navigation between admin routes is a client-side swap. Module-scope DOM
 * wiring is therefore dead on the second client-side visit of an admin
 * route: the row trigger silently does nothing, the
 * section→category cascade never loads, and the upload area never fires.
 *
 * The spec drives the real user flow — full load → open →
 * SPA away → SPA back → open again — and proves the wiring is live after
 * the revisit. Every navigation after the initial load must be client-side;
 * `__spaTag` is asserted after each step because a full document load would
 * re-evaluate the module scripts and make the regression invisible (a
 * vacuous pass). The `spaGo` helper is copied from
 * `e2e/spa-wiring-revisit.spec.ts`: a one-shot `astro:page-load` listener
 * registered BEFORE the click, awaited after `waitForURL` — clicking
 * mid-transition gets dropped and surfaces only as a timeout.
 *
 * App-side note: the row trigger is a plain link to /admin/matriz?product=<id>
 * (see `renderProductCell` in `src/pages/admin/products.astro`), so open/close
 * settle on the matriz tabs response the page awaits, never on a fixed delay.
 */

import { test, expect, type Page } from "@playwright/test";
import { ADMIN_URLS } from "../helpers";
import { clickAdminSidebarLink } from "../../device-gate";

test.describe.configure({ mode: "serial" });

// Failure converter only, not the settle mechanism: if the router never
// settles, fail loudly here instead of burning the whole test budget.
const SETTLE_CAP_MS = 20_000;

/**
 * Click something and require the resulting navigation to be client-side
 * AND fully settled before returning. See e2e/spa-wiring-revisit.spec.ts
 * for the mechanism rationale.
 */
async function spaGo(page: Page, click: () => Promise<void>, path: string, spaTag: string) {
  const settled = page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        document.addEventListener("astro:page-load", () => resolve(true), { once: true });
      })
  );
  await click();
  await page.waitForURL((url) => url.pathname === path);
  // A full document load destroys the evaluate context instead of
  // resolving: the SPA assertion below then fails with the client-side
  // message, never a vacuous pass.
  const sawPageLoad = await Promise.race([
    settled.catch(() => false),
    page.waitForTimeout(SETTLE_CAP_MS).then(() => false),
  ]);
  expect(
    await page.evaluate(() => (window as { __spaTag?: string }).__spaTag),
    `navigation to ${path} must be client-side, not a full document load`
  ).toBe(spaTag);
  expect(
    sawPageLoad,
    `navigation to ${path} never settled (no astro:page-load after the swap)`
  ).toBe(true);
}

test.describe("SPA revisit — admin wiring re-arms after navigation", () => {
  test("matriz page opens from the row trigger after an SPA away-and-back", async ({ page }) => {
    // Multi-leg SPA flow against on-demand dev compiles.
    test.slow();

    // Full load = fresh Astro document session; tag it to prove the rest
    // of the flow stays client-side.
    await page.goto(ADMIN_URLS.products);
    // Wait for a DATA row, not just any <tr>: the table renders its
    // "No hay productos" empty-state row immediately, so a bare
    // `tbody tr` wait passes vacuously before the list fetch resolves.
    // A row carrying the Matriz action proves loadProducts() landed
    // (the seeded catalog is never empty). Poll-based, resolves in ~1s
    // when healthy — the 20s cap only rides through a slow dev compile.
    await expect(
      page.locator("tbody tr", { has: page.getByTitle("Matriz") }).first(),
      "product list must load a data row"
    ).toBeVisible({ timeout: 20_000 });
    const spaTag = `spa-${Date.now()}`;
    await page.evaluate((tag) => {
      (window as { __spaTag?: string }).__spaTag = tag;
    }, spaTag);

    // Open the matriz page through the real row trigger (the 🧮
    // "Matriz" link), not a direct goto: the href carries ?product=<id>
    // and the page preselects it. Settle on the tabs, never on delay.
    const openMatrizViaRow = async () => {
      const trigger = page.locator("tbody tr").first().getByTitle("Matriz");
      await expect(trigger, "product row must expose the Matriz trigger").toBeVisible();
      const href = await trigger.getAttribute("href");
      expect(href, "matriz trigger must carry ?product=<id>").toMatch(/\/admin\/matriz\?product=.+/);
      await spaGo(
        page,
        () => trigger.click(),
        "/admin/matriz",
        spaTag
      );
      await expect(
        page.locator("#mx-tab-attr"),
        "matriz page must show its tabs"
      ).toBeVisible({ timeout: 20_000 });
    };

    await openMatrizViaRow();

    // SPA away through a sidebar link, then SPA back to /admin/products.
    // Below 768px the sidebar is an off-canvas drawer: open it the way a
    // real mobile user does before clicking the link (no-op on desktop).
    await spaGo(
      page,
      () => clickAdminSidebarLink(page, "dashboard"),
      "/dashboard",
      spaTag
    );
    await spaGo(
      page,
      () => clickAdminSidebarLink(page, "products"),
      ADMIN_URLS.products,
      spaTag
    );
    // Same data-row gate: require a row with actions, never the
    // empty-state row, before driving the post-revisit open.
    await expect(
      page.locator("tbody tr", { has: page.getByTitle("Matriz") }).first(),
      "product list must reload a data row after the SPA revisit"
    ).toBeVisible({ timeout: 20_000 });

    // The exact contract: after an SPA revisit the same trigger must open
    // the matriz page again (pre-fix this second open silently does nothing).
    await openMatrizViaRow();
  });

  test("product form cascade and uploader stay live after an SPA revisit of /admin/new", async ({
    page,
  }) => {
    // Multi-leg SPA flow against on-demand dev compiles.
    test.slow();

    // Full load on /admin/products = fresh Astro document session. There is
    // no in-app link from /admin/products to /admin/new, so the route goes
    // through the sidebar first (dashboard) and then the dashboard
    // "+ Nuevo Producto" card — every leg a client-side swap, never a goto.
    await page.goto(ADMIN_URLS.products);
    // Same data-row gate as the matriz test: the bare `tbody tr`
    // matches the empty-state row, so require a row with actions.
    await expect(
      page.locator("tbody tr", { has: page.getByTitle("Matriz") }).first(),
      "product list must load a data row"
    ).toBeVisible({ timeout: 20_000 });
    const spaTag = `spa-${Date.now()}`;
    await page.evaluate((tag) => {
      (window as { __spaTag?: string }).__spaTag = tag;
    }, spaTag);

    const goToNewViaDashboard = async () => {
      await spaGo(
        page,
        () => clickAdminSidebarLink(page, "dashboard"),
        "/dashboard",
        spaTag
      );
      await expect(page.locator("#dashboard-content")).toBeVisible();
      await spaGo(
        page,
        () => page.click('.action-card[href="/admin/new"]'),
        ADMIN_URLS.productCreate,
        spaTag
      );
    };

    // First SPA arrival arms the bundles; leave and come back so the
    // arrival under test is the SECOND client-side visit.
    await goToNewViaDashboard();
    await expect(page.locator("#section-select")).toBeVisible();
    await goToNewViaDashboard();

    // AdminProductForm: the section→category cascade must still be wired.
    // loadDependencies populates #section-select from /api/sections; picking
    // a section must replace the "Seleccionar sección primero" placeholder
    // in #category-select (pre-fix both selects keep their SSR placeholders
    // because the wiring points at the first visit's detached nodes).
    const section = page.locator("#section-select");
    await expect(section).toBeVisible();
    await expect
      .poll(async () => section.locator("option").count(), {
        message: "sections must load into #section-select after the SPA revisit",
        timeout: 15_000,
      })
      .toBeGreaterThan(1);
    await section.selectOption({ index: 1 });
    await expect(page.locator("#category-select")).not.toContainText(
      "Seleccionar sección primero"
    );

    // ImageUploader: a programmatic click on #upload-area must trigger the
    // file input (pre-fix the click handler is bound to the first visit's
    // detached area, so no file chooser ever opens). The click goes through
    // evaluate so it lands on the area itself rather than the covering
    // input — a native input click would open the chooser with or without
    // the wiring and prove nothing.
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.evaluate(() => document.getElementById("upload-area")!.click()),
    ]);
    expect(chooser, "clicking #upload-area must trigger the file input").toBeTruthy();
  });
});
