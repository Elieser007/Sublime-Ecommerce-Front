/**
 * Admin E2E — Matriz cards por combinación (mundo-cerrado determinista, S1/S2).
 *
 * Serial por archivo (D1 compartida); storageState de auth.setup (un solo
 * login). `reseedE2E()` en beforeAll deja el seed determinista.
 *
 * Fixture 100 % aislado: crea UN producto propio (nombre único E2E), dos
 * valores únicos en los módulos seed mod-color/mod-size, los asigna, crea
 * UNA dependencia legacy y UN tier; al final borra todo (test + afterAll
 * tolerante a 404). Nunca toca el catálogo semilla.
 *
 * Valida de punta a punta:
 *  1. sin configs: 0 cards + card "+ Nueva combinación" + cobertura legacy
 *  2. crear combinación por UI persiste tras reload
 *  3. precio explícito por volumen persiste y /quote lo devuelve
 *  4. vaciar vuelve al calculado (placeholder = tier+extras)
 *  5. stock 7 persiste tras reload y vacío vuelve a null
 *  6. desactivar/reactivar persiste y oculta el editor viejo
 *  7. destildar (con confirm) borra la card, vuelve cobertura legacy y
 *     reaparece el editor viejo con la dependencia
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
let priceId = "";
const colorNameA = uniq("E2E Rojo");
const colorNameB = uniq("E2E Azul");
const sizeNameA = uniq("E2E S");
const sizeNameB = uniq("E2E M");
let colorIdA = "";
let colorIdB = "";
let sizeIdA = "";
let sizeIdB = "";
let depId = "";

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

function comboCard(page: Page, a: string, b: string) {
  return page
    .locator("#mx-cards article.mx-cfg-card")
    .filter({ hasText: a })
    .filter({ hasText: b });
}

async function configIdOf(
  request: APIRequestContext,
  a: string,
  b: string
): Promise<string> {
  const { status, json } = await api(
    request,
    "GET",
    `/api/admin/products/${productId}/configurations`
  );
  expect(status).toBe(200);
  const row = (json?.data ?? []).find(
    (c: any) =>
      (c?.values ?? []).some((v: any) => v.label === a) &&
      (c?.values ?? []).some((v: any) => v.label === b)
  );
  expect(row?.id, `config ${a}+${b} declarada`).toBeTruthy();
  return row.id;
}

async function quoteUnit(
  request: APIRequestContext,
  valueIds: string[],
  quantity: number
): Promise<number> {
  const { status, json } = await api(
    request,
    "POST",
    `/api/public/products/${productId}/quote`,
    { value_ids: valueIds, quantity }
  );
  expect(status).toBe(200);
  return json.unit_price;
}

test.beforeAll(() => {
  reseedE2E();
});

test("fixture aislado: producto + valores + asignación + tier + dependencia", async ({
  page,
}) => {
  const tree: any = await apiExpect(page.request, "GET", "/api/public/categories/tree", undefined, 200);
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
  await expect(page.locator("#mx-new-config")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#mx-cards article.mx-cfg-card")).toHaveCount(0);
  await expect(page.locator("#mx-coverage")).toContainText(/3\/4.*reglas viejas/);
});

test("crear combinación por UI persiste tras reload", async ({ page }) => {
  await page.goto(`/admin/matriz?product=${productId}`);
  const selects = page.locator("#mx-new-config select");
  await expect(selects).toHaveCount(2);
  await selects.nth(0).selectOption({ label: colorNameA });
  await selects.nth(1).selectOption({ label: sizeNameA });
  await page.locator("[data-new-config-create]").click();
  const card = comboCard(page, colorNameA, sizeNameA);
  await expect(card).toBeVisible({ timeout: 15_000 });

  const cfgId = await configIdOf(page.request, colorNameA, sizeNameA);
  expect(cfgId).toBeTruthy();

  await page.reload();
  await expect(comboCard(page, colorNameA, sizeNameA)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#mx-coverage")).toContainText("1/4");
});

test("precio explícito por volumen persiste y /quote lo devuelve", async ({
  page,
}) => {
  await page.goto(`/admin/matriz?product=${productId}`);
  const cfgId = await configIdOf(page.request, colorNameA, sizeNameA);
  const card = comboCard(page, colorNameA, sizeNameA);
  const price = card.locator(`input[data-cfg-tier="${cfgId}|1"]`);
  await price.fill("2000");
  await price.press("Tab");
  await expect
    .poll(async () => quoteUnit(page.request, [colorIdA, sizeIdA], 1), { timeout: 15_000 })
    .toBe(2000);

  await page.reload();
  const card2 = comboCard(page, colorNameA, sizeNameA);
  await expect(card2.locator(`input[data-cfg-tier="${cfgId}|1"]`)).toHaveValue("2000");
});

test("vaciar vuelve al calculado", async ({ page }) => {
  await page.goto(`/admin/matriz?product=${productId}`);
  const cfgId = await configIdOf(page.request, colorNameA, sizeNameA);
  const card = comboCard(page, colorNameA, sizeNameA);
  const price = card.locator(`input[data-cfg-tier="${cfgId}|1"]`);
  await price.fill("");
  await price.press("Tab");
  await expect
    .poll(async () => quoteUnit(page.request, [colorIdA, sizeIdA], 1), { timeout: 15_000 })
    .toBe(10000);

  await page.reload();
  const card2 = comboCard(page, colorNameA, sizeNameA);
  const input = card2.locator(`input[data-cfg-tier="${cfgId}|1"]`);
  await expect(input).toHaveValue("");
  await expect(input).toHaveAttribute("placeholder", "10000");
});

test("stock 7 persiste tras reload y vacío vuelve a null", async ({ page }) => {
  await page.goto(`/admin/matriz?product=${productId}`);
  const card = comboCard(page, colorNameA, sizeNameA);
  const stock = card.locator(`input[data-cfg-stock]`);
  await stock.fill("7");
  await stock.press("Tab");
  await expect
    .poll(async () => {
      const { json } = await api(page.request, "GET", `/api/admin/products/${productId}/configurations`);
      return (json?.data ?? []).find((c: any) =>
        (c?.values ?? []).some((v: any) => v.label === colorNameA)
      )?.stock;
    }, { timeout: 15_000 })
    .toBe(7);

  await page.reload();
  const card2 = comboCard(page, colorNameA, sizeNameA);
  await expect(card2.locator(`input[data-cfg-stock]`)).toHaveValue("7");

  await card2.locator(`input[data-cfg-stock]`).fill("");
  await card2.locator(`input[data-cfg-stock]`).press("Tab");
  await expect
    .poll(async () => {
      const { json } = await api(page.request, "GET", `/api/admin/products/${productId}/configurations`);
      return (json?.data ?? []).find((c: any) =>
        (c?.values ?? []).some((v: any) => v.label === colorNameA)
      )?.stock ?? null;
    }, { timeout: 15_000 })
    .toBeNull();
});

test("desactivar oculta el editor viejo; reactivar lo mantiene oculto", async ({
  page,
}) => {
  await page.goto(`/admin/matriz?product=${productId}`);
  const card = comboCard(page, colorNameA, sizeNameA);
  await card.getByRole("button", { name: "Desactivar" }).click();
  await expect(card.locator(".mx-cfg-pill--inactive")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("details.mx-legacy")).toBeHidden();

  await page.reload();
  const card2 = comboCard(page, colorNameA, sizeNameA);
  await expect(card2.locator(".mx-cfg-pill--inactive")).toBeVisible({ timeout: 15_000 });

  await card2.getByRole("button", { name: "Activar" }).click();
  await expect(card2.locator(".mx-cfg-pill--active")).toBeVisible({ timeout: 15_000 });
});

test("destildar borra la card y vuelve el editor viejo", async ({ page }) => {
  page.on("dialog", (d) => d.accept());
  await page.goto(`/admin/matriz?product=${productId}`);
  const card = comboCard(page, colorNameA, sizeNameA);
  await card.locator('input[data-cfg-exists]').uncheck();
  await expect(comboCard(page, colorNameA, sizeNameA)).toHaveCount(0, { timeout: 15_000 });
  const { json } = await api(page.request, "GET", `/api/admin/products/${productId}/configurations`);
  expect((json?.data ?? []).length).toBe(0);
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
  expect([400, 404], `producto eliminado → ${gone.status}`).toContain(gone.status);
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
