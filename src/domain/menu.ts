/**
 * Domain types for the menu. These describe the shape of data loaded from
 * data/menu.json. The menu file is the single source of truth: nothing in
 * the agent is allowed to assert a menu fact that isn't represented here.
 */

export type MenuCategory = "starter" | "main" | "drink" | "dessert";

export type AvailabilityStatus = "available" | "limited" | "unavailable";

export type SpiceLevel = "none" | "mild" | "medium" | "hot";

export type DietaryTag =
  | "vegan"
  | "vegetarian"
  | "non_vegetarian"
  | "gluten_free"
  | "contains_nuts"
  | "contains_dairy";

export interface MenuItem {
  readonly id: string;
  readonly name: string;
  readonly category: MenuCategory;
  readonly description: string;
  /** Integer price in paise (1 INR = 100 paise) to avoid floating point drift. */
  readonly priceInPaise: number;
  readonly availability: AvailabilityStatus;
  /** null means effectively unlimited stock (not stock-constrained). */
  readonly stockQuantity: number | null;
  readonly dietaryTags: readonly DietaryTag[];
  readonly spiceLevel: SpiceLevel;
  /** Item IDs suggested when this item is unavailable or out of stock. */
  readonly alternativeItemIds: readonly string[];
}

export function isOrderable(item: MenuItem, requestedQuantity: number): boolean {
  if (item.availability === "unavailable") return false;
  if (item.stockQuantity === null) return true;
  return requestedQuantity <= item.stockQuantity;
}

export function formatPrice(priceInPaise: number): string {
  const rupees = priceInPaise / 100;
  return `\u20b9${rupees.toFixed(2).replace(/\.00$/, "")}`;
}
