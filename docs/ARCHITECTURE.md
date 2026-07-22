# Architecture

Vima separates open-ended conversation from operations that must be exact. General questions go to a local language model; restaurant requests go through deterministic parsing and typed tools.

## Request paths

```mermaid
sequenceDiagram
    participant U as User
    participant W as Web server
    participant S as Session manager
    participant O as Restaurant orchestrator
    participant T as Typed tools
    participant M as Menu repository
    participant L as Local language model

    U->>W: Text or transcribed voice
    alt Restaurant mode
        W->>S: Read order and context
        W->>O: processTurn(input, state)
        O->>M: Resolve menu references
        O->>T: Validate and apply action
        T->>M: Check item, stock, and price
        O-->>W: Grounded response + new state
        W->>S: Commit immutable state
    else General assistant mode
        W->>L: Local chat completion
        L-->>W: Natural-language response
    end
    W-->>U: Response, order state, and optional speech
```

## Core components

### Intent parser

`src/agent/intentParser.ts` maps an utterance to a discriminated union of intents. It handles corrections and multiple actions before any state changes occur.

### Reference resolver

`src/agent/referenceResolver.ts` resolves item names and follow-up references such as “it” or “that.” Ambiguous matches return a clarification request rather than choosing an item.

### Typed tools

`src/tools/` contains menu queries, availability checks, and order mutations. Expected failures are represented as typed results, so invalid requests do not rely on exceptions for control flow.

### State management

`src/session/sessionManager.ts` owns session state. Domain helpers return new order values instead of mutating existing lines. Totals are calculated from integer paise values.

### Local speech

`scripts/transcribe_local.py` records from the Windows default input device and transcribes with Faster Whisper. The HTTP endpoint returns only the transcript and confidence score.

### Local general assistant

`src/web/localAssistant.ts` starts `llama-server.exe`, maintains bounded per-session chat history, and calls its OpenAI-compatible local endpoint. It has no network tools or access to restaurant state.

## Why the restaurant path does not use the LLM

The order workflow has a narrow vocabulary and high correctness requirements. A deterministic parser plus typed tools provides reproducible behavior for price, stock, quantity, and correction handling. The language model remains useful for open-ended conversation without becoming an authority over transactional data.

## Extension points

- Replace the parser with an LLM or hybrid classifier while preserving the `ParsedIntent` contract.
- Replace the in-memory session manager with persistent storage.
- Replace `MenuRepository` with an inventory service behind the same queries.
- Replace browser speech synthesis with a local neural TTS adapter.
