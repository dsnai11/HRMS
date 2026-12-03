// AI hiring in the portal: Write with AI, the per-job automation (ATS benchmark and screening
// test), the AI panel on a candidate, the hiring manager's interview questions, and job boards.
// Uses the shared helpers from app.js (api, dialog, viewDialog, notice, esc, busy, input).

const PIPELINE = {
  review: "Waiting for HR (nothing to score)",
  below: "Below the benchmark",
  test_sent: "Screening test sent",
  test_expired: "Test not taken in time",
  test_failed: "Did not pass the test",
  proctor_review: "Passed the test: proctoring needs HR's check",
  manager: "With the hiring manager",
  hr: "Shortlisted by the manager: make the offer",
};
const AI_REC = { strong: "Strong match", consider: "Worth considering", weak: "Weak match" };
const scoreClass = (s, cut = 60) => (s >= cut ? "good" : s >= cut - 15 ? "mid" : "low");

/** "Write with AI" for a job form: fills description, qualifications and skills from the title and notes. */
async function aiWriteInto(form, extra = {}) {
  const title = form.querySelector('[name="title"]')?.value || extra.title;
  if (!title) throw new Error("Type the job title first.");
  const notes = prompt("A few notes for the AI (key duties, must-haves, anything special). Optional:", "") ?? null;
  if (notes === null) return false;
  const r = await api("/ai/write-job", {
    title,
    notes,
    location: form.querySelector('[name="location"]')?.value || "",
    min_experience_years: form.querySelector('[name="min_experience_years"]')?.value || "",
    ...extra,
  });
  const put = (name, v) => {
    const el = form.querySelector(`[name="${name}"]`);
    if (el && v) el.value = v;
  };
  put("description", r.description);
  put("qualifications", r.qualifications);
  put("skills", r.skills.join(", "));
  return r;
}
function aiWriteButton(dialogEl, extra) {
  const form = dialogEl.querySelector("form");
  const box = form.querySelector(".form-grid");
  box.insertAdjacentHTML("afterbegin", '<div class="full actions"><button type="button" class="secondary" id="ai-write">✨ Write with AI</button><small class="muted" id="ai-write-note">The AI drafts the description, qualifications and skills; check and edit before saving.</small></div>');
  form.querySelector("#ai-write").onclick = (e) =>
    busy(e.target, async () => {
      try {
        const r = await aiWriteInto(form, extra);
        if (r) form.querySelector("#ai-write-note").textContent = "Drafted by AI. Read it through and edit before saving.";
      } catch (err) {
        form.querySelector("#ai-write-note").textContent = err.message;
      }
    });
}

const hourLabel = (h) => (h === 0 || h === 24 ? "12 midnight" : h === 12 ? "12 noon" : h < 12 ? `${h} am` : `${h - 12} pm`);
const sel2 = (name, v) =>
  `<select name="${name}">${Array.from({ length: 25 }, (_, h) => h)
    .filter((h) => (name === "slot_from" ? h < 24 : h > 0))
    .map((h) => `<option value="${h}" ${h === v ? "selected" : ""}>${hourLabel(h)}</option>`)
    .join("")}</select>`;
