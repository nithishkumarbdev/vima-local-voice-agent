import { describe, expect, it } from "vitest";
import { MenuRepository } from "../src/menu/menuRepository.js";
import { processTurn } from "../src/agent/orchestrator.js";
import { createEmptyOrder, orderTotal } from "../src/domain/order.js";
import { createEmptyContext } from "../src/domain/conversation.js";

function freshState() {
  return { order: createEmptyOrder("test-session"), context: createEmptyContext() };
}

describe("orchestrator - core behaviour", () => {
  it("adding an item updates quantity and total", () => {
    const repo = new MenuRepository();
    const { order: o0, context: c0 } = freshState();

    const r1 = processTurn(repo, o0, c0, "add fries");
    expect(r1.order.lines).toHaveLength(1);
    expect(r1.order.lines[0]?.quantity).toBe(1);
    expect(orderTotal(r1.order)).toBe(15000);

    // Adding the same item again should increment the existing line, not
    // create a duplicate.
    const r2 = processTurn(repo, r1.order, r1.context, "add two fries");
    expect(r2.order.lines).toHaveLength(1);
    expect(r2.order.lines[0]?.quantity).toBe(3);
    expect(orderTotal(r2.order)).toBe(3 * 15000);
  });

  it("changing a quantity and then removing the item keeps state correct", () => {
    const repo = new MenuRepository();
    const { order: o0, context: c0 } = freshState();

    const r1 = processTurn(repo, o0, c0, "add a coke");
    expect(r1.order.lines[0]?.quantity).toBe(1);

    const r2 = processTurn(repo, r1.order, r1.context, "make it three");
    expect(r2.order.lines).toHaveLength(1);
    expect(r2.order.lines[0]?.quantity).toBe(3);
    expect(orderTotal(r2.order)).toBe(3 * 6000);

    const r3 = processTurn(repo, r2.order, r2.context, "remove the coke");
    expect(r3.order.lines).toHaveLength(0);
    expect(orderTotal(r3.order)).toBe(0);
  });

  it("rejects an unavailable item and offers a real menu alternative instead of hallucinating one", () => {
    const repo = new MenuRepository();
    const { order: o0, context: c0 } = freshState();

    const r1 = processTurn(repo, o0, c0, "add mutton biryani");

    expect(r1.order.lines).toHaveLength(0); // nothing added
    expect(r1.context.pendingClarification?.kind).toBe("unavailable_item_alternative");
    expect(r1.text.toLowerCase()).toContain("unavailable");

    const menuNames = new Set(repo.getAll().map((item) => item.name));
    const mentionsRealAlternative = [...menuNames].some((name) => name !== "Mutton Biryani" && r1.text.includes(name));
    expect(mentionsRealAlternative).toBe(true);
  });

  it("a later correction in the same message replaces the earlier request", () => {
    const repo = new MenuRepository();
    const { order: o0, context: c0 } = freshState();

    const r1 = processTurn(repo, o0, c0, "Add fries\u2014actually, make that a coke.");

    expect(r1.order.lines).toHaveLength(1);
    expect(r1.order.lines[0]?.itemName).toBe("Coke");
    expect(r1.order.lines.some((line) => line.itemName === "French Fries")).toBe(false);
  });

  it("an ambiguous reference asks for clarification without mutating order state", () => {
    const repo = new MenuRepository();
    const { order: o0, context: c0 } = freshState();

    const r1 = processTurn(repo, o0, c0, "add a coke");
    const linesBefore = r1.order.lines;

    // "tikka" matches both "Paneer Tikka" and "Paneer Tikka Masala".
    const r2 = processTurn(repo, r1.order, r1.context, "remove the tikka");

    expect(r2.context.pendingClarification?.kind).toBe("ambiguous_removal_target");
    expect(r2.order.lines).toEqual(linesBefore);
    expect(r2.text.toLowerCase()).toContain("which");

    // Resolving the clarification should now mutate state correctly.
    const r3 = processTurn(repo, r2.order, r2.context, "the paneer tikka masala");
    expect(r3.context.pendingClarification).toBeNull();
  });
});
