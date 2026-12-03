/**
 * Detail Volume UI — Static Source Tests (D2/D3)
 *
 * Asserts the product detail volume UI is server-rendered as a static
 * tier table (no interactive <select>, no volume-tier-change event
 * machinery) and hydrated as an Astro client:load island.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";

const tierListSource = readFileSync(
  resolve(__dirname, "../components/PriceTierList.astro"),
  "utf-8"
);
const detailSource = readFileSync(
  resolve(__dirname, "../pages/products/[slug].astro"),
  "utf-8"
);
const modalSource = readFileSync(
  resolve(__dirname, "../components/variant-modal.js"),
  "utf-8"
);
const cardSource = readFileSync(
  resolve(__dirname, "../components/product-card.js"),
  "utf-8"
);
const cartUtilsSource = readFileSync(
  resolve(__dirname, "../lib/cart-utils.ts"),
  "utf-8"
);

describe("PriceTierList renders statically (D2/D3)", () => {
  it("exposes min_quantity per row", () => {
    expect(tierListSource).toContain("data-min-qty={tier.min_quantity}");
  });

  it("no longer listens for volume-tier-change", () => {
    expect(tierListSource).not.toContain("'volume-tier-change'");
  });
});

describe("[slug].astro server-rendered volume UI (D2)", () => {
  it("renders PriceTierList as the only volume UI component", () => {
    expect(detailSource).toContain("<PriceTierList");
    expect(detailSource).not.toContain("<VolumePriceSelector");
  });

  it("does not hydrate the Astro component with client:load", () => {
    expect(detailSource).not.toContain("client:load");
  });

  it("no longer wires the volume-tier-change event", () => {
    expect(detailSource).not.toContain("'volume-tier-change'");
  });

  it("removes the renderVolumeSection innerHTML swap of unregistered elements", () => {
    expect(detailSource).not.toContain("renderVolumeSection");
    expect(detailSource).not.toContain("$volumeSection.innerHTML");
  });

  it("keeps the quantity stepper visible when tiers exist", () => {
    expect(detailSource).toContain('tiers.length > 0 ? "display: block;"');
  });

  it("wires the base_price fallback into the price display", () => {
    expect(detailSource).toContain("const basePrice = currentProduct.base_price");
    expect(detailSource).toMatch(
      /getTierPrice\(currentTiers, selectedQty,\s*basePrice\)\s*:\s*basePrice/
    );
  });
});

describe("[slug].astro — static variant data flow (SSG)", () => {
  it("embeds the baked payloads as inert JSON, not as executed inline scripts", () => {
    expect(detailSource).toContain('type="application/json"');
    expect(detailSource).toContain('id="product-data"');
    expect(detailSource).toContain('id="variants-data"');
    // Regression guard (odd/tasks/product-detail-spa-revisit.md): a payload
    // exposed as a window global is deduped away by ClientRouter on an SPA
    // revisit and the page binds the previous product's data.
    expect(detailSource).not.toContain("window.__PRODUCT_DATA__");
    expect(detailSource).not.toContain("window.__VARIANTS_DATA__");
  });

  it("reads the payloads inside initDetailPage, per page-load", () => {
    const initIndex = detailSource.indexOf("function initDetailPage");
    expect(initIndex).toBeGreaterThan(-1);

    const initBody = detailSource.slice(initIndex);
    expect(initBody).toContain("readBakedPayload<any>('product-data')");
    expect(initBody).toContain("readBakedPayload<any>('variants-data')");
  });

  it("resolves availability + price client-side from baked data", () => {
    expect(detailSource).toContain("resolveAvailable");
    expect(detailSource).toContain("resolveFinalPrice");
    expect(detailSource).toContain("recomputeVariants");
  });

  it("no longer fetches /variants at render time (loadVariants/refreshVariants gone)", () => {
    expect(detailSource).not.toContain("function loadVariants");
    expect(detailSource).not.toContain("function refreshVariants");
    expect(detailSource).not.toContain("function buildSelectedParam");
    expect(detailSource).not.toContain("loadVariants(currentProduct.id)");
  });

  it("revalidates live only at purchase intent (validateTupleLive), never while rendering", () => {
    // El bake puede traer stock viejo: al hacer clic en Agregar se revalida
    // la tupla contra /variants una sola vez. El render/precio/display siguen
    // siendo 100% locales (sin fetch).
    const scriptBody = detailSource.slice(detailSource.indexOf("<script>"));
    expect(scriptBody).toContain("validateTupleLive");
    expect(scriptBody).toContain("/api/public/products/");
    const fetches = scriptBody.split("fetch(").length - 1;
    expect(fetches).toBe(1);
  });
});

describe("variant-modal.js — baked variant data (SSG)", () => {
  it("accepts a baked 'variants' attribute", () => {
    expect(modalSource).toContain("'variants'");
    expect(modalSource).toContain("this.getAttribute('variants')");
  });

  it("resolves availability + price client-side", () => {
    // C10: el modal delega en el núcleo de mundo cerrado (que en legacy sigue
    // aplicando el grafo viejo), en vez de llamar resolveAvailable directo.
    expect(modalSource).toContain("resolveQuickAddState");
    expect(modalSource).toContain("resolveFinalPrice");
    expect(modalSource).toContain("_applyAvailability");
  });

  it("fetches at most once, only at purchase intent (revalidation)", () => {
    // Sin fetches de render/refresco: el único fetch permitido es la
    // revalidación de la tupla al confirmar la compra (el bake puede traer
    // stock viejo). Sin red se deja pasar: el carrito revalida igual.
    expect(modalSource).not.toContain("_fetchVariants");
    expect(modalSource).not.toContain("_refreshVariants");
    expect(modalSource).toContain("_validateTupleLive");
    const fetches = modalSource.split("fetch(").length - 1;
    expect(fetches).toBe(1);
  });
});

describe("Bake-failure fallback (SSG) — no cart entry without options", () => {
  const NOTICE = "No se pudieron cargar las variantes. Consultanos por WhatsApp.";

  it("[slug].astro imports and uses resolveVariantUiState", () => {
    expect(detailSource).toContain("resolveVariantUiState");
  });

  it("[slug].astro server-renders the fallback notice when modules are empty", () => {
    expect(detailSource).toContain("variantUi.showFallbackNotice");
    expect(detailSource).toContain(NOTICE);
  });

  it("[slug].astro disables add-to-cart on fallback (server + client)", () => {
    expect(detailSource).toContain("disabled={variantUi.showFallbackNotice}");
    expect(detailSource).toContain("$addCart.disabled = variantUi.showFallbackNotice || !complete");
  });

  it("[slug].astro passes the bakeFailed signal into resolveVariantUiState", () => {
    // Server render: props.bakeFailed; client: currentProduct.bakeFailed
    // (the ProductWithDetails payload carries the resolved flag).
    expect(detailSource).toMatch(/resolveVariantUiState\(\s*product,/);
    expect(detailSource).toMatch(/resolveVariantUiState\(\s*currentProduct,/);
    expect(detailSource).toContain("bakeFailed");
  });

  it("[slug].astro guards the add-to-cart click on fallback", () => {
    expect(detailSource).toContain("variantUi.showFallbackNotice) return");
  });

  it("variant-modal reads the bake-failed signal (not legacy has-variants)", () => {
    expect(modalSource).toContain("'bake-failed'");
    expect(modalSource).toContain("this.getAttribute('bake-failed')");
    expect(modalSource).not.toContain("'has-variants'");
    expect(modalSource).not.toContain("this.getAttribute('has-variants')");
  });

  it("variant-modal renders the fallback notice and disables confirm", () => {
    expect(modalSource).toContain("variant-fallback-notice");
    expect(modalSource).toContain(NOTICE);
    expect(modalSource).toContain("ui.showFallbackNotice ? ' disabled' : ''");
  });

  it("variant-modal guards confirm-to-cart on fallback", () => {
    expect(modalSource).toContain("if (this._currentVariantUi().showFallbackNotice) return;");
  });

  it("product-card forwards bake-failed to the modal (not has-variants)", () => {
    expect(cardSource).toContain("modal.setAttribute('bake-failed'");
    expect(cardSource).not.toContain("has-variants");
  });
});

describe("Add-to-cart D4 price contract", () => {
  it("variant-modal imports getTierForQuantity", () => {
    expect(modalSource).toContain("getTierForQuantity");
  });

  it("variant-modal _handleConfirm stores the pure base price", () => {
    expect(modalSource).toContain("price: this._basePrice");
  });

  it("variant-modal _handleConfirm stores selected_tier_id/price/min_qty", () => {
    expect(modalSource).toContain("selected_tier_id: tier?.id");
    expect(modalSource).toContain("selected_tier_price: tier?.price");
    expect(modalSource).toContain("selected_tier_min_qty: tier?.min_quantity");
  });

  it("variant-modal _recalculatePrice passes base price as getTierPrice fallback", () => {
    expect(modalSource).toContain(
      "getTierPrice(this._priceTiers, this._quantity, this._basePrice)"
    );
  });

  it("[slug].astro add handler stores the pure base price", () => {
    expect(detailSource).toContain("price: currentProduct.base_price");
  });

  it("[slug].astro add handler stores the pure tier price", () => {
    expect(detailSource).toContain("selected_tier_price: selectedTier?.price");
  });

  it("cart-utils recomputes the applicable tier from the sanitized quantity", () => {
    expect(cartUtilsSource).toContain(
      "getTierForQuantity(item.price_tiers, sanitizeQuantity(item.quantity))"
    );
  });
});
