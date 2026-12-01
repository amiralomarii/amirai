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
      else addBot(m.content, { animate: false, followups: i === restored.length - 1 ? m.followups : null, action: m.action, ideas: m.ideas, stories: m.stories, entry: m });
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
    voice.update();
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
  let action = null, ideas = null, stories = null;
  body = body.replace(/<<\s*(followups|action|ideas|stories)\s*:([^>]*)>>/gi, (_m, kind, value) => {
    const k = kind.toLowerCase();
    if (k === "followups") followups = value.split("|").map((v) => v.trim()).filter(Boolean).slice(0, 3);
    else if (k === "ideas") {
      const list = value.split("|").map((v) => { const [t, ...d] = v.split("::"); return { title: (t || "").trim(), text: d.join("::").trim() }; }).filter((i) => i.title);
      if (list.length) ideas = list.slice(0, 3);
    } else if (k === "stories") {
      const list = value.split("|").map((v) => v.trim()).filter((v) => /^[a-z0-9-]+$/.test(v));
      if (list.length) stories = [...new Set(list)].slice(0, 3);
    } else {
      const parts = value.split("|").map((v) => v.trim());
      const type = (parts[0] || "").toLowerCase();
      if (type === "project" || type === "message") action = { type };
    }
    return "";
  });
  body = body.replace(/<<[\s\S]*$/, "").trim();
  return { body, followups, action, ideas, stories };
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

function addBot(content, { animate = true, followups = null, action = null, ideas = null, stories = null, entry = null } = {}) {
  const { row, answer } = botShell({ animate });
  fillAnswer(row, answer, content, { animate, followups, action, ideas, stories, entry });
  return row;
}

function fillAnswer(row, answer, content, { animate = true, followups = null, action = null, ideas = null, stories = null, entry = null } = {}) {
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

  if (ideas?.length) answer.appendChild(ideasCard(ideas, answer, entry));
  if (stories?.length) answer.appendChild(storyCards(stories));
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
      await live.finish();
    } else {
      const data = await res.json().catch(() => ({}));
      reply = data?.choices?.[0]?.message?.content || "";
    }
    clearTimeout(timer);
    reply = reply.trim();
    if (!reply) throw new Error("No reply came back.");

    const { body, followups, action, ideas, stories } = splitFollowups(reply);
    const entry = { role: "assistant", content: body, followups, action, ideas, stories };
    stopNote();
    fillAnswer(row, answer, body, { followups, action, ideas, stories, entry, animate: !streaming });
    if (action) revealForm(answer.querySelector(".lead"));
    messageHistory.push(entry);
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

