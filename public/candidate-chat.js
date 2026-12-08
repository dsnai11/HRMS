// The private chat a candidate opens from the link HR emailed (candidate-chat.html#<link code>).
// The link code stays after "#", so it is never sent to any server in a web address.
const root = document.querySelector("#cc");
const token = decodeURIComponent(location.hash.slice(1));
const { esc, messageHtml, fillMedia, composer, live, typingLine } = window.ChatKit;
const deviceKey = () => localStorage.getItem(`cc:${token}`) || "";
const headers = () => ({ "Content-Type": "application/json", "X-Chat-Device": deviceKey() });

async function call(path, body) {
  const res = await fetch(`/api/candidate-chat/${encodeURIComponent(token)}${path}`, {
    ...(body !== undefined ? { method: "POST", body: JSON.stringify(body) } : {}),
    headers: headers(),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error || "Something went wrong. Check your internet connection."), { status: res.status });
  return out;
}

const head = (v) =>
  `<header class="cc-head"><img class="page-logo" src="/brand/logo.png" alt=""><div><p class="eyebrow">${esc(v.company)}</p><h1>${esc(v.topic)}</h1><p class="muted">With ${esc(v.recruiter)}${v.position ? ` · ${esc(v.position)}` : ""}${v.ref ? ` · Your reference ${esc(v.ref)}` : ""}</p></div></header>`;

function problem(text) {
  root.innerHTML = `<div class="card"><h1>Chat with HR</h1><p>${esc(text)}</p></div>`;
}

let view = null;
let last = 0;
let poller = null;
let stream = null;
let typingNote = null;

function verifyForm(v) {
  root.innerHTML = `${head(v)}<div class="card"><h2>Hello ${esc(v.name)}</h2>
    ${
      v.locked
        ? `<p class="error-text">This link is locked after too many wrong tries. Please ask ${esc(v.recruiter)} at ${esc(v.company)} to send you a new link.</p>`
        : `<p>To keep this chat private, please confirm it is you. Enter the <strong>last 4 digits of your mobile number</strong> (the one you gave with your application). You do this once on each phone or computer.</p>
    <form id="cc-verify" class="filters"><label>Last 4 digits<input name="last4" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required></label><button>Continue</button></form><p id="cc-err" class="error-text"></p>`
    }</div>`;
  const f = root.querySelector("#cc-verify");
  if (!f) return;
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await call("/verify", { last4: new FormData(f).get("last4") });
      if (r.device) localStorage.setItem(`cc:${token}`, r.device);
      await load();
    } catch (err) {
      root.querySelector("#cc-err").textContent = err.message;
      if (err.status === 423) load();
    }
  };
}

const sideOf = (m) => (m.sender === "candidate" ? "me" : m.sender === "system" ? "system" : "them");
function addMessages(list) {
  const box = root.querySelector("#cc-list");
  if (!box) return;
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  for (const m of list) {
    if (box.querySelector(`[data-id="${m.id}"]`)) continue;
    const seen = m.sender === "candidate" && m.id <= (view.staff_read_id || 0) ? " · Seen" : "";
    box.insertAdjacentHTML("beforeend", messageHtml(m, { side: sideOf(m), who: m.sender === "staff" ? m.author : null, extra: seen }));
    last = Math.max(last, m.id);
  }
  fillMedia(box, (id) => `/api/candidate-chat/${encodeURIComponent(token)}/files/${id}`, { "X-Chat-Device": deviceKey() });
  if (near || list.length) box.scrollTop = box.scrollHeight;
}

function checklistHtml(items) {
  if (!items?.length) return "";
  const left = items.filter((x) => !x.received).length;
  return `<details class="cc-checklist" ${left ? "open" : ""}><summary>Documents asked for: ${items.length - left} of ${items.length} sent</summary><ul>${items
    .map((x) => `<li class="${x.received ? "done" : ""}">${x.received ? "✅" : "⬜"} ${esc(x.name)}</li>`)
    .join("")}</ul><p class="muted">Tap 📎, choose which document it is, then pick the file (PDF, photo, Word or Excel, up to 10 MB).</p></details>`;
}

