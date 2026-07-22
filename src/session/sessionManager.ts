import { randomUUID } from "node:crypto";
import { createEmptyOrder, type OrderState } from "../domain/order.js";
import { createEmptyContext, type ConversationContext } from "../domain/conversation.js";

export interface Session {
  readonly sessionId: string;
  order: OrderState;
  context: ConversationContext;
}

/**
 * Owns session state in memory. This is intentionally the ONLY place that
 * holds mutable references - everything downstream (tools, orchestrator)
 * receives and returns immutable OrderState/ConversationContext values and
 * hands them back here to be committed. That keeps state mutation
 * auditable and easy to test in isolation.
 */
export class SessionManager {
  private readonly sessions = new Map<string, Session>();

  createSession(): Session {
    const sessionId = randomUUID();
    const session: Session = {
      sessionId,
      order: createEmptyOrder(sessionId),
      context: createEmptyContext(),
    };
    this.sessions.set(sessionId, session);
    return session;
  }

  getSession(sessionId: string): Session | undefined {
    return this.sessions.get(sessionId);
  }

  commit(sessionId: string, order: OrderState, context: ConversationContext): Session {
    const session: Session = { sessionId, order, context };
    this.sessions.set(sessionId, session);
    return session;
  }
}
