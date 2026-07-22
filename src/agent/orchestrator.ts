import type { MenuRepository } from "../menu/menuRepository.js";
import type { MenuItem } from "../domain/menu.js";
import type { ConversationContext, ConversationTurn, LastAction, ParsedIntent } from "../domain/conversation.js";
import type { OrderState } from "../domain/order.js";
import { findLine } from "../domain/order.js";
import { parseIntents, parseClarificationReply } from "./intentParser.js";
import { resolveItemReference, type ReferenceResolution } from "./referenceResolver.js";
import { addToOrder, modifyOrder, getOrderSummary } from "../tools/orderTools.js";
import { checkAvailability } from "../tools/availabilityTool.js";
import { recommend, answerMenuQuestion } from "../tools/menuTools.js";
import * as rb from "./responseBuilder.js";

export interface TurnResult {
  readonly text: string;
  readonly order: OrderState;
  readonly context: ConversationContext;
}

/**
 * The orchestration layer: parse -> resolve references -> validate against
 * the menu -> call a typed tool -> build a grounded response -> update
 * context. This is the single entry point the CLI (and tests) call.
 */
export function processTurn(
  repo: MenuRepository,
  order: OrderState,
  context: ConversationContext,
  rawInput: string
): TurnResult {
  const outcome = context.pendingClarification
    ? handleClarificationReply(repo, order, context, rawInput)
    : handleFreshInput(repo, order, context, rawInput);

  const historyContext = appendHistory(outcome.context, rawInput, outcome.text);
  return { text: outcome.text, order: outcome.order, context: historyContext };
}

/* ------------------------------------------------------------------ */
/* Fresh (non-clarification) turns                                     */
/* ------------------------------------------------------------------ */

function handleFreshInput(
  repo: MenuRepository,
  order: OrderState,
  context: ConversationContext,
  rawInput: string
): { text: string; order: OrderState; context: ConversationContext } {
  const intents = parseIntents(rawInput);
  let workingOrder = order;
  let workingContext = context;
  const texts: string[] = [];

  for (const intent of intents) {
    const step = applyIntent(repo, workingOrder, workingContext, intent);
    workingOrder = step.order;
    workingContext = step.context;
    texts.push(step.text);
    // Stop applying further queued actions once we need clarification -
    // we don't want to silently skip past an ambiguous step.
    if (workingContext.pendingClarification) break;
  }

  return { text: texts.join(" "), order: workingOrder, context: workingContext };
}

