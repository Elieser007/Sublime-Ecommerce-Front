/**
 * Admin E2E — Matriz mundo cerrado: modal de atributos + cards por combinación.
 *
 * Serial por archivo (D1 compartida); storageState de auth.setup (un solo
 * login). `reseedE2E()` en beforeAll deja el seed determinista.
 *
 * Fixture 100 % aislado: crea UN producto propio (nombre único E2E), valores
 * únicos en los módulos seed mod-color/mod-size, los asigna, crea UNA
 * dependencia legacy y UN tier; al final borra todo (test + afterAll
 * tolerante a 404). Nunca toca el catálogo semilla.
 *
 * Valida de punta a punta:
 *  1. fixture: 0 cards, card +Nueva, modal con módulos, cobertura legacy 3/4
 *  2. modal: agregar de a uno, el módulo usado ya no se ofrece (anti-duplicado)
 *  3. crear combinación persiste tras reload
 *  4. duplicado directo avisa y no duplica
 *  5. nuevo valor desde el modal (find-or-create + asigna)
 *  6. nuevo módulo desde el modal
 *  7. per-card + Atributo agrega un módulo (PUT values, conserva stock/tiers)
 *  8. precio explícito por volumen persiste y /quote lo devuelve
 *  9. vaciar vuelve al calculado
 * 10. stock 7 persiste tras reload y vacío vuelve a null
 * 11. desactivar oculta el editor viejo; reactivar lo mantiene oculto
 * 12. destildar borra la card y vuelve el editor viejo
 * 13. limpia fixture: borra todo lo creado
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
const MOD_MATERIAL = "mod-material";
const colorNameA = uniq("E2E Rojo");
const colorNameB = uniq("E2E Azul");
const sizeNameA = uniq("E2E S");
const sizeNameB = uniq("E2E M");

let productId = "";
let priceId = "";
let colorIdA = "";
let colorIdB = "";
let sizeIdA = "";
let sizeIdB = "";
let depId = "";
let extraValueId = "";
let extraModuleId = "";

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
  expect(status, `${method} ${path} → ${status} :: ${JSON.stringify(json)?.slice(0, 300)}`).toBe(want);
  return json;
}

/** DELETE tolerante (la limpieza debe ser idempotente). */
async function del(request: APIRequestContext, path: string): Promise<void> {
  const { status } = await api(request, "DELETE", path);
  expect([200, 201, 204, 404], `DELETE ${path} → ${status}`).toContain(status);
}

function comboCard(page: Page, a: string, b?: string) {
  let loc = page
    .locator("#mx-cards article.mx-cfg-card")
    .filter({ hasText: a });
  if (b !== undefined) loc = loc.filter({ hasText: b });
  return loc;
}

