import type { ItemReference, ParsedIntent, QuestionType } from "../domain/conversation.js";

/**
 * Deterministic, rule-based intent parser. It never touches the menu
 * repository or session state; it only turns text
 * into structured intents. Grounding and state mutation happen later in
 * the pipeline (reference resolver, tools).
 *
 * The parser is correction-aware: a raw utterance can
 * split into one or more "action clauses", and a later clause that fills
 * the same slot as an earlier one (e.g. two different items to add)
 * overwrites the earlier one instead of both being applied. Clauses that
 * fill *different* slots (e.g. "cancel the fries and add a coke") are all
 * kept and applied together.
 */

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

type SlotKey = "item_add" | "item_remove" | "quantity_change" | "menu_question" | "recommendation" | "other";

interface SlotAction {
  readonly slot: SlotKey;
  readonly intent: ParsedIntent;
}

const CORRECTION_MARKER = /\b(actually|no wait|wait,?|hold on,?|sorry,?)\b/i;
const TRAILING_INSTEAD = /,?\s*instead\.?\s*$/i;
const LEADING_ARTICLE = /^(the|a|an|some)\s+/i;

export function parseIntents(rawInput: string): ParsedIntent[] {
  const input = rawInput.trim();
  if (input.length === 0) {
    return [{ type: "unsupported_request", rawText: rawInput, isCorrection: false, confidence: 0 }];
  }

  const correctionSegments = splitOnCorrectionMarkers(input);

  if (correctionSegments.length > 1) {
    return mergeCorrectionSlots(correctionSegments);
  }

  // Either no correction marker was present, or the marker was just a
  // filler prefix ("actually cancel X and add Y") that left a single
  // segment once removed. Either way, parse that (marker-stripped) text,
  // splitting on "and" for multi-action requests.
  const textToParse = correctionSegments[0] ?? input;
  const clauses = splitOnAnd(textToParse);
  const actions = clauses.flatMap((clause) => parseClauseToActions(clause, false));
  return actions.length > 0 ? actions.map((a) => a.intent) : [fallback(input, false)];
}

/** Used only when the orchestrator has a pending clarification outstanding
 * - interprets a short reply (a number, an item name, or "cancel") rather
 * than running full intent detection. */
export type ClarificationReply =
  | { readonly kind: "quantity"; readonly quantity: number }
  | { readonly kind: "item_text"; readonly rawText: string }
  | { readonly kind: "affirmative" }
  | { readonly kind: "cancel" }
  | { readonly kind: "unclear"; readonly rawText: string };

