# Reviewer demo

This walkthrough covers the main engineering decisions in about two minutes.

## Restaurant order mode

1. Select **Restaurant order**.
2. Ask: `What do you have?`
   - The response should list categories, descriptions, prices, dietary tags, and availability from `data/menu.json`.
3. Ask: `Add a Coke, actually make it two.`
   - The order panel should contain one Coke line with quantity two.
4. Ask: `Add mutton biryani.`
   - The unavailable item should not be added; the assistant should offer an available menu alternative.
5. Ask: `Remove that.`
   - The assistant should use conversation context or ask for clarification when the reference is not safe to resolve.

## General assistant mode

1. Select **General assistant**.
2. Ask for an explanation, rewrite, or brainstorm.
3. Follow up using context from the previous answer.
4. Confirm that the restaurant order panel remains unchanged.

## Voice path

1. Tap the microphone and speak a short request.
2. Pause briefly to end recording.
3. Confirm that the transcript appears in the conversation and the response is spoken when **Speak responses aloud** is enabled.

## Code review starting points

- `src/agent/orchestrator.ts` — multi-intent flow and clarification handling
- `src/agent/intentParser.ts` — correction-aware parsing
- `src/tools/orderTools.ts` — validated order mutations
- `src/web/localAssistant.ts` — local model lifecycle and bounded history
- `tests/orchestrator.test.ts` — high-risk scenario coverage
