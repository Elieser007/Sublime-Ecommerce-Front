/**
 * Admin E2E — Matriz combinaciones declaradas (mundo-cerrado F1 C7, S1/S2).
 *
 * Serial por archivo (D1 compartida); storageState de auth.setup (un solo
 * login). `reseedE2E()` en beforeAll deja el seed determinista.
 *
 * Fixture 100 % aislado: crea UN producto propio (nombre único E2E), dos
 * valores únicos en los módulos seed fijos mod-color/mod-size, los asigna,
 * crea UNA dependencia y al final borra todo (test + afterAll tolerante a
 * 404). Nunca toca productos, módulos ni valores del catálogo semilla, para
 * no interferir con los specs públicos que comparten la misma D1.
 *
 * Valida de punta a punta (lo que el usuario pidió verificar en vivo):
 *  1. la tabla cartesiana renderiza las 4 tuplas como "no existe"
 *  2. declarar (tilde) persiste tras reload (round-trip API)
 *  3. stock 7 persiste tras reload (caso que falló en verificación manual
 *     por faltar blur: acá fill + Tab dispara el change como un humano)
 *  4. stock vacío = null (sin control)
 *  5. desactivar/reactivar persiste
 *  6. con configs declaradas el editor viejo queda oculto (C10)
 *  7. cobertura real X/Y (declaradas vs cartesiano, con fallback a reglas)
 *  8. destildar elimina, la cobertura vuelve a reglas viejas y el
 *     editor viejo reaparece (0 configs = legacy)
 */
import { test, expect, type Page, type APIRequestContext } from "@playwright/test";
import { BACKEND_URL, reseedE2E } from "../helpers";

test.describe.configure({ mode: "serial" });

test.setTimeout(120_000);

const TS = Date.now();
let N = 0;
const uniq = (p: string) => `${p} ${TS}-${++N}`;

const MOD_COLOR = "mod-color";
const MOD_SIZE = "mod-size";

let productId = "";
const colorNameA = uniq("E2E Rojo");
const colorNameB = uniq("E2E Azul");
const sizeNameA = uniq("E2E S");
const sizeNameB = uniq("E2E M");
let colorIdA = "";
let colorIdB = "";
let sizeIdA = "";
let sizeIdB = "";
let depId = "";
let priceId = "";

async function api(
  request: APIRequestContext,
  method: string,
  path: string,
  body?: unknown
): Promise<{ status: number; json: any }> {
  const res = await request.fetch(BACKEND_URL + path, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { data: JSON.stringify(body) }),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* respuesta no-JSON */
  }
  return { status: res.status(), json };
}

async function apiExpect(
  request: APIRequestContext,
  method: string,
  path: string,
  body: unknown,
  want: number
): Promise<any> {
  const { status, json } = await api(request, method, path, body);
  expect(status, `${method} ${path} → ${status}`).toBe(want);
  return json;
}

/** DELETE tolerante (la limpieza debe ser idempotente). */
async function del(request: APIRequestContext, path: string): Promise<void> {
  const { status } = await api(request, "DELETE", path);
  expect([200, 201, 204, 404], `DELETE ${path} → ${status}`).toContain(status);
}

function configsTable(page: Page) {
  return page.locator(".mx-configs-table");
}

function rowFor(page: Page, a: string, b: string) {
  return configsTable(page)
    .locator("tbody tr")
    .filter({ hasText: a })
    .filter({ hasText: b });
}

async function configCount(request: APIRequestContext): Promise<number> {
  const { status, json } = await api(
    request,
    "GET",
    `/api/admin/products/${productId}/configurations`
  );
  expect(status).toBe(200);
  return (json?.data ?? []).length;
}

async function configStock(
  request: APIRequestContext,
  a: string,
  b: string
): Promise<number | null | undefined> {
  const { json } = await api(
    request,
    "GET",
    `/api/admin/products/${productId}/configurations`
  );
  const row = (json?.data ?? []).find(
    (c: any) =>
      (c?.values ?? []).some((v: any) => v.label === a) &&
      (c?.values ?? []).some((v: any) => v.label === b)
  );
  return row?.stock;
}

test.beforeAll(() => {
  reseedE2E();
});