// ---- per job: automation (HR, or the hiring manager / department head) ----
let testSeq = 0;
function testRow(q = { type: "mcq", options: ["", "", "", ""], correct: 0 }) {
  const n = ++testSeq;
  if (q.type === "short")
    return `<div class="card builder-row" data-trow="${n}" data-type="short"><label class="full">Written question<input name="t_text_${n}" value="${esc(q.text || "")}" maxlength="400"></label><label class="full">What a full-marks answer covers (for the marker)<input name="t_rubric_${n}" value="${esc(q.rubric || "")}" maxlength="600"></label><button type="button" class="ghost" data-tremove>Remove</button></div>`;
  const o = q.options || [];
  return `<div class="card builder-row" data-trow="${n}" data-type="mcq"><label class="full">Multiple-choice question<input name="t_text_${n}" value="${esc(q.text || "")}" maxlength="400"></label>${[0, 1, 2, 3].map((i) => `<label>Choice ${i + 1}<input name="t_o${i}_${n}" value="${esc(o[i] || "")}" maxlength="200"></label>`).join("")}<label>Right answer<select name="t_c_${n}">${[0, 1, 2, 3].map((i) => `<option value="${i}" ${q.correct === i ? "selected" : ""}>Choice ${i + 1}</option>`).join("")}</select></label><button type="button" class="ghost" data-tremove>Remove</button></div>`;
}
function readTest(d) {
  return [...d.querySelectorAll("[data-trow]")]
    .map((row) => {
      const n = row.dataset.trow;
      const v = (k) => d.querySelector(`[name="${k}_${n}"]`)?.value?.trim() || "";
      if (!v("t_text")) return null;
      if (row.dataset.type === "short") return { type: "short", text: v("t_text"), rubric: v("t_rubric") };
      const kept = [0, 1, 2, 3].filter((i) => v(`t_o${i}`));
      return { type: "mcq", text: v("t_text"), options: kept.map((i) => v(`t_o${i}`)), correct: kept.indexOf(Number(v("t_c"))) };
    })
    .filter(Boolean);
}
async function automationDialog(openingId) {
  const a = await api(`/hiring/openings/${openingId}/automation`);
  let testBy = a.test_by;
  dialog(
    `Automation · ${a.title}`,
    `<p class="full muted">Every new applicant is scored against the job description${a.ai.ready ? ` by ${esc(a.ai.label)} and the keyword ATS (70 : 30)` : " by the keyword ATS (AI is not set up)"}. At or above the benchmark they get the online screening test by email; those who pass go to the hiring manager for interview. ${a.benchmark_by ? `Last set by ${esc(a.benchmark_by)}.` : ""}</p>
    <label class="check full"><input type="checkbox" name="auto_pipeline" ${a.auto_pipeline ? "checked" : ""}> Run this automatically for new applicants</label>
    ${input("min_score", "ATS benchmark (%)", a.min_score || 60, 'type="number" min="0" max="100" required')}
    <label>Below the benchmark<select name="below_action"><option value="hold" ${a.below_action === "hold" ? "selected" : ""}>Keep for HR to look at</option><option value="reject" ${a.below_action === "reject" ? "selected" : ""}>Turn down (polite email)</option></select></label>
    <label class="check full"><input type="checkbox" name="test_enabled" ${a.test_enabled ? "checked" : ""}> Send an online screening test to those above the benchmark</label>
    <label class="check full"><input type="checkbox" name="test_proctored" ${a.test_proctored ? "checked" : ""}> Proctored: camera on for the whole test, a photo every 30 seconds, and tab switches, leaving full screen and copy/paste recorded. A pass with 3 or more warnings waits for HR before going to the manager.</label>
    <label class="check full"><input type="checkbox" name="test_booking" ${a.test_booking ? "checked" : ""}> The candidate books a time first; the link opens the test only then (5 minutes before to 15 minutes after), with a reminder email an hour before</label>
    ${input("slot_days", "Days ahead they can choose", a.slot_days ?? 3, 'type="number" min="1" max="14"')}<label>Test hours<span class="inline">${sel2("slot_from", a.slot_from ?? 10)} to ${sel2("slot_to", a.slot_to ?? 18)}</span></label>
    ${input("test_pass", "Test pass mark (%)", a.test_pass, 'type="number" min="1" max="100"')}${input("test_minutes", "Time for the test (minutes)", a.test_minutes, 'type="number" min="5" max="120"')}
    <div class="full"><h3>Test questions <small class="muted" id="test-by">${a.questions.length ? `${a.questions.length} questions${testBy === "ai" ? ", written by AI" : ""}` : a.ai.ready ? "None yet: the AI writes them from the job description when the first test goes out, or now with the button below." : "None yet: add some, or set up AI to write them."}</small></h3><div id="test-rows">${a.questions.map(testRow).join("")}</div>
    <div class="actions">${a.ai.ready ? '<button type="button" class="secondary" id="ai-test">✨ Write the test with AI</button>' : ""}<button type="button" class="ghost" id="add-mcq">Add multiple choice</button><button type="button" class="ghost" id="add-short">Add written question</button></div><p class="muted"><small>Multiple choice is marked at once (1 mark each). Written answers are marked 0–3 ${a.ai.ready ? "by the AI" : "by HR"} against the guide you write.</small></p></div>
    ${a.tests.length ? `<p class="full muted">Tests so far: ${a.tests.map((t) => `${t.n} ${esc(t.status)}${t.avg != null ? ` (average ${t.avg}%)` : ""}`).join(" · ")}</p>` : ""}`,
    async (f) => {
      await api(
        `/hiring/openings/${openingId}/automation`,
        {
          auto_pipeline: "auto_pipeline" in f,
          min_score: Number(f.min_score),
          below_action: f.below_action,
          test_enabled: "test_enabled" in f,
          test_proctored: "test_proctored" in f,
          test_booking: "test_booking" in f,
          slot_days: Number(f.slot_days),
          slot_from: Number(f.slot_from),
          slot_to: Number(f.slot_to),
          test_pass: Number(f.test_pass),
          test_minutes: Number(f.test_minutes),
          questions: readTest(document.querySelector("dialog")),
          test_by: testBy,
        },
        "PUT",
      );
      notice("Saved. New applicants follow these rules from now on.");
    },
  );
  const d = document.querySelector("dialog");
  d.classList.add("wide");
  const wire = () => d.querySelectorAll("[data-tremove]").forEach((b) => (b.onclick = () => b.closest("[data-trow]").remove()));
  const add = (q) => {
    d.querySelector("#test-rows").insertAdjacentHTML("beforeend", testRow(q));
    testBy = "hr";
    wire();
  };
  d.querySelector("#add-mcq").onclick = () => add();
  d.querySelector("#add-short").onclick = () => add({ type: "short" });
  const ai = d.querySelector("#ai-test");
  if (ai)
    ai.onclick = () =>
      busy(ai, async () => {
        try {
          const r = await api(`/hiring/openings/${openingId}/test/generate`, {});
          d.querySelector("#test-rows").innerHTML = r.questions.map(testRow).join("");
          testBy = "ai";
          d.querySelector("#test-by").textContent = `${r.questions.length} questions written by AI. Check them, edit anything, then Save.`;
          wire();
        } catch (err) {
          d.querySelector("#test-by").textContent = err.message;
        }
      });
  wire();
}

