// Learning: self-paced courses (lessons, quiz, certificate), a catalogue to enrol in,
// certificates with renewal, department-wise assignment and reports, and tracked training.
let learnTab = "mine";
let reportCourse = "";
const LESSON_KIND = { text: "Text", link: "Link", video: "Video link" };

// LMS → My Courses: what a person takes. LMS → Manage courses (HR, admins, the platform owner):
// building courses, the report and training sessions.
let learnManageTab = "manage";
let learnTeam = { has_team: false, rows: [] };
async function learningPage(id, mode = "learner") {
  const managing = mode === "manage" && has("performance.manage");
  const tabs = managing
    ? { manage: "Manage courses", report: "Department report", followup: "Overdue and failed", design: "Certificate design", sessions: "Training sessions" }
    : { mine: "My learning", catalogue: "Course catalogue", certificates: "My certificates" };
  if (!managing) {
    learnTeam = await api("/learning-team");
    if (learnTeam.has_team) tabs.team = "My team";
  }
  if (managing && !tabs[learnManageTab]) learnManageTab = "manage";
  if (!managing && !tabs[learnTab]) learnTab = "mine";
  const current = managing ? learnManageTab : learnTab;
  const html = await learningHtml(current);
  if (id !== renderId) return;
  document.querySelector("#content").innerHTML =
    heading(
      managing ? "Manage courses" : "My learning",
      managing ? "Build courses and quizzes, assign them, and see who has finished." : "Your courses, quizzes and certificates.",
    ) +
    `<div class="tabbar">${Object.entries(tabs)
      .map(
        ([k, l]) =>
          `<button class="${k === current ? "" : "secondary"}" data-tab="${k}">${l}</button>`,
      )
      .join("")}</div><div id="tab">${html}</div>`;
  document
    .querySelectorAll("[data-tab]")
    .forEach(
      (b) =>
        (b.onclick = () => {
          if (managing) learnManageTab = b.dataset.tab;
          else learnTab = b.dataset.tab;
          render();
        }),
    );
  learningWire(current);
}

