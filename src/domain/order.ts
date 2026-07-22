import type { MenuItem } from "./menu.js";

/** One line in the customer's order. Unit price is captured at add-time so
 * historical totals stay correct even if the menu data changes later. */
export interface OrderLine {
  readonly itemId: string;
  readonly itemName: string;
  readonly quantity: number;
  readonly unitPriceInPaise: number;
}

export interface OrderState {
  readonly sessionId: string;
  readonly lines: readonly OrderLine[];
}

export function createEmptyOrder(sessionId: string): OrderState {
  return { sessionId, lines: [] };
}

/** Totals are always recalculated from order lines rather than cached, so
 * they can never drift out of sync with the underlying data. */
export function lineTotal(line: OrderLine): number {
  return line.quantity * line.unitPriceInPaise;
}

export function orderTotal(order: OrderState): number {
  return order.lines.reduce((sum, line) => sum + lineTotal(line), 0);
}

export function findLine(order: OrderState, itemId: string): OrderLine | undefined {
  return order.lines.find((line) => line.itemId === itemId);
}

/** Adds `quantity` of `item` to the order. If the item already has a line,
 * the existing line's quantity is increased (no duplicate lines for the
 * same item are ever created). Returns a new OrderState (immutable update). */
export function addLine(order: OrderState, item: MenuItem, quantity: number): OrderState {
  const existing = findLine(order, item.id);
  if (existing) {
    const updated: OrderLine = { ...existing, quantity: existing.quantity + quantity };
    return { ...order, lines: order.lines.map((l) => (l.itemId === item.id ? updated : l)) };
  }
  const newLine: OrderLine = {
    itemId: item.id,
    itemName: item.name,
    quantity,
    unitPriceInPaise: item.priceInPaise,
  };
  return { ...order, lines: [...order.lines, newLine] };
}

/** Sets a line's quantity directly. A quantity of 0 removes the line
 * entirely (rather than leaving a zero-quantity line in the order). */
export function setLineQuantity(order: OrderState, itemId: string, quantity: number): OrderState {
  if (quantity <= 0) {
    return removeLine(order, itemId);
  }
  return {
    ...order,
    lines: order.lines.map((l) => (l.itemId === itemId ? { ...l, quantity } : l)),
  };
}

export function removeLine(order: OrderState, itemId: string): OrderState {
  return { ...order, lines: order.lines.filter((l) => l.itemId !== itemId) };
}