// ---- the AI panel on a candidate (HR) ----
function aiSummaryHtml(s, score) {
  if (!s) return "";
  return `<div class="ai-box"><div class="ats-head"><span class="ats-score ${scoreClass(score ?? s.score)}">${s.score}%</span><div><strong>AI read of the resume</strong> <span class="pill ${s.recommendation === "strong" ? "" : "neutral"}">${AI_REC[s.recommendation] || ""}</span><small>${esc(s.summary)}</small></div></div>${s.strengths.length ? `<p><strong>Strengths:</strong> ${s.strengths.map(esc).join("; ")}</p>` : ""}${s.gaps.length ? `<p><strong>Gaps:</strong> ${s.gaps.map(esc).join("; ")}</p>` : ""}</div>`;
}
function proctorHtml(t) {
  if (!t.proctored) return "";
  const warn = t.events.filter((e) => e.warning).length;
  return `<div class="test-review"><p><strong>Proctoring</strong> · ${t.photos.length} photo${t.photos.length === 1 ? "" : "s"} · ${warn ? `<span class="pill neutral warn">${warn} warning${warn === 1 ? "" : "s"}</span>` : '<span class="pill">No warnings</span>'}${t.proctor_review === "pending" ? ' <span class="pill neutral warn">Needs your check</span>' : t.proctor_review ? ` <span class="pill neutral">Checked: ${t.proctor_review}</span>` : ""}</p>${
    t.photos.length ? `<div class="test-photos">${t.photos.map((p) => `<img src="/api/admin/test-photos/${p.id}" alt="Photo at ${esc(new Date(p.taken_at).toLocaleTimeString("en-IN"))}" title="${esc(new Date(p.taken_at).toLocaleTimeString("en-IN"))}" loading="lazy">`).join("")}</div>` : ""
  }${t.events.length ? `<ul class="proctor-log">${t.events.map((e) => `<li class="${e.warning ? "warn" : ""}">${esc(new Date(e.at).toLocaleTimeString("en-IN"))} · ${esc(e.label)}</li>`).join("")}</ul>` : ""}${
    t.proctor_review === "pending"
      ? `<div class="actions"><button data-proctor="${t.id}" data-decision="accept">Accept the test: send to the manager</button><button class="ghost" data-proctor="${t.id}" data-decision="reject">Reject</button></div>`
      : ""
  }</div>`;
}
function testHtml(t) {
  const head = `<strong>Screening test</strong> · ${t.status === "marked" ? `${t.score}% <span class="pill ${t.passed ? "" : "neutral warn"}">${t.passed ? "Passed" : "Not passed"}</span> (pass ${t.pass_mark}%, marked by ${esc({ ai: "AI", hr: "HR", auto: "system" }[t.marked_by] || t.marked_by || "")})` : esc({ sent: t.slot_at ? `booked for ${new Date(t.slot_at).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}` : "sent, waiting for the candidate", started: "in progress", submitted: "submitted, waiting to be marked", expired: "expired" }[t.status] || t.status)}`;
  if (!["submitted", "marked"].includes(t.status)) return `<div class="activity">${head}${t.status === "started" ? proctorHtml(t) : ""}</div>`;
  return `<details class="activity" ${t.proctor_review === "pending" ? "open" : ""}><summary>${head}</summary>${proctorHtml(t)}${t.items
    .map(
      (q, i) =>
        `<div class="test-review"><p><strong>${i + 1}. ${esc(q.text)}</strong></p>${
          q.type === "mcq"
            ? `<p>${q.answer == null ? "<em>No answer</em>" : esc(q.options[q.answer])} ${q.answer === q.correct ? "✓" : `✗ <small>(right: ${esc(q.options[q.correct])})</small>`}</p>`
            : `<p class="prewrap">${q.answer ? esc(q.answer) : "<em>No answer</em>"}</p><small class="muted">Guide: ${esc(q.rubric)}</small>${t.status === "submitted" ? `<label>Mark (0–${q.out_of})<input type="number" min="0" max="${q.out_of}" data-tmark="${i}" required></label>` : `<p><small>${q.mark}/${q.out_of}${q.reason ? ` · ${esc(q.reason)}` : ""}</small></p>`}`
        }</div>`,
    )
    .join("")}${t.status === "submitted" ? `<div class="actions"><button data-mark-test="${t.id}">Save marks</button></div>` : ""}</details>`;
}
async function aiCandidatePanel(id, reopen) {
  const box = document.querySelector("dialog #ai-panel");
  if (!box) return;
  const [d, status] = await Promise.all([api(`/admin/candidates/${id}/ai`), api("/admin/ai/status").catch(() => ({ ready: false }))]);
  box.innerHTML = `${d.effective != null && d.ai_score != null ? `<p><strong>Overall ATS score ${d.effective}%</strong> <small class="muted">(70% AI read + 30% keyword match)</small></p>` : ""}${aiSummaryHtml(d.ai_summary, d.ai_score)}${d.pipeline ? `<p><span class="pill neutral">Automation: ${esc(PIPELINE[d.pipeline] || d.pipeline)}</span></p>` : ""}${d.tests.map(testHtml).join("")}<div class="actions">${status.ready ? `<button class="ghost" id="ai-rescore">${d.ai_summary ? "Ask the AI again" : "✨ AI read of the resume"}</button>` : ""}${["applied", "screening"].includes(d.stage) ? `<button class="ghost" id="send-test">${d.tests.length ? "Send the test again" : "Send screening test"}</button>` : ""}</div>`;
  const on = (s, fn) => box.querySelector(s)?.addEventListener("click", (e) => busy(e.target, fn));
  on("#ai-rescore", async () => {
    try {
      await api(`/admin/candidates/${id}/ai-score`, {});
      await reopen();
    } catch (e) {
      notice(e.message, true);
    }
  });
  on("#send-test", async () => {
    if (!confirm("Send this candidate the online screening test now? (A new link; any earlier link still works until it expires.)")) return;
    try {
      const r = await api(`/admin/candidates/${id}/test`, {});
      const link = r.link.startsWith("http") ? r.link : `${location.origin}${r.link}`;
      render();
      viewDialog(
        "Screening test sent",
        `<p class="muted">Emailed to the candidate. If email is not working, send this link yourself. It is shown only now and works for 3 days, for one sitting of the test.</p><label class="full">Test link<input id="test-link" readonly value="${esc(link)}"></label><div class="actions spaced"><button id="copy-test-link">Copy link</button><a class="button secondary" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`Your screening test: ${link}`)}">Share on WhatsApp</a></div>`,
      );
      document.querySelector("dialog #copy-test-link").onclick = async () => {
        await navigator.clipboard?.writeText(link).catch(() => {});
        notice("Link copied.");
      };
    } catch (e) {
      notice(e.message, true);
    }
  });
  box.querySelectorAll("[data-proctor]").forEach((b) =>
    b.addEventListener("click", () =>
      busy(b, async () => {
        const accept = b.dataset.decision === "accept";
        const note = prompt(accept ? "Why is the test fine? (optional note)" : "Why is it rejected? The candidate gets the polite rejection email.", "");
        if (note === null) return;
        try {
          await api(`/admin/tests/${b.dataset.proctor}/proctor-decision`, { decision: b.dataset.decision, note });
          notice(accept ? "Accepted: sent to the hiring manager." : "Rejected.");
          await reopen();
          render();
        } catch (e) {
          notice(e.message, true);
        }
      }),
    ),
  );
  box.querySelectorAll("[data-mark-test]").forEach((b) =>
    b.addEventListener("click", () =>
      busy(b, async () => {
        const marks = {};
        for (const i of box.querySelectorAll("[data-tmark]")) {
          if (i.value === "") return notice("Give a mark for every written answer.", true);
          marks[i.dataset.tmark] = Number(i.value);
        }
        try {
          const r = await api(`/admin/tests/${b.dataset.markTest}/mark`, { marks });
          notice(`Marked: ${r.score}%. ${r.passed ? "Passed: sent to the hiring manager." : "Not passed."}`);
          await reopen();
          render();
        } catch (e) {
          notice(e.message, true);
        }
      }),
    ),
  );
}

