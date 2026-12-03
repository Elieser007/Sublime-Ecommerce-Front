import { formatPrice } from "./format";
import type { CartItem } from "./cart-utils";
import {
  getEffectivePrice,
  getItemTotal,
  getApplicableTier,
  getPurchasableItems,
  isPurchasableItem,
} from "./cart-utils";

export function formatGuaranies(amount: number): string {
  return formatPrice(amount);
}

export function buildCartMessage(cart: CartItem[]): string {
  // Mundo cerrado (F1 C8, S1): nunca se ofrece una tupla no declarada (o sin
  // stock). Los items marcados no comprables quedan fuera del mensaje y del
  // total; el carrito la muestra marcada para que el cliente lo resuelva.
  const purchasable = getPurchasableItems(cart);

  if (purchasable.length === 0) {
    return "🛒 Pedido Sublime E-commerce\n\nCarrito vacío";
  }

  const lines: string[] = ["🛒 *Pedido Sublime E-commerce*", ""];

  let total = 0;

  purchasable.forEach((item) => {
    const unitPrice = getEffectivePrice(item);
    const subtotal = getItemTotal(item);
    total += subtotal;

    lines.push(`• ${item.name}`);

    // Combinación declarada: una línea legible con las etiquetas canónicas.
    // El item guarda la identidad de la tupla; los items viejos siguen cayendo
    // en el detalle por atributo (comportamiento anterior intacto).
    const declaredLabels = Array.isArray(item.configuration_labels)
      ? item.configuration_labels.filter((label) => typeof label === "string" && label.length > 0)
      : [];

    if (declaredLabels.length > 0) {
      lines.push(`  🏷️ Combinación: ${declaredLabels.join(" / ")}`);
      lines.push(`  🔢 Cantidad: ${item.quantity} u.`);
      if (typeof item.stock === "number" && Number.isFinite(item.stock)) {
        lines.push(`  📦 Stock disponible: ${item.stock} u.`);
      }
    } else if (item.selected_attributes) {
      const attrEntries = Object.values(item.selected_attributes);
      for (const attr of attrEntries) {
        const typeName = attr.type_name || '';
        lines.push(`  ${typeName ? `${typeName}: ` : ''}${attr.label}`);
      }
    }

    lines.push(
      `  ${item.quantity}x${formatGuaranies(unitPrice)}Gs. = *${formatGuaranies(subtotal)}Gs.*`
    );

    const applicableTier = getApplicableTier(item);
    if (applicableTier) {
      lines.push(
        `  📦 Precio por volumen (${applicableTier.min_quantity}+ unds): ${formatGuaranies(applicableTier.price)}Gs./u`
      );

      if (item.quantity < applicableTier.min_quantity) {
        lines.push(
          `  ⚠️ *Nota: Precio válido para ${applicableTier.min_quantity}+ unidades. Cantidad actual: ${item.quantity}.*`
        );
      }
    } else if (!item.price_tiers || item.price_tiers.length === 0) {
      if (item.selected_tier_id && item.selected_tier_min_qty) {
        const tierMinQty = item.selected_tier_min_qty;
        const tierPrice = getEffectivePrice(item);

        lines.push(
          `  📦 Precio por volumen (${tierMinQty}+ unds): ${formatGuaranies(tierPrice)}Gs./u`
        );

        if (item.quantity < tierMinQty) {
          lines.push(
            `  ⚠️ *Nota: Precio válido para ${tierMinQty}+ unidades. Cantidad actual: ${item.quantity}.*`
          );
        }
      }
    }

    // Blank line closes the product block so each product reads as a separate unit.
    lines.push("");
  });

  const formattedTotal = formatGuaranies(total);

  lines.push(`💰 *Total: ${formattedTotal}Gs.*`);
  lines.push("");
  lines.push("📝 Confirmo mi pedido. ¡Gracias!");

  return lines.join("\n");
}

export function generateWhatsAppUrl(
  cart: CartItem[],
  phone: string
): string {
  // Sin items comprables no hay pedido: nunca se arma un link con tuplas no
  // declaradas ni con items bloqueados por stock.
  if (getPurchasableItems(cart).length === 0) {
    return "#";
  }

  const message = buildCartMessage(cart);
  const encoded = encodeURIComponent(message);

  return `https://wa.me/${phone}?text=${encoded}`;
}

export function calculateCartTotals(cart: CartItem[]): {
  subtotal: number;
  itemCount: number;
} {
  let subtotal = 0;
  let itemCount = 0;

  cart.forEach((item) => {
    // Los items no comprables no suman al total (ni al conteo del pedido).
    if (!isPurchasableItem(item)) return;
    subtotal += getItemTotal(item);
    itemCount += item.quantity;
  });

  return { subtotal, itemCount };
}