async function learningHtml(tab) {
  if (tab === "sessions") return sessionsAdminHtml();
  if (tab === "followup") return learnFollowupHtml();
  if (tab === "team") return learnTeamHtml();
  if (tab === "design") return certDesignHtml();
  if (tab === "catalogue") {
    const rows = await api("/learning-catalogue");
    if (!rows.length)
      return `<div class="card">${empty("No open courses yet", "Courses HR opens to everyone appear here, and you can join them yourself.")}</div>`;
    const cats = [...new Set(rows.map((c) => c.category || "General"))];
    return cats
      .map(
        (cat) =>
          `<div class="card"><div class="eyebrow">${esc(cat)}</div><div class="course-grid">${rows
            .filter((c) => (c.category || "General") === cat)
            .map(
              (c) =>
                `<div class="course-tile"><h3>${esc(c.title)}</h3><p class="muted">${esc(c.description || "")}</p><p><span class="pill neutral">${c.hours} h</span> <span class="pill neutral">${c.lessons} lesson${c.lessons === 1 ? "" : "s"}</span>${c.questions ? ' <span class="pill neutral">Quiz</span>' : ""}${c.valid_months ? ` <span class="pill neutral">Renew every ${c.valid_months} months</span>` : ""}</p>${
                  c.record_id
                    ? c.status === "completed"
                      ? '<span class="pill">Completed</span>'
                      : `<button class="secondary" data-open-course="${c.record_id}">Continue</button>`
                    : `<button data-enrol="${c.id}">Join course</button>`
                }</div>`,
            )
            .join("")}</div></div>`,
      )
      .join("");
  }
  if (tab === "certificates") {
    const rows = await api("/certificates/mine");
    return `<div class="card"><h2>My certificates</h2><p class="muted">Every certificate you have earned, including earlier ones for courses you renewed.</p>${
      rows.length
        ? `<div class="table-wrap"><table><thead><tr><th>Course</th><th>Completed</th><th>Score</th><th>Valid until</th><th>Number</th><th></th></tr></thead><tbody>${rows
            .map(
              (c) =>
                `<tr><td>${esc(c.title)}</td><td>${fmtDate(c.completed_on)}</td><td>${c.score != null ? `${c.score}%` : "—"}</td><td>${c.expires_on ? `${fmtDate(c.expires_on)}${c.expired ? ' <span class="pill">Expired</span>' : ""}` : "No expiry"}</td><td><small>${esc(c.certificate_no)}</small></td><td><a class="button secondary" target="_blank" rel="noopener" href="/letter.html?type=cert&id=${c.id}">View</a></td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : empty("No certificates yet", "Finish a course to earn your first certificate.")
    }</div>`;
  }
  if (tab === "report") {
    const [courses, rows] = await Promise.all([
      api("/admin/trainings"),
      api(`/admin/learning-report${reportCourse ? `?training_id=${reportCourse}` : ""}`),
    ]);
    const total = rows.reduce(
      (a, r) => ({
        assigned: a.assigned + r.assigned,
        completed: a.completed + r.completed,
        overdue: a.overdue + r.overdue,
        hours: a.hours + r.hours,
      }),
      { assigned: 0, completed: 0, overdue: 0, hours: 0 },
    );
    return `<div class="stats">${[
      ["Assigned", total.assigned],
      ["Completed", total.completed],
      ["Completion", `${total.assigned ? Math.round((total.completed / total.assigned) * 100) : 0}%`],
      ["Overdue", total.overdue],
      ["Learning hours", Math.round(total.hours * 10) / 10],
    ]
      .map(
        ([l, v]) =>
          `<div class="stat"><div class="stat-label">${l}</div><div class="stat-value">${v}</div></div>`,
      )
      .join("")}</div><div class="card"><div class="card-head"><div><h2>By department</h2><p class="muted">Active employees only. Expiring means a certificate runs out within 30 days.</p></div><div class="actions"><select id="report-course" aria-label="Course"><option value="">All courses and training</option>${courses
      .map(
        (c) =>
          `<option value="${c.id}" ${String(c.id) === reportCourse ? "selected" : ""}>${esc(c.title)}</option>`,
      )
      .join("")}</select><button class="secondary" id="report-csv">Download CSV</button></div></div>${
      rows.length
        ? `<div class="table-wrap"><table><thead><tr><th>Department</th><th>Assigned</th><th>Completed</th><th>In progress</th><th>Overdue</th><th>Expiring</th><th>Completion</th></tr></thead><tbody>${rows
            .map(
              (r) =>
                `<tr><td>${esc(r.department)}</td><td>${r.assigned}</td><td>${r.completed}</td><td>${r.in_progress}</td><td>${r.overdue ? `<span class="pill">${r.overdue}</span>` : 0}</td><td>${r.expiring}</td><td><progress class="meter" max="100" value="${r.completion}" aria-label="${r.completion}% complete"></progress> ${r.completion}%</td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : empty("Nothing assigned yet", "Assign courses to departments to see their progress here.")
    }</div>`;
  }
  if (tab === "mine") {
    const [rows, sessions] = await Promise.all([
      api("/trainings/mine"),
      mySessionsHtml(),
    ]);
    return `${sessions}<div class="card"><h2>My learning</h2>${
      rows.length
        ? `<div class="table-wrap"><table><thead><tr><th>Course</th><th>Hours</th><th>Due</th><th>Status</th><th></th></tr></thead><tbody>${rows
            .map(
              (t) =>
                `<tr><td>${esc(t.title)}${t.mandatory ? ' <span class="pill">Mandatory</span>' : ""}${t.category ? `<small>${esc(t.category)}</small>` : ""}${t.status === "completed" && t.expires_on ? `<small>Valid until ${fmtDate(t.expires_on)}</small>` : ""}</td><td>${t.hours}</td><td>${t.due_date ? fmtDate(t.due_date) : "—"}${t.status === "assigned" && t.due_date && t.due_date < today() ? ' <span class="pill">Overdue</span>' : ""}</td><td><span class="pill ${t.status === "completed" ? "" : "neutral"}">${t.status === "completed" ? `Done ${fmtDate(t.completed_on)}${t.score != null ? ` · ${t.score}%` : ""}` : "To do"}</span></td><td>${
                  t.kind === "course"
                    ? t.status === "completed"
                      ? `<a class="button secondary" target="_blank" rel="noopener" href="/letter.html?type=certificate&id=${t.id}">Certificate</a>`
                      : `<button class="secondary" data-open-course="${t.id}">Open course</button>`
                    : t.status === "assigned" && !t.mandatory
                      ? `<button class="secondary" data-done-train="${t.id}">Mark done</button>`
                      : t.status === "assigned"
                        ? "<small>Confirmed by your manager or HR</small>"
                        : ""
                }</td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : empty("Nothing assigned", "Courses assigned to you appear here.")
    }</div>`;
  }
  const rows = await api("/admin/trainings");
  return `<div class="card"><div class="card-head"><div><h2>Courses and training</h2><p class="muted">A course has lessons and an optional quiz; people finish it themselves and get a certificate. Tracked training is confirmed by a manager or HR.</p></div><div class="actions"><button class="secondary" id="new-training">Assign tracked training</button><button class="secondary" id="template-course">Ready-made course</button><button id="new-course">New course</button></div></div>${
    rows.length
      ? `<div class="table-wrap"><table><thead><tr><th>Title</th><th>Type</th><th>Due</th><th>Completed</th><th></th></tr></thead><tbody>${rows.map((t) => `<tr><td>${esc(t.title)}${t.mandatory ? ' <span class="pill">Mandatory</span>' : ""}${t.open_enrol ? ' <span class="pill neutral">In catalogue</span>' : ""}${t.active ? "" : ' <span class="pill neutral">Off</span>'}${t.category ? `<small>${esc(t.category)}</small>` : ""}</td><td>${t.kind === "course" ? "Course" : "Tracked"}</td><td>${t.due_date ? fmtDate(t.due_date) : "—"}</td><td>${t.completed} of ${t.assigned}</td><td><button class="secondary" data-train="${t.id}" data-name="${esc(t.title)}" data-kind="${t.kind}">Records</button> <button class="ghost" data-audience="${t.id}" data-name="${esc(t.title)}">Departments</button>${t.kind === "course" ? ` <button class="ghost" data-edit-course="${t.id}">Edit</button> <button class="ghost" data-assign-course="${t.id}">Assign</button> <button class="ghost" data-course-settings="${t.id}">Settings</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`
      : empty(
          "No courses",
          "Create a course, add lessons and a quiz, then assign it.",
        )
  }</div>`;
}

// ---- learner: course player ------------------------------------------------------------------
async function courseDialog(recordId) {
  const c = await api(`/learning/${recordId}`);
  const allDone = c.lessons.every((l) => l.done);
  const lessonHtml = c.lessons
    .map(
      (l, i) =>
        `<div class="card lesson"><h3>${i + 1}. ${esc(l.title)} ${l.done ? `<span class="pill">${l.uploaded ? "Watched" : "Read"}</span>` : ""}</h3>${
          l.kind === "text"
            ? `<p class="prewrap">${esc(l.body)}</p>`
            : l.uploaded
              ? l.body
                ? `<video class="lesson-video" data-video="${l.id}" src="${esc(l.body)}" controls preload="metadata" playsinline controlslist="nodownload"></video>`
                : '<p class="error-text">This video is missing. Ask HR to upload it again.</p>'
              : `<p><a class="button secondary" href="${esc(l.body)}" target="_blank" rel="noopener noreferrer">Open ${l.kind === "video" ? "video" : "link"}</a></p>`
        }${
          l.done || c.status === "completed"
            ? ""
            : l.uploaded
              ? `<button class="secondary" data-lesson="${l.id}" disabled>Mark as watched</button> <small class="muted" data-watch-note="${l.id}">Unlocks after you watch the video to the end.</small>`
              : `<button class="secondary" data-lesson="${l.id}">Mark as read</button>`
        }</div>`,
    )
    .join("");
  const quiz =
    c.questions.length && c.status !== "completed"
      ? allDone
        ? c.attempts_left === 0
          ? '<p class="error-text">You have used all your attempts. Ask HR to reset them.</p>'
          : `<form id="quiz" class="card"><h3>Quiz</h3><p class="muted">Pass mark ${c.pass_mark}%.${c.attempts_left != null ? ` ${c.attempts_left} attempt(s) left.` : ""}${c.best_score != null ? ` Best so far: ${c.best_score}%.` : ""}</p>${c.questions.map((q, i) => `<fieldset><legend>${i + 1}. ${esc(q.question)}</legend>${q.options.map((o, j) => `<label class="check"><input type="radio" name="q${i}" value="${j}" required> ${esc(o)}</label>`).join("")}</fieldset>`).join("")}<p id="quiz-result" class="error-text" role="status"></p><button type="submit">Submit answers</button></form>`
        : '<p class="muted">The quiz opens after you mark every lesson as read.</p>'
      : "";
  viewDialog(
    c.title,
    `<p class="muted">${esc(c.description || "")} ${c.hours} hour(s)${c.due_date ? ` · due ${fmtDate(c.due_date)}` : ""}</p>${
      c.status === "completed"
        ? `<p class="notice-ok">Completed ${fmtDate(c.completed_on)}${c.score != null ? ` · ${c.score}%` : ""}. <a href="/letter.html?type=certificate&id=${c.id}" target="_blank" rel="noopener">Certificate</a></p>`
        : ""
    }${lessonHtml}${quiz}`,
  );
  // An uploaded video must be watched (nearly) to the end before it can be marked as watched.
  document.querySelectorAll("dialog video[data-video]").forEach((v) => {
    const watched = c.lessons.find((l) => String(l.id) === v.dataset.video)?.done || c.status === "completed";
    // Until the video has been watched once, it cannot be skipped ahead (going back is fine).
    let seen = 0;
    if (!watched) {
      v.addEventListener("timeupdate", () => {
        if (!v.seeking && v.currentTime <= seen + 2) seen = Math.max(seen, v.currentTime);
      });
      v.addEventListener("seeking", () => {
        if (v.currentTime > seen + 2) v.currentTime = seen;
      });
    }
    // The server keeps its own count of how much was played, so the lesson cannot be marked
    // as watched by calling it directly. Report every 15 seconds of play, and at the end.
    let reported = 0;
    const report = () => {
      if (watched || !v.duration || seen <= reported) return Promise.resolve();
      reported = seen;
      return api(`/learning/${recordId}/lessons/${v.dataset.video}/watch`, { seen, duration: v.duration }).catch(() => {});
    };
    const unlock = async () => {
      const b = document.querySelector(`dialog [data-lesson="${v.dataset.video}"]`);
      if (!b || !b.disabled) return;
      await report();
      b.disabled = false;
      document.querySelector(`dialog [data-watch-note="${v.dataset.video}"]`)?.remove();
    };
    if (!watched) {
      v.addEventListener("timeupdate", () => {
        if (seen - reported >= 15) report();
      });
      v.addEventListener("pause", report);
    }
    v.addEventListener("ended", () => {
      seen = Math.max(seen, v.duration || 0);
      unlock();
    });
    v.addEventListener("timeupdate", () => {
      if (v.duration && v.currentTime / v.duration >= 0.95) unlock();
    });
  });
  document.querySelectorAll("dialog [data-lesson]").forEach(
    (b) =>
      (b.onclick = () =>
        busy(b, async () => {
          const r = await api(
            `/learning/${recordId}/lessons/${b.dataset.lesson}/done`,
            {},
          );
          if (r.completed) notice("Course completed. Well done.");
          await courseDialog(recordId);
          render();
        })),
  );
  const form = document.querySelector("dialog #quiz");
  if (form)
    form.onsubmit = async (e) => {
      e.preventDefault();
      e.submitter.disabled = true;
      try {
        const answers = c.questions.map((_, i) =>
          Number(form.elements[`q${i}`].value),
        );
        const r = await api(`/learning/${recordId}/quiz`, { answers });
        if (r.passed) {
          notice(`Passed with ${r.score}%. Your certificate is ready.`);
          await courseDialog(recordId);
          render();
        } else {
          const wrong = r.correct
            .map((ok, i) => (ok ? null : i + 1))
            .filter(Boolean);
          document.querySelector("dialog #quiz-result").textContent =
            `Score ${r.score}% (pass mark ${r.pass_mark}%). Check question ${wrong.join(", ")}.${r.attempts_left != null ? ` ${r.attempts_left} attempt(s) left.` : ""}`;
          e.submitter.disabled = false;
          if (r.attempts_left === 0) await courseDialog(recordId);
        }
      } catch (err) {
        document.querySelector("dialog #quiz-result").textContent = err.message;
        e.submitter.disabled = false;
      }
    };
}

// ---- HR: uploading a lesson video -------------------------------------------------------------
// Sent in parts, so a big video never hits the request size limit; returns { id, body, name }.
async function uploadLessonVideo(file, progress) {
  if (!/^video\/(mp4|webm)$/.test(file.type)) throw new Error("Choose an MP4 (or WebM) video.");
  const start = await api("/admin/learning/media", { name: file.name, mime: file.type, size: file.size });
  for (let seq = 0; seq < start.parts; seq++) {
    const part = file.slice(seq * start.part_size, (seq + 1) * start.part_size);
    let tries = 0;
    for (;;) {
      try {
        await api(`/admin/learning/media/${start.id}/parts/${seq}`, { data: await readAsBase64(part) });
        break;
      } catch (err) {
        if (++tries >= 3) throw err; // a dropped connection is tried again twice
      }
    }
    progress?.(Math.round(((seq + 1) / start.parts) * 100));
  }
  return api(`/admin/learning/media/${start.id}/finish`, {});
}
function wireVideoUploads(d) {
  d.querySelectorAll("[data-video-pick]").forEach(
    (b) => (b.onclick = () => d.querySelector(`[data-video-upload="${b.dataset.videoPick}"]`).click()),
  );
  d.querySelectorAll("[data-video-upload]").forEach((input) => {
    input.onchange = async () => {
      const n = input.dataset.videoUpload;
      const status = d.querySelector(`[data-video-status="${n}"]`);
      const file = input.files[0];
      if (!file) return;
      const save = d.querySelector('button[type="submit"], .dialog-actions button:not(.secondary)');
      if (save) save.disabled = true;
      try {
        const r = await uploadLessonVideo(file, (p) => (status.textContent = `Uploading ${file.name}: ${p}%`));
        d.querySelector(`[name="l_kind_${n}"]`).value = "video";
        d.querySelector(`[name="l_body_${n}"]`).value = r.body;
        const title = d.querySelector(`[name="l_title_${n}"]`);
        if (!title.value) title.value = file.name.replace(/\.[^.]+$/, "");
        status.textContent = `Uploaded video: ${r.name}. Save the course to keep it.`;
      } catch (err) {
        status.textContent = err.message;
      } finally {
        if (save) save.disabled = false;
        input.value = "";
      }
    };
  });
}

// ---- HR: course builder ----------------------------------------------------------------------
let builderSeq = 0;
const lessonRow = (l = {}) => {
  const n = ++builderSeq;
  return `<div class="card builder-row" data-row><label>Lesson title<input name="l_title_${n}" value="${esc(l.title || "")}" maxlength="120"></label><label>Type<select name="l_kind_${n}">${Object.entries(
    LESSON_KIND,
  )
    .map(
      ([k, v]) =>
        `<option value="${k}" ${l.kind === k ? "selected" : ""}>${v}</option>`,
    )
    .join(
      "",
    )}</select></label><label class="full">Text, or the web address for a link or video<textarea name="l_body_${n}" rows="4" maxlength="20000">${esc(l.body || "")}</textarea></label><div class="full actions"><button type="button" class="secondary" data-video-pick="${n}">Upload a video (MP4)</button><input type="file" accept="video/mp4,video/webm" data-video-upload="${n}" hidden><small class="muted" data-video-status="${n}">${l.media_name ? `Uploaded video: ${esc(l.media_name)}` : "Or upload the video file itself; people watch it inside the course."}</small></div><button type="button" class="ghost" data-remove-row>Remove lesson</button></div>`;
};
const questionRow = (q = {}) => {
  const n = ++builderSeq;
  const o = q.options || [];
  return `<div class="card builder-row" data-row><label class="full">Question<input name="q_text_${n}" value="${esc(q.question || "")}" maxlength="300"></label>${[0, 1, 2, 3].map((i) => `<label>Choice ${i + 1}<input name="q_o${i}_${n}" value="${esc(o[i] || "")}" maxlength="150"></label>`).join("")}<label>Correct answer<select name="q_c_${n}">${[0, 1, 2, 3].map((i) => `<option value="${i}" ${q.correct === i ? "selected" : ""}>Choice ${i + 1}</option>`).join("")}</select></label><label>Why (shown after passing)<input name="q_e_${n}" value="${esc(q.explanation || "")}" maxlength="300"></label><button type="button" class="ghost" data-remove-row>Remove question</button></div>`;
};
function collectContent(f) {
  const lessons = [];
  const questions = [];
  for (const k of Object.keys(f)) {
    let m = /^l_title_(\d+)$/.exec(k);
    if (m && (f[k] || f[`l_body_${m[1]}`]))
      lessons.push({
        title: f[k],
        kind: f[`l_kind_${m[1]}`],
        body: f[`l_body_${m[1]}`],
      });
    m = /^q_text_(\d+)$/.exec(k);
    if (m && f[k]) {
      const options = [0, 1, 2, 3]
        .map((i) => f[`q_o${i}_${m[1]}`])
        .filter(Boolean);
      const wanted = Number(f[`q_c_${m[1]}`]);
      // Blank choices are dropped, so find the correct one by position among those kept.
      const kept = [0, 1, 2, 3].filter((i) => f[`q_o${i}_${m[1]}`]);
      questions.push({
        question: f[k],
        options,
        correct: kept.indexOf(wanted),
        explanation: f[`q_e_${m[1]}`] || undefined,
      });
    }
  }
  return { lessons, questions };
}
async function courseBuilder(id) {
  const c = await api(`/admin/learning/${id}`);
  if (c.locked)
    return viewDialog(
      c.title,
      "<p>People have already started this course, so its content is locked. Create a new course if you need changes.</p>",
    );
  dialog(
    `Edit course · ${c.title}`,
    `<div class="full" id="lessons"><h3>Lessons</h3>${c.lessons.map(lessonRow).join("")}</div><div class="full actions"><button type="button" class="secondary" id="add-lesson">Add a lesson</button></div><div class="full" id="questions"><h3>Quiz (optional)</h3>${c.questions.map(questionRow).join("")}</div><div class="full actions"><button type="button" class="secondary" id="add-question">Add a question</button></div>`,
    async (f) => {
      const r = await api(
        `/admin/learning/${id}/content`,
        collectContent(f),
        "PUT",
      );
      notice(`Saved ${r.lessons} lesson(s) and ${r.questions} question(s).`);
    },
  );
  const d = document.querySelector("dialog");
  d.classList.add("wide");
  const wireRows = () =>
    d
      .querySelectorAll("[data-remove-row]")
      .forEach((b) => (b.onclick = () => b.closest("[data-row]").remove()));
  const add = (box, html) => {
    d.querySelector(box).insertAdjacentHTML("beforeend", html);
    wireRows();
    wireVideoUploads(d);
  };
  d.querySelector("#add-lesson").onclick = () => add("#lessons", lessonRow());
  d.querySelector("#add-question").onclick = () =>
    add("#questions", questionRow());
  wireRows();
  wireVideoUploads(d);
}

// Who a course goes to: departments, branches and designations. People who join or move
// into a group later get it automatically.
async function audienceDialog(id, name) {
  const [org, rules] = await Promise.all([
    api("/admin/org"),
    api(`/admin/learning/${id}/audience`),
  ]);
  const row = (r = {}) =>
    `<div class="form-grid audience-row full" data-row><label>Department<select name="department_id">${options(org.departments, r.department_id, "Any department")}</select></label><label>Branch<select name="branch_id">${options(org.branches, r.branch_id, "Any branch")}</select></label><label>Designation<select name="designation_id">${options(org.designations, r.designation_id, "Any designation")}</select></label><button type="button" class="ghost" data-remove-row>Remove</button></div>`;
  dialog(
    `Departments · ${name}`,
    `<p class="full muted">Each line picks a group, for example the Sales department, or Credit officers in the Jaipur branch. Everyone in a group gets the training now, and people who join or move into it later get it automatically. A line left on "Any" for all three means everyone.</p><div class="full" id="aud-rows">${rules.map(row).join("")}</div><div class="full actions"><button type="button" class="secondary" id="aud-add">Add a group</button></div>`,
    async () => {
      const rows = [...document.querySelectorAll("dialog [data-row]")].map((r) => {
        const v = (n) => r.querySelector(`[name=${n}]`).value || null;
        return {
          department_id: v("department_id") && Number(v("department_id")),
          branch_id: v("branch_id") && Number(v("branch_id")),
          designation_id: v("designation_id") && Number(v("designation_id")),
        };
      });
      const r = await api(`/admin/learning/${id}/audience`, { rules: rows }, "PUT");
      notice(
        r.rules
          ? `Saved ${r.rules} group(s). Assigned to ${r.assigned} more ${r.assigned === 1 ? "person" : "people"}.`
          : "Groups cleared. People already assigned keep the training.",
      );
    },
  );
  const d = document.querySelector("dialog");
  d.classList.add("wide");
  const wire = () =>
    d
      .querySelectorAll("[data-remove-row]")
      .forEach((b) => (b.onclick = () => b.closest("[data-row]").remove()));
  d.querySelector("#aud-add").onclick = () => {
    d.querySelector("#aud-rows").insertAdjacentHTML("beforeend", row());
    wire();
  };
  if (!rules.length) d.querySelector("#aud-add").click();
  wire();
}

function learningWire(tab) {
  if (tab === "sessions") return sessionsAdminWire();
  if (tab === "followup") return learnFollowupWire();
  if (tab === "team") return;
  if (tab === "design") return certDesignWire();
  const on = (s, fn) =>
    document.querySelector(s)?.addEventListener("click", fn);
  const each = (s, fn) =>
    document.querySelectorAll(s).forEach((b) => (b.onclick = () => fn(b)));
  each("[data-open-course]", (b) => courseDialog(Number(b.dataset.openCourse)));
  each("[data-enrol]", (b) =>
    busy(b, async () => {
      const r = await api(`/learning-catalogue/${b.dataset.enrol}/enrol`, {});
      notice("You joined the course.");
      await courseDialog(r.record_id);
      render();
    }),
  );
  if (tab === "report") {
    document.querySelector("#report-course").onchange = (e) => {
      reportCourse = e.target.value;
      render();
    };
    on("#report-csv", async () => {
      const rows = await api(
        `/admin/learning-report${reportCourse ? `?training_id=${reportCourse}` : ""}`,
      );
      const cell = (v) => `"${String(v).replaceAll('"', '""')}"`;
      const csv = [
        ["Department", "Assigned", "Completed", "In progress", "Overdue", "Expiring", "Completion %", "Learning hours"],
        ...rows.map((r) => [r.department, r.assigned, r.completed, r.in_progress, r.overdue, r.expiring, r.completion, r.hours]),
      ]
        .map((r) => r.map(cell).join(","))
        .join("\r\n");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      a.download = `learning-by-department-${today()}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    });
    return;
  }
  each("[data-done-train]", (b) =>
    busy(b, async () => {
      await api(`/trainings/records/${b.dataset.doneTrain}/complete`, {});
      render();
    }),
  );
  if (tab !== "manage") return;
  on("#new-course", () =>
    dialog(
      "New course",
      `${input("title", "Course title", "", "required maxlength=150")}${input("category", "Category (optional)", "", 'maxlength="60" placeholder="e.g. Compliance, Product, Soft skills"')}${input("hours", "Hours", 1, 'type="number" min="0.25" step="0.25"')}${input("due_date", "Company-wide due date (optional)", "", 'type="date"')}<label class="full">Description<textarea name="description" rows="3" maxlength="1000"></textarea></label><label class="check"><input type="checkbox" name="mandatory"> Mandatory</label>`,
      async (b) => {
        const r = await api("/admin/trainings", {
          kind: "course",
          title: b.title,
          category: b.category || undefined,
          hours: Number(b.hours),
          due_date: b.due_date || undefined,
          description: b.description || undefined,
          mandatory: "mandatory" in b,
        });
        notice("Course created. Choose Edit to add lessons and a quiz, then Departments to assign it.");
        learnTab = "manage";
        return r;
      },
    ),
  );
  on("#template-course", async () => {
    const list = await api("/admin/learning-templates");
    dialog(
      "Add a ready-made course",
      `<label class="full">Course<select name="key">${list.map((t) => `<option value="${esc(t.key)}">${esc(t.title)} (${t.lessons} lessons, ${t.questions}-question quiz)</option>`).join("")}</select></label><p class="full muted">${esc(list[0]?.description || "")}</p><label class="full">Training video (MP4)<input type="file" name="video" accept="video/mp4,video/webm"></label><p class="full muted" id="template-status">The video becomes the first lesson. You can change lessons and questions afterwards with Edit, until someone starts the course.</p>`,
      async (b) => {
        const d = document.querySelector("dialog");
        const t = list.find((x) => x.key === b.key);
        const file = d.querySelector('input[name="video"]').files[0];
        if (t?.video && !file) throw new Error("Choose the training video to upload.");
        const status = d.querySelector("#template-status");
        const media = file ? await uploadLessonVideo(file, (p) => (status.textContent = `Uploading ${file.name}: ${p}%`)) : null;
        status.textContent = "Creating the course…";
        const r = await api(`/admin/learning-templates/${encodeURIComponent(b.key)}`, { media_id: media?.id });
        notice(`${r.title} added with ${r.lessons} lessons and a ${r.questions}-question quiz. Choose Departments to assign it, or Assign for named people.`);
        learnTab = "manage";
        return r;
      },
    );
  });
  on("#new-training", () =>
    dialog(
      "Assign tracked training",
      `${input("title", "Training", "", "required maxlength=150")}${input("hours", "Hours", 1, 'type="number" min="0.25" step="0.25"')}${input("due_date", "Due date", "", 'type="date"')}<label class="check"><input type="checkbox" name="mandatory"> Mandatory (completion confirmed by manager or HR)</label><p class="full muted">Assigned to everyone in the company.</p>`,
      async (b) => {
        const r = await api("/admin/trainings", {
          title: b.title,
          hours: Number(b.hours),
          due_date: b.due_date || undefined,
          mandatory: "mandatory" in b,
        });
        notice(`Assigned to ${r.assigned} people.`);
      },
    ),
  );
  each("[data-audience]", (b) => audienceDialog(b.dataset.audience, b.dataset.name));
  each("[data-edit-course]", (b) =>
    courseBuilder(Number(b.dataset.editCourse)),
  );
  each("[data-assign-course]", async (b) => {
    const people = await peopleList();
    dialog(
      "Assign course",
      `<label class="full">Who<select name="who"><option value="all">Everyone</option>${people.map((p) => `<option value="${p.id}">${esc(p.name)}${p.employee_code ? ` (${esc(p.employee_code)})` : ""}</option>`).join("")}</select></label>`,
      async (f) => {
        const r = await api(
          `/admin/learning/${b.dataset.assignCourse}/assign`,
          f.who === "all" ? {} : { user_ids: [Number(f.who)] },
        );
        notice(`Assigned to ${r.assigned} new learner(s).`);
      },
    );
  });
  each("[data-course-settings]", async (b) => {
    const c = await api(`/admin/learning/${b.dataset.courseSettings}`);
    dialog(
      `Settings · ${c.title}`,
      `${input("category", "Category", c.category || "", 'maxlength="60"')}${input("valid_months", "Certificate valid for (months, blank = no expiry)", c.valid_months ?? "", 'type="number" min="1" max="120"')}${input("pass_mark", "Pass mark (%)", c.pass_mark, 'type="number" min="1" max="100"')}${input("max_attempts", "Quiz attempts (0 = unlimited)", c.max_attempts, 'type="number" min="0" max="20"')}${input("due_days", "Days to finish for new joiners", c.due_days, 'type="number" min="1" max="365"')}<label class="check"><input type="checkbox" name="open_enrol" ${c.open_enrol ? "checked" : ""}> Show in the course catalogue so anyone can join</label><label class="check"><input type="checkbox" name="auto_assign" ${c.auto_assign ? "checked" : ""}> Assign to every new joiner automatically</label><label class="check"><input type="checkbox" name="mandatory" ${c.mandatory ? "checked" : ""}> Mandatory</label><label class="check"><input type="checkbox" name="active" ${c.active ? "checked" : ""}> Course is on</label>`,
      async (f) => {
        await api(
          `/admin/learning/${c.id}`,
          {
            category: f.category,
            valid_months: f.valid_months ? Number(f.valid_months) : null,
            open_enrol: "open_enrol" in f,
            pass_mark: Number(f.pass_mark),
            max_attempts: Number(f.max_attempts),
            due_days: Number(f.due_days),
            auto_assign: "auto_assign" in f,
            mandatory: "mandatory" in f,
            active: "active" in f,
          },
          "PATCH",
        );
        notice("Saved.");
      },
    );
  });
  each("[data-train]", async (b) => {
    const rows = await api(`/admin/trainings/${b.dataset.train}/records`);
    const course = b.dataset.kind === "course";
    viewDialog(
      b.dataset.name,
      `<div class="table-wrap"><table><thead><tr><th>Employee</th><th>Status</th>${course ? "<th>Attempts</th>" : ""}<th></th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.employee_name)}</td><td>${r.status === "completed" ? `Done ${fmtDate(r.completed_on)}${r.score != null ? ` · ${r.score}%` : ""}` : r.started_at ? "In progress" : "To do"}</td>${course ? `<td>${r.attempts}</td>` : ""}<td>${r.status === "assigned" ? `<button class="ghost" data-confirm="${r.id}">Mark done</button>${course && r.attempts ? ` <button class="ghost" data-reset="${r.id}">Reset attempts</button>` : ""}` : ""}</td></tr>`).join("")}</tbody></table></div>`,
    );
    document.querySelectorAll("dialog [data-confirm]").forEach(
      (x) =>
        (x.onclick = () =>
          busy(x, async () => {
            await api(`/trainings/records/${x.dataset.confirm}/complete`, {});
            x.remove();
          })),
    );
    document.querySelectorAll("dialog [data-reset]").forEach(
      (x) =>
        (x.onclick = () =>
          busy(x, async () => {
            await api(`/admin/trainings/records/${x.dataset.reset}/reset`, {});
            notice("Attempts reset.");
            x.remove();
          })),
    );
  });
}
