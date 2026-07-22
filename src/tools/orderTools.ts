import type { MenuRepository } from "../menu/menuRepository.js";
import { isOrderable } from "../domain/menu.js";
import {
  addLine,
  findLine,
  orderTotal,
  removeLine,
  setLineQuantity,
  type OrderLine,
  type OrderState,
} from "../domain/order.js";
import type { ToolResult } from "../domain/conversation.js";
import { checkAvailability } from "./availabilityTool.js";

export type OrderChange =
  | { readonly type: "remove" }
  | { readonly type: "set_quantity"; readonly quantity: number };

export interface OrderSummary {
  readonly lines: readonly OrderLine[];
  readonly totalInPaise: number;
}

/**
 * addToOrder(item, quantity) - required tool.
 * Refuses unknown items, unavailable items, invalid quantities, and
 * quantities beyond remaining stock. On success, an existing line for the
 * same item is incremented rather than duplicated.
 */
export function addToOrder(
  repo: MenuRepository,
  order: OrderState,
  itemId: string,
  quantity: number
): ToolResult<OrderState> {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return { ok: false, error: { code: "invalid_quantity", message: `Quantity must be a positive whole number, got ${quantity}.` } };
  }

  const availability = checkAvailability(repo, itemId, quantity);
  if (!availability.ok) return availability;

  const { item, available } = availability.data;
  if (!available) {
    const code = item.availability === "unavailable" ? "unavailable_item" : "insufficient_stock";
    const message =
      item.availability === "unavailable"
        ? `${item.name} is currently unavailable.`
        : `Only ${item.stockQuantity ?? 0} of ${item.name} left in stock.`;
    return { ok: false, error: { code, message } };
  }

  // If the item already has a line, make sure the COMBINED quantity still
  // respects stock, not just the newly requested amount.
  const existing = findLine(order, itemId);
  if (existing && item.stockQuantity !== null) {
    const combined = existing.quantity + quantity;
    if (combined > item.stockQuantity) {
      return {
        ok: false,
        error: {
          code: "insufficient_stock",
          message: `Only ${item.stockQuantity} of ${item.name} available in total (already have ${existing.quantity} in the order).`,
        },
      };
    }
  }

  return { ok: true, data: addLine(order, item, quantity) };
}

/**
 * modifyOrder(item, change) - required tool.
 * Handles both removal and quantity changes for an item already reasoned
 * about by the orchestrator. Setting quantity to 0 removes the line.
 */
export function modifyOrder(
  repo: MenuRepository,
  order: OrderState,
  itemId: string,
  change: OrderChange
): ToolResult<OrderState> {
  const existing = findLine(order, itemId);
  if (!existing) {
    const item = repo.getById(itemId);
    const name = item?.name ?? itemId;
    return { ok: false, error: { code: "item_not_in_order", message: `${name} is not currently in the order.` } };
  }

  if (change.type === "remove") {
    return { ok: true, data: removeLine(order, itemId) };
  }

  // set_quantity
  if (!Number.isInteger(change.quantity) || change.quantity < 0) {
    return { ok: false, error: { code: "invalid_quantity", message: `Quantity must be zero or a positive whole number, got ${change.quantity}.` } };
  }

  if (change.quantity > 0) {
    const item = repo.getById(itemId);
    if (item && item.stockQuantity !== null && change.quantity > item.stockQuantity) {
      return {
        ok: false,
        error: {
          code: "insufficient_stock",
          message: `Only ${item.stockQuantity} of ${item.name} available - can't set quantity to ${change.quantity}.`,
        },
      };
    }
  }

  return { ok: true, data: setLineQuantity(order, itemId, change.quantity) };
}

/**
 * getOrderSummary() - required tool.
 * Total is recalculated from current lines every time it's requested, so
 * it can never go stale relative to the order lines.
 */
export function getOrderSummary(order: OrderState): ToolResult<OrderSummary> {
  return { ok: true, data: { lines: order.lines, totalInPaise: orderTotal(order) } };
}

export function isItemOrderable(repo: MenuRepository, itemId: string, quantity: number): boolean {
  const item = repo.getById(itemId);
  return item !== undefined && isOrderable(item, quantity);
}