function applyIntent(
  repo: MenuRepository,
  order: OrderState,
  context: ConversationContext,
  intent: ParsedIntent
): { text: string; order: OrderState; context: ConversationContext } {
  switch (intent.type) {
    case "browse_menu":
      return { text: rb.browseMenuText(repo.getAll()), order, context };

    case "request_recommendation": {
      const items = recommend(repo, intent.dietaryRequirement);
      return { text: rb.recommendationText(items, intent.dietaryRequirement), order, context };
    }

    case "ask_menu_question":
      return handleMenuQuestion(repo, order, context, intent);

    case "add_item":
      return handleAddItem(repo, order, context, intent);

    case "remove_item":
      return handleRemoveItem(repo, order, context, intent);

    case "change_quantity":
      return handleChangeQuantity(repo, order, context, intent);

    case "replace_item":
      return handleReplaceItem(repo, order, context, intent);

    case "request_summary": {
      const summary = getOrderSummary(order);
      const data = summary.ok ? summary.data : { lines: [], totalInPaise: 0 };
      return { text: rb.orderSummaryText(data.lines, data.totalInPaise), order, context };
    }

    case "confirm_order": {
      const summary = getOrderSummary(order);
      const data = summary.ok ? summary.data : { lines: [], totalInPaise: 0 };
      return { text: rb.confirmOrderText(data.lines, data.totalInPaise), order, context };
    }

    case "cancel_action":
      return { text: rb.cancelledActionText(), order, context: withClarification(context, null) };

    case "clarification_response":
    case "unsupported_request":
      return { text: rb.unsupportedRequestText(), order, context };

    default: {
      const _exhaustive: never = intent;
      return _exhaustive;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Per-intent handlers                                                 */
/* ------------------------------------------------------------------ */

function handleMenuQuestion(
  repo: MenuRepository,
  order: OrderState,
  context: ConversationContext,
  intent: Extract<ParsedIntent, { type: "ask_menu_question" }>
) {
  const resolution = resolveItemReference(intent.itemReference, repo, context, order);
  if (resolution.status === "resolved") {
    const answer = answerMenuQuestion(resolution.item, intent.questionType);
    const nextContext = withMostRecentItem(context, resolution.item.id);
    return { text: rb.menuQuestionAnswerText(answer), order, context: nextContext };
  }
  return respondToUnresolvedReference(order, context, resolution);
}

function handleAddItem(
  repo: MenuRepository,
  order: OrderState,
  context: ConversationContext,
  intent: Extract<ParsedIntent, { type: "add_item" }>
) {
  const resolution = resolveItemReference(intent.itemReference, repo, context, order);
  if (resolution.status !== "resolved") {
    return respondToUnresolvedReference(order, context, resolution);
  }

  const item = resolution.item;
  const result = addToOrder(repo, order, item.id, intent.quantity);

  if (!result.ok) {
    if (result.error.code === "unavailable_item" || result.error.code === "insufficient_stock") {
      const availability = checkAvailability(repo, item.id, intent.quantity);
      const alternatives = availability.ok ? availability.data.alternatives : [];
      const nextContext = withMostRecentItem(
        alternatives.length > 0
          ? withClarification(context, {
              kind: "unavailable_item_alternative",
              unavailableItemId: item.id,
              alternativeItemIds: alternatives.map((a) => a.id),
              requestedQuantity: intent.quantity,
            })
          : context,
        item.id
      );
      return { text: rb.unavailableItemText(item, alternatives), order, context: nextContext };
    }
    return { text: `Sorry, I couldn't add that: ${result.error.message}`, order, context };
  }

  const newLine = findLine(result.data, item.id);
  const text = rb.itemAddedText(item, intent.quantity, newLine?.quantity ?? intent.quantity);
  const nextContext = withLastAction(withMostRecentItem(context, item.id), { kind: "added", itemId: item.id, quantity: intent.quantity });
  return { text, order: result.data, context: withClarification(nextContext, null) };
}

function handleRemoveItem(
  repo: MenuRepository,
  order: OrderState,
  context: ConversationContext,
  intent: Extract<ParsedIntent, { type: "remove_item" }>
) {
  const resolution = resolveItemReference(intent.itemReference, repo, context, order);
  if (resolution.status !== "resolved") {
    return respondToUnresolvedReference(order, context, resolution, "remove");
  }

  const item = resolution.item;
  const result = modifyOrder(repo, order, item.id, { type: "remove" });
  if (!result.ok) {
    return { text: rb.itemNotInOrderText(item.name), order, context: withMostRecentItem(context, item.id) };
  }

  const text = rb.itemRemovedText(item);
  const nextContext = withLastAction(withMostRecentItem(context, item.id), { kind: "removed", itemId: item.id });
  return { text, order: result.data, context: withClarification(nextContext, null) };
}

function handleChangeQuantity(
  repo: MenuRepository,
  order: OrderState,
  context: ConversationContext,
  intent: Extract<ParsedIntent, { type: "change_quantity" }>
) {
  const resolution = resolveItemReference(intent.itemReference, repo, context, order);
  if (resolution.status !== "resolved") {
    return respondToUnresolvedReference(order, context, resolution, "quantity", intent.quantity);
  }

  const item = resolution.item;
  const hasLine = findLine(order, item.id) !== undefined;
  if (!hasLine) {
    // Nothing to change - treat it as adding fresh, since a natural
    // customer wouldn't distinguish "make it two" from "I'll take two" if
    // nothing was ordered yet.
    return handleAddItem(repo, order, context, {
      type: "add_item",
      itemReference: { kind: "text", rawText: item.name },
      quantity: intent.quantity,
      isCorrection: intent.isCorrection,
      confidence: intent.confidence,
    });
  }

  const result = modifyOrder(repo, order, item.id, { type: "set_quantity", quantity: intent.quantity });
  if (!result.ok) {
    return { text: `Sorry, I couldn't update that: ${result.error.message}`, order, context: withMostRecentItem(context, item.id) };
  }

  const text =
    intent.quantity === 0
      ? rb.itemRemovedText(item)
      : rb.quantityChangedText(item, intent.quantity);
  const nextContext = withLastAction(withMostRecentItem(context, item.id), {
    kind: "quantity_changed",
    itemId: item.id,
    quantity: intent.quantity,
  });
  return { text, order: result.data, context: withClarification(nextContext, null) };
}

function handleReplaceItem(
  repo: MenuRepository,
  order: OrderState,
  context: ConversationContext,
  intent: Extract<ParsedIntent, { type: "replace_item" }>
) {
  const fromResolution = resolveItemReference(intent.fromItemReference, repo, context, order);
  const toResolution = resolveItemReference(intent.toItemReference, repo, context, order);

  if (toResolution.status !== "resolved") {
    return respondToUnresolvedReference(order, context, toResolution);
  }
  const toItem = toResolution.item;
  const addResult = addToOrder(repo, order, toItem.id, 1);
  if (!addResult.ok) {
    if (addResult.error.code === "unavailable_item" || addResult.error.code === "insufficient_stock") {
      return { text: rb.unavailableItemText(toItem, []), order, context: withMostRecentItem(context, toItem.id) };
    }
    return { text: `Sorry, I couldn't make that swap: ${addResult.error.message}`, order, context };
  }

  let finalOrder = addResult.data;
  let text: string;
  if (fromResolution.status === "resolved") {
    const removeResult = modifyOrder(repo, finalOrder, fromResolution.item.id, { type: "remove" });
    if (removeResult.ok) finalOrder = removeResult.data;
    text = rb.itemReplacedText(fromResolution.item, toItem);
  } else {
    text = rb.itemAddedText(toItem, 1, 1);
  }

  const nextContext = withLastAction(withMostRecentItem(context, toItem.id), {
    kind: "replaced",
    fromItemId: fromResolution.status === "resolved" ? fromResolution.item.id : "",
    toItemId: toItem.id,
  });
  return { text, order: finalOrder, context: withClarification(nextContext, null) };
}

function respondToUnresolvedReference(
  order: OrderState,
  context: ConversationContext,
  resolution: Extract<ReferenceResolution, { status: "not_found" | "ambiguous" | "no_context" }>,
  purpose: "remove" | "quantity" | "generic" = "generic",
  requestedQuantity = 1
): { text: string; order: OrderState; context: ConversationContext } {
  if (resolution.status === "not_found") {
    return { text: rb.unknownItemText(resolution.rawText), order, context };
  }

  if (resolution.status === "ambiguous") {
    const candidateItemIds = resolution.candidates.map((c) => c.id);
    const clarification =
      purpose === "remove"
        ? ({ kind: "ambiguous_removal_target", candidateItemIds } as const)
        : purpose === "quantity"
          ? ({ kind: "ambiguous_quantity_target", candidateItemIds, requestedQuantity } as const)
          : ({ kind: "unresolved_item_reference", rawReference: resolution.rawText } as const);
    const names = resolution.candidates.map((c) => c.name);
    return { text: rb.clarificationText(clarification, names), order, context: withClarification(context, clarification) };
  }

  // no_context (a pronoun with nothing to resolve it to)
  const clarification = { kind: "unresolved_item_reference", rawReference: resolution.rawText } as const;
  return { text: rb.clarificationText(clarification, []), order, context: withClarification(context, clarification) };
}

/* ------------------------------------------------------------------ */
/* Clarification-turn handling                                         */
/* ------------------------------------------------------------------ */

function handleClarificationReply(
  repo: MenuRepository,
  order: OrderState,
  context: ConversationContext,
  rawInput: string
): { text: string; order: OrderState; context: ConversationContext } {
  const pending = context.pendingClarification;
  if (!pending) return handleFreshInput(repo, order, context, rawInput);

  const reply = parseClarificationReply(rawInput);

  if (reply.kind === "cancel") {
    return { text: rb.cancelledActionText(), order, context: withClarification(context, null) };
  }

  switch (pending.kind) {
    case "unavailable_item_alternative":
      return resolveAlternativeOffer(repo, order, context, pending, reply);
    case "ambiguous_removal_target":
      return resolveAmbiguousRemoval(repo, order, context, pending, reply);
    case "ambiguous_quantity_target":
      return resolveAmbiguousQuantity(repo, order, context, pending, reply);
    case "unresolved_item_reference":
      return resolveUnresolvedReference(repo, order, context, reply);
    default: {
      const _exhaustive: never = pending;
      return _exhaustive;
    }
  }
}

function resolveAlternativeOffer(
  repo: MenuRepository,
  order: OrderState,
  context: ConversationContext,
  pending: Extract<import("../domain/conversation.js").PendingClarification, { kind: "unavailable_item_alternative" }>,
  reply: import("./intentParser.js").ClarificationReply
) {
  let chosenId: string | null = null;
  if (reply.kind === "affirmative") {
    chosenId = pending.alternativeItemIds[0] ?? null;
  } else if (reply.kind === "item_text") {
    const matches = repo.findByText(reply.rawText);
    const match = matches.find((m) => pending.alternativeItemIds.includes(m.id));
    chosenId = match?.id ?? matches[0]?.id ?? null;
  }

  if (!chosenId) {
    return {
      text: "No problem, let me know if you'd like something else.",
      order,
      context: withClarification(context, null),
    };
  }

  const item = repo.getById(chosenId);
  if (!item) {
    return { text: "Sorry, I couldn't find that alternative anymore.", order, context: withClarification(context, null) };
  }

  const result = addToOrder(repo, order, item.id, pending.requestedQuantity);
  if (!result.ok) {
    return { text: `Sorry, I couldn't add that either: ${result.error.message}`, order, context: withClarification(context, null) };
  }

  const nextContext = withLastAction(withMostRecentItem(context, item.id), {
    kind: "added",
    itemId: item.id,
    quantity: pending.requestedQuantity,
  });
  return {
    text: rb.itemAddedText(item, pending.requestedQuantity, pending.requestedQuantity),
    order: result.data,
    context: withClarification(nextContext, null),
  };
}

function resolveAmbiguousRemoval(
  repo: MenuRepository,
  order: OrderState,
  context: ConversationContext,
  pending: Extract<import("../domain/conversation.js").PendingClarification, { kind: "ambiguous_removal_target" }>,
  reply: import("./intentParser.js").ClarificationReply
) {
  const item = pickCandidate(repo, pending.candidateItemIds, reply);
  if (!item) {
    return { text: "Sorry, I still didn't catch which item you meant.", order, context };
  }
  const result = modifyOrder(repo, order, item.id, { type: "remove" });
  if (!result.ok) {
    return { text: rb.itemNotInOrderText(item.name), order, context: withClarification(context, null) };
  }
  const nextContext = withLastAction(withMostRecentItem(context, item.id), { kind: "removed", itemId: item.id });
  return { text: rb.itemRemovedText(item), order: result.data, context: withClarification(nextContext, null) };
}

function resolveAmbiguousQuantity(
  repo: MenuRepository,
  order: OrderState,
  context: ConversationContext,
  pending: Extract<import("../domain/conversation.js").PendingClarification, { kind: "ambiguous_quantity_target" }>,
  reply: import("./intentParser.js").ClarificationReply
) {
  const item = pickCandidate(repo, pending.candidateItemIds, reply);
  if (!item) {
    return { text: "Sorry, I still didn't catch which item you meant.", order, context };
  }
  const result = modifyOrder(repo, order, item.id, { type: "set_quantity", quantity: pending.requestedQuantity });
  if (!result.ok) {
    return { text: `Sorry, I couldn't update that: ${result.error.message}`, order, context: withClarification(context, null) };
  }
  const nextContext = withLastAction(withMostRecentItem(context, item.id), {
    kind: "quantity_changed",
    itemId: item.id,
    quantity: pending.requestedQuantity,
  });
  return { text: rb.quantityChangedText(item, pending.requestedQuantity), order: result.data, context: withClarification(nextContext, null) };
}

function resolveUnresolvedReference(
  repo: MenuRepository,
  order: OrderState,
  context: ConversationContext,
  reply: import("./intentParser.js").ClarificationReply
) {
  if (reply.kind !== "item_text") {
    return { text: "Sorry, I still didn't catch which item you meant.", order, context };
  }
  const matches = repo.findByText(reply.rawText);
  if (matches.length !== 1) {
    return { text: rb.unknownItemText(reply.rawText), order, context: withClarification(context, null) };
  }
  const item = matches[0] as MenuItem;
  return { text: `Got it - ${item.name}. What would you like to do with it?`, order, context: withClarification(withMostRecentItem(context, item.id), null) };
}

function pickCandidate(
  repo: MenuRepository,
  candidateItemIds: readonly string[],
  reply: import("./intentParser.js").ClarificationReply
): MenuItem | undefined {
  if (reply.kind === "item_text") {
    const matches = repo.findByText(reply.rawText);
    const inCandidates = matches.find((m) => candidateItemIds.includes(m.id));
    if (inCandidates) return inCandidates;
  }
  return undefined;
}

/* ------------------------------------------------------------------ */
/* Context helpers (all immutable updates)                             */
/* ------------------------------------------------------------------ */

function withMostRecentItem(context: ConversationContext, itemId: string): ConversationContext {
  return { ...context, mostRecentlyReferencedItemId: itemId };
}

function withLastAction(context: ConversationContext, lastAction: LastAction): ConversationContext {
  return { ...context, lastAction, previousIntent: context.previousIntent };
}

function withClarification(
  context: ConversationContext,
  pendingClarification: ConversationContext["pendingClarification"]
): ConversationContext {
  return { ...context, pendingClarification };
}

function appendHistory(context: ConversationContext, customerText: string, agentText: string): ConversationContext {
  const base = context.history.length;
  const customerTurn: ConversationTurn = { turnNumber: base + 1, speaker: "customer", text: customerText };
  const agentTurn: ConversationTurn = { turnNumber: base + 2, speaker: "agent", text: agentText };
  return { ...context, history: [...context.history, customerTurn, agentTurn] };
}
