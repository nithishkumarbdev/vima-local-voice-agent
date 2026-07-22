# Vima Local Voice Agent

A local-first voice assistant built as an AI Engineer take-home assignment. The project combines a deterministic, tool-driven restaurant ordering agent with an optional general assistant powered by a local language model.

The restaurant path is intentionally separate from the language model. Menu facts, prices, stock checks, and order changes always come from typed tools and `data/menu.json`, so operational responses stay grounded and testable.

## Highlights

- Multi-turn restaurant ordering with quantities, corrections, removals, and summaries
- Reference resolution for follow-ups such as “make it two” and “remove that”
- Availability and stock validation before every order mutation
- Grounded alternatives for unavailable items
- Local microphone transcription with Faster Whisper
- Local general assistant through Qwen 1.7B and llama.cpp
- Browser speech synthesis for spoken responses
- No API keys, hosted inference, database, or cloud dependency

## Two operating modes

| Mode | Implementation | Best for |
| --- | --- | --- |
| Restaurant order | Deterministic intent parser, reference resolver, typed tools, and menu repository | Menu questions and reliable order changes |
| General assistant | Local Qwen 1.7B model served by llama.cpp | Explanations, writing, brainstorming, and general conversation |

## Architecture

```mermaid
flowchart LR
    A[Voice or text input] --> B{Selected mode}
    B -->|Restaurant| C[Intent parser]
    C --> D[Reference resolver]
    D --> E[Typed menu and order tools]
    E --> F[Grounded response builder]
    B -->|General| G[Local Qwen model]
    F --> H[Conversation and order state]
    G --> H
    H --> I[Text and spoken response]
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the design decisions and request flow.

## Repository structure

```text
data/menu.json                  Menu source of truth
src/agent/                     Intent parsing, orchestration, and responses
src/domain/                    Menu, order, and conversation types
src/menu/                      Menu repository and lookups
src/session/                   In-memory session state
src/tools/                     Typed availability and order operations
src/web/                       Local HTTP server, model adapter, and UI
scripts/transcribe_local.py    Windows microphone capture and Whisper STT
tests/                         Scenario-level orchestration tests
docs/                          Architecture, setup, and demo notes
```

## Quick start: core assignment

Requirements: Node.js 22.13 or newer and pnpm.

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm dev
```

The CLI exercises the restaurant orchestration layer without downloading model assets. Try:

```text
what do you have?
add two cokes
make it three
is the paneer tikka masala spicy?
actually remove the cokes and add fries
order summary
```

## Run the complete local web app

The browser experience adds real local speech recognition and the general assistant. Large model and runtime files are intentionally excluded from Git.

1. Follow [docs/LOCAL_SETUP.md](docs/LOCAL_SETUP.md) to install the local speech and language-model assets.
2. Start the app:

   ```bash
   pnpm web
   ```

3. Open [http://127.0.0.1:4173](http://127.0.0.1:4173).

Use the mode switch to move between **General assistant** and **Restaurant order** without losing the current session.

## Validation

```bash
pnpm typecheck
pnpm test
pnpm build
```

The tests cover the highest-risk ordering flows:

- adding and incrementing an existing item
- changing quantity and removing a line
- rejecting unavailable items and offering grounded alternatives
- applying corrections without duplicating the original action
- pausing for clarification when a reference is ambiguous

GitHub Actions runs the same checks on every push and pull request.

## Engineering decisions

- **Grounded restaurant flow:** the model never writes menu facts or mutates an order. Typed tools own those operations.
- **Immutable order updates:** each operation returns a new order state, which prevents partial mutation and stale totals.
- **Integer currency:** prices are stored in paise to avoid floating-point rounding errors.
- **Local inference:** speech and general-assistant requests remain on the machine.
- **Graceful ambiguity:** uncertain references produce a focused clarification instead of a guessed order change.

## Development note

AI-assisted tooling supported parts of the debugging, code review, and documentation refinement process. The final architecture, integrations, behavior, and validation are documented in this repository and backed by the included tests.

## Current limitations

- Session state is in memory and resets when the server restarts.
- The deterministic parser targets a small restaurant vocabulary and does not cover every possible phrasing.
- Microphone capture currently uses the Windows desktop audio device.
- The local general model has no live web access and can still make factual mistakes.
- Authentication, persistence, and production observability are outside this assignment’s scope.

## Demo

[docs/DEMO.md](docs/DEMO.md) contains a short reviewer walkthrough for both modes.
