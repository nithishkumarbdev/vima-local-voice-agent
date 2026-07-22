import { createInterface } from "node:readline";
import { MenuRepository } from "../menu/menuRepository.js";
import { SessionManager } from "../session/sessionManager.js";
import { processTurn } from "../agent/orchestrator.js";
import { transcribe } from "../mocks/stt.js";
import { synthesize } from "../mocks/tts.js";

function main(): void {
  const repo = new MenuRepository();
  const sessions = new SessionManager();
  let session = sessions.createSession();

  console.log("=".repeat(60));
  console.log("Vima Restaurant Order Assistant");
  console.log("=".repeat(60));
  console.log('Type what you would say to the steward, e.g. "what do you have?"');
  console.log('Commands: "summary" for your order so far, "exit" to leave.\n');

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.setPrompt("You: ");
  rl.prompt();

  rl.on("line", (line) => {
    const input = line.trim();
    if (/^(exit|quit)$/i.test(input)) {
      rl.close();
      return;
    }
    if (input.length === 0) {
      rl.prompt();
      return;
    }

    const transcript = transcribe(input);

    const result = processTurn(repo, session.order, session.context, transcript);
    session = sessions.commit(session.sessionId, result.order, result.context);

    const audio = synthesize(result.text);

    console.log(`Steward: ${result.text}`);
    console.log(`  [speech preview: ~${audio.approximateDurationMs}ms]`);
    rl.prompt();
  });

  rl.on("close", () => {
    console.log("\nThanks for stopping by! Session ended.");
    process.exit(0);
  });
}

main();
