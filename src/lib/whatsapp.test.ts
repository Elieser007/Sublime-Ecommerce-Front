/**
 * WhatsApp Checkout Tests — Tarea 4
 * 
 * Tests for generating wa.me links from cart data:
 * - Reads cart array
 * - Calculates subtotals and total in Gs.
 * - Generates valid wa.me URL
 * - Message is structured and readable
 * - encodeURIComponent used for message
 */

import { describe, it, expect } from "vitest";
import { generateWhatsAppUrl, formatGuaranies, buildCartMessage, calculateCartTotals } from "./whatsapp";

// Mock cart data
const mockCart = [
  { id: "1", name: "Camiseta Basica", price: 120000, quantity: 2, image: "" },
  { id: "2", name: "Tote Bag", price: 85000, quantity: 1, image: "" },
];

describe("formatGuaranies", () => {
  it("formats number as Guaranies without decimals", () => {
    expect(formatGuaranies(120000)).toBe("120.000");
  });

  it("handles zero", () => {
    expect(formatGuaranies(0)).toBe("0");
  });

  it("handles small numbers", () => {
    expect(formatGuaranies(1500)).toBe("1.500");
  });

  it("handles large numbers", () => {
    expect(formatGuaranies(1250000)).toBe("1.250.000");
  });
});

