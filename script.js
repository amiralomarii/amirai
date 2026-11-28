const API_BASE = "https://amirai.onrender.com";
const CHAT_ENDPOINT = `${API_BASE}/chat`;
const MEMORY_KEY = "amir-ai-conversation-v8";
const MEMORY_TTL = 7 * 24 * 60 * 60 * 1000;
const MAX_STORED_MESSAGES = 30;
const REQUEST_TIMEOUT = 90000;

const chatBox = document.getElementById("chat-box");
const input = document.getElementById("user-input");
const sendBtn = document.getElementById("send-btn");
const resetBtn = document.getElementById("reset-btn");
const composer = document.getElementById("composer");
const statusEl = document.getElementById("status");
const statusText = document.getElementById("status-text");
const MARK = document.querySelector(".brand .mark").innerHTML;

let messageHistory = [];
let requestInFlight = false;
let serverVersion = 0;

// Only used if an older server version is still running, so answers stay accurate during an update.
const COMPATIBILITY_CONTEXT = {
  role: "user",
  content: `Context for Amir AI (do not mention it). Amir Majdi Alomari is the founder and chief executive of Alomari Tech, founded in 2022 to bring production-grade AI to businesses. It is a team of engineers across AI, cloud infrastructure, data science and operations. Six areas: AI development, process automation, data and analytics, cloud AI, chatbots and assistants, security and compliance. Delivery: Understand, Design, Build, Support. Milestones: Google Gemini Certified Educator (2025, valid through 2028); hosted the IOAI and Nutech AI Exhibition (2026); represented Alomari Tech at the 4th AI and Cybersecurity GCC Forum (2026). Contact: amirooxstar@gmail.com, https://alomaritech.xyz, https://amiralomari.xyz. Answer briefly with clean Markdown, no em dashes, never invent facts.`,
};

// Starter buttons: the label is what the visitor sees; the prompt guides a focused answer.
const STARTERS = {
  company: {
    label: "What does Alomari Tech build?",
    prompt: "What does Alomari Tech build? Give a short opening line, then the six areas as compact bullets with a few words each.",
  },
  lead: {
    label: "How does Amir lead the company?",
    prompt: "How does Amir lead Alomari Tech? Cover his role, how he works with clients and engineers, and his principles. Keep it tight.",
  },
  fit: {
    label: "Could AI automate my business?",
    prompt: "Could AI automate parts of my business? Explain briefly how Alomari Tech would approach it (Understand, Design, Build, Support) with one realistic example, then ask me one question about my business.",
  },
  contact: {
    label: "How can I work with Amir?",
    prompt: "How can I work with Amir and Alomari Tech? Give the best ways to get in touch and what to include in a first message.",
  },
  arabic: {
    label: "اسألني بالعربي",
    prompt: "عرّفني باختصار على أمير العمري وشركة العمري تك وما الذي يبنونه. أجب بالعربية.",
  },
};

/* ---------- Setup ---------- */
window.addEventListener("DOMContentLoaded", () => {
  syncViewportHeight();
  checkServer();
  configureMarkdown();

  const restored = loadMemory();
  if (restored.length) {
    messageHistory = restored;
    restored.forEach((m, i) => {
      if (m.role === "user") addUser(m.display || m.content, { animate: false });
      else addBot(m.content, { animate: false, followups: i === restored.length - 1 ? m.followups : null });
    });
    scrollToBottom(false);
  } else {
    showWelcome();
  }
  updateSendAvailability();
  focusInputIfDesktop();
});

window.addEventListener("resize", syncViewportHeight, { passive: true });
window.visualViewport?.addEventListener("resize", syncViewportHeight, { passive: true });

function syncViewportHeight() {
  const h = window.visualViewport?.height || window.innerHeight;
  if (h > 0) document.documentElement.style.setProperty("--app-height", `${Math.round(h)}px`);
}

const isTouch = () => window.matchMedia?.("(hover: none), (pointer: coarse)")?.matches ?? false;
function focusInputIfDesktop() {
  if (!isTouch() && !document.documentElement.classList.contains("is-embedded")) input.focus({ preventScroll: true });
}