// Shows the answer as it is being written. Text arrives from the server in uneven bursts,
// so it is released at a steady, word-by-word pace instead, which reads smoothly.
function startLive(row, answer, stopNote) {
  let prose = null, target = "", shown = 0, frame = 0, follow = true, done = null, last = 0;
  const onScroll = () => { follow = chatBox.scrollHeight - chatBox.scrollTop - chatBox.clientHeight < 80; };
  chatBox.addEventListener("scroll", onScroll, { passive: true });
  const clean = (t) => {
    let v = t.replace(/<<[\s\S]*$/, "").replace(/<$/, "");
    if ((v.match(/\*\*/g) || []).length % 2) v += "**"; // close bold that is still being written
    if ((v.match(/```/g) || []).length % 2) v += "\n```";
    return v;
  };
  const tick = (now) => {
    frame = 0;
    const dt = Math.min(64, last ? now - last : 16);
    last = now;
    const backlog = target.length - shown;
    if (backlog > 0) {
      // About 90 characters a second, faster when a lot is waiting or the reply has finished.
      const rate = Math.min(900, (done ? 160 : 90) + backlog * (done ? 1.6 : 2.2));
      shown = Math.min(target.length, shown + Math.max(1, (rate * dt) / 1000));
      let cut = Math.floor(shown);
      if (cut < target.length) { const sp = target.lastIndexOf(" ", cut); if (sp > 0 && cut - sp < 24) cut = sp; }
      if (!prose) {
        stopNote();
        answer.innerHTML = "";
        prose = document.createElement("div");
        prose.className = "prose is-streaming";
        prose.dir = "auto";
        answer.appendChild(prose);
      }
      prose.innerHTML = renderMarkdown(clean(target.slice(0, cut)));
      const tall = row.offsetHeight > chatBox.clientHeight * 0.7;
      if (follow && !tall) chatBox.scrollTop = chatBox.scrollHeight;
    }
    if (shown < target.length || !done) frame = requestAnimationFrame(tick);
    else { chatBox.removeEventListener("scroll", onScroll); done(); }
  };
  return {
    update(text) { target = text; if (!frame) frame = requestAnimationFrame(tick); },
    // Resolves once everything received has been shown.
    finish() {
      return new Promise((resolve) => {
        done = resolve;
        if (!frame) frame = requestAnimationFrame(tick);
      });
    },
  };
}

// Bring a new card or form fully into view inside the chat (never scrolls the page around it).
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
    el.closest(".lead")?.classList.remove("menu-open");
    btn.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    if (focus) btn.focus();
  };
  const outside = (e) => { if (!el.contains(e.target)) close(false); };
  const open = () => {
    document.querySelectorAll(".pick.open").forEach((p) => p !== el && p.querySelector(".pick-menu")?.setAttribute("hidden", ""));
    menu.hidden = false;
    el.classList.add("open");
    el.closest(".lead")?.classList.add("menu-open");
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
  return { set, value: () => input.value, button: btn };
}

function flash(el) {
  el.classList.remove("just-filled");
  void el.offsetWidth;
  el.classList.add("just-filled");
}

/* ---------- Ideas card ----------
   Shown when a visitor describes their business: three places AI could help, with a way to start. */
function ideasCard(ideas, answer, entry) {
  const card = document.createElement("div");
  card.className = "ideas";
  card.innerHTML = `<p class="ideas-head">Where AI could help</p>
    <ol>${ideas.map((i) => `<li><strong dir="auto">${escapeHtml(i.title)}</strong>${i.text ? `<span dir="auto">${escapeHtml(i.text)}</span>` : ""}</li>`).join("")}</ol>
    <button type="button" class="ideas-go">Start a project with these</button>`;
  const go = card.querySelector(".ideas-go");
  const openForm = (scroll) => {
    go.remove();
    const action = { type: "project" };
    const form = leadForm(action);
    card.after(form);
    if (entry) { entry.ideasOpened = true; entry.action = action; persistMemory(); }
    if (scroll) revealForm(form);
  };
  if (entry?.ideasOpened) go.remove();
  go.addEventListener("click", () => openForm(true));
  return card;
}

/* ---------- The Signal story cards ---------- */
let signalCache = null;
function loadSignal() {
  if (!signalCache) {
    signalCache = fetch(`${API_BASE}/signal`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => (Array.isArray(d.stories) ? d.stories : []))
      .catch(() => { signalCache = null; return []; });
  }
  return signalCache;
}
function storyCards(slugs) {
  const wrap = document.createElement("div");
  wrap.className = "stories";
  wrap.hidden = true;
  loadSignal().then((all) => {
    const picked = slugs.map((s) => all.find((i) => i.slug === s)).filter(Boolean);
    if (!picked.length) { wrap.remove(); return; }
    const fmt = (d) => { try { return new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }); } catch { return d; } };
    wrap.innerHTML = `<p class="stories-head">From The Signal</p><div class="stories-row">${picked.map((i) => `
      <a class="story" href="${escapeHtml(i.url)}" target="_blank" rel="noopener">
        <span class="story-img"><img src="${escapeHtml(i.cover)}" srcset="${escapeHtml(i.cover)} 960w, ${escapeHtml(i.cover.replace(/-sm\.webp$/, "-1600.webp"))} 1600w, ${escapeHtml(i.cover.replace(/-sm\.webp$/, ".webp"))} 2400w" sizes="(max-width: 520px) 80vw, 320px" alt="" loading="lazy" decoding="async"></span>
        <span class="story-text"><strong>${escapeHtml(i.title)}</strong><small>${escapeHtml(fmt(i.date))}</small></span>
      </a>`).join("")}</div>`;
    wrap.querySelectorAll("img").forEach((img) => img.addEventListener("error", () => img.closest(".story-img")?.classList.add("no-img")));
    wrap.hidden = false;
    if (wrap.closest(".msg-bot.is-last")) revealForm(wrap);
  });
  return wrap;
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
    <div class="lead-head">
      <div><strong>${isProject ? "Start a project" : "Send a message"}</strong><span>Goes straight to the Alomari Tech team. They reply by email.</span></div>
      <button type="button" class="lead-fill" hidden><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg><span>Fill from chat</span></button>
    </div>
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
  const pickers = {};
  card.querySelectorAll(".pick").forEach((el) => {
    const name = el.dataset.name;
    pickers[name] = picker(el, name === "focus" ? FOCUS : TIMELINE, "");
  });

  // "Fill from chat": only offered when the visitor has actually typed something in the chat.
  const fillBtn = card.querySelector(".lead-fill");
  const typed = messageHistory.some((m) => m.role === "user" && !m.display && m.content.trim().length > 12);
  if (typed && serverVersion >= 13) fillBtn.hidden = false;
  fillBtn.addEventListener("click", async () => {
    const text = fillBtn.querySelector("span");
    fillBtn.disabled = true;
    fillBtn.classList.add("is-busy");
    text.textContent = "Filling";
    let filled = 0;
    try {
      const res = await fetch(`${API_BASE}/fill`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: action.type, messages: requestMessages() }),
      });
      const data = await res.json().catch(() => ({}));
      const fields = data.fields || {};
      const put = (name, value) => {
        if (!value) return;
        const el = card.querySelector(`[name="${name}"]:not([type="hidden"])`);
        if (el && !el.value.trim()) { el.value = value; flash(el); filled += 1; }
      };
      put("fullName", fields.fullName);
      put("email", fields.email);
      put("company", fields.company);
      put("summary", fields.summary);
      ["focus", "timeline"].forEach((k) => {
        if (fields[k] && pickers[k] && !pickers[k].value()) { pickers[k].set(fields[k]); flash(pickers[k].button); filled += 1; }
      });
    } catch { /* falls through to the message below */ }
    fillBtn.classList.remove("is-busy");
    if (filled) { text.textContent = "Filled from chat"; fillBtn.classList.add("is-done"); }
    else {
      text.textContent = "Nothing to fill yet";
      setTimeout(() => { text.textContent = "Fill from chat"; fillBtn.disabled = false; }, 2200);
    }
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
        body: JSON.stringify({ messages: requestMessages(), type: action.type, fullName: v("fullName"), email: v("email"), company: v("company"), focus: v("focus"), timeline: v("timeline"), summary: v("summary"), website: v("website") }),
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
      .map((m) => ({ role: m.role, content: String(m.content).slice(0, 6000), display: m.display, followups: Array.isArray(m.followups) ? m.followups.slice(0, 3) : undefined, action: m.action && typeof m.action === "object" ? m.action : undefined, ideas: Array.isArray(m.ideas) ? m.ideas.slice(0, 3) : undefined, ideasOpened: !!m.ideasOpened, stories: Array.isArray(m.stories) ? m.stories.slice(0, 3) : undefined }));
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