describe("buildCartMessage", () => {
  it("builds readable message with products", () => {
    const message = buildCartMessage(mockCart);

    expect(message).toContain("Camiseta Basica");
    expect(message).toContain("Tote Bag");
  });

  it("includes quantities", () => {
    const message = buildCartMessage(mockCart);

    expect(message).toContain("2x");
    expect(message).toContain("1x");
  });

  it("places the currency symbol right after each amount in the product line", () => {
    const message = buildCartMessage(mockCart);

    // quantity x unit price = subtotal, with "Gs." on the right of each number
    expect(message).toContain("2x120.000Gs. = *240.000Gs.*");
    expect(message).toContain("1x85.000Gs. = *85.000Gs.*");
  });

  it("separates every product with a blank line so each one is visually distinct", () => {
    const lines = buildCartMessage(mockCart).split("\n");
    const secondProductIndex = lines.findIndex((line) => line.includes("Tote Bag"));

    expect(secondProductIndex).toBeGreaterThan(0);
    expect(lines[secondProductIndex - 1]).toBe("");
  });

  it("leaves one blank line between the last product and the total", () => {
    const lines = buildCartMessage(mockCart).split("\n");
    const totalIndex = lines.findIndex((line) => line.includes("Total:"));

    expect(totalIndex).toBeGreaterThan(0);
    expect(lines[totalIndex - 1]).toBe("");
    expect(lines[totalIndex - 2]).not.toBe("");
  });

  it("keeps the currency symbol on the right of the total too", () => {
    // Total: (120000 * 2) + (85000 * 1) = 325000
    expect(buildCartMessage(mockCart)).toContain("*Total: 325.000Gs.*");
  });

  it("includes prices in Gs.", () => {
    const message = buildCartMessage(mockCart);

    expect(message).toContain("120.000");
    expect(message).toContain("85.000");
  });

  it("includes total", () => {
    const message = buildCartMessage(mockCart);

    // Total: (120000 * 2) + (85000 * 1) = 325000
    expect(message).toContain("325.000");
  });

  it("has order confirmation line", () => {
    const message = buildCartMessage(mockCart);

    expect(message).toContain("Confirmo mi pedido");
  });

  it("handles empty cart", () => {
    const message = buildCartMessage([]);

    expect(message).toContain("Pedido");
  });

  it("uses tier price and shows tier info when selected_tier_price is set", () => {
    const cartWithTier = [
      { id: "1", name: "Producto Volumen", price: 100000, quantity: 10, selected_tier_id: "tier-10", selected_tier_price: 90000, selected_tier_min_qty: 10 },
    ];
    const message = buildCartMessage(cartWithTier);
    expect(message).toContain("90.000"); // tier price
    expect(message).toContain("Precio por volumen");
    expect(message).toContain("10+ unds");
  });

  it("shows warning when qty < tier min_qty", () => {
    const cartWithTier = [
      { id: "1", name: "Producto Volumen", price: 100000, quantity: 5, selected_tier_id: "tier-10", selected_tier_price: 90000, selected_tier_min_qty: 10 },
    ];
    const message = buildCartMessage(cartWithTier);
    expect(message).toContain("\u26A0\uFE0F");
    expect(message).toContain("Precio v\u00E1lido para 10+ unidades");
    expect(message).toContain("Cantidad actual: 5");
  });

  it("does not show warning when qty >= tier min_qty", () => {
    const cartWithTier = [
      { id: "1", name: "Producto Volumen", price: 100000, quantity: 10, selected_tier_id: "tier-10", selected_tier_price: 90000, selected_tier_min_qty: 10 },
    ];
    const message = buildCartMessage(cartWithTier);
    expect(message).not.toContain("\u26A0\uFE0F");
    expect(message).not.toContain("Precio v\u00E1lido");
  });

  it("works with legacy items without tier fields (backward compat)", () => {
    const legacyCart = [{ id: "1", name: "Legado", price: 50000, quantity: 3 }];
    const message = buildCartMessage(legacyCart);
    expect(message).toContain("50.000");
    expect(message).toContain("150.000"); // 3 * 50000
    expect(message).not.toContain("Precio por volumen");
  });

  it("includes selected attributes in message", () => {
    const cartWithAttributes = [
      {
        id: "1",
        name: "Remera Basica",
        price: 15500,
        quantity: 1,
        selected_attributes: {
          "mod-color": { value_id: "val-rojo", label: "Rojo", raw_value: "#FF0000" },
          "mod-size": { value_id: "val-xl", label: "XL", raw_value: "XL" },
        },
      },
    ];
    const message = buildCartMessage(cartWithAttributes);
    expect(message).toContain("Rojo");
    expect(message).toContain("XL");
    expect(message).toContain("Remera Basica");
  });

  it("works with items without selected_attributes (backward compat)", () => {
    const cartWithoutAttributes = [
      { id: "1", name: "Sin Atributos", price: 10000, quantity: 1 },
    ];
    const message = buildCartMessage(cartWithoutAttributes);
    expect(message).toContain("Sin Atributos");
    expect(message).toContain("10.000");
  });

  it("shows the tier line for a modal-added item without any quantity change (D4)", () => {
    const tiers = [
      { id: "t1", branch_id: "b1", branch_name: "B", min_quantity: 1, price: 20000 },
      { id: "t2", branch_id: "b1", branch_name: "B", min_quantity: 24, price: 17000 },
    ];
    const cart = [
      {
        id: "1", name: "Producto Modal", price: 20000, image: "", quantity: 24,
        price_tiers: tiers, selected_tier_id: "t2", selected_tier_price: 17000, selected_tier_min_qty: 24,
      },
    ];
    const message = buildCartMessage(cart);
    expect(message).toContain("Precio por volumen");
    expect(message).toContain("24+ unds");
    expect(message).not.toContain("\u26A0\uFE0F");
  });

  it("totals qty x per-unit tier price plus surcharges without double-counting (D4)", () => {
    const tiers = [
      { id: "t1", branch_id: "b1", branch_name: "B", min_quantity: 1, price: 20000 },
      { id: "t2", branch_id: "b1", branch_name: "B", min_quantity: 24, price: 17000 },
    ];
    const cart = [
      {
        id: "1", name: "Producto Modal", price: 20000, image: "", quantity: 24,
        price_tiers: tiers, selected_tier_id: "t2", selected_tier_price: 17000, selected_tier_min_qty: 24,
        selected_attributes: { "mod-size": { value_id: "v-s", label: "S", raw_value: "S", price_modifier: 1000 } },
      },
    ];
    const message = buildCartMessage(cart);
    // unit = 17000 + 1000 = 18000; subtotal = 24 x 18000 = 432.000
    expect(message).toContain("24x18.000Gs. = *432.000Gs.*");
    expect(message).toContain("*Total: 432.000Gs.*");
  });

  it("shows the PURE applicable tier price in the volume line, ignoring modifiers (recompute-first)", () => {
    const tiers = [
      { id: "t1", branch_id: "b1", branch_name: "B", min_quantity: 1, price: 20000 },
      { id: "t2", branch_id: "b1", branch_name: "B", min_quantity: 24, price: 17000 },
    ];
    const cart = [
      {
        id: "1", name: "Producto Volumen", price: 20000, image: "", quantity: 24,
        price_tiers: tiers, selected_tier_id: "t2", selected_tier_price: 17000, selected_tier_min_qty: 24,
        selected_attributes: { "mod-size": { value_id: "v-s", label: "S", raw_value: "S", price_modifier: 1000 } },
      },
    ];
    const message = buildCartMessage(cart);
    // 📦 shows tier price 17.000, never the modifier-inclusive 18.000
    expect(message).toContain("24+ unds): 17.000Gs./u");
    expect(message).not.toContain("24+ unds): 18.000Gs.");
    // Unit line and totals keep the modifier-inclusive effective price
    expect(message).toContain("24x18.000Gs. = *432.000Gs.*");
    expect(message).toContain("*Total: 432.000Gs.*");
  });

  it("does not show a volume line or legacy warning when tiers exist but none applies", () => {
    const tiers = [
      { id: "t1", branch_id: "b1", branch_name: "B", min_quantity: 10, price: 18000 },
    ];
    const cart = [
      {
        id: "1", name: "Producto Volumen", price: 20000, image: "", quantity: 2,
        price_tiers: tiers, selected_tier_id: "t1", selected_tier_price: 18000, selected_tier_min_qty: 10,
      },
    ];
    const message = buildCartMessage(cart);
    expect(message).not.toContain("Precio por volumen");
    expect(message).not.toContain("\u26A0\uFE0F");
  });
});