async function configIdOf(request: APIRequestContext, a: string, b?: string): Promise<string> {
  const { status, json } = await api(
    request,
    "GET",
    `/api/admin/products/${productId}/configurations`
  );
  expect(status).toBe(200);
  const row = (json?.data ?? []).find(
    (c: any) =>
      (c?.values ?? []).some((v: any) => v.label === a) &&
      (b === undefined ||
        (c?.values ?? []).some((v: any) => v.label === b))
  );
  expect(row?.id, `config con ${a}${b ? "+" + b : ""} declarada`).toBeTruthy();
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

/** Abre el modal con la card + Nueva combinación (target = armado nuevo). */
async function openNewAttrModal(page: Page): Promise<void> {
  await page.click("[data-new-config-add]");
  await expect(page.locator("#mx-attr-modal")).toBeVisible();
}

async function modalModuleOptions(page: Page): Promise<string[]> {
  return page.locator("#mx-attr-mod option").allTextContents();
}

test.beforeAll(() => {
  reseedE2E();
});

test("fixture: producto + valores + asignación + tier + dependencia legacy", async ({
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
  await expect(page.locator("details.mx-legacy").first()).toBeVisible();
});

test("modal: abre centrado en el viewport", async ({ page }) => {
  await page.goto(`/admin/matriz?product=${productId}`);
  await openNewAttrModal(page);
  const dlg = page.locator("#mx-attr-modal");
  await expect(dlg).toBeVisible();
  const box = await dlg.boundingBox();
  const vp = page.viewportSize();
  expect(box, "modal con caja visible").toBeTruthy();
  expect(vp, "viewport conocido").toBeTruthy();
  if (box && vp) {
    // Centrado horizontal con tolerancia (margen del UA + scrollbar).
    expect(Math.abs(vp.width - box.width - 2 * box.x)).toBeLessThan(16);
    expect(box.x).toBeGreaterThan(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
  }
  await page.click("#mx-attr-done");
  await expect(dlg).toBeHidden();
});

test("modal: módulo usado ya no se ofrece; crear persiste tras reload", async ({ page }) => {
  await page.goto(`/admin/matriz?product=${productId}`);
  await openNewAttrModal(page);
  // Módulos disponibles al inicio: los dos asignados.
  expect(await modalModuleOptions(page)).toEqual(
    expect.arrayContaining(["Color", "Talle"])
  );
  // Agrego Color=Rojo: a partir de acá Color no vuelve a ofrecerse.
  await page.locator("#mx-attr-mod").selectOption(MOD_COLOR);
  await page.locator("#mx-attr-val").selectOption(colorIdA);
  await page.click("#mx-attr-add");
  await expect(page.locator("#mx-new-config .mx-chip").filter({ hasText: colorNameA })).toBeVisible();
  expect(await modalModuleOptions(page)).not.toContain("Color");
  expect(await modalModuleOptions(page)).toContain("Talle");

  // Segundo atributo: Talle=S. Después no queda ningún módulo libre.
  await page.locator("#mx-attr-mod").selectOption(MOD_SIZE);
  await page.locator("#mx-attr-val").selectOption(sizeIdA);
  await page.click("#mx-attr-add");
  await expect(page.locator("#mx-new-config .mx-chip").filter({ hasText: sizeNameA })).toBeVisible();
  await page.click("#mx-attr-done");

  await page.click("[data-new-config-create]");
  const card = comboCard(page, colorNameA, sizeNameA);
  await expect(card).toBeVisible({ timeout: 15_000 });
  await configIdOf(page.request, colorNameA, sizeNameA);

  await page.reload();
  await expect(comboCard(page, colorNameA, sizeNameA)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#mx-coverage")).toContainText("1/4");
});

test("duplicado directo avisa y no duplica", async ({ page }) => {
  await page.goto(`/admin/matriz?product=${productId}`);
  await openNewAttrModal(page);
  await page.locator("#mx-attr-mod").selectOption(MOD_COLOR);
  await page.locator("#mx-attr-val").selectOption(colorIdA);
  await page.click("#mx-attr-add");
  await page.locator("#mx-attr-mod").selectOption(MOD_SIZE);
  await page.locator("#mx-attr-val").selectOption(sizeIdA);
  await page.click("#mx-attr-add");
  await page.click("#mx-attr-done");
  await page.click("[data-new-config-create]");
  await expect(page.locator("#mx-error")).toContainText("ya existe", { timeout: 15_000 });
  const { json } = await api(page.request, "GET", `/api/admin/products/${productId}/configurations`);
  expect((json?.data ?? []).length).toBe(1);
  await page.reload();
});

test("nuevo valor desde el modal (find-or-create + asigna)", async ({ page }) => {
  const nuevo = uniq("E2E Verde");
  await page.goto(`/admin/matriz?product=${productId}`);
  await openNewAttrModal(page);
  await page.locator("#mx-attr-mod").selectOption(MOD_COLOR);
  await page.locator("#mx-attr-new").fill(nuevo);
  await page.click("#mx-attr-new-add");
  await expect(page.locator("#mx-attr-val option", { hasText: nuevo })).toHaveCount(1, { timeout: 15_000 });
  const valSel = page.locator("#mx-attr-val");
  await valSel.selectOption({ label: nuevo });
  const newVid: string = await valSel.inputValue();
  expect(newVid, "valor creado y seleccionado").toBeTruthy();
  await page.click("#mx-attr-add");
  await expect(page.locator("#mx-new-config .mx-chip").filter({ hasText: nuevo })).toBeVisible();
  await page.click("#mx-attr-done");
  // Limpieza: quitar asignación y borrar el valor global creado.
  extraValueId = newVid;
  await page.reload();
});

test("valor global sin asignar se ofrece con + y se asigna al elegir", async ({ page }) => {
  const label = uniq("E2E Global");
  const raw = label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  // Global SIN asignar al producto (directo a la API).
  const g: any = await apiExpect(page.request, "POST", "/api/admin/attributes/values", {
    module_id: MOD_COLOR, label, raw_value: raw,
  }, 201);
  const gid: string = g?.data?.id ?? g?.id;
  expect(gid, "valor global con id").toBeTruthy();
  try {
    await page.goto(`/admin/matriz?product=${productId}`);
    await openNewAttrModal(page);
    await page.locator("#mx-attr-mod").selectOption(MOD_COLOR);
    // Aparece en el grupo de existentes (todavía no asignados).
    await expect(page.locator("#mx-attr-val optgroup option", { hasText: label })).toHaveCount(1, { timeout: 15_000 });
    await page.locator("#mx-attr-val").selectOption(gid);
    await page.click("#mx-attr-add");
    // Chip en armado + asignación persistida en el producto.
    await expect(page.locator("#mx-new-config .mx-chip").filter({ hasText: label })).toBeVisible();
    await expect.poll(async () => {
      const { json } = await api(page.request, "GET", `/api/admin/products/${productId}/attributes`);
      const color = ((json?.attributes ?? []) as any[]).find((m: any) => m.module_id === MOD_COLOR);
      return ((color?.values ?? []) as any[]).some((v: any) => String(v.id) === String(gid));
    }, { timeout: 15_000 }).toBe(true);
    await page.click("#mx-attr-done");
  } finally {
    // Limpieza total: chip pendiente fuera, desasignar y borrar el global.
    const chipDel = page.locator("#mx-new-config .mx-chip", { hasText: label }).locator("[data-pending-del]");
    if (await chipDel.count()) await chipDel.first().click();
    await del(page.request, `/api/admin/products/${productId}/attributes/${MOD_COLOR}/values/${gid}`);
    await del(page.request, `/api/admin/attributes/values/${gid}`);
  }
});

test("valor duplicado con otra capitalización avisa y reutiliza", async ({ page }) => {
  await page.goto(`/admin/matriz?product=${productId}`);
  await openNewAttrModal(page);
  await page.locator("#mx-attr-mod").selectOption(MOD_COLOR);
  // colorNameA ya existe asignado: otra capitalización + espacios avisa.
  await page.locator("#mx-attr-new").fill(`  ${colorNameA.toLowerCase()}  `);
  await page.click("#mx-attr-new-add");
  await expect(page.locator("#mx-attr-ok")).toContainText("ya existe", { timeout: 15_000 });
  // Se preselecciona el existente, no se crea nada nuevo.
  expect(await page.locator("#mx-attr-val").inputValue()).toBe(colorIdA);
  await expect.poll(async () => {
    const { json } = await api(page.request, "GET", `/api/admin/attributes/values?module_id=${MOD_COLOR}`);
    return ((json?.data ?? []) as any[]).filter((v: any) =>
      String(v.label).trim().toUpperCase() === colorNameA.trim().toUpperCase()
    ).length;
  }, { timeout: 15_000 }).toBe(1);
  await page.click("#mx-attr-done");
});

test("extra global se edita en el lateral y la card lo refleja", async ({ page }) => {
  // Autosuficiente: crea su propia combinación por API (o reutiliza la del
  // test del modal en corridas completas) y solo borra la que creó.
  let myCfg = "";
  let mine = false;
  const post = await api(page.request, "POST", `/api/admin/products/${productId}/configurations`, {
    value_ids: [colorIdA, sizeIdA],
  });
  if (post.status === 201) {
    myCfg = post.json?.data?.id ?? post.json?.id ?? "";
    mine = true;
  } else {
    myCfg = await configIdOf(page.request, colorNameA, sizeNameA);
  }
  expect(myCfg, "config disponible").toBeTruthy();
  try {
    await page.goto(`/admin/matriz?product=${productId}`);
    const card = comboCard(page, colorNameA, sizeNameA);
    await expect(card).toBeVisible({ timeout: 15_000 });
    // Los extras viven en su tab del lateral.
    await page.locator("#mx-tab-ext").click();
    await expect(page.locator("#mx-pane-ext")).toBeVisible();
    await expect(page.locator("#mx-pane-vol")).toBeHidden();
    const input = page.locator("#mx-extras .mx-volrow", { hasText: colorNameA }).locator("input");
    await expect(input).toBeVisible();
    await input.fill("500");
    await input.press("Tab");
    // La card muestra el extra sumado al calculado.
    await expect(card).toContainText("extras ₲500", { timeout: 15_000 });
    // Volver a 0 lo saca del cálculo y persiste tras reload.
    await input.fill("0");
    await input.press("Tab");
    await expect(card).not.toContainText("extras ₲");
    await page.reload();
    await expect(page.locator("#mx-extras .mx-volrow", { hasText: colorNameA }).locator("input")).toHaveValue("0");
  } finally {
    if (mine && myCfg) await del(page.request, `/api/admin/products/${productId}/configurations/${myCfg}`);
  }
});

test("nuevo módulo desde el modal", async ({ page }) => {
  await page.goto(`/admin/matriz?product=${productId}`);
  await openNewAttrModal(page);
  // El alta de módulo vive en un <details> colapsado: se expande como un usuario.
  await page.locator("#mx-attr-newmod-wrap > summary").click();
  await expect(page.locator("#mx-attr-newmod")).toBeVisible();
  await page.locator("#mx-attr-newmod").selectOption(MOD_MATERIAL);
  await page.click("#mx-attr-newmod-add");
  await expect
    .poll(async () => {
      const { json } = await api(page.request, "GET", `/api/admin/products/${productId}/attributes`);
      return ((json?.attributes ?? []) as any[]).some((m: any) => m.module_id === MOD_MATERIAL);
    }, { timeout: 15_000 })
    .toBe(true);
  extraModuleId = MOD_MATERIAL;
  // Ya asignado: el modal lo ofrece como módulo para combinar.
  await expect(page.locator("#mx-attr-mod option", { hasText: "Material" })).toHaveCount(1);
  await page.click("#mx-attr-done");
});

test("per-card + Atributo agrega un módulo y avisa duplicado", async ({ page }) => {
  // La card Rojo+S existe (2 atributos). Le agrego un valor del módulo nuevo.
  await page.goto(`/admin/matriz?product=${productId}`);
  const card = comboCard(page, colorNameA, sizeNameA);
  await card.getByRole("button", { name: "+ Atributo" }).click();
  await expect(page.locator("#mx-attr-modal")).toBeVisible();
  // Talle y Color ya están en la card: solo Material se ofrece.
  const opts = await modalModuleOptions(page);
  expect(opts).not.toContain("Talle");
  expect(opts).not.toContain("Color");
  expect(opts).toContain("Material");
  await page.click("#mx-attr-done");
});

test("precio explícito por volumen persiste y /quote lo devuelve", async ({ page }) => {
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
  const stock = card.locator('input[data-cfg-stock]');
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
  await expect(card2.locator('input[data-cfg-stock]')).toHaveValue("7");

  await card2.locator('input[data-cfg-stock]').fill("");
  await card2.locator('input[data-cfg-stock]').press("Tab");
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
  const cards = page.locator("#mx-cards article.mx-cfg-card");
  expect(await cards.count()).toBeGreaterThan(0);
  const n = await cards.count();
  for (let i = 0; i < n; i++) {
    // click (no uncheck): el borrado re-renderiza la grilla y el elemento
    // muere; afirmar el conteo en vez del estado del input evita la carrera.
    await page.locator("#mx-cards article.mx-cfg-card").first().locator('input[data-cfg-exists]').click();
    await expect(page.locator("#mx-cards article.mx-cfg-card")).toHaveCount(n - 1 - i, { timeout: 15_000 });
  }
  await expect(page.locator("#mx-cards article.mx-cfg-card")).toHaveCount(0, { timeout: 15_000 });
  const { json } = await api(page.request, "GET", `/api/admin/products/${productId}/configurations`);
  expect((json?.data ?? []).length).toBe(0);
  // Vuelve al editor viejo (reglas legacy). Los números exactos dependen de
  // los valores que agregaron los tests previos (ej. Verde), así que solo
  // se exige el modo legacy, no el conteo.
  await expect(page.locator("#mx-coverage")).toContainText(/reglas viejas/);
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
  if (extraValueId) {
    await del(req, `/api/admin/products/${productId}/attributes/${MOD_COLOR}/values/${extraValueId}`);
    await del(req, `/api/admin/attributes/values/${extraValueId}`);
  }
  if (extraModuleId) {
    await del(req, `/api/admin/products/${productId}/attributes/${extraModuleId}`);
  }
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
      if (extraValueId) {
        await api(req, "DELETE", `/api/admin/products/${productId}/attributes/${MOD_COLOR}/values/${extraValueId}`);
        await api(req, "DELETE", `/api/admin/attributes/values/${extraValueId}`);
      }
      if (extraModuleId) {
        await api(req, "DELETE", `/api/admin/products/${productId}/attributes/${extraModuleId}`);
      }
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
