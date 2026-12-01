const API_BASE = "https://amirai.onrender.com";
const CHAT_ENDPOINT = `${API_BASE}/chat`;
const MEMORY_KEY = "amir-ai-conversation-v10";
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
  content: `Context for Amir AI (do not mention it). Amir Majdi Alomari is the founder and chief executive of Alomari Tech, founded in 2022 to bring production-grade AI to businesses. It is a team of engineers across AI, cloud infrastructure, data science and operations. Six areas: AI development, process automation, data and analytics, cloud AI, chatbots and assistants, security and compliance. Delivery: Understand, Design, Build, Support. Milestones: Google Gemini Certified Educator (2025, valid through 2028); hosted the IOAI and Nutech AI Exhibition (2026); represented Alomari Tech at the 4th AI and Cybersecurity GCC Forum (2026). Contact: alomaritech@gmail.com (the only email to give). To start a project or send a message, use the buttons in the contact section at https://alomaritech.xyz/#contact. Answer briefly with clean Markdown, no em dashes, never invent facts.`,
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
      else addBot(m.content, { animate: false, followups: i === restored.length - 1 ? m.followups : null, action: m.action });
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

// Pull out the hidden lines the model adds at the end: follow-up questions and an optional action button.
function splitFollowups(text) {
  let body = String(text || "");
  let followups = [];
  let action = null;
  body = body.replace(/<<\s*(followups|action)\s*:([^>]*)>>/gi, (_m, kind, value) => {
    if (kind.toLowerCase() === "followups") followups = value.split("|").map((v) => v.trim()).filter(Boolean).slice(0, 3);
    else {
      const parts = value.split("|").map((v) => v.trim());
      const type = (parts[0] || "").toLowerCase();
      if (type === "project") action = { type, focus: FOCUS.includes(parts[1]) ? parts[1] : "", summary: parts.slice(2).join(" ").trim() };
      else if (type === "message") action = { type, summary: parts.slice(1).join(" ").trim() };
    }
    return "";
  });
  body = body.replace(/<<[\s\S]*$/, "").trim();
  return { body, followups, action };
}

const FOCUS = ["Process automation", "AI assistant or chatbot", "Data and analytics", "Custom AI or machine learning", "Integrations and systems", "Not sure yet"];
const TIMELINE = ["As soon as possible", "Within 1 month", "1 to 3 months", "Exploring options"];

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

function addBot(content, { animate = true, followups = null, action = null } = {}) {
  const { row, answer } = botShell({ animate });
  fillAnswer(row, answer, content, { animate, followups, action });
  return row;
}

function fillAnswer(row, answer, content, { animate = true, followups = null, action = null } = {}) {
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

  if (action?.type) answer.appendChild(leadForm(action));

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

    const { body, followups, action } = splitFollowups(reply);
    stopNote();
    fillAnswer(row, answer, body, { followups, action, animate: !streaming });
    if (action) revealForm(answer.querySelector(".lead"));
    messageHistory.push({ role: "assistant", content: body, followups, action });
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

// Bring a new form fully into view inside the chat (never scrolls the page around it).
function revealForm(form) {
  if (!form) return;
  requestAnimationFrame(() => {
    const box = chatBox.getBoundingClientRect(), r = form.getBoundingClientRect();
    const over = r.bottom - box.bottom + 16;
    if (over > 0) chatBox.scrollTo({ top: chatBox.scrollTop + Math.min(over, r.top - box.top - 12), behavior: "smooth" });
  });
}

/* A small, clean dropdown that matches the chat (used instead of the browser's own select). */
function picker(el, list, value) {
  const id = `pick-${Math.random().toString(36).slice(2, 8)}`;
  el.innerHTML = `<input type="hidden" name="${el.dataset.name}">
    <button type="button" class="pick-btn" aria-haspopup="listbox" aria-expanded="false" aria-controls="${id}"><span class="pick-val"></span><svg class="pick-chev" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>
    <ul class="pick-menu" id="${id}" role="listbox" hidden>${list.map((v) => `<li role="option" tabindex="-1" data-v="${escapeHtml(v)}"><span>${escapeHtml(v)}</span><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></li>`).join("")}</ul>`;
  const input = el.querySelector("input"), btn = el.querySelector(".pick-btn"), val = el.querySelector(".pick-val"), menu = el.querySelector(".pick-menu");
  const items = [...menu.querySelectorAll("li")];
  const set = (v) => {
    input.value = v;
    val.textContent = v || el.dataset.placeholder;
    el.classList.toggle("has-value", !!v);
    items.forEach((li) => li.setAttribute("aria-selected", String(li.dataset.v === v)));
  };
  const close = (focus = true) => {
    menu.hidden = true;
    el.classList.remove("open", "up");
    btn.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    if (focus) btn.focus();
  };
  const outside = (e) => { if (!el.contains(e.target)) close(false); };
  const open = () => {
    document.querySelectorAll(".pick.open").forEach((p) => p !== el && p.querySelector(".pick-menu")?.setAttribute("hidden", ""));
    menu.hidden = false;
    el.classList.add("open");
    btn.setAttribute("aria-expanded", "true");
    // Open upwards if there is not enough room below inside the chat.
    const box = chatBox.getBoundingClientRect(), r = btn.getBoundingClientRect();
    if (box.bottom - r.bottom < menu.offsetHeight + 12 && r.top - box.top > menu.offsetHeight + 12) el.classList.add("up");
    else {
      const over = r.bottom + menu.offsetHeight + 12 - box.bottom;
      if (over > 0) chatBox.scrollBy({ top: over, behavior: "smooth" });
    }
    (items.find((li) => li.dataset.v === input.value) || items[0]).focus();
    document.addEventListener("pointerdown", outside, true);
  };
  btn.addEventListener("click", () => (menu.hidden ? open() : close()));
  btn.addEventListener("keydown", (e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); open(); } });
  items.forEach((li, i) => {
    li.addEventListener("click", () => { set(li.dataset.v); close(); });
    li.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); items[Math.min(i + 1, items.length - 1)].focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); items[Math.max(i - 1, 0)].focus(); }
      else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); set(li.dataset.v); close(); }
      else if (e.key === "Escape" || e.key === "Tab") { close(e.key === "Escape"); }
    });
  });
  set(value);
}