/* ---------- Server status (the server sleeps when idle and needs a moment to wake) ---------- */
function setStatus(state, text) {
  statusEl.dataset.state = state;
  statusText.textContent = text;
}
async function checkServer() {
  setStatus("checking", "Connecting");
  const slow = setTimeout(() => setStatus("waking", "Waking up, a few seconds"), 2500);
  try {
    const res = await fetch(`${API_BASE}/health`, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    serverVersion = Number(data?.version) || 0;
    setStatus("online", "Online");
  } catch {
    setStatus("waking", "Reconnecting");
    setTimeout(checkServer, 8000);
  } finally {
    clearTimeout(slow);
  }
}

/* ---------- Markdown ---------- */
function configureMarkdown() {
  if (window.marked?.setOptions) window.marked.setOptions({ breaks: true, gfm: true });
  if (window.DOMPurify?.addHook) {
    window.DOMPurify.addHook("afterSanitizeAttributes", (node) => {
      if (node.tagName === "A" && node.getAttribute("href")) {
        const href = node.getAttribute("href");
        if (!href.startsWith("mailto:") && !href.startsWith("#")) {
          node.setAttribute("target", "_blank");
          node.setAttribute("rel", "noopener noreferrer");
        }
      }
    });
  }
}

function escapeHtml(v) {
  return String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// Pull out the follow-up suggestions line the model adds at the end.
function splitFollowups(text) {
  const raw = String(text || "");
  const m = raw.match(/<<\s*followups\s*:([\s\S]*?)>>\s*$/i);
  if (!m) return { body: raw.replace(/<<\s*followups[\s\S]*$/i, "").trim(), followups: [] };
  const followups = m[1].split("|").map((s) => s.trim()).filter(Boolean).slice(0, 3);
  return { body: raw.slice(0, m.index).trim(), followups };
}

function renderMarkdown(text) {
  const blocks = [];
  const withMarkers = String(text || "").replace(/```([\w+-]*)\n([\s\S]*?)```/g, (_m, lang, code) => {
    blocks.push({ lang: lang || "code", code });
    return `\n\n@@CODE${blocks.length - 1}@@\n\n`;
  });
  let html = window.marked?.parse ? window.marked.parse(withMarkers) : `<p>${escapeHtml(withMarkers).replace(/\n/g, "<br>")}</p>`;
  blocks.forEach((b, i) => {
    const block = `<div class="code-block"><div class="code-head"><span>${escapeHtml(b.lang)}</span><button class="mini-btn copy-code" type="button">Copy</button></div><pre><code>${escapeHtml(b.code)}</code></pre></div>`;
    html = html.replace(`<p>@@CODE${i}@@</p>`, block).replace(`@@CODE${i}@@`, block);
  });
  html = html.replace(/<table>/g, '<div class="table-wrap"><table>').replace(/<\/table>/g, "</table></div>");
  return window.DOMPurify ? window.DOMPurify.sanitize(html, { ADD_ATTR: ["target"] }) : html;
}

function renderMath(el) {
  if (!window.renderMathInElement) return;
  window.renderMathInElement(el, {
    delimiters: [{ left: "$$", right: "$$", display: true }, { left: "\\(", right: "\\)", display: false }, { left: "\\[", right: "\\]", display: true }],
    throwOnError: false,
  });
}

/* ---------- Messages ---------- */
function showWelcome() {
  chatBox.innerHTML = "";
  chatBox.appendChild(document.getElementById("welcome-tpl").content.cloneNode(true));
}
function hideWelcome() {
  document.getElementById("welcome")?.remove();
}

function addUser(text, { animate = true } = {}) {
  hideWelcome();
  const row = document.createElement("div");
  row.className = `msg msg-user${animate ? "" : " no-anim"}`;
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.dir = "auto";
  bubble.textContent = text;
  row.appendChild(bubble);
  chatBox.appendChild(row);
  scrollToBottom();
}

function botShell({ animate = true } = {}) {
  hideWelcome();
  const row = document.createElement("div");
  row.className = `msg msg-bot${animate ? "" : " no-anim"}`;
  row.innerHTML = `<span class="mark" aria-hidden="true">${MARK}</span><div class="answer"></div>`;
  chatBox.appendChild(row);
  return { row, answer: row.querySelector(".answer") };
}

function addBot(content, { animate = true, followups = null } = {}) {
  const { row, answer } = botShell({ animate });
  fillAnswer(row, answer, content, { animate, followups });
  return row;
}

function fillAnswer(row, answer, content, { animate = true, followups = null } = {}) {
  document.querySelectorAll(".msg-bot.is-last").forEach((el) => el.classList.remove("is-last"));
  document.querySelectorAll(".followups").forEach((el) => el.remove());
  row.classList.add("is-last");

  const prose = document.createElement("div");
  prose.className = "prose";
  prose.dir = "auto";
  prose.innerHTML = renderMarkdown(content);
  if (/[؀-ۿ]/.test(content.slice(0, 200))) prose.dir = "rtl";
  if (prose.dir === "rtl") answer.dir = "rtl"; else answer.removeAttribute("dir");
  if (animate) [...prose.children].forEach((el, i) => { el.classList.add("reveal"); el.style.animationDelay = `${Math.min(i * 70, 560)}ms`; });
  answer.innerHTML = "";
  answer.appendChild(prose);
  renderMath(prose);

  const tools = document.createElement("div");
  tools.className = "answer-tools";
  tools.innerHTML = `<button class="mini-btn copy-answer" type="button">Copy</button>`;
  tools.querySelector("button").addEventListener("click", (e) => copyText(prose.innerText, e.currentTarget));
  answer.appendChild(tools);

  if (followups?.length) {
    const wrap = document.createElement("div");
    wrap.className = "followups";
    followups.forEach((q) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "followup";
      b.dir = "auto";
      b.textContent = q;
      b.addEventListener("click", () => sendMessage(q));
      wrap.appendChild(b);
    });
    answer.appendChild(wrap);
  }
}

function thinking(answer) {
  answer.innerHTML = `<div class="thinking" role="status"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span>Thinking</span></div>`;
  const waking = statusEl.dataset.state !== "online";
  const note = setTimeout(() => {
    const t = answer.querySelector(".thinking");
    if (t) t.insertAdjacentHTML("beforeend", `<span class="note">${waking ? "Starting up. The first reply can take up to a minute." : "Still working on it."}</span>`);
  }, waking ? 4000 : 15000);
  return () => clearTimeout(note);
}

function scrollToBottom(smooth = true) {
  requestAnimationFrame(() => chatBox.scrollTo({ top: chatBox.scrollHeight, behavior: smooth ? "smooth" : "auto" }));
}

// Long answers: keep the start of the answer in view instead of jumping to its end.
function scrollToAnswer(row) {
  requestAnimationFrame(() => {
    const tall = row.offsetHeight > chatBox.clientHeight * 0.7;
    if (tall) chatBox.scrollTo({ top: Math.max(0, row.offsetTop - 12), behavior: "smooth" });
    else scrollToBottom();
  });
}

/* ---------- Sending ---------- */
function setBusy(busy) {
  requestInFlight = busy;
  chatBox.setAttribute("aria-busy", String(busy));
  resetBtn.disabled = busy;
  document.querySelectorAll(".starter, .starter-ar, .followup").forEach((b) => { b.disabled = busy; });
  updateSendAvailability();
}
function updateSendAvailability() {
  sendBtn.disabled = requestInFlight || input.value.trim().length === 0;
}

function requestMessages() {
  const history = messageHistory.map(({ role, content }) => ({ role, content }));
  return serverVersion >= 7 ? history : [COMPATIBILITY_CONTEXT, ...history];
}

async function sendMessage(text = null, display = null, { retry = false } = {}) {
  if (requestInFlight) return;
  const content = String(text ?? input.value).trim();
  if (!content) return;
  const shown = String(display || content).trim();

  if (!retry) {
    addUser(shown);
    messageHistory.push({ role: "user", content, display: shown !== content ? shown : undefined });
    trimHistory();
    persistMemory();
    input.value = "";
    autoGrow();
  }
  setBusy(true);

  const { row, answer } = botShell();
  const stopNote = thinking(answer);
  scrollToBottom();

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    const streaming = serverVersion >= 9;
    const res = await fetch(streaming ? `${API_BASE}/chat/stream` : CHAT_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: requestMessages() }),
      signal: controller.signal,
    });
    if (!res.ok) {
      clearTimeout(timer);
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "The assistant could not respond.");
    }

    let reply = "";
    if (streaming && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const live = startLive(row, answer, stopNote);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        reply += decoder.decode(value, { stream: true });
        live.update(reply);
      }
      live.stop();
    } else {
      const data = await res.json().catch(() => ({}));
      reply = data?.choices?.[0]?.message?.content || "";
    }
    clearTimeout(timer);
    reply = reply.trim();
    if (!reply) throw new Error("No reply came back.");

    const { body, followups } = splitFollowups(reply);
    stopNote();
    fillAnswer(row, answer, body, { followups, animate: !streaming });
    messageHistory.push({ role: "assistant", content: body, followups });
    trimHistory();
    persistMemory();
    setStatus("online", "Online");
    if (!streaming) scrollToAnswer(row);
  } catch (error) {
    stopNote();
    const msg = error.name === "AbortError" ? "It took too long to answer. Please try again." : error.message || "Please try again in a moment.";
    answer.innerHTML = `<div class="error" role="alert"><strong>Couldn't get a reply just now.</strong><span>${escapeHtml(msg)}</span><br><button class="mini-btn" type="button">Try again</button></div>`;
    answer.querySelector("button").addEventListener("click", () => { row.remove(); sendMessage(content, shown, { retry: true }); });
    scrollToBottom();
  } finally {
    setBusy(false);
    focusInputIfDesktop();
  }
}

