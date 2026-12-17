// Chat with candidates (Hiring → Candidate chats, and "Chat" on a candidate). Only for people
// with the "Chat with candidates" or "See all candidate chats" right.
const mayChat = () => has("candidatechat.use") || has("candidatechat.oversee");
const COMMON_DOCS = [
  "PAN card",
  "Aadhaar card",
  "Latest resume",
  "Last 3 months' salary slips",
  "Relieving letter",
  "Experience letters",
  "Education certificates (10th, 12th, degree)",
  "Passport-size photo",
  "Cancelled cheque or bank passbook",
  "Address proof",
];
const TOPICS = ["Documents for your application", "Joining documents", "About your interview", "About your offer", "Background verification"];
let ccFilter = { status: "open", mine: "" };
let ccSearch = { q: "" };
let ccTimer = null;
let ccStream = null;

async function candidateChatsHtml() {
  const q = new URLSearchParams({ ...(ccFilter.status ? { status: ccFilter.status } : {}), ...(ccFilter.mine ? { mine: "1" } : {}) });
  const rows = await api(`/admin/candidate-chats?${q}`);
  const all = has("candidatechat.oversee");
  return `<div class="card"><div class="card-head"><div><h2>Chat inbox</h2><p class="muted">Every chat with candidates in one place; <strong>New window</strong> opens a chat on its own beside your work. Private chats with candidates: they open them from the link emailed to them. Start one from a candidate (Candidates → open a candidate → Chat with candidate). ${all ? "You see every recruiter's chats." : "You see the chats you started or were handed."}</p></div></div>
    <form id="cc-filter" class="filters"><label>Show<select name="status">${[["open", "Open"], ["closed", "Closed"], ["", "All"]].map(([v, l]) => `<option value="${v}" ${ccFilter.status === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>${all ? `<label>Whose<select name="mine"><option value="">Everyone's</option><option value="1" ${ccFilter.mine ? "selected" : ""}>Mine</option></select></label>` : ""}</form>
    ${
      rows.length
        ? `<div class="table-wrap"><table><thead><tr><th>Candidate</th><th>About</th><th>Last message</th>${all ? "<th>Recruiter</th>" : ""}<th>Status</th><th></th></tr></thead><tbody>${rows
            .map(
              (r) =>
                `<tr class="clickable" data-cc="${r.id}"><td><strong>${esc(r.candidate.name)}</strong>${r.unread ? ` <span class="pill">${r.unread} new</span>` : ""}<small>${esc(r.candidate.ref)}${r.candidate.position ? ` · ${esc(r.candidate.position)}` : ""}</small></td><td>${esc(r.topic)}</td><td>${r.last_body ? `${r.last_sender === "candidate" ? "↩︎ " : ""}${esc(r.last_body)}` : '<span class="muted">—</span>'}<small>${r.last_message_at ? ChatKit.time(r.last_message_at) : ""}</small></td>${all ? `<td>${esc(r.owner_name)}</td>` : ""}<td>${r.status === "open" ? `<span class="pill">Open</span>${r.candidate_seen_at ? "" : '<small>Not opened yet</small>'}` : '<span class="pill neutral">Closed</span>'}</td><td><button type="button" class="ghost" data-cc-window="${r.id}" aria-label="Open the chat with ${esc(r.candidate.name)} in a new window">New window</button></td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : empty("No chats here", "Open a candidate and choose Chat with candidate.")
    }</div>`;
}
function candidateChatsWire() {
  tableSearch(document.querySelector("#content .card"), ccSearch, "Search by candidate, reference, job, topic or message");
  const f = document.querySelector("#cc-filter");
  if (f)
    f.onchange = () => {
      ccFilter = { status: f.status.value, mine: f.mine?.value || "" };
      render();
    };
  document.querySelectorAll("[data-cc]").forEach((tr) => (tr.onclick = () => candidateChatDialog(Number(tr.dataset.cc))));
  document.querySelectorAll("[data-cc-window]").forEach(
    (b) =>
      (b.onclick = (e) => {
        e.stopPropagation();
        window.open(`/?open=rchats&chat=${Number(b.dataset.ccWindow)}`, `candidate-chat-${b.dataset.ccWindow}`, "width=560,height=780");
      }),
  );
}

// The candidate's chats inside the candidate window.
async function candidateChatsFor(candidateId) {
  if (!mayChat()) return "";
  const rows = await api(`/admin/candidate-chats?candidate_id=${candidateId}`).catch(() => []);
  return `<h3>Chats with the candidate</h3>${
    rows.length
      ? rows
          .map(
            (r) =>
              `<div class="activity"><strong>${esc(r.topic)}</strong> · ${r.status === "open" ? "open" : "closed"}${r.unread ? ` · <span class="pill">${r.unread} new</span>` : ""} · ${esc(r.owner_name)} <button class="ghost" data-open-cc="${r.id}">Open chat</button></div>`,
          )
          .join("")
      : '<p class="muted">None yet.</p>'
  }${has("candidatechat.use") ? '<div class="actions"><button class="secondary" id="new-cc">Chat with candidate</button></div>' : ""}`;
}
function candidateChatsForWire(candidate) {
  document.querySelectorAll("dialog [data-open-cc]").forEach((b) => (b.onclick = () => candidateChatDialog(Number(b.dataset.openCc))));
  document.querySelector("dialog #new-cc")?.addEventListener("click", () => newCandidateChatDialog(candidate));
}

// Ready-made ways to start a chat. HR picks one, then can change any of it before sending.
// {first} {company} {recruiter} {position} {opening} are filled in for the candidate.
const CHAT_STARTERS = [
  {
    key: "approach",
    label: "Approach for an opening (their profile matches)",
    approach: true,
    topic: "An opportunity at {company}: {position}",
    message:
      "Hello {first}, I am {recruiter} from the {company} HR team. We came across your profile and it matches {opening}. Would you be interested in hearing more about it?\n\nIf yes, please share your current and expected pay, your notice period and a good time for a short call.",
    docs: [],
  },
  {
    key: "documents",
    label: "Ask for documents for their application",
    topic: "Documents for your application",
    message: "Hello {first}, please share the documents below so we can move your application for {position} forward.",
    docs: ["Latest resume", "PAN card", "Aadhaar card"],
  },
  { key: "interview", label: "About their interview", topic: "About your interview", message: "Hello {first}, this is about your interview for {position} at {company}.", docs: [] },
  { key: "offer", label: "About their offer", topic: "About your offer", message: "Hello {first}, this is about your offer for {position} at {company}.", docs: [] },
  {
    key: "joining",
    label: "Joining documents",
    topic: "Joining documents",
    message: "Hello {first}, welcome to {company}! Please share the documents below before your joining date.",
    docs: ["PAN card", "Aadhaar card", "Relieving letter", "Last 3 months' salary slips", "Education certificates (10th, 12th, degree)", "Passport-size photo", "Cancelled cheque or bank passbook"],
  },
  {
    key: "bgv",
    label: "Background verification",
    topic: "Background verification",
    message: "Hello {first}, as part of background verification for {position}, please share the documents below.",
    docs: ["Address proof", "Experience letters", "Relieving letter"],
  },
  { key: "blank", label: "Blank: write my own", topic: "", message: "", docs: [] },
];

function newCandidateChatDialog(c, { starter } = {}) {
  if (!c.email) return notice("This candidate has no email address. Add one first: the chat link is sent by email.", true);
  const vars = {
    first: c.name.split(/\s+/)[0],
    company: me.company?.name || config.company,
    recruiter: me.name,
    position: c.opening_title || "a role with us",
    opening: c.opening_title ? `our opening for ${c.opening_title}` : "a role we are hiring for",
  };
  const fill = (t) => t.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m);
  const first = starter || (/approach/i.test(c.source || "") ? "approach" : "documents");
  dialog(
    `Chat with ${c.name}`,
    `<div class="full cc-identity"><strong>${esc(c.name)}</strong> · ${esc(c.email)}${c.phone ? ` · ${esc(c.phone)}` : ""}<br><small>${esc(c.opening_title || "No opening")} · ${/approach/i.test(c.source || "") ? "approached by HR" : "added"} ${fmtDate((c.created_at || "").slice(0, 10))}</small></div>
    <label class="full">Start from a template<select name="starter">${CHAT_STARTERS.map((t) => `<option value="${t.key}" ${t.key === first ? "selected" : ""}>${esc(t.label)}</option>`).join("")}</select></label>
    <label class="full">What is it about?<input name="topic" list="cc-topics" maxlength="120" required><datalist id="cc-topics">${TOPICS.map((t) => `<option value="${esc(t)}">`).join("")}</datalist></label>
    <label class="full">First message (you can change it)<textarea name="message" rows="5" maxlength="2000"></textarea></label>
    <fieldset class="full cc-docs"><legend>Ask for documents (optional)</legend>${COMMON_DOCS.map((d) => `<label class="check"><input type="checkbox" name="doc" value="${esc(d)}"> ${esc(d)}</label>`).join("")}<label class="full">Others, one per line<textarea name="other_docs" rows="2" maxlength="800"></textarea></label></fieldset>
    <p class="muted full" id="cc-mail-note"></p>`,
    async () => {
      const form = document.querySelector("dialog form");
      const docs = [...form.querySelectorAll("[name=doc]:checked")].map((x) => x.value).concat(String(form.other_docs.value).split("\n").map((s) => s.trim()).filter(Boolean));
      const approach = Boolean(CHAT_STARTERS.find((t) => t.key === form.starter.value)?.approach);
      const r = await api(`/admin/candidates/${c.id}/chats`, { topic: form.topic.value, message: form.message.value, documents: docs, approach });
      setTimeout(() => {
        candidateChatDialog(r.id);
        notice(r.emailed ? `Chat opened. The link was emailed to ${c.email}.` : "Chat opened, but the email could not be sent. Use Copy link in the chat and send it to the candidate yourself.", !r.emailed);
      }, 0);
    },
  );
  const form = document.querySelector("dialog form");
  const apply = () => {
    const t = CHAT_STARTERS.find((x) => x.key === form.starter.value);
    form.topic.value = fill(t.topic);
    form.message.value = fill(t.message);
    form.querySelectorAll("[name=doc]").forEach((b) => (b.checked = t.docs.includes(b.value)));
    form.other_docs.value = t.docs.filter((d) => !COMMON_DOCS.includes(d)).join("\n");
    const verify = c.phone ? " The first time on each phone or computer they confirm the last 4 digits of their mobile number." : " This candidate has no mobile number, so the link alone opens the chat: send it only to their own email.";
    form.querySelector("#cc-mail-note").textContent = t.approach
      ? `The candidate gets an introduction email about the role from you, with a private link to the chat (change its wording under Email templates → "Approach a candidate"). They have not applied, so no "application received" email is sent.${verify} The chat stays open until you close it.`
      : `The candidate gets an email with a private link to the chat, your name, the topic, their reference and the documents to keep ready.${verify} The chat stays open until you close it.`;
  };
  form.starter.onchange = apply;
  apply();
  const submit = form.querySelector("[type=submit]");
  if (submit) submit.textContent = "Open chat and email the link";
}

function stopCandidateChatPolling() {
  clearInterval(ccTimer);
  ccTimer = null;
  ccStream?.stop();
  ccStream = null;
}

async function candidateChatDialog(id) {
  stopCandidateChatPolling();
  let chat = await api(`/admin/candidate-chats/${id}`);
  let last = 0;
  const who = chat.identity;
  const writable = chat.status === "open" && (chat.mine || has("candidatechat.use"));
  const fileUrl = (mid) => `/api/admin/candidate-chats/files/${mid}`;
  const checklist = (items) =>
    items.length
      ? `<details class="cc-checklist" open><summary>Documents asked for: ${items.filter((x) => x.received).length} of ${items.length} received</summary><ul>${items.map((x) => `<li class="${x.received ? "done" : ""}">${x.received ? "✅" : "⬜"} ${esc(x.name)}</li>`).join("")}</ul></details>`
      : "";
  viewDialog(
    `${who.name} · ${chat.topic}`,
    `<div class="cc-identity"><div><strong>${esc(who.name)}</strong> <span class="pill neutral">${esc(who.ref)}</span> ${chat.status === "open" ? '<span class="pill">Open</span>' : '<span class="pill neutral">Closed</span>'}<br><small>${[who.position, who.location, who.email, who.phone, who.applied_on && `applied ${fmtDate(who.applied_on)}`, chat.now?.stage && `now: ${chat.now.stage}`].filter(Boolean).map(esc).join(" · ")}</small><br><small>Recruiter: ${esc(chat.owner_name)} · ${chat.verified_at ? `candidate confirmed their mobile on ${new Date(chat.verified_at).toLocaleString("en-IN")}` : who.phone ? "candidate has not confirmed their mobile yet" : "no mobile on record: the link alone opens the chat"}${chat.candidate_seen_at ? ` · last seen ${ChatKit.time(chat.candidate_seen_at)}` : " · not opened yet"}</small>${who.email !== chat.now?.email && chat.now?.email ? `<br><small class="error-text">The candidate's email has changed since this chat was opened (now ${esc(chat.now.email)}).</small>` : ""}</div>
      <div class="actions">${chat.status === "open" ? `<button class="ghost" id="cc-ask">Ask for documents</button><button class="ghost" id="cc-resend">Send link again</button><button class="ghost" id="cc-copy">Copy link</button><button class="ghost" id="cc-newlink">New link</button><button class="ghost" id="cc-close">Close chat</button>` : '<button class="secondary" id="cc-reopen">Open again</button>'}${has("candidatechat.oversee") ? '<button class="ghost" id="cc-hand">Hand over</button>' : ""}</div></div>
    <div id="cc-check">${checklist(chat.checklist)}</div>
    <div id="cc-list" class="cc-list"></div>
    ${writable ? '<div id="cc-compose"></div>' : chat.status === "open" ? '<p class="muted">You can read this chat; only its recruiter writes in it.</p>' : '<p class="muted">Closed: the candidate can read the chat but cannot write. Open it again to continue.</p>'}`,
  );
  const d = document.querySelector("dialog");
  d.classList.add("cc-dialog");
  const box = d.querySelector("#cc-list");
  const add = (list) => {
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    for (const m of list) {
      if (box.querySelector(`[data-id="${m.id}"]`)) continue;
      const mine = m.sender === "staff";
      const tools =
        (mine && m.user_id === me.id && !m.deleted ? ` · <button class="link" data-del="${m.id}">Delete</button>` : "") +
        (m.sender === "candidate" && m.file ? (m.saved_file_id ? " · kept in candidate files" : ` · <button class="link" data-keep="${m.id}">Keep in candidate files</button>`) : "") +
        (mine && m.id <= chat.candidate_read_id ? " · Seen" : "");
      box.insertAdjacentHTML("beforeend", ChatKit.messageHtml(m, { side: m.sender === "system" ? "system" : mine ? "me" : "them", who: mine ? m.author : who.name, extra: tools }));
      last = Math.max(last, m.id);
    }
    ChatKit.fillMedia(box, fileUrl);
    if (near || list.length) box.scrollTop = box.scrollHeight;
  };
  add(chat.messages);
  box.onclick = async (e) => {
    const del = e.target.closest("[data-del]");
    const keep = e.target.closest("[data-keep]");
    try {
      if (del && confirm("Delete this message? The candidate will see that a message was deleted.")) {
        await api(`/admin/candidate-chats/messages/${del.dataset.del}`, undefined, "DELETE");
        candidateChatDialog(id);
      }
      if (keep) {
        await api(`/admin/candidate-chats/messages/${keep.dataset.keep}/save`, {});
        keep.replaceWith("kept in candidate files");
        notice("Kept with the candidate's files (next to the resume).");
      }
    } catch (err) {
      notice(err.message, true);
    }
  };
  const refresh = async () => {
    const fresh = await api(`/admin/candidate-chats/${id}?after=${last}`);
    const seenMoved = fresh.candidate_read_id !== chat.candidate_read_id;
    chat = { ...chat, ...fresh };
    d.querySelector("#cc-check").innerHTML = checklist(fresh.checklist);
    if (seenMoved)
      box.querySelectorAll(".cc-msg.me").forEach((el) => {
        const meta = el.querySelector(".cc-meta");
        if (Number(el.dataset.id) <= chat.candidate_read_id && !/Seen/.test(meta.textContent)) meta.insertAdjacentText("beforeend", " · Seen");
      });
    add(fresh.messages);
  };
  // One refresh at a time; a change that arrives meanwhile is fetched right after.
  let refreshing = null;
  let again = false;
  const refreshSoon = () => {
    if (refreshing) {
      again = true;
      return refreshing;
    }
    refreshing = refresh()
      .catch(() => {})
      .finally(() => {
        refreshing = null;
        if (again) {
          again = false;
          refreshSoon();
        }
      });
    return refreshing;
  };
  if (writable)
    ChatKit.composer(d.querySelector("#cc-compose"), {
      onError: (t) => notice(t, true),
      onTyping: () => api(`/admin/candidate-chats/${id}/typing`, {}),
      send: async (payload) => {
        await api(`/admin/candidate-chats/${id}/messages`, payload);
        await refreshSoon();
      },
    });
  // Messages arrive the moment the candidate sends them; a slow check every 30 seconds is the
  // safety net. Both stop when the chat window closes.
  const typingNote = ChatKit.typingLine(box, `${who.name.split(/\s+/)[0]} is typing…`);
  const markDeleted = (mid) => {
    const b = box.querySelector(`.cc-msg[data-id="${mid}"] .cc-bubble`);
    if (!b) return;
    [...b.children].forEach((c) => !c.matches(".cc-meta, .cc-who") && c.remove());
    b.querySelector(".cc-meta")?.insertAdjacentHTML("beforebegin", '<em class="muted">Message deleted</em>');
  };
  ccStream = ChatKit.live(`/api/admin/candidate-chats/${id}/live`, {
    headers: activeCompany ? { "X-Company-Id": String(activeCompany) } : {},
    onEvent: (e) => {
      if (!document.body.contains(d)) return stopCandidateChatPolling();
      if (e.type === "typing") return typingNote.show();
      if (e.type === "gone") return;
      // Closed, opened again or handed over by someone else: show it afresh.
      if (e.type === "status") return candidateChatDialog(id);
      if (e.type === "deleted") markDeleted(e.id);
      if (e.type === "message") typingNote.hide();
      refreshSoon();
    },
  });
  ccTimer = setInterval(() => {
    if (!document.body.contains(d)) return stopCandidateChatPolling();
    if (!document.hidden) refreshSoon();
  }, 30000);
  const on = (sel, fn) =>
    d.querySelector(sel)?.addEventListener("click", (e) => busy(e.currentTarget, fn));
  on("#cc-ask", async () => {
    const pick = prompt(`Which documents? One per line or separated by commas.\n\nFor example: ${COMMON_DOCS.slice(0, 3).join(", ")}`);
    if (!pick) return;
    const items = pick.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
    await api(`/admin/candidate-chats/${id}/messages`, { request_items: items, body: "" });
    await refresh();
  });
  on("#cc-resend", async () => {
    const r = await api(`/admin/candidate-chats/${id}/resend`, {});
    notice(r.emailed ? `Link emailed again to ${who.email}.` : "The email could not be sent. Use Copy link and send it yourself.", !r.emailed);
    if (!chat.link_known) candidateChatDialog(id);
  });
  on("#cc-newlink", async () => {
    if (!confirm("Stop the old link and email a new one? Use this if the link reached someone else. The candidate confirms their mobile again.")) return;
    await api(`/admin/candidate-chats/${id}/resend`, { new_link: true });
    notice(`A new link was emailed to ${who.email}. The old link no longer works.`);
  });
  on("#cc-copy", async () => {
    const { link } = await api(`/admin/candidate-chats/${id}/link`);
    await navigator.clipboard.writeText(link);
    notice("Link copied. Send it only to the candidate (for example on their WhatsApp).");
  });
  on("#cc-close", async () => {
    if (!confirm("Close this chat? The candidate can still read it but cannot write. You can open it again later.")) return;
    await api(`/admin/candidate-chats/${id}/close`, {});
    candidateChatDialog(id);
    render();
  });
  on("#cc-reopen", async () => {
    await api(`/admin/candidate-chats/${id}/reopen`, {});
    candidateChatDialog(id);
    render();
  });
  on("#cc-hand", async () => {
    const people = await peopleList();
    const name = prompt(`Hand this chat to whom? Type their employee code or name.\n\n${people.slice(0, 15).map((p) => `${p.employee_code} ${p.name}`).join("\n")}`);
    if (!name) return;
    const q = name.trim().toLowerCase();
    const p = people.find((x) => String(x.employee_code).toLowerCase() === q) || people.find((x) => x.name.toLowerCase().includes(q));
    if (!p) throw new Error("Nobody by that name or code.");
    await api(`/admin/candidate-chats/${id}`, { owner_id: p.id }, "PATCH");
    notice(`${p.name} now looks after this chat.`);
    candidateChatDialog(id);
  });
}