function chat(v) {
  root.innerHTML = `${head(v)}<div class="card cc-card"><div id="cc-check">${checklistHtml(v.checklist)}</div>
    <div id="cc-list" class="cc-list" aria-live="polite"></div>
    ${v.status === "open" ? '<div id="cc-compose"></div><p id="cc-err" class="error-text"></p>' : `<p class="muted cc-closed">This chat has been closed by ${esc(v.company)}. If you need anything, reply to the HR email you received.</p>`}
    </div><p class="muted cc-foot">This chat is private to you and ${esc(v.company)}'s HR team. Please do not forward the link. Files you send are kept by HR for your application.</p>`;
  last = 0;
  addMessages(v.messages);
  if (v.status === "open")
    composer(root.querySelector("#cc-compose"), {
      requestItems: () => view.checklist || [],
      onTyping: () => call("/typing", {}),
      onError: (t) => (root.querySelector("#cc-err").textContent = t),
      send: async (payload) => {
        root.querySelector("#cc-err").textContent = "";
        await call("/messages", payload);
        await refreshSoon();
      },
    });
}

// One refresh at a time; a change that arrives meanwhile is fetched right after.
let refreshing = null;
let again = false;
function refreshSoon() {
  if (refreshing) {
    again = true;
    return refreshing;
  }
  refreshing = refresh()
    .catch((e) => {
      if (e.status === 401) load();
    })
    .finally(() => {
      refreshing = null;
      if (again) {
        again = false;
        refreshSoon();
      }
    });
  return refreshing;
}
// A message the recruiter deleted while the page is open.
function markDeleted(id) {
  const b = root.querySelector(`.cc-msg[data-id="${id}"] .cc-bubble`);
  if (!b) return;
  [...b.children].forEach((c) => !c.matches(".cc-meta, .cc-who") && c.remove());
  b.querySelector(".cc-meta")?.insertAdjacentHTML("beforebegin", '<em class="muted">Message deleted</em>');
}
function listen() {
  stream?.stop();
  const list = root.querySelector("#cc-list");
  typingNote = list ? typingLine(list, `${view.recruiter} is typing…`) : null;
  stream = live(`/api/candidate-chat/${encodeURIComponent(token)}/live`, {
    headers: { "X-Chat-Device": deviceKey() },
    onEvent: (e) => {
      if (e.type === "typing") return typingNote?.show();
      if (e.type === "gone" || e.type === "status") return load();
      if (e.type === "deleted") markDeleted(e.id);
      if (e.type === "message") typingNote?.hide();
      refreshSoon();
    },
  });
}

async function refresh() {
  const v = await call(`?after=${last}`);
  const statusChanged = v.status !== view.status;
  const checkChanged = JSON.stringify(v.checklist) !== JSON.stringify(view.checklist);
  const seenChanged = v.staff_read_id !== view.staff_read_id;
  view = { ...view, ...v, messages: [] };
  if (statusChanged) return load();
  if (checkChanged) root.querySelector("#cc-check").innerHTML = checklistHtml(v.checklist);
  if (seenChanged)
    root.querySelectorAll(".cc-msg.me").forEach((el) => {
      const meta = el.querySelector(".cc-meta");
      if (Number(el.dataset.id) <= v.staff_read_id && !/Seen/.test(meta.textContent)) meta.textContent += " · Seen";
    });
  addMessages(v.messages);
}

async function load() {
  clearInterval(poller);
  stream?.stop();
  stream = null;
  if (!token) return problem("This link is incomplete. Open the full link from the email HR sent you.");
  try {
    view = await call("");
  } catch (e) {
    return problem(e.message);
  }
  document.title = `${view.topic} · ${view.company}`;
  if (!view.verified) return verifyForm(view);
  chat(view);
  // Messages arrive the moment they are sent; a slow check every 30 seconds is the safety net.
  listen();
  poller = setInterval(() => {
    if (!document.hidden) refreshSoon();
  }, 30000);
}
document.addEventListener("visibilitychange", () => !document.hidden && view?.verified && refreshSoon());
load();
