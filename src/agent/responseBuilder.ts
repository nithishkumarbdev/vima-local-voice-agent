import type { MenuItem } from "../domain/menu.js";
import { formatPrice } from "../domain/menu.js";
import type { OrderLine } from "../domain/order.js";
import { lineTotal } from "../domain/order.js";
import type { PendingClarification } from "../domain/conversation.js";

/** Builds restaurant replies only from validated menu and order data. */

export function browseMenuText(items: readonly MenuItem[]): string {
  if (items.length === 0) return "The menu is empty right now.";
  const categories: readonly MenuItem["category"][] = ["starter", "main", "drink", "dessert"];
  const sections = categories
    .map((category) => {
      const categoryItems = items.filter((item) => item.category === category);
      if (categoryItems.length === 0) return "";
      const heading = category === "main" ? "Mains" : `${capitalize(category)}s`;
      const lines = categoryItems.map((item) =>
        `- ${item.name} — ${formatPrice(item.priceInPaise)}. ${item.description}${menuDetailSuffix(item)}${availabilitySuffix(item)}`
      );
      return `${heading}:\n${lines.join("\n")}`;
    })
    .filter(Boolean);
  return `Absolutely—here's the full menu, with a little detail to help you choose:\n\n${sections.join("\n\n")}`;
}

export function recommendationText(items: readonly MenuItem[], dietaryRequirement: string | null): string {
  if (items.length === 0) {
    return dietaryRequirement
      ? `Sorry, I don't have any ${dietaryRequirement.replace("_", "-")} items available right now.`
      : "I don't have any recommendations right now.";
  }
  const suggestions = items.slice(0, 3).map((item) =>
    `${item.name} (${formatPrice(item.priceInPaise)}) — ${item.description}${menuDetailSuffix(item)}`
  );
  const prefix = dietaryRequirement
    ? `For ${dietaryRequirement.replace("_", "-")} options, these would be lovely choices:`
    : "A few good choices, depending on what you're in the mood for:";
  return `${prefix}\n- ${suggestions.join("\n- ")}`;
}

export function menuQuestionAnswerText(answer: string): string {
  return `Of course—${lowercaseFirst(answer)}`;
}

export function itemAddedText(item: MenuItem, quantityAdded: number, newLineQuantity: number): string {
  const qtyPhrase = quantityAdded > 1 ? `${quantityAdded} ${item.name}` : item.name;
  const totalPhrase = newLineQuantity > quantityAdded ? ` (${newLineQuantity} total)` : "";
  return `Absolutely—I've added ${qtyPhrase}${totalPhrase}. It's ${formatPrice(item.priceInPaise)} each, and your order is updated.`;
}

export function itemRemovedText(item: MenuItem): string {
  return `Of course—I've removed ${item.name} from your order. Everything else stays just as it was.`;
}

export function quantityChangedText(item: MenuItem, newQuantity: number): string {
  return `Done—I've updated ${item.name} to ${newQuantity}.`;
}

export function itemReplacedText(fromItem: MenuItem, toItem: MenuItem): string {
  return `Done—I've swapped ${fromItem.name} for ${toItem.name}. Your order now reflects the change.`;
}

export function unavailableItemText(item: MenuItem, alternatives: readonly MenuItem[]): string {
  const reason = item.availability === "unavailable" ? "unavailable" : "out of enough stock right now";
  if (alternatives.length === 0) {
    return `Sorry, ${item.name} is ${reason}, and I don't have a close alternative to suggest right now.`;
  }
  const altNames = joinNaturally(alternatives.slice(0, 3).map((a) => a.name));
  return `Sorry, ${item.name} is ${reason}. Would you like ${altNames} instead?`;
}

export function unknownItemText(rawText: string): string {
  return `I couldn't find "${rawText}" on the menu. Want me to read out what we have?`;
}

export function itemNotInOrderText(rawText: string): string {
  return `${rawText} isn't currently in your order.`;
}

export function orderSummaryText(lines: readonly OrderLine[], totalInPaise: number): string {
  if (lines.length === 0) return "Your order is empty right now.";
  const rows = lines.map((line) => `- ${line.quantity} x ${line.itemName} = ${formatPrice(lineTotal(line))}`);
  return `Certainly—here's everything in your order right now:\n${rows.join("\n")}\nYour total comes to ${formatPrice(totalInPaise)}.`;
}

export function confirmOrderText(lines: readonly OrderLine[], totalInPaise: number): string {
  if (lines.length === 0) return "Your order is empty - add something before confirming.";
  return `Great, confirming your order.\n${orderSummaryText(lines, totalInPaise)}`;
}

export function clarificationText(clarification: PendingClarification, candidateNames: readonly string[]): string {
  switch (clarification.kind) {
    case "ambiguous_quantity_target":
      return candidateNames.length > 0
        ? `Which item did you mean - ${joinNaturally(candidateNames)}?`
        : "Which item would you like to update the quantity for?";
    case "ambiguous_removal_target":
      return candidateNames.length > 0
        ? `Which item should I remove - ${joinNaturally(candidateNames)}?`
        : "Which item would you like to remove?";
    case "unresolved_item_reference":
      return `Sorry, which item did you mean by "${clarification.rawReference}"?`;
    default:
      return "Could you clarify which item you mean?";
  }
}

export function cancelledActionText(): string {
  return "No problem, I've left your order as it was.";
}

export function unsupportedRequestText(): string {
  return "I didn't catch that as a restaurant request. In this mode I can discuss the menu, make recommendations, answer dish questions, or update your order. You can also switch to General assistant for anything else.";
}

function menuDetailSuffix(item: MenuItem): string {
  const details: string[] = [];
  if (item.spiceLevel !== "none") details.push(`${item.spiceLevel} spice`);
  if (item.dietaryTags.includes("vegan")) details.push("vegan");
  else if (item.dietaryTags.includes("vegetarian")) details.push("vegetarian");
  return details.length > 0 ? ` (${details.join(", ")})` : "";
}

function availabilitySuffix(item: MenuItem): string {
  if (item.availability === "unavailable") return " - unavailable";
  if (item.availability === "limited") return ` - limited stock (${item.stockQuantity ?? 0} left)`;
  return "";
}

function joinNaturally(items: readonly string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0] as string;
  if (items.length === 2) return `${items[0]} or ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, or ${items[items.length - 1]}`;
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function lowercaseFirst(value: string): string {
  return value.length === 0 ? value : value.charAt(0).toLowerCase() + value.slice(1);
}