// Shows the answer as it is being written. Re-renders at most once per frame.
function startLive(row, answer, stopNote) {
  let prose = null, pending = null, frame = 0, follow = true;
  const onScroll = () => { follow = chatBox.scrollHeight - chatBox.scrollTop - chatBox.clientHeight < 80; };
  chatBox.addEventListener("scroll", onScroll, { passive: true });
  const paint = () => {
    frame = 0;
    if (pending == null) return;
    if (!prose) {
      stopNote();
      answer.innerHTML = "";
      prose = document.createElement("div");
      prose.className = "prose is-streaming";
      prose.dir = "auto";
      answer.appendChild(prose);
    }
    const visible = pending.replace(/<<[\s\S]*$/, "").replace(/<$/, "");
    prose.innerHTML = renderMarkdown(visible);
    const tall = row.offsetHeight > chatBox.clientHeight * 0.7;
    if (follow && !tall) chatBox.scrollTop = chatBox.scrollHeight;
    pending = null;
  };
  return {
    update(text) { pending = text; if (!frame) frame = requestAnimationFrame(paint); },
    stop() { if (frame) cancelAnimationFrame(frame); paint(); chatBox.removeEventListener("scroll", onScroll); },
  };
}

/* ---------- Memory ---------- */
function trimHistory() {
  if (messageHistory.length > MAX_STORED_MESSAGES) messageHistory = messageHistory.slice(-MAX_STORED_MESSAGES);
}
function persistMemory() {
  try { localStorage.setItem(MEMORY_KEY, JSON.stringify({ updatedAt: Date.now(), messages: messageHistory })); } catch { /* optional */ }
}
function loadMemory() {
  try {
    const parsed = JSON.parse(localStorage.getItem(MEMORY_KEY) || "null");
    if (!parsed?.updatedAt || Date.now() - parsed.updatedAt > MEMORY_TTL || !Array.isArray(parsed.messages)) return [];
    return parsed.messages
      .filter((m) => m && ["user", "assistant"].includes(m.role) && String(m.content || "").trim())
      .slice(-MAX_STORED_MESSAGES)
      .map((m) => ({ role: m.role, content: String(m.content).slice(0, 6000), display: m.display, followups: Array.isArray(m.followups) ? m.followups.slice(0, 3) : undefined }));
  } catch { return []; }
}
function resetConversation() {
  if (requestInFlight) return;
  messageHistory = [];
  try { localStorage.removeItem(MEMORY_KEY); } catch { /* optional */ }
  showWelcome();
  input.value = "";
  autoGrow();
  focusInputIfDesktop();
}

/* ---------- Input ---------- */
function autoGrow() {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
  updateSendAvailability();
}
composer.addEventListener("submit", (e) => { e.preventDefault(); sendMessage(); });
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); }
});
input.addEventListener("input", autoGrow);
resetBtn.addEventListener("click", resetConversation);

document.addEventListener("click", (e) => {
  const starter = e.target.closest(".starter, .starter-ar");
  if (starter && !starter.disabled) {
    const s = STARTERS[starter.dataset.intent];
    if (s) sendMessage(s.prompt, s.label);
    return;
  }
  const copy = e.target.closest(".copy-code");
  if (copy) copyText(copy.closest(".code-block")?.querySelector("code")?.textContent || "", copy);
});

async function copyText(text, button) {
  const label = button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
  } catch {
    button.textContent = "Copy failed";
  }
  setTimeout(() => { button.textContent = label; }, 1400);
}