// ---- hiring manager: AI notes and interview questions ----
function teamAiHtml(c) {
  return `${c.ats != null && c.ai_score != null ? `<p><strong>Overall ATS score ${c.ats}%</strong></p>` : ""}${aiSummaryHtml(c.ai_summary, c.ai_score)}${c.test_score != null ? `<p><strong>Screening test:</strong> ${c.test_score}% (pass ${c.test_pass}%)</p>` : ""}${c.pipeline ? `<p><span class="pill neutral">${esc(PIPELINE[c.pipeline] || c.pipeline)}</span></p>` : ""}${["interview", "screening"].includes(c.stage) ? '<div class="actions"><button class="secondary" id="ai-kit">✨ AI interview questions</button></div><div id="ai-kit-out"></div>' : ""}`;
}
function wireTeamAi(c) {
  const b = document.querySelector("dialog #ai-kit");
  if (!b) return;
  b.onclick = () =>
    busy(b, async () => {
      const out = document.querySelector("dialog #ai-kit-out");
      try {
        const k = await api(`/team-hiring/candidates/${c.id}/interview-kit`, {});
        out.innerHTML = `<div class="ai-box"><p><strong>Focus:</strong> ${esc(k.focus)}</p><ol class="ai-kit">${k.questions.map((q) => `<li><strong>${esc(q.question)}</strong><small>Checks: ${esc(q.why)}</small><small>Strong answer: ${esc(q.good_answer)}</small></li>`).join("")}</ol><p class="muted"><small>After the interview, choose Shortlist below and Send to HR; HR then makes the offer.</small></p></div>`;
      } catch (e) {
        out.innerHTML = `<p class="error-text">${esc(e.message)}</p>`;
      }
    });
}