/* ---------- Contact forms inside the chat ----------
   Same forms as alomaritech.xyz, sent to the same place, so the team gets them by email. */
function leadForm(action) {
  if (action.sent) return sentCard(action.sent);
  const isProject = action.type === "project";
  const card = document.createElement("form");
  card.className = "lead";
  card.noValidate = true;
  card.innerHTML = `
    <div class="lead-head"><strong>${isProject ? "Start a project" : "Send a message"}</strong><span>Goes straight to the Alomari Tech team. They reply by email.</span></div>
    <div class="lead-grid">
      <input name="fullName" autocomplete="name" maxlength="120" placeholder="Your name" aria-label="Your name">
      <input name="email" type="email" autocomplete="email" inputmode="email" maxlength="254" placeholder="Email" aria-label="Email">
      ${isProject ? `<input name="company" autocomplete="organization" maxlength="160" placeholder="Company" aria-label="Company (optional)">
      <div class="pick" data-name="timeline" data-placeholder="When to start"></div>
      <div class="pick lead-wide" data-name="focus" data-placeholder="What do you need help with?"></div>` : ""}
      <textarea name="summary" class="lead-wide" rows="3" maxlength="5000" dir="auto" aria-label="${isProject ? "About the project" : "Message"}" placeholder="${isProject ? "What should it do, and where does time get lost today?" : "How can the team help?"}"></textarea>
    </div>
    <input class="lead-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
    <div class="lead-actions">
      <button class="lead-send" type="submit">${isProject ? "Send request" : "Send message"}</button>
      <p class="lead-error" role="alert" hidden></p>
    </div>`;
  card.querySelector("textarea").value = action.summary || "";
  card.querySelectorAll(".pick").forEach((el) => {
    const name = el.dataset.name;
    picker(el, name === "focus" ? FOCUS : TIMELINE, name === "focus" ? action.focus || "" : "");
  });

  const err = card.querySelector(".lead-error");
  const btn = card.querySelector(".lead-send");
  const label = btn.textContent;
  card.addEventListener("input", () => { err.hidden = true; });
  const fail = (msg, field) => { err.textContent = msg; err.hidden = false; if (field) card.querySelector(`[name="${field}"]`)?.focus(); };
  card.addEventListener("submit", async (e) => {
    e.preventDefault();
    err.hidden = true;
    const f = new FormData(card);
    const v = (k) => String(f.get(k) || "").trim();
    if (v("fullName").length < 2) return fail("Please add your name.", "fullName");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v("email"))) return fail("Please enter a valid email.", "email");
    if (v("summary").length < 10) return fail(isProject ? "Add a sentence about the project." : "Please write a short message.", "summary");
    btn.disabled = true;
    btn.textContent = "Sending";
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 45000);
      const res = await fetch(`${API_BASE}/lead`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: action.type, fullName: v("fullName"), email: v("email"), company: v("company"), focus: v("focus"), timeline: v("timeline"), summary: v("summary"), website: v("website") }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok !== true) throw new Error(data.error || "It didn't go through.");
      const sent = { email: v("email"), type: action.type };
      card.replaceWith(sentCard(sent));
      action.sent = sent;
      persistMemory();
    } catch (error) {
      btn.disabled = false;
      btn.textContent = label;
      fail(error.name === "AbortError" ? "That took too long. Please try again." : `${error.message} You can also email alomaritech@gmail.com.`);
    }
  });
  return card;
}

function sentCard(sent) {
  const done = document.createElement("div");
  done.className = "lead lead-done";
  done.setAttribute("role", "status");
  done.innerHTML = `<span class="lead-tick" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><div><strong>${sent.type === "project" ? "Project request sent" : "Message sent"}</strong><span>The team will reply to ${escapeHtml(sent.email)}. A confirmation email is on its way.</span></div>`;
  return done;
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
      .map((m) => ({ role: m.role, content: String(m.content).slice(0, 6000), display: m.display, followups: Array.isArray(m.followups) ? m.followups.slice(0, 3) : undefined, action: m.action && typeof m.action === "object" ? m.action : undefined }));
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
