import type { MenuRepository } from "../menu/menuRepository.js";
import type { MenuItem, MenuCategory } from "../domain/menu.js";
import type { QuestionType, ToolResult } from "../domain/conversation.js";

/** searchMenu(query) - optional tool. Free-text search over the dataset. */
export function searchMenu(repo: MenuRepository, query: string): MenuItem[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) return [...repo.getAll()];
  return repo.findByText(trimmed);
}

/** getMenuItem(reference) - optional tool. Resolves free text to exactly
 * one menu item, or reports why it couldn't. */
export function getMenuItem(repo: MenuRepository, reference: string): ToolResult<MenuItem> {
  const matches = repo.findByText(reference);
  if (matches.length === 0) {
    return { ok: false, error: { code: "unknown_item", message: `"${reference}" isn't on the menu.` } };
  }
  if (matches.length > 1) {
    return { ok: false, error: { code: "ambiguous_reference", message: `"${reference}" matches multiple items.` } };
  }
  return { ok: true, data: matches[0] as MenuItem };
}

/** recommendAlternative(item) - optional tool. Only ever returns items
 * that exist in the dataset (never invented). */
export function recommendAlternative(repo: MenuRepository, item: MenuItem): MenuItem[] {
  const named = repo.getAlternatives(item);
  if (named.length > 0) return named;
  // Fall back to other available items in the same category.
  return repo
    .getByCategory(item.category)
    .filter((candidate) => candidate.id !== item.id && candidate.availability !== "unavailable");
}

/** request_recommendation support - filters by an optional dietary need. */
export function recommend(repo: MenuRepository, dietaryRequirement: string | null): MenuItem[] {
  const available = repo.getAll().filter((item) => item.availability !== "unavailable");
  if (!dietaryRequirement) return available;
  return available.filter((item) => item.dietaryTags.includes(dietaryRequirement as MenuItem["dietaryTags"][number]));
}

export function menuByCategory(repo: MenuRepository, category?: MenuCategory): MenuItem[] {
  return category ? repo.getByCategory(category) : [...repo.getAll()];
}

/** answerMenuQuestion(query) - optional tool. Answers are built entirely
 * from MenuItem fields; nothing here is free-form generation. */
export function answerMenuQuestion(item: MenuItem, questionType: QuestionType): string {
  switch (questionType) {
    case "is_spicy":
      return item.spiceLevel === "none"
        ? `${item.name} isn't spicy.`
        : `${item.name} has a ${item.spiceLevel} spice level.`;
    case "is_vegan":
      return item.dietaryTags.includes("vegan")
        ? `Yes, ${item.name} is vegan.`
        : `No, ${item.name} isn't vegan.`;
    case "is_vegetarian":
      return item.dietaryTags.includes("vegetarian")
        ? `Yes, ${item.name} is vegetarian.`
        : `No, ${item.name} isn't vegetarian.`;
    case "is_available":
      return item.availability === "available"
        ? `${item.name} is available.`
        : item.availability === "limited"
          ? `${item.name} is available in limited quantity (${item.stockQuantity ?? 0} left).`
          : `${item.name} is currently unavailable.`;
    case "price":
      return `${item.name} is priced per the menu.`;
    case "description":
      return item.description;
    case "general":
    default:
      return item.description;
  }
}
