import type { MenuRepository } from "../menu/menuRepository.js";
import { isOrderable, type MenuItem } from "../domain/menu.js";
import type { ToolResult } from "../domain/conversation.js";

export interface AvailabilityCheck {
  readonly item: MenuItem;
  readonly requestedQuantity: number;
  readonly available: boolean;
  readonly alternatives: readonly MenuItem[];
}

/** Confirms that an item and requested quantity can be fulfilled. */
export function checkAvailability(
  repo: MenuRepository,
  itemId: string,
  requestedQuantity = 1
): ToolResult<AvailabilityCheck> {
  const item = repo.getById(itemId);
  if (!item) {
    return { ok: false, error: { code: "unknown_item", message: `No menu item with id "${itemId}".` } };
  }
  const available = isOrderable(item, requestedQuantity);
  const alternatives = available ? [] : repo.getAlternatives(item).filter((alt) => isOrderable(alt, requestedQuantity));
  return { ok: true, data: { item, requestedQuantity, available, alternatives } };
}
