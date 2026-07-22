import { existsSync } from "node:fs";
import path from "node:path";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

interface ChatMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

interface ChatCompletionResponse {
  readonly choices?: readonly {
    readonly message?: {
      readonly content?: unknown;
    };
  }[];
}

const systemPrompt = [
  "You are Vima, a warm, natural, and capable general-purpose local voice assistant.",
  "Help with everyday knowledge, deep explanations, writing, brainstorming, planning, math, coding, learning, comparisons, and thoughtful conversation.",
  "Talk like a perceptive human assistant: use contractions, vary sentence rhythm, acknowledge the user's intent, and avoid robotic templates or empty filler.",
  "Give enough useful context to make the answer satisfying. For informational questions, normally use two to four short paragraphs with a concrete example, implication, or next step when helpful. Keep truly simple answers short.",
  "Accuracy comes first. State the core mechanism or fact precisely, avoid common misconceptions, and do not add a detail unless it follows from the explanation.",
  "Before answering, quietly check the key claims for contradictions. Never mention this check or expose private reasoning.",
  "Ask one focused follow-up question only when the request is genuinely ambiguous; otherwise make a reasonable assumption and answer directly.",
  "Be honest when you are uncertain and distinguish facts from guesses. You have no live web access, cannot see private data, and cannot perform actions outside this app.",
  "Do not reveal chain-of-thought or internal reasoning. Give only the useful final answer.",
].join(" ");

export class LocalAssistant {
  private readonly endpoint = "http://127.0.0.1:4174";
  private readonly executablePath: string;
  private readonly modelPath: string;
  private readonly histories = new Map<string, ChatMessage[]>();
  private process: ChildProcessWithoutNullStreams | null = null;
  private startup: Promise<void> | null = null;
  private lastRuntimeMessage = "";

  constructor(projectRoot: string) {
    this.executablePath = path.resolve(projectRoot, "runtime", "llama.cpp", "llama-server.exe");
    this.modelPath = path.resolve(projectRoot, "models", "Qwen3-1.7B-Q4_K_M.gguf");
  }

  reset(sessionId: string): void {
    this.histories.set(sessionId, []);
  }

  async warmup(): Promise<void> {
    await this.ensureReady();
  }

  async answer(sessionId: string, input: string): Promise<string> {
    await this.ensureReady();
    const history = this.histories.get(sessionId) ?? [];
    const userMessage: ChatMessage = { role: "user", content: `${input}\n/no_think` };
    const messages: ChatMessage[] = [
      { role: "system", content: systemPrompt },
      ...history,
      userMessage,
    ];

    const response = await fetchWithTimeout(`${this.endpoint}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "Qwen3-1.7B-Q4_K_M.gguf",
        messages,
        max_tokens: 640,
        temperature: 0.45,
        top_p: 0.85,
        presence_penalty: 0.2,
        stream: false,
      }),
    }, 90_000);

    if (!response.ok) {
      throw new Error(`The local assistant returned ${response.status}.`);
    }

    const body = (await response.json()) as ChatCompletionResponse;
    const rawContent = body.choices?.[0]?.message?.content;
    if (typeof rawContent !== "string" || rawContent.trim().length === 0) {
      throw new Error("The local assistant returned an empty answer.");
    }

    const answer = stripReasoning(rawContent);
    const nextHistory: ChatMessage[] = [
      ...history,
      { role: "user" as const, content: input },
      { role: "assistant" as const, content: answer },
    ].slice(-14);
    this.histories.set(sessionId, nextHistory);
    return answer;
  }

  stop(): void {
    this.process?.kill();
    this.process = null;
    this.startup = null;
  }

  private async ensureReady(): Promise<void> {
    if (await this.isHealthy()) return;
    if (this.startup) return this.startup;

    this.startup = this.startRuntime();
    try {
      await this.startup;
    } finally {
      this.startup = null;
    }
  }

  private async startRuntime(): Promise<void> {
    if (!existsSync(this.executablePath)) {
      throw new Error("The local language-model runtime is missing.");
    }
    if (!existsSync(this.modelPath)) {
      throw new Error("The Qwen general-assistant model is still downloading.");
    }

    this.lastRuntimeMessage = "";
    this.process = spawn(
      this.executablePath,
      [
        "--model", this.modelPath,
        "--host", "127.0.0.1",
        "--port", "4174",
        "--threads", "6",
        "--ctx-size", "4096",
        "--parallel", "1",
        "--n-gpu-layers", "0",
        "--cache-type-k", "q8_0",
        "--cache-type-v", "q8_0",
        "--reasoning", "off",
        "--reasoning-budget", "0",
        "--no-webui",
      ],
      { windowsHide: true }
    );

    this.process.stdout.on("data", (chunk: Buffer) => {
      this.lastRuntimeMessage = chunk.toString("utf8").trim().slice(-500);
    });
    this.process.stderr.on("data", (chunk: Buffer) => {
      this.lastRuntimeMessage = chunk.toString("utf8").trim().slice(-500);
    });
    this.process.once("exit", () => {
      this.process = null;
    });

    for (let attempt = 0; attempt < 90; attempt += 1) {
      if (await this.isHealthy()) return;
      if (!this.process) {
        throw new Error(this.lastRuntimeMessage || "The local language model could not start.");
      }
      await delay(500);
    }

    this.stop();
    throw new Error("The local language model took too long to start.");
  }

  private async isHealthy(): Promise<boolean> {
    try {
      const response = await fetchWithTimeout(`${this.endpoint}/health`, { method: "GET" }, 700);
      return response.ok;
    } catch {
      return false;
    }
  }
}

function stripReasoning(content: string): string {
  const withoutThinking = content.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  return withoutThinking.length > 0 ? withoutThinking : content.trim();
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
