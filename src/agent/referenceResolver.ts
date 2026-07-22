import type { MenuRepository } from "../menu/menuRepository.js";
import type { MenuItem } from "../domain/menu.js";
import type { ConversationContext, ItemReference } from "../domain/conversation.js";
import type { OrderState } from "../domain/order.js";
import { findLine } from "../domain/order.js";

export type ReferenceResolution =
  | { readonly status: "resolved"; readonly item: MenuItem }
  | { readonly status: "not_found"; readonly rawText: string }
  | { readonly status: "ambiguous"; readonly candidates: readonly MenuItem[]; readonly rawText: string }
  | { readonly status: "no_context"; readonly rawText: string };

/**
 * The single place that turns "fries", "the paneer tikka", or "it" / "that"
 * into an actual MenuItem (or a reason it couldn't). The intent parser
 * never does this matching itself, so grounding logic stays in one spot.
 */
export function resolveItemReference(
  ref: ItemReference,
  repo: MenuRepository,
  context: ConversationContext,
  order: OrderState
): ReferenceResolution {
  if (ref.kind === "pronoun") {
    return resolvePronoun(ref.rawText, repo, context, order);
  }
  return resolveText(ref.rawText, repo);
}

function resolveText(rawText: string, repo: MenuRepository): ReferenceResolution {
  const matches = repo.findByText(rawText);
  if (matches.length === 0) return { status: "not_found", rawText };
  if (matches.length === 1) return { status: "resolved", item: matches[0] as MenuItem };
  return { status: "ambiguous", candidates: matches, rawText };
}

function resolvePronoun(
  rawText: string,
  repo: MenuRepository,
  context: ConversationContext,
  order: OrderState
): ReferenceResolution {
  // Prefer the explicitly tracked "most recently referenced item" from
  // conversation context (set after every add/remove/question/replace).
  if (context.mostRecentlyReferencedItemId) {
    const item = repo.getById(context.mostRecentlyReferencedItemId);
    if (item) return { status: "resolved", item };
  }

  // Fall back to "the only thing in the order" if context is empty but the
  // order itself is unambiguous (e.g. very first correction in a session).
  if (order.lines.length === 1) {
    const only = order.lines[0];
    const item = only ? repo.getById(only.itemId) : undefined;
    if (item) return { status: "resolved", item };
  }

  if (order.lines.length > 1) {
    const candidates = order.lines
      .map((line) => repo.getById(line.itemId))
      .filter((item): item is MenuItem => item !== undefined);
    return { status: "ambiguous", candidates, rawText };
  }

  return { status: "no_context", rawText };
}

/** Convenience used by the orchestrator to check whether an item currently
 * has a line in the order (for remove / change-quantity validation). */
export function itemHasOrderLine(order: OrderState, itemId: string): boolean {
  return findLine(order, itemId) !== undefined;
}