test("fixture aislado: producto + valores + asignación + dependencia", async ({
  page,
}) => {
  const tree = await apiExpect(page.request, "GET", "/api/public/categories/tree", undefined, 200);
  const section = tree?.tree?.[0];
  const category = section?.categories?.[0];
  expect(section?.id, "seed trae secciones").toBeTruthy();
  expect(category?.id, "seed trae categorías").toBeTruthy();

  const created: any = await apiExpect(page.request, "POST", "/api/products", {
    name: uniq("E2E Matriz Prod"),
    sectionId: section.id,
    categoryId: category.id,
    basePrice: 10000,
  }, 201);
  productId = created?.product?.id ?? created?.data?.id ?? created?.id;
  expect(productId, "producto creado con id").toBeTruthy();

  async function makeValue(moduleId: string, label: string): Promise<string> {
    const v: any = await apiExpect(page.request, "POST", "/api/admin/attributes/values", {
      module_id: moduleId,
      label,
      raw_value: label.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    }, 201);
    const id = v?.data?.id ?? v?.id;
    expect(id, `valor ${label} con id`).toBeTruthy();
    return id;
  }
  colorIdA = await makeValue(MOD_COLOR, colorNameA);
  colorIdB = await makeValue(MOD_COLOR, colorNameB);
  sizeIdA = await makeValue(MOD_SIZE, sizeNameA);
  sizeIdB = await makeValue(MOD_SIZE, sizeNameB);

  for (const mid of [MOD_COLOR, MOD_SIZE]) {
    await apiExpect(page.request, "POST", `/api/admin/products/${productId}/attributes`, {
      module_id: mid,
    }, 201);
  }
  for (const [mid, vid] of [
    [MOD_COLOR, colorIdA],
    [MOD_COLOR, colorIdB],
    [MOD_SIZE, sizeIdA],
    [MOD_SIZE, sizeIdB],
  ] as const) {
    await apiExpect(
      page.request,
      "POST",
      `/api/admin/products/${productId}/attributes/${mid}/values`,
      { value_id: vid, price_modifier: 0 },
      201
    );
  }

  const tier: any = await apiExpect(page.request, "POST", `/api/products/${productId}/prices`, {
    minQuantity: 1,
    price: 10000,
  }, 201);
  priceId = tier?.price?.id ?? tier?.data?.id ?? tier?.id;
  expect(priceId, "tier creado con id").toBeTruthy();

  const dep: any = await apiExpect(
    page.request,
    "POST",
    "/api/admin/attributes/dependencies",
    {
      parent_module_id: MOD_COLOR,
      parent_value_id: colorIdA,
      child_module_id: MOD_SIZE,
      child_value_id: sizeIdA,
    },
    201
  );
  depId = dep?.data?.id ?? dep?.id;
  expect(depId, "dependencia creada").toBeTruthy();

  await page.goto(`/admin/matriz?product=${productId}`);
  const table = configsTable(page);
  await expect(table).toBeVisible({ timeout: 15_000 });
  await expect(table.locator("tbody tr")).toHaveCount(4);
  await expect(page.locator("#mx-coverage")).toContainText(/3\/4.*reglas viejas/);
});