describe("generateWhatsAppUrl", () => {
  it("generates valid wa.me URL", () => {
    const url = generateWhatsAppUrl(mockCart, "595991969608");

    expect(url).toMatch(/^https:\/\/wa\.me\/595991969608\?text=/);
  });

  it("encodes message in URL", () => {
    const url = generateWhatsAppUrl(mockCart, "595991969608");

    // URL should contain encoded text parameter
    expect(url).toContain("text=");
    expect(url).not.toContain(" ");
  });

  it("returns hash for empty cart", () => {
    const url = generateWhatsAppUrl([], "595991969608");

    expect(url).toBe("#");
  });

  it("includes product names in encoded text", () => {
    const url = generateWhatsAppUrl(mockCart, "595991969608");
    const textParam = decodeURIComponent(url.split("text=")[1]);

    expect(textParam).toContain("Camiseta Basica");
    expect(textParam).toContain("Tote Bag");
  });
});

describe("calculateCartTotals", () => {
  it("returns 0 subtotal and 0 item count for an empty cart (no NaN, no error)", () => {
    const totals = calculateCartTotals([]);

    expect(totals.subtotal).toBe(0);
    expect(totals.itemCount).toBe(0);
    expect(Number.isNaN(totals.subtotal)).toBe(false);
  });

  it("sums per-item totals and quantities for a non-empty cart", () => {
    const totals = calculateCartTotals(mockCart);

    // (120000 * 2) + (85000 * 1) = 325000
    expect(totals.subtotal).toBe(325000);
    expect(totals.itemCount).toBe(3);
  });
});

describe("calculateCartTotals (matriz variedad × volumen)", () => {
  const tiers = [
    { id: "t1", branch_id: "b1", branch_name: "B", min_quantity: 1, price: 20000 },
    { id: "t2", branch_id: "b1", branch_name: "B", min_quantity: 12, price: 18000 },
  ];
  const overrides = [
    { value_id: "v-frutal", min_quantity: 1, price_modifier: 5000 },
    { value_id: "v-frutal", min_quantity: 12, price_modifier: 1000 },
  ];

  it("recalcula con el override del volumen aplicable, no con el precio congelado", () => {
    const item = {
      id: "1", name: "Relleno", price: 20000, image: "", quantity: 12, price_tiers: tiers,
      selected_tier_price: 18000, selected_tier_min_qty: 1,
      selected_attributes: {
        "mod-fill": { value_id: "v-frutal", label: "Frutal", raw_value: "frutal", price_modifier: 5000, volume_modifiers: overrides },
      },
    } as any;
    expect(calculateCartTotals([item]).subtotal).toBe(19000 * 12);
  });

  it("el mensaje de WhatsApp muestra el unitario matrix-aware", () => {
    const item = {
      id: "1", name: "Relleno", price: 20000, image: "", quantity: 12, price_tiers: tiers,
      selected_attributes: {
        "mod-fill": { value_id: "v-frutal", label: "Frutal", raw_value: "frutal", price_modifier: 5000, volume_modifiers: overrides },
      },
    } as any;
    const message = buildCartMessage([item]);
    expect(message).toContain("19.000");
    expect(message).toContain("228.000");
  });
});
// ════════════════════════════════════════════════════════════════════
//  MUNDO CERRADO (F1 C8, S1): solo lo declarado viaja al WhatsApp
// ════════════════════════════════════════════════════════════════════
describe("buildCartMessage — mundo cerrado", () => {
  const declaredItem = (overrides: Record<string, unknown> = {}) => ({
    id: "prod-1",
    name: "Camiseta Combo",
    price: 100000,
    image: "",
    quantity: 2,
    configuration_id: "cfg-negro-s",
    configuration_value_ids: ["val-negro", "val-s"],
    configuration_labels: ["Negro", "S"],
    stock: 5,
    purchasable: true,
    ...overrides,
  });

  it("prints the declared combination labels and the quantity", () => {
    const message = buildCartMessage([declaredItem() as any]);
    expect(message).toContain("Combinación: Negro / S");
    expect(message).toContain("Cantidad: 2");
  });

  it("declares the controlled stock", () => {
    expect(buildCartMessage([declaredItem() as any])).toContain("Stock disponible: 5");
  });

  it("does not claim stock when it is uncontrolled (null)", () => {
    const message = buildCartMessage([declaredItem({ stock: null }) as any]);
    expect(message).not.toContain("Stock disponible");
  });

  it("excludes a non-purchasable item from the message and the total", () => {
    const cart = [declaredItem() as any, declaredItem({ id: "prod-2", name: "No declarado", purchasable: false })];
    const message = buildCartMessage(cart);
    expect(message).not.toContain("No declarado");
    expect(message).toContain("*Total: 200.000Gs.*");
  });

  it("never sends an order without purchasable items", () => {
    const cart = [declaredItem({ purchasable: false }) as any];
    expect(generateWhatsAppUrl(cart, "595991969608")).toBe("#");
  });

  it("counts only purchasable items in the totals", () => {
    const cart = [declaredItem() as any, declaredItem({ purchasable: false })];
    expect(calculateCartTotals(cart).itemCount).toBe(2);
    expect(calculateCartTotals(cart).subtotal).toBe(200000);
  });
});
