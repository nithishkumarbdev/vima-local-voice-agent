const micButton = document.querySelector("#micButton");
const voiceStatus = document.querySelector("#voiceStatus");
const voiceHint = document.querySelector("#voiceHint");
const conversation = document.querySelector("#conversation");
const orderLines = document.querySelector("#orderLines");
const orderTotal = document.querySelector("#orderTotal");
const itemCount = document.querySelector("#itemCount");
const textForm = document.querySelector("#textForm");
const textInput = document.querySelector("#textInput");
const newSessionButton = document.querySelector("#newSession");
const soundToggle = document.querySelector("#soundToggle");
const modeButtons = document.querySelectorAll("[data-assistant-mode]");

let sessionId = "";
let busy = false;
let assistantMode = "assistant";

micButton.addEventListener("click", () => {
  if (busy) return;
  window.speechSynthesis?.cancel();
  void listenLocally();
});

textForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const input = textInput.value.trim();
  if (!input) return;
  textInput.value = "";
  void sendTurn(input);
});

document.querySelectorAll("[data-prompt]").forEach((button) => {
  button.addEventListener("click", () => {
    const prompt = button.dataset.prompt;
    const promptMode = button.dataset.promptMode;
    if (promptMode) setAssistantMode(promptMode);
    if (prompt) void sendTurn(prompt);
  });
});

modeButtons.forEach((button) => {
  button.addEventListener("click", () => setAssistantMode(button.dataset.assistantMode));
});

newSessionButton.addEventListener("click", () => void startSession(true));

soundToggle.addEventListener("change", () => {
  if (!soundToggle.checked) window.speechSynthesis?.cancel();
});

void startSession(false);

async function startSession(resetTranscript) {
  setBusy(true, "Starting your local assistant…");
  try {
    const response = await fetch("/api/session", { method: "POST" });
    const data = await readResponse(response);
    sessionId = data.sessionId;
    renderOrder({ lines: [], totalInPaise: 0 });
    if (resetTranscript) {
      conversation.replaceChildren();
      appendMessage("steward", "Fresh conversation. What would you like help with?");
      speak("Fresh conversation. What would you like help with?");
    }
    voiceStatus.textContent = "Tap to speak";
    voiceHint.textContent = "Whisper speech · Qwen 1.7B · fully local";
  } catch (error) {
    showError(error);
  } finally {
    setBusy(false);
  }
}

async function sendTurn(input) {
  if (busy || !sessionId) return;
  appendMessage("customer", input);
  setBusy(true, assistantMode === "restaurant" ? "Restaurant tools are working…" : "Local assistant is thinking…");

  try {
    const response = await fetch("/api/turn", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, input, mode: assistantMode }),
    });
    const data = await readResponse(response);
    appendMessage("steward", data.response);
    renderOrder(data.order);
    speak(data.response);
    voiceStatus.textContent = "Tap to speak";
    voiceHint.textContent = "I’m ready for your next request";
  } catch (error) {
    showError(error);
  } finally {
    setBusy(false);
  }
}

async function listenLocally() {
  setListening(true);
  setBusy(true);
  voiceStatus.textContent = "Listening…";
  voiceHint.textContent = "Speak naturally—Whisper stops after a short silence";

  try {
    const response = await fetch("/api/listen", { method: "POST" });
    const data = await readResponse(response);
    const transcript = data.transcript.trim();
    voiceStatus.textContent = "Got it";
    voiceHint.textContent = `“${transcript}”`;
    setBusy(false);
    setListening(false);
    await sendTurn(transcript);
  } catch (error) {
    setBusy(false);
    setListening(false);
    showError(error);
  }
}

function setListening(listening) {
  micButton.classList.toggle("listening", listening);
  micButton.setAttribute("aria-label", listening ? "Listening for voice input" : "Start voice input");
  if (listening) {
    voiceStatus.textContent = "Listening…";
    voiceHint.textContent = "Ask anything, then pause briefly";
  }
}

function setAssistantMode(mode) {
  if (mode !== "assistant" && mode !== "restaurant") return;
  assistantMode = mode;
  modeButtons.forEach((button) => {
    const active = button.dataset.assistantMode === mode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  voiceStatus.textContent = mode === "restaurant" ? "Restaurant mode" : "General assistant";
  voiceHint.textContent = mode === "restaurant"
    ? "Menu questions and order changes use verified restaurant tools"
    : "Natural, detailed answers come from local Qwen 1.7B";
}

function setBusy(nextBusy, label) {
  busy = nextBusy;
  micButton.disabled = nextBusy;
  textInput.disabled = nextBusy;
  if (nextBusy && label) {
    voiceStatus.textContent = label;
    voiceHint.textContent = "Just a moment";
  }
}

function appendMessage(speaker, text) {
  const article = document.createElement("article");
  article.className = `message ${speaker}-message`;

  if (speaker === "steward") {
    const avatar = document.createElement("div");
    avatar.className = "avatar";
    avatar.textContent = "VA";
    article.append(avatar);
  }

  const content = document.createElement("div");
  const label = document.createElement("span");
  label.textContent = speaker === "steward" ? "Vima" : "You";
  const paragraph = document.createElement("p");
  paragraph.textContent = text;
  content.append(label, paragraph);
  article.append(content);
  conversation.append(article);
  conversation.scrollTo({ top: conversation.scrollHeight, behavior: "smooth" });
}

function renderOrder(order) {
  orderLines.replaceChildren();
  const totalQuantity = order.lines.reduce((sum, line) => sum + line.quantity, 0);
  itemCount.textContent = `${totalQuantity} ${totalQuantity === 1 ? "item" : "items"}`;
  orderTotal.textContent = formatCurrency(order.totalInPaise);

  if (order.lines.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-order";
    empty.textContent = "Your selections will appear here.";
    orderLines.append(empty);
    return;
  }

  order.lines.forEach((line) => {
    const row = document.createElement("div");
    row.className = "order-line";
    const description = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = line.itemName;
    const quantity = document.createElement("small");
    quantity.textContent = `${line.quantity} × ${formatCurrency(line.unitPriceInPaise)}`;
    const price = document.createElement("span");
    price.textContent = formatCurrency(line.quantity * line.unitPriceInPaise);
    description.append(name, quantity);
    row.append(description, price);
    orderLines.append(row);
  });
}

function speak(text) {
  if (!soundToggle.checked || !("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "en-IN";
  utterance.rate = 1.02;
  utterance.pitch = 0.96;
  window.speechSynthesis.speak(utterance);
}

function formatCurrency(paise) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(paise / 100);
}

async function readResponse(response) {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "The steward could not respond.");
  return body;
}

function showError(error) {
  const message = error instanceof Error ? error.message : "Something went wrong.";
  appendMessage("steward", `Sorry—${message}`);
  voiceStatus.textContent = "Something went wrong";
  voiceHint.textContent = "Try again in a moment";
}