test("declarar una combinación persiste tras reload", async ({ page }) => {
  await page.goto(`/admin/matriz?product=${productId}`);
  const row = rowFor(page, colorNameA, sizeNameA);
  await expect(row.getByText("no existe")).toBeVisible();
  await row.locator('input[type="checkbox"]').check();
  await expect(row.locator(".mx-cfg-pill--active")).toBeVisible({ timeout: 15_000 });
  expect(await configCount(page.request)).toBe(1);

  await page.reload();
  const row2 = rowFor(page, colorNameA, sizeNameA);
  await expect(row2.locator(".mx-cfg-pill--active")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#mx-coverage")).toContainText("1/4 declaradas");
});

test("stock 7 persiste tras reload y vacío vuelve a sin control", async ({
  page,
}) => {
  await page.goto(`/admin/matriz?product=${productId}`);
  const row = rowFor(page, colorNameA, sizeNameA);
  const stock = row.locator('input[type="number"]');
  await stock.fill("7");
  await stock.press("Tab");
  await expect
    .poll(async () => configStock(page.request, colorNameA, sizeNameA), { timeout: 15_000 })
    .toBe(7);

  await page.reload();
  const row2 = rowFor(page, colorNameA, sizeNameA);
  await expect(row2.locator('input[type="number"]')).toHaveValue("7");

  await row2.locator('input[type="number"]').fill("");
  await row2.locator('input[type="number"]').press("Tab");
  await expect
    .poll(async () => configStock(page.request, colorNameA, sizeNameA), { timeout: 15_000 })
    .toBeNull();
});

test("desactivar y reactivar persiste", async ({ page }) => {
  await page.goto(`/admin/matriz?product=${productId}`);
  const row = rowFor(page, colorNameA, sizeNameA);
  await row.getByRole("button", { name: "Desactivar" }).click();
  await expect(row.locator(".mx-cfg-pill--inactive")).toBeVisible({ timeout: 15_000 });

  await page.reload();
  const row2 = rowFor(page, colorNameA, sizeNameA);
  await expect(row2.locator(".mx-cfg-pill--inactive")).toBeVisible({ timeout: 15_000 });

  await row2.getByRole("button", { name: "Activar" }).click();
  await expect(row2.locator(".mx-cfg-pill--active")).toBeVisible({ timeout: 15_000 });
});

test("con combinaciones declaradas el editor viejo queda oculto", async ({
  page,
}) => {
  await page.goto(`/admin/matriz?product=${productId}`);
  const legacy = page.locator("details.mx-legacy");
  await expect(legacy.first()).toBeAttached();
  await expect(legacy.first()).toBeHidden();
});

test("destildar elimina y la cobertura vuelve a reglas viejas", async ({
  page,
}) => {
  await page.goto(`/admin/matriz?product=${productId}`);
  const row = rowFor(page, colorNameA, sizeNameA);
  await row.locator('input[type="checkbox"]').uncheck();
  await expect(row.getByText("no existe")).toBeVisible({ timeout: 15_000 });
  expect(await configCount(page.request)).toBe(0);
  await expect(page.locator("#mx-coverage")).toContainText(/3\/4.*reglas viejas/);
  const legacy = page.locator("details.mx-legacy");
  await expect(legacy.first()).toBeVisible();
  await expect(legacy.first()).toContainText(colorNameA);
});

test("limpia fixture: borra todo lo creado", async ({ page }) => {
  const req = page.request;
  for (const c of ((await api(req, "GET", `/api/admin/products/${productId}/configurations`)).json?.data ?? [])) {
    await del(req, `/api/admin/products/${productId}/configurations/${c.id}`);
  }
  if (depId) await del(req, `/api/admin/attributes/dependencies/${depId}`);
  for (const [mid, vid] of [
    [MOD_COLOR, colorIdA],
    [MOD_COLOR, colorIdB],
    [MOD_SIZE, sizeIdA],
    [MOD_SIZE, sizeIdB],
  ]) {
    await del(req, `/api/admin/products/${productId}/attributes/${mid}/values/${vid}`);
  }
  if (priceId) await del(req, `/api/products/${productId}/prices/${priceId}`);
  for (const mid of [MOD_COLOR, MOD_SIZE]) {
    await del(req, `/api/admin/products/${productId}/attributes/${mid}`);
  }
  for (const vid of [colorIdA, colorIdB, sizeIdA, sizeIdB]) {
    if (vid) await del(req, `/api/admin/attributes/values/${vid}`);
  }
  if (productId) await del(req, `/api/products/${productId}`);
  const gone = await api(req, "GET", `/api/public/products/${productId}`);
  expect([404, 400], `producto eliminado → ${gone.status}`).toContain(gone.status);
});

test.afterAll(async ({ browser }) => {
  const ctx = await browser.newContext({
    storageState: "e2e/admin/.auth/admin.json",
  });
  const req = ctx.request;
  try {
    if (productId) {
      for (const c of ((await api(req, "GET", `/api/admin/products/${productId}/configurations`)).json?.data ?? [])) {
        await api(req, "DELETE", `/api/admin/products/${productId}/configurations/${c.id}`);
      }
      if (depId) await api(req, "DELETE", `/api/admin/attributes/dependencies/${depId}`);
      for (const [mid, vid] of [
        [MOD_COLOR, colorIdA],
        [MOD_COLOR, colorIdB],
        [MOD_SIZE, sizeIdA],
        [MOD_SIZE, sizeIdB],
      ]) {
        await api(req, "DELETE", `/api/admin/products/${productId}/attributes/${mid}/values/${vid}`);
      }
      if (priceId) await api(req, "DELETE", `/api/products/${productId}/prices/${priceId}`);
      for (const mid of [MOD_COLOR, MOD_SIZE]) {
        await api(req, "DELETE", `/api/admin/products/${productId}/attributes/${mid}`);
      }
      for (const vid of [colorIdA, colorIdB, sizeIdA, sizeIdB]) {
        if (vid) await api(req, "DELETE", `/api/admin/attributes/values/${vid}`);
      }
      await api(req, "DELETE", `/api/products/${productId}`);
    }
  } finally {
    await ctx.close();
  }
});
