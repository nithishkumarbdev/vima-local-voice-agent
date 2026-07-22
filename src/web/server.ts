import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MenuRepository } from "../menu/menuRepository.js";
import { orderTotal } from "../domain/order.js";
import { processTurn } from "../agent/orchestrator.js";
import { SessionManager } from "../session/sessionManager.js";
import { LocalAssistant } from "./localAssistant.js";

const host = "127.0.0.1";
const port = Number.parseInt(process.env.PORT ?? "4173", 10);
const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
const sourcePublicDirectory = path.resolve(process.cwd(), "src", "web", "public");
const compiledPublicDirectory = path.resolve(moduleDirectory, "public");
const publicDirectory = process.cwd().endsWith(`${path.sep}dist`)
  ? compiledPublicDirectory
  : sourcePublicDirectory;

const menu = new MenuRepository();
const sessions = new SessionManager();
const generalAssistant = new LocalAssistant(process.cwd());
let speechCaptureInProgress = false;

const contentTypes: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const server = createServer(async (request, response) => {
  try {
    if (request.method === "POST" && request.url === "/api/session") {
      const session = sessions.createSession();
      generalAssistant.reset(session.sessionId);
      sendJson(response, 201, { sessionId: session.sessionId });
      return;
    }

    if (request.method === "POST" && request.url === "/api/turn") {
      const body = await readJsonBody(request);
      if (!isTurnRequest(body)) {
        sendJson(response, 400, { error: "A sessionId and non-empty input are required." });
        return;
      }

      const session = sessions.getSession(body.sessionId);
      if (!session) {
        sendJson(response, 404, { error: "Session not found. Start a new conversation and try again." });
        return;
      }

      const mode = body.mode ?? "assistant";
      let responseText: string;
      let committed = session;

      if (mode === "restaurant") {
        const result = processTurn(menu, session.order, session.context, body.input.trim());
        committed = sessions.commit(session.sessionId, result.order, result.context);
        responseText = result.text;
      } else {
        responseText = await generalAssistant.answer(session.sessionId, body.input.trim());
      }

      sendJson(response, 200, {
        response: responseText,
        mode,
        order: {
          lines: committed.order.lines,
          totalInPaise: orderTotal(committed.order),
        },
      });
      return;
    }

    if (request.method === "POST" && request.url === "/api/listen") {
      if (speechCaptureInProgress) {
        sendJson(response, 409, { error: "The microphone is already listening." });
        return;
      }

      speechCaptureInProgress = true;
      try {
        const speech = await recognizeLocalSpeech();
        sendJson(response, 200, speech);
      } finally {
        speechCaptureInProgress = false;
      }
      return;
    }

    if (request.method !== "GET") {
      sendJson(response, 405, { error: "Method not allowed." });
      return;
    }

    await serveStatic(request.url ?? "/", response);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected server error.";
    console.error(message);
    if (!response.headersSent) sendJson(response, 500, { error: message });
    else response.end();
  }
});

server.listen(port, host, () => {
  console.log(`Vima local voice assistant running at http://${host}:${port}`);
  console.log("Press Ctrl+C to stop.");
  void generalAssistant.warmup().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Local model warmup failed.";
    console.warn(message);
  });
});

process.once("SIGINT", shutDown);
process.once("SIGTERM", shutDown);

interface TurnRequest {
  readonly sessionId: string;
  readonly input: string;
  readonly mode?: "assistant" | "restaurant";
}

function isTurnRequest(value: unknown): value is TurnRequest {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.sessionId === "string" &&
    candidate.sessionId.length > 0 &&
    typeof candidate.input === "string" &&
    candidate.input.trim().length > 0 &&
    candidate.input.length <= 500 &&
    (candidate.mode === undefined || candidate.mode === "assistant" || candidate.mode === "restaurant")
  );
}

function shutDown(): void {
  generalAssistant.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2_000).unref();
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let length = 0;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += buffer.length;
    if (length > 16_384) throw new Error("Request body is too large.");
    chunks.push(buffer);
  }

  const raw = Buffer.concat(chunks).toString("utf8");
  return JSON.parse(raw) as unknown;
}

async function serveStatic(rawUrl: string, response: ServerResponse): Promise<void> {
  const pathname = new URL(rawUrl, `http://${host}`).pathname;
  const requestedPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.resolve(publicDirectory, `.${decodeURIComponent(requestedPath)}`);

  if (!filePath.startsWith(`${publicDirectory}${path.sep}`)) {
    sendJson(response, 403, { error: "Forbidden." });
    return;
  }

  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error("Not a file");
  } catch {
    sendJson(response, 404, { error: "Not found." });
    return;
  }

  const contentType = contentTypes[path.extname(filePath)] ?? "application/octet-stream";
  response.writeHead(200, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  createReadStream(filePath).pipe(response);
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(body));
}

interface SpeechCaptureResult {
  readonly transcript: string;
  readonly confidence: number;
}

function recognizeLocalSpeech(): Promise<SpeechCaptureResult> {
  if (process.platform !== "win32") {
    return Promise.reject(new Error("Local microphone capture currently requires Windows."));
  }

  const pythonPath = path.resolve(process.cwd(), ".venv", "Scripts", "python.exe");
  const scriptPath = path.resolve(process.cwd(), "scripts", "transcribe_local.py");
  const modelPath = path.resolve(process.cwd(), "models", "faster-whisper-base.en");
  return new Promise((resolve, reject) => {
    const child = spawn(
      pythonPath,
      [scriptPath, modelPath],
      { windowsHide: true }
    );
    const standardOutput: Buffer[] = [];
    const standardError: Buffer[] = [];
    let settled = false;

    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error("I didn't hear anything. Tap the microphone and try again."));
    }, 35_000);

    child.stdout.on("data", (chunk: Buffer) => standardOutput.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => standardError.push(chunk));
    child.on("error", (error) => finish(() => reject(error)));
    child.on("close", (code) => {
      finish(() => {
        const rawOutput = Buffer.concat(standardOutput).toString("utf8").trim();
        const rawError = Buffer.concat(standardError).toString("utf8").trim();
        if (code !== 0) {
          try {
            const parsed = JSON.parse(rawOutput) as { error?: unknown };
            reject(new Error(typeof parsed.error === "string" ? parsed.error : rawError || "Whisper could not access the microphone."));
          } catch {
            reject(new Error(rawError || "Whisper could not access the microphone."));
          }
          return;
        }

        try {
          const parsed = JSON.parse(rawOutput) as { transcript?: unknown; confidence?: unknown; error?: unknown };
          if (typeof parsed.error === "string") {
            reject(new Error(parsed.error));
            return;
          }
          if (typeof parsed.transcript !== "string" || parsed.transcript.trim().length === 0) {
            reject(new Error("I didn't catch that. Please tap the microphone and try again."));
            return;
          }
          resolve({
            transcript: parsed.transcript.trim(),
            confidence: typeof parsed.confidence === "number" ? parsed.confidence : 0,
          });
        } catch {
          reject(new Error("The local Whisper model returned an unreadable response."));
        }
      });
    });

    function finish(callback: () => void): void {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      callback();
    }
  });
}
