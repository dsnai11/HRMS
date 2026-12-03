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

// ---- proctoring: camera on throughout, a photo every few seconds, warnings sent as they happen ----
let stream = null;
let snapTimer = null;
const report = (kind) => call("/event", { kind }).catch(() => {});
async function cameraOn() {
  if (stream?.getVideoTracks().some((tr) => tr.readyState === "live")) return stream;
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot use a camera. Open the link in Chrome, Edge or Safari on a device with a camera.");
  stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240, facingMode: "user" }, audio: false });
  return stream;
}
function showCamera(video) {
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  return video.play().catch(() => {});
}
function snap(video) {
  if (!video.videoWidth) return;
  const c = document.createElement("canvas");
  c.width = 320;
  c.height = Math.round((320 * video.videoHeight) / video.videoWidth) || 240;
  c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
  const data = c.toDataURL("image/jpeg", 0.6).split(",")[1];
  call("/snap", { image: data }).catch(() => {});
}
function stopProctoring() {
  clearInterval(snapTimer);
  stream?.getTracks().forEach((tr) => tr.stop());
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
}
function proctor(t, form) {
  const video = box.querySelector("#cam");
  const cover = box.querySelector("#cam-off");
  showCamera(video);
  const blocked = (on) => {
    cover.hidden = !on;
    form.inert = on;
  };
  const watch = () =>
    stream.getVideoTracks().forEach(
      (tr) =>
        (tr.onended = () => {
          report("camera_off");
          blocked(true);
        }),
    );
  watch();
  box.querySelector("#cam-retry").onclick = async () => {
    try {
      await cameraOn();
      await showCamera(video);
      watch();
      blocked(false);
      report("camera_on");
    } catch {
      box.querySelector("#cam-msg").textContent = "The camera is still off. Allow camera access for this site in the browser settings, then try again.";
    }
  };
  setTimeout(() => snap(video), 2000);
  snapTimer = setInterval(() => snap(video), (t.snap_seconds || 30) * 1000);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && !sending) report("tab_hidden");
  });
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement && !sending) report("fullscreen_exit");
  });
  form.addEventListener("paste", (e) => {
    e.preventDefault();
    report("paste");
  });
  form.addEventListener("copy", (e) => {
    e.preventDefault();
    report("copy");
  });
  form.addEventListener("contextmenu", (e) => e.preventDefault());
}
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
    stopProctoring();
    done(t, `${auto ? "Time is up and your answers were sent." : "Thank you. Your answers have been sent."} We will email you about the next step.`);
  } catch (e) {
    sending = false;
    form.querySelector("#test-error").textContent = e.message;
  }
}

// ---- booking a time: the link first asks for a time, then opens the test only at that time ----
let waitTimer = null;
function bookingScreen(t) {
  clearTimeout(waitTimer);
  if (t.slot_at && !t.changing) {
    box.innerHTML = `${head(t)}<div class="card"><h2>Your test is booked</h2><p class="test-slot">${esc(t.slot_text)}</p><ul class="join-steps"><li>Open this same link at that time. It opens ${t.open_minutes} minutes before and closes ${t.grace_minutes} minutes after the start time.</li><li>${t.count} questions · ${t.minutes} minutes${t.proctored ? " · camera on (proctored)" : ""}.</li><li>We have emailed you the time and will remind you about an hour before.</li></ul><p class="muted" id="opens"></p>${t.can_change ? '<button type="button" class="secondary" id="change">Change the time</button>' : ""}</div>`;
    const opens = box.querySelector("#opens");
    const end = Date.now() + t.opens_in * 1000;
    const tick = () => {
      const s = Math.max(0, Math.round((end - Date.now()) / 1000));
      if (s <= 0) return call("").then(render);
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      opens.textContent = `The test opens in ${h ? `${h} h ` : ""}${m} min${h ? "" : ` ${s % 60} s`}.`;
      waitTimer = setTimeout(tick, 1000);
    };
    tick();
    const change = box.querySelector("#change");
    if (change) change.onclick = () => bookingScreen({ ...t, changing: true });
    return;
  }
  const days = [...new Set(t.slots.map((s) => s.day))];
  box.innerHTML = `${head(t)}<div class="card"><h2>${t.slot_at ? "Change the time of your test" : "Choose a time for your test"}</h2><p class="muted">${t.count} questions · ${t.minutes} minutes${t.proctored ? " · camera on (proctored)" : ""}. Pick a time when you can sit undisturbed with a steady connection.${t.book_by ? ` Book before ${esc(new Date(t.book_by).toLocaleString("en-IN", { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }))}.` : ""}</p>${
    t.slots.length
      ? `<form id="book" class="form-grid"><label>Day<select name="day">${days.map((d) => `<option>${esc(d)}</option>`).join("")}</select></label><label>Time (India time)<select name="slot"></select></label><p class="error-text full" id="test-error" role="alert"></p><div class="actions full"><button type="submit">Book this time</button>${t.slot_at ? '<button type="button" class="ghost" id="keep">Keep my booked time</button>' : ""}</div></form>`
      : '<p class="error-text">No times are free just now. Please contact the recruiter.</p>'
  }</div>`;
  const form = box.querySelector("#book");
  if (!form) return;
  const fill = () =>
    (form.slot.innerHTML = t.slots
      .filter((s) => s.day === form.day.value)
      .map((s) => `<option value="${esc(s.at)}">${esc(s.time)}</option>`)
      .join(""));
  form.day.onchange = fill;
  fill();
  const keep = box.querySelector("#keep");
  if (keep) keep.onclick = () => bookingScreen({ ...t, changing: false });
  form.onsubmit = async (e) => {
    e.preventDefault();
    e.submitter.disabled = true;
    try {
      render(await call("/book", { slot: form.slot.value }));
    } catch (err) {
      e.submitter.disabled = false;
      form.querySelector("#test-error").textContent = err.message;
    }
  };
}