// ---- job boards (HR) ----
async function jobBoardsDialog(companyId) {
  const boards = await api("/admin/job-boards");
  const feed = `${location.origin}/api/careers/${companyId}/jobs.xml`;
  viewDialog(
    "Job boards",
    `<h3>Free, automatic</h3><ul class="plain-list"><li><strong>Google Jobs:</strong> every published job carries Google's job data on your careers page, so it can appear in Google job searches.</li><li><strong>Job feed</strong> for Indeed, Jooble, Adzuna, Careerjet and other job sites: give them this address once and they pick up every published job.<div class="actions"><input readonly value="${esc(feed)}" id="feed-url"><button class="secondary" id="copy-feed">Copy</button></div></li><li><strong>LinkedIn and WhatsApp:</strong> each job on the careers page has Share buttons.</li><li><strong>Applications from LinkedIn and Naukri</strong> that arrive by email are read by the careers mailbox (RMS → Sources) and scored like any other.</li></ul>
    <h3>Paid boards (LinkedIn, Naukri and others)</h3><p class="muted">Posting straight onto LinkedIn or Naukri needs their recruiter or partner API account. Once the company has one, add the posting address and key the board gives you. Each published job is then sent to it, by hand (Post to job boards on the job) or automatically. A tool such as Make or Zapier can also take this and post it for you.</p>
    ${boards.length ? `<div class="table-wrap"><table><thead><tr><th>Board</th><th>Address</th><th>Posting</th><th></th></tr></thead><tbody>${boards.map((b) => `<tr><td>${esc(b.name)}${b.active ? "" : ' <span class="pill neutral">Off</span>'}${b.last_error ? `<small class="error-text">${esc(b.last_error)}</small>` : ""}</td><td><small>${esc(b.url)}</small>${b.auth_hint ? `<small>${esc(b.auth_header)}: ${esc(b.auth_hint)}</small>` : ""}</td><td>${b.auto_post ? "Automatic" : "By hand"}</td><td><button class="ghost" data-board-edit="${b.id}">Edit</button> <button class="ghost" data-board-del="${b.id}">Remove</button></td></tr>`).join("")}</tbody></table></div>` : ""}
    <div class="actions"><button id="add-board">Add a job board</button></div>`,
  );
  const d = document.querySelector("dialog");
  d.querySelector("#copy-feed").onclick = async () => {
    await navigator.clipboard?.writeText(feed).catch(() => {});
    notice("Copied.");
  };
  const form = (b = {}) =>
    dialog(
      b.id ? `Edit · ${b.name}` : "Add a job board",
      `${input("name", "Name", b.name || "", 'required maxlength="60" placeholder="e.g. Naukri, LinkedIn"')}<label class="full">Posting address (https://…)<input name="url" value="${esc(b.url || "")}" required maxlength="500"></label>${input("auth_header", "Key header name", b.auth_header || "Authorization", 'maxlength="60"')}<label class="full">Key or token ${b.auth_hint ? `<small class="muted">(saved: ${esc(b.auth_hint)}; leave blank to keep)</small>` : ""}<input name="auth_value" type="password" autocomplete="off" maxlength="2000" placeholder="e.g. Bearer …"></label><label class="check full"><input type="checkbox" name="auto_post" ${b.auto_post ? "checked" : ""}> Post every newly published job automatically</label>${b.id ? `<label class="check full"><input type="checkbox" name="active" ${b.active ? "checked" : ""}> On</label>` : ""}`,
      async (f) => {
        const body = { name: f.name, url: f.url, auth_header: f.auth_header, auto_post: "auto_post" in f };
        if (f.auth_value) body.auth_value = f.auth_value;
        if (b.id) await api(`/admin/job-boards/${b.id}`, { ...body, active: "active" in f }, "PATCH");
        else await api("/admin/job-boards", body);
        notice("Saved.");
      },
    );
  d.querySelector("#add-board").onclick = () => form();
  d.querySelectorAll("[data-board-edit]").forEach((x) => (x.onclick = () => form(boards.find((b) => b.id === Number(x.dataset.boardEdit)))));
  d.querySelectorAll("[data-board-del]").forEach(
    (x) =>
      (x.onclick = async () => {
        if (!confirm("Remove this job board?")) return;
        await api(`/admin/job-boards/${x.dataset.boardDel}`, undefined, "DELETE");
        d.remove();
        jobBoardsDialog(companyId);
      }),
  );
}
async function postToBoards(openingId) {
  try {
    const r = await api(`/admin/openings/${openingId}/post-to-boards`, {});
    notice(r.results.map((x) => `${x.board}: ${x.status === "posted" ? "posted" : `failed (${x.error})`}`).join(" · "), r.results.some((x) => x.status !== "posted"));
  } catch (e) {
    notice(e.message, true);
  }
}
