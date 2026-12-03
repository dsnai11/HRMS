// The online screening test a candidate opens from the emailed link (test.html?t=…).
// Questions appear only after Start; the timer runs on the server, and the answers are
// sent once at the end (and sent by themselves when the time runs out).
const box = document.querySelector("#test");
const token = new URLSearchParams(location.search).get("t") || "";
const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
async function call(path, body) {
  const res = await fetch(`/api/careers/test/${encodeURIComponent(token)}${path}`, {
    ...(body !== undefined ? { method: "POST", body: JSON.stringify(body) } : {}),
    headers: { "Content-Type": "application/json" },
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || "Something went wrong.");
  return out;
}
const head = (t) =>
  `<header><img class="page-logo" src="/brand/logo.png" alt=""><p class="eyebrow">${esc(t.company)}</p><h1>Screening test</h1><p class="muted">${esc(t.position)}</p></header>`;
const done = (t, msg) => (box.innerHTML = `${head(t)}<div class="card"><div class="join-ok">${esc(msg)}</div></div>`);

let timer = null;
let sending = false;
async function submit(t, form, auto) {
  if (sending) return;
  sending = true;
  clearInterval(timer);
  const answers = {};
  for (const q of t.questions) {
    const v = q.type === "mcq" ? form.querySelector(`input[name="q${q.n}"]:checked`)?.value : form.querySelector(`[name="q${q.n}"]`)?.value;
    if (v !== undefined && v !== "") answers[q.n] = q.type === "mcq" ? Number(v) : v;
  }
  try {
    await call("/submit", { answers });
    done(t, `${auto ? "Time is up and your answers were sent." : "Thank you. Your answers have been sent."} We will email you about the next step.`);
  } catch (e) {
    sending = false;
    form.querySelector("#test-error").textContent = e.message;
  }
}

function render(t) {
  document.title = `${t.company} · Screening test`;
  if (t.status === "expired") return done(t, "This test link has expired. Please contact the recruiter if you still want to be considered.");
  if (["submitted", "marked"].includes(t.status)) return done(t, "You have already completed this test. Thank you.");
  if (t.status === "sent") {
    box.innerHTML = `${head(t)}<div class="card"><h2>Before you start</h2><ul class="join-steps"><li>${t.count} questions · ${t.minutes} minutes</li><li>The timer starts when you press Start and cannot be paused.</li><li>Answer in your own words; do not copy from the internet or use AI tools.</li><li>Your answers are sent by themselves when the time runs out.</li></ul><button id="start">Start the test</button><p class="error-text" id="test-error"></p></div>`;
    box.querySelector("#start").onclick = async (e) => {
      e.target.disabled = true;
      try {
        render(await call("/start", {}));
      } catch (err) {
        e.target.disabled = false;
        box.querySelector("#test-error").textContent = err.message;
      }
    };
    return;
  }
  // Started: the questions and a countdown.
  box.innerHTML = `${head(t)}<p class="test-timer" id="timer" role="timer"></p><form id="answers" class="card">${t.questions
    .map(
      (q, i) =>
        `<fieldset class="test-q"><legend>${i + 1}. ${esc(q.text)}</legend>${
          q.type === "mcq"
            ? q.options.map((o, j) => `<label class="check"><input type="radio" name="q${q.n}" value="${j}"> ${esc(o)}</label>`).join("")
            : `<textarea name="q${q.n}" rows="4" maxlength="3000" placeholder="Your answer (2–4 sentences)"></textarea>`
        }</fieldset>`,
    )
    .join("")}<p class="error-text" id="test-error" role="alert"></p><button type="submit">Submit answers</button></form>`;
  const form = box.querySelector("#answers");
  form.onsubmit = (e) => {
    e.preventDefault();
    const blank = t.questions.filter((q) => (q.type === "mcq" ? !form.querySelector(`input[name="q${q.n}"]:checked`) : !form.querySelector(`[name="q${q.n}"]`).value.trim())).length;
    if (blank && !confirm(`${blank} question(s) are not answered. Submit anyway?`)) return;
    submit(t, form, false);
  };
  const end = Date.now() + t.seconds_left * 1000;
  const tick = () => {
    const s = Math.max(0, Math.round((end - Date.now()) / 1000));
    const el = box.querySelector("#timer");
    if (el) {
      el.textContent = `Time left ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
      el.classList.toggle("low", s < 120);
    }
    if (s <= 0) submit(t, form, true);
  };
  tick();
  timer = setInterval(tick, 1000);
}

if (!token) box.innerHTML = '<div class="card"><p>This test link is not complete. Open the link from your email again.</p></div>';
else
  call("")
    .then(render)
    .catch((e) => (box.innerHTML = `<div class="card"><p class="error-text">${esc(e.message)}</p></div>`));