export function parseClarificationReply(rawInput: string): ClarificationReply {
  const text = rawInput.trim();
  const lower = text.toLowerCase();
  if (/^(cancel|never ?mind|forget it|none|no|nah|nope)$/i.test(lower)) {
    return { kind: "cancel" };
  }
  if (/^(yes|yeah|yep|sure|ok|okay|please|that('?s| is) fine|sounds good)$/i.test(lower)) {
    return { kind: "affirmative" };
  }
  const num = wordToNumber(lower) ?? (/^\d+$/.test(lower) ? Number.parseInt(lower, 10) : null);
  if (num !== null) return { kind: "quantity", quantity: num };
  if (text.length > 0) return { kind: "item_text", rawText: stripArticle(text) };
  return { kind: "unclear", rawText: rawInput };
}

/* ------------------------------------------------------------------ */
/* Correction handling                                                 */
/* ------------------------------------------------------------------ */

function splitOnCorrectionMarkers(input: string): string[] {
  return input
    .split(CORRECTION_MARKER)
    .filter((part) => !CORRECTION_MARKER.test(part))
    .map((part) => part.replace(/^[\s,;-]+|[\s,;-]+$/g, ""))
    .filter((part) => part.length > 0);
}

function mergeCorrectionSlots(segments: string[]): ParsedIntent[] {
  const bySlot = new Map<SlotKey, ParsedIntent>();
  const order: SlotKey[] = [];

  for (const segment of segments) {
    const clauses = splitOnAnd(segment);
    for (const clause of clauses) {
      const actions = parseClauseToActions(clause, true);
      for (const action of actions) {
        if (!bySlot.has(action.slot)) order.push(action.slot);
        // Later segment wins for the same slot - this is the actual
        // "correction" behaviour ("add fries - actually, make that a coke").
        bySlot.set(action.slot, action.intent);
      }
    }
  }

  if (bySlot.size === 0) {
    return [fallback(segments.join(" "), true)];
  }
  return order.map((slot) => bySlot.get(slot) as ParsedIntent);
}

function splitOnAnd(text: string): string[] {
  const withoutInstead = text.replace(TRAILING_INSTEAD, "");
  return withoutInstead
    .split(/\s*,?\s+and\s+|\s*,\s*/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/* ------------------------------------------------------------------ */
/* Clause -> action(s)                                                 */
/* ------------------------------------------------------------------ */

const LEADING_FILLER = /^(also|please|then|now|ok,?|okay,?|and)\s+/i;

function parseClauseToActions(rawClause: string, isCorrection: boolean): SlotAction[] {
  const trimmedRaw = rawClause.trim();
  if (trimmedRaw.length === 0) return [];
  const clause = trimmedRaw.replace(LEADING_FILLER, "").trim();
  const lower = clause.toLowerCase();
  if (clause.length === 0) return [];

  // --- "make it <...>": quantity change, or an item correction ----------
  const makeMatch = lower.match(/\bmake\s+(it|that|this)\s+(.+?)\.?$/);
  if (makeMatch) {
    const object = (makeMatch[2] ?? "").trim();
    const tokens = object.split(/\s+/).filter(Boolean);
    const firstQty = wordToNumber(tokens[0] ?? "");

    if (firstQty !== null && tokens.length === 1) {
      // "make it two" - pure quantity change on the contextually-referenced item.
      return [
        {
          slot: "quantity_change",
          intent: {
            type: "change_quantity",
            itemReference: { kind: "pronoun", rawText: makeMatch[1] ?? "it" },
            quantity: firstQty,
            isCorrection,
            confidence: 0.9,
          },
        },
      ];
    }

    if (firstQty !== null && tokens.length > 1) {
      // "make it two cokes" - a quantified item request.
      const itemText = stripArticle(tokens.slice(1).join(" "));
      return [
        {
          slot: "item_add",
          intent: {
            type: "add_item",
            itemReference: { kind: "text", rawText: itemText },
            quantity: firstQty,
            isCorrection,
            confidence: 0.8,
          },
        },
      ];
    }

    // "make that a coke" - non-numeric object: the customer is correcting
    // *what* to add, not the quantity. Shares the "item_add" slot so it
    // overwrites an earlier add within the same correction.
    return [
      {
        slot: "item_add",
        intent: {
          type: "add_item",
          itemReference: { kind: "text", rawText: stripArticle(object) },
          quantity: 1,
          isCorrection,
          confidence: 0.75,
        },
      },
    ];
  }

  // --- change_quantity via explicit item: "change the fries to 3" -------
  const changeQty = lower.match(/\bchange\s+(?:the\s+)?(.+?)\s+(?:to|quantity to)\s+(\S+)\b/);
  if (changeQty) {
    const qty = wordToNumber(changeQty[2] ?? "");
    if (qty !== null) {
      return [
        {
          slot: "quantity_change",
          intent: {
            type: "change_quantity",
            itemReference: { kind: "text", rawText: stripArticle(changeQty[1] ?? "") },
            quantity: qty,
            isCorrection,
            confidence: 0.85,
          },
        },
      ];
    }
  }

  // --- replace_item: "replace X with Y" / "instead of X, get Y" --------
  const replaceWith = lower.match(/\breplace\s+(?:the\s+)?(.+?)\s+with\s+(?:a\s+|an\s+)?(.+)$/);
  const insteadOf = lower.match(/\binstead of\s+(?:the\s+)?(.+?),?\s+(?:get|give me|i'll have|i will have|order)\s+(?:a\s+|an\s+)?(.+)$/);
  const replaceMatch = replaceWith ?? insteadOf;
  if (replaceMatch) {
    return [
      {
        slot: "other",
        intent: {
          type: "replace_item",
          fromItemReference: { kind: "text", rawText: stripArticle(replaceMatch[1] ?? "") },
          toItemReference: { kind: "text", rawText: stripArticle(replaceMatch[2] ?? "") },
          isCorrection,
          confidence: 0.8,
        },
      },
    ];
  }

  // --- remove_item: "remove X" / "cancel X" / "take off X" -------------
  const removeMatch = lower.match(/^(?:remove|cancel|take off|delete)\s+(?:the\s+)?(.+)$/);
  if (removeMatch) {
    const target = (removeMatch[1] ?? "").trim();
    const ref: ItemReference = /^(it|that|this|them)$/.test(target)
      ? { kind: "pronoun", rawText: target }
      : { kind: "text", rawText: stripArticle(target) };
    return [{ slot: "item_remove", intent: { type: "remove_item", itemReference: ref, isCorrection, confidence: 0.85 } }];
  }

  // --- bare cancel / never mind (no item) -> abort pending action -------
  if (/^(never ?mind|forget it|cancel)$/.test(lower)) {
    return [{ slot: "other", intent: { type: "cancel_action", isCorrection, confidence: 0.7 } }];
  }

  // --- confirm order -----------------------------------------------------
  if (/\b(that('?s| is) all|place (the )?order|confirm(?: the)? order|checkout|i'?m done|that will be all)\b/.test(lower)) {
    return [{ slot: "other", intent: { type: "confirm_order", isCorrection, confidence: 0.8 } }];
  }

  // --- order summary -------------------------------------------------
  if (/\b(order summary|what'?s my order|my order so far|summary|how much do i owe|what'?s the total|my total)\b/.test(lower)) {
    return [{ slot: "other", intent: { type: "request_summary", isCorrection, confidence: 0.85 } }];
  }

  // --- recommendation ------------------------------------------------
  const recoMatch = lower.match(/\b(recommend|suggest|what'?s good|any recommendations?|what do you suggest)\b/);
  const anyVeganMatch = lower.match(/\bdo you have (?:anything |any )?(vegan|vegetarian|gluten.?free)\b/);
  if (recoMatch || anyVeganMatch) {
    const dietary = extractDietary(lower);
    return [{ slot: "recommendation", intent: { type: "request_recommendation", dietaryRequirement: dietary, isCorrection, confidence: 0.75 } }];
  }

  // --- menu-grounded questions ----------------------------------------
  const question = parseMenuQuestion(lower, clause);
  if (question) {
    return [{ slot: "menu_question", intent: question }];
  }

  // --- browse menu -----------------------------------------------------
  if (/\b(what'?s available|show (me )?the menu|what do you have|menu please|can i see the menu|what.*on the menu)\b/.test(lower)) {
    return [{ slot: "other", intent: { type: "browse_menu", isCorrection, confidence: 0.8 } }];
  }

  // --- add_item ----------------------------------------------------------
  const addMatch = lower.match(
    /^(?:add|i'?ll have|i will have|i want|get me|order|can i get|can i have|give me|i'?d like|id like|another)\s+(.+)$/
  );
  if (addMatch) {
    const { quantity, itemText } = extractQuantityAndItem(addMatch[1] ?? "");
    if (itemText.length > 0) {
      return [
        {
          slot: "item_add",
          intent: {
            type: "add_item",
            itemReference: { kind: "text", rawText: itemText },
            quantity,
            isCorrection,
            confidence: 0.8,
          },
        },
      ];
    }
  }

  // A bare "another" / bare quantity+item with no leading verb, e.g. "two
  // cokes please" typed straight into an ordering turn.
  const bareQtyItem = lower.match(/^(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)\s+(.+?)(?:\s+please)?$/);
  if (bareQtyItem) {
    const qty = wordToNumber(bareQtyItem[1] ?? "") ?? Number.parseInt(bareQtyItem[1] ?? "1", 10);
    const itemText = stripArticle((bareQtyItem[2] ?? "").trim());
    if (itemText.length > 0) {
      return [
        {
          slot: "item_add",
          intent: {
            type: "add_item",
            itemReference: { kind: "text", rawText: itemText },
            quantity: qty,
            isCorrection,
            confidence: 0.6,
          },
        },
      ];
    }
  }

  return [{ slot: "other", intent: fallback(clause, isCorrection) }];
}

function parseMenuQuestion(lower: string, original: string): ParsedIntent | null {
  const patterns: Array<{ re: RegExp; type: QuestionType; group: number }> = [
    { re: /\bis (?:the )?(.+?) (?:very )?spicy\??$/, type: "is_spicy", group: 1 },
    { re: /\bhow spicy is (?:the )?(.+?)\??$/, type: "is_spicy", group: 1 },
    { re: /\bis (?:the )?(.+?) vegan\??$/, type: "is_vegan", group: 1 },
    { re: /\bis (?:the )?(.+?) vegetarian\??$/, type: "is_vegetarian", group: 1 },
    { re: /\bis (?:the )?(.+?) available\??$/, type: "is_available", group: 1 },
    { re: /\bdo you have (?:the )?(.+?)\??$/, type: "is_available", group: 1 },
    { re: /\bhow much (?:is|are|does) (?:the )?(.+?) cost\??$/, type: "price", group: 1 },
    { re: /\bhow much (?:is|are) (?:the )?(.+?)\??$/, type: "price", group: 1 },
    { re: /\bwhat'?s the price of (?:the )?(.+?)\??$/, type: "price", group: 1 },
    { re: /\bwhat'?s in (?:the )?(.+?)\??$/, type: "description", group: 1 },
    { re: /\btell me about (?:the )?(.+?)\??$/, type: "description", group: 1 },
  ];

  for (const { re, type, group } of patterns) {
    const match = lower.match(re);
    if (match) {
      const rawText = stripArticle((match[group] ?? "").trim());
      if (rawText.length === 0) continue;
      return {
        type: "ask_menu_question",
        itemReference: { kind: "text", rawText },
        questionType: type,
        isCorrection: false,
        confidence: 0.8,
      };
    }
  }
  void original;
  return null;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

function extractQuantityAndItem(text: string): { quantity: number; itemText: string } {
  const trimmed = text.trim();
  const match = trimmed.match(/^(a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(.+)$/i);
  if (match) {
    const qty = wordToNumber((match[1] ?? "").toLowerCase()) ?? Number.parseInt(match[1] ?? "1", 10);
    return { quantity: qty, itemText: stripArticle((match[2] ?? "").trim()) };
  }
  return { quantity: 1, itemText: stripArticle(trimmed) };
}

function wordToNumber(token: string): number | null {
  const lower = token.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (lower in NUMBER_WORDS) return NUMBER_WORDS[lower] as number;
  if (/^\d+$/.test(lower)) return Number.parseInt(lower, 10);
  return null;
}

function stripArticle(text: string): string {
  return text.replace(LEADING_ARTICLE, "").replace(/[.?!]+$/, "").trim();
}

function extractDietary(lower: string): string | null {
  if (/\bvegan\b/.test(lower)) return "vegan";
  if (/\bvegetarian\b/.test(lower)) return "vegetarian";
  if (/\bgluten.?free\b/.test(lower)) return "gluten_free";
  return null;
}

function fallback(rawText: string, isCorrection: boolean): ParsedIntent {
  return { type: "unsupported_request", rawText, isCorrection, confidence: 0.3 };
}