function render(t) {
  document.title = `${t.company} · Screening test`;
  if (t.status === "expired") return done(t, "This test link has expired. Please contact the recruiter if you still want to be considered.");
  if (["submitted", "marked"].includes(t.status)) return done(t, "You have already completed this test. Thank you.");
  if (t.status === "sent" && t.booking && (!t.slot_at || t.opens_in > 0 || t.changing)) return bookingScreen(t);
  if (t.status === "sent" || (t.proctored && t.status === "started" && !stream)) {
    const again = t.status === "started";
    box.innerHTML = `${head(t)}<div class="card"><h2>${again ? "Turn your camera back on" : "Before you start"}</h2>${
      again
        ? '<p class="muted">Your test is running and the timer has not stopped. Turn the camera on to see the questions again. Reloading the page is recorded.</p>'
        : `<ul class="join-steps"><li>${t.count} questions · ${t.minutes} minutes</li><li>The timer starts when you press Start and cannot be paused.</li><li>Answer in your own words; do not copy from the internet or use AI tools.</li><li>Your answers are sent by themselves when the time runs out.</li>${t.proctored ? "<li><strong>Proctored:</strong> your camera stays on for the whole test and a photo is taken every " + (t.snap_seconds || 30) + " seconds. Leaving the test window or full screen, copying, pasting and the camera going off are recorded. Sit alone, in good light, facing the camera.</li>" : ""}</ul>`
    }${
      t.proctored
        ? `<div class="cam-check"><video id="cam" class="cam-preview" autoplay muted playsinline></video><div><button type="button" class="secondary" id="cam-on">Turn on camera</button><p class="muted" id="cam-msg">Allow camera access when the browser asks.</p></div></div>${again ? "" : '<label class="check"><input type="checkbox" id="consent"> I agree to my camera being on and photos being taken during this test. They are seen only by the hiring team and deleted after 90 days.</label>'}`
        : ""
    }<button id="start" ${t.proctored ? "disabled" : ""}>${again ? "Continue the test" : "Start the test"}</button><p class="error-text" id="test-error"></p></div>`;
    const startBtn = box.querySelector("#start");
    const consent = box.querySelector("#consent");
    const ready = () => (startBtn.disabled = t.proctored && !(stream && (again || consent?.checked)));
    if (consent) consent.onchange = ready;
    if (t.proctored)
      box.querySelector("#cam-on").onclick = async () => {
        try {
          await cameraOn();
          await showCamera(box.querySelector("#cam"));
          box.querySelector("#cam-msg").textContent = "Camera is on. Make sure your face is clearly visible.";
          ready();
        } catch (err) {
          box.querySelector("#cam-msg").textContent =
            err.name === "NotAllowedError" ? "Camera access was blocked. Allow it for this site in the browser settings, then try again." : err.message || "No camera was found.";
        }
      };
    startBtn.onclick = async (e) => {
      e.target.disabled = true;
      try {
        // Full screen where the browser allows it; never wait long (some phones and in-app browsers never answer).
        if (t.proctored && document.documentElement.requestFullscreen)
          await Promise.race([document.documentElement.requestFullscreen().catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
        render(await call("/start", t.proctored ? { consent: true, camera: true } : {}));
      } catch (err) {
        e.target.disabled = false;
        box.querySelector("#test-error").textContent = err.message;
      }
    };
    return;
  }
  // Started: the questions and a countdown.
  box.innerHTML = `${head(t)}<p class="test-timer" id="timer" role="timer"></p>${
    t.proctored
      ? '<video id="cam" class="cam-live" autoplay muted playsinline aria-label="Your camera"></video><div class="cam-off" id="cam-off" hidden><div class="card"><h2>Your camera is off</h2><p id="cam-msg">Turn it back on to carry on with the test. The timer has not stopped.</p><button type="button" id="cam-retry">Turn the camera on</button></div></div>'
      : ""
  }<form id="answers" class="card">${t.questions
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
  if (t.proctored) proctor(t, form);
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
