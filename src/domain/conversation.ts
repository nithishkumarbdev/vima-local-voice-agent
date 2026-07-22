import type { OrderState } from "./order.js";

export interface ConversationTurn {
  readonly turnNumber: number;
  readonly speaker: "customer" | "agent";
  readonly text: string;
}

/** The kind of thing we're waiting on the customer to clarify. */
export type PendingClarification =
  | {
      readonly kind: "ambiguous_quantity_target";
      readonly candidateItemIds: readonly string[];
      readonly requestedQuantity: number;
    }
  | {
      readonly kind: "ambiguous_removal_target";
      readonly candidateItemIds: readonly string[];
    }
  | {
      readonly kind: "unresolved_item_reference";
      readonly rawReference: string;
    }
  | {
      readonly kind: "unavailable_item_alternative";
      readonly unavailableItemId: string;
      readonly alternativeItemIds: readonly string[];
      readonly requestedQuantity: number;
    };

/** Everything the orchestrator needs to resolve pronouns, corrections, and
 * follow-up references across turns. This is the "memory" of the agent. */
export interface ConversationContext {
  readonly history: readonly ConversationTurn[];
  /** The item most recently added, modified, or discussed - used to resolve
   * "it" / "that" / "make it two". */
  readonly mostRecentlyReferencedItemId: string | null;
  readonly lastAction: LastAction | null;
  readonly pendingClarification: PendingClarification | null;
  readonly previousIntent: ParsedIntent | null;
}

export type LastAction =
  | { readonly kind: "added"; readonly itemId: string; readonly quantity: number }
  | { readonly kind: "removed"; readonly itemId: string }
  | { readonly kind: "quantity_changed"; readonly itemId: string; readonly quantity: number }
  | { readonly kind: "replaced"; readonly fromItemId: string; readonly toItemId: string };

export function createEmptyContext(): ConversationContext {
  return {
    history: [],
    mostRecentlyReferencedItemId: null,
    lastAction: null,
    pendingClarification: null,
    previousIntent: null,
  };
}

/* ------------------------------------------------------------------ */
/* Parsed intents                                                      */
/* ------------------------------------------------------------------ */

/** A reference to a menu item as understood from raw text. The intent
 * parser only extracts the raw phrase - it never touches the menu
 * repository. Matching that phrase (or a pronoun) to an actual menu item
 * id is entirely the reference resolver's job, so there is exactly one
 * place in the codebase that turns text into a menu grounding decision. */
export type ItemReference =
  | { readonly kind: "text"; readonly rawText: string }
  | { readonly kind: "pronoun"; readonly rawText: string };

export type QuestionType = "is_available" | "is_spicy" | "is_vegan" | "is_vegetarian" | "price" | "description" | "general";

interface BaseIntent {
  /** True when this intent came from a correction clause ("actually...",
   * "no wait...", "instead"). Used by the orchestrator's slot-overwrite
   * logic, not by tools directly. */
  readonly isCorrection: boolean;
  readonly confidence: number;
}

export type ParsedIntent =
  | (BaseIntent & { readonly type: "browse_menu" })
  | (BaseIntent & { readonly type: "request_recommendation"; readonly dietaryRequirement: string | null })
  | (BaseIntent & { readonly type: "ask_menu_question"; readonly itemReference: ItemReference; readonly questionType: QuestionType })
  | (BaseIntent & { readonly type: "add_item"; readonly itemReference: ItemReference; readonly quantity: number })
  | (BaseIntent & { readonly type: "remove_item"; readonly itemReference: ItemReference })
  | (BaseIntent & { readonly type: "change_quantity"; readonly itemReference: ItemReference; readonly quantity: number })
  | (BaseIntent & { readonly type: "replace_item"; readonly fromItemReference: ItemReference; readonly toItemReference: ItemReference })
  | (BaseIntent & { readonly type: "request_summary" })
  | (BaseIntent & { readonly type: "confirm_order" })
  | (BaseIntent & { readonly type: "cancel_action" })
  | (BaseIntent & { readonly type: "clarification_response"; readonly rawText: string })
  | (BaseIntent & { readonly type: "unsupported_request"; readonly rawText: string });

/* ------------------------------------------------------------------ */
/* Tool results and agent responses                                    */
/* ------------------------------------------------------------------ */

export type ToolErrorCode =
  | "unknown_item"
  | "unavailable_item"
  | "insufficient_stock"
  | "invalid_quantity"
  | "item_not_in_order"
  | "ambiguous_reference";

export interface ToolError {
  readonly code: ToolErrorCode;
  readonly message: string;
}

export type ToolResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: ToolError };

export interface AgentResponse {
  readonly text: string;
  readonly orderState: OrderState;
  readonly context: ConversationContext;
}