/* ---------- Speak instead of type ----------
   Tap the mic and talk for as long as you like; pauses never cut you off.
   While you talk, your words appear live (using the same accurate model as the final text, so
   Arabic and English stay correct). Tap the tick when done: the final text is written into the box,
   ready to edit or send. */
const voice = (() => {
  const mic = document.getElementById("mic-btn");
  const bar = document.getElementById("rec");
  const wave = document.getElementById("rec-wave");
  const time = document.getElementById("rec-time");
  const live = document.getElementById("rec-live");
  const status = document.getElementById("composer-status");
  const MAX_SECONDS = 180, RATE = 16000, LIVE_EVERY = 2200, LIVE_WINDOW = 45;
  if (!mic || !bar || !navigator.mediaDevices?.getUserMedia || !(window.AudioContext || window.webkitAudioContext)) return { update() {} };
  const embedded = document.documentElement.classList.contains("is-embedded");
  const allowed = document.featurePolicy?.allowsFeature ? document.featurePolicy.allowsFeature("microphone") : !embedded;

  let stream = null, ctx = null, analyser = null, proc = null, src = null, raf = 0, started = 0, busy = false, recording = false;
  let pcm = [], pcmLength = 0, srcRate = 48000, liveTimer = 0, liveBusy = false, liveText = "", liveSent = 0;
  let levels = [], level = 0, lastBar = 0;
  const STEP = 5, BAR_MS = 60;
  const original = status.innerHTML;
  const note = (msg) => {
    status.textContent = msg;
    status.classList.add("is-note");
    clearTimeout(note.t);
    note.t = setTimeout(() => { status.innerHTML = original; status.classList.remove("is-note"); }, 4500);
  };

  // Smooth wave: bars glide continuously at screen refresh rate instead of jumping.
  const draw = (now) => {
    const c = wave.getContext("2d"), pr = Math.min(window.devicePixelRatio || 1, 2);
    const w = wave.clientWidth, h = wave.clientHeight;
    if (wave.width !== Math.round(w * pr) || wave.height !== Math.round(h * pr)) { wave.width = Math.round(w * pr); wave.height = Math.round(h * pr); }
    c.setTransform(pr, 0, 0, pr, 0, 0);
    c.clearRect(0, 0, w, h);
    const data = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i += 1) sum += data[i] * data[i];
    const rms = Math.min(1, Math.sqrt(sum / data.length) * 5);
    level += (rms - level) * (rms > level ? 0.45 : 0.12);
    if (!lastBar) lastBar = now;
    while (now - lastBar >= BAR_MS) { lastBar += BAR_MS; levels.push(level); if (levels.length > Math.ceil(w / STEP) + 2) levels.shift(); }
    const shift = ((now - lastBar) / BAR_MS) * STEP;
    c.fillStyle = "#eceef0";
    for (let i = 0; i < levels.length; i += 1) {
      const v = levels[i], x = w - (levels.length - i) * STEP - shift + STEP, bh = Math.max(2, v * (h - 2));
      if (x < -3) continue;
      c.globalAlpha = Math.min(1, 0.32 + v * 0.8) * Math.min(1, x / 24);
      if (c.roundRect) { c.beginPath(); c.roundRect(x, (h - bh) / 2, 2.4, bh, 1.2); c.fill(); } else c.fillRect(x, (h - bh) / 2, 2.4, bh);
    }
    c.globalAlpha = 1;
    const secs = Math.floor((now - started) / 1000);
    const label = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
    if (time.textContent !== label) time.textContent = label;
    if (secs >= MAX_SECONDS) { finish(); return; }
    raf = requestAnimationFrame(draw);
  };

  // Raw audio is kept as it is recorded, so a clean WAV can be made at any moment.
  function wavBase64(fromSeconds = 0) {
    const startAt = Math.max(0, Math.floor(fromSeconds * srcRate));
    const total = pcmLength - startAt;
    if (total <= 0) return "";
    const ratio = srcRate / RATE, outLen = Math.floor(total / ratio);
    const flat = new Float32Array(total);
    let off = 0, skip = startAt;
    for (const chunk of pcm) {
      if (skip >= chunk.length) { skip -= chunk.length; continue; }
      const part = skip ? chunk.subarray(skip) : chunk;
      skip = 0;
      flat.set(part.subarray(0, Math.min(part.length, total - off)), off);
      off += part.length;
      if (off >= total) break;
    }
    const buf = new ArrayBuffer(44 + outLen * 2), v = new DataView(buf);
    const str = (o, t) => { for (let i = 0; i < t.length; i += 1) v.setUint8(o + i, t.charCodeAt(i)); };
    str(0, "RIFF"); v.setUint32(4, 36 + outLen * 2, true); str(8, "WAVE"); str(12, "fmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, RATE, true);
    v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, outLen * 2, true);
    for (let i = 0; i < outLen; i += 1) {
      // Average the samples that fall into each output sample (clean downsampling).
      const a = Math.floor(i * ratio), b = Math.min(total, Math.floor((i + 1) * ratio));
      let acc = 0;
      for (let j = a; j < b; j += 1) acc += flat[j];
      const x = Math.max(-1, Math.min(1, acc / Math.max(1, b - a)));
      v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
    }
    const bytes = new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  const showLive = (text) => {
    live.dir = /[\u0600-\u06FF]/.test(text) ? "rtl" : "ltr";
    live.classList.toggle("is-empty", !text);
    live.innerHTML = text ? `<span>${escapeHtml(text)}</span>` : "";
  };

  // Every couple of seconds, the recent part of the recording is written out by the same model.
  async function liveTick() {
    if (!recording || liveBusy) return;
    const secs = pcmLength / srcRate;
    if (secs < 1.2 || secs - liveSent < 0.8) return;
    liveBusy = true;
    liveSent = secs;
    try {
      const from = Math.max(0, secs - LIVE_WINDOW);
      const res = await fetch(`${API_BASE}/transcribe?live=1`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ audio: wavBase64(from) }) });
      const data = await res.json().catch(() => ({}));
      if (recording && data.ok && data.text) { liveText = data.text.replace(/^\s*["“]|["”]\s*$/g, "").trim(); showLive(liveText); }
    } catch { /* the live line is optional */ }
    liveBusy = false;
  }

  const cleanup = () => {
    recording = false;
    cancelAnimationFrame(raf);
    clearInterval(liveTimer);
    try { proc?.disconnect(); src?.disconnect(); } catch { /* done */ }
    stream?.getTracks().forEach((t) => t.stop());
    ctx?.close().catch(() => {});
    stream = ctx = analyser = proc = src = null;
    levels = []; level = 0; lastBar = 0;
    composer.classList.remove("is-recording");
    bar.classList.remove("has-live");
    bar.hidden = true;
    showLive("");
  };

  async function start() {
    if (busy || requestInFlight || recording) return;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) {
      note(e?.name === "NotAllowedError" ? "Microphone access is blocked. Allow it in your browser settings to speak." : "No microphone was found.");
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    if (ctx.state === "suspended") await ctx.resume().catch(() => {});
    srcRate = ctx.sampleRate;
    src = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    src.connect(analyser);
    proc = ctx.createScriptProcessor(4096, 1, 1);
    pcm = []; pcmLength = 0; liveText = ""; liveSent = 0;
    proc.onaudioprocess = (e) => {
      if (!recording) return;
      const d = new Float32Array(e.inputBuffer.getChannelData(0));
      pcm.push(d); pcmLength += d.length;
    };
    src.connect(proc);
    proc.connect(ctx.destination); // needed for the browser to deliver audio; the output stays silent
    recording = true;
    started = performance.now();
    composer.classList.add("is-recording");
    bar.classList.add("has-live");
    bar.hidden = false;
    showLive("");
    raf = requestAnimationFrame(draw);
    liveTimer = setInterval(liveTick, LIVE_EVERY);
  }

  function cancel() {
    if (!recording) return;
    cleanup();
    if (!isTouch()) input.focus();
  }

  function finish() {
    if (!recording) return;
    const seconds = pcmLength / srcRate;
    const wav = seconds >= 0.6 ? wavBase64(0) : "";
    const quick = liveText;
    cleanup();
    if (!wav) { note("That was too short. Hold on a little longer and try again."); return; }
    transcribe(wav, quick);
  }

  async function transcribe(wav, quick) {
    busy = true;
    composer.classList.add("is-transcribing");
    const before = input.value.trim();
    const join = (t) => (before ? `${before} ${t}` : t);
    input.value = quick ? join(quick) : before;
    input.placeholder = "Writing it out";
    input.readOnly = true;
    autoGrow();
    try {
      const res = await fetch(`${API_BASE}/transcribe${serverVersion >= 16 ? "?stream=1" : ""}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ audio: wav }),
      });
      let text = "";
      if ((res.headers.get("content-type") || "").includes("text/plain") && res.body) {
        const reader = res.body.getReader(), dec = new TextDecoder();
        let first = true;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          text += dec.decode(value, { stream: true });
          const shown = text.replace(/^\s*["“]/, "");
          if (first && shown.trim().length > Math.min(12, (quick || "").length)) { first = false; composer.classList.remove("is-transcribing"); }
          if (!first) { input.value = join(shown); autoGrow(); }
        }
      } else {
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.error || "Couldn't catch that. Please try again.");
        text = data.text || "";
      }
      text = text.replace(/^\s*["“]|["”]\s*$/g, "").trim();
      if (text) input.value = join(text);
      else if (!quick) note("I couldn't hear any words. Please try again.");
    } catch (error) {
      input.value = quick ? join(quick) : before;
      note(quick ? "Kept the live version. Check it before sending." : error.message || "Couldn't catch that. Please try again.");
    } finally {
      busy = false;
      input.readOnly = false;
      input.placeholder = "Ask about Amir or Alomari Tech";
      composer.classList.remove("is-transcribing");
      autoGrow();
      input.focus({ preventScroll: true });
      const end = input.value.length;
      try { input.setSelectionRange(end, end); } catch { /* not focusable */ }
    }
  }

  mic.addEventListener("click", start);
  document.getElementById("rec-cancel").addEventListener("click", cancel);
  document.getElementById("rec-done").addEventListener("click", finish);
  document.addEventListener("keydown", (e) => {
    if (!recording) return;
    if (e.key === "Escape") cancel();
    if (e.key === "Enter") { e.preventDefault(); finish(); }
  });

  return { update() { mic.hidden = !(allowed && serverVersion >= 15); } };
})();
