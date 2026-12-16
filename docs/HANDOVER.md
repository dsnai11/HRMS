# Handover: Laxmi India Finance HRMS

Updated **5 December 2026** (moved to Railway Pro). This is the one document a new owner or developer needs to take over the project: what it is, where everything lives, which accounts to hand over, how to run and deploy it, what is built, and what is still open. It replaces the older copies (20 October and 5 November).

---

## 1. What this is, and where everything lives

An HRMS for Laxmi India Finance Ltd. (NBFC, head office Jaipur, 180+ branches): a **web portal**, an **Android and iPhone app**, and one API behind both. Geofenced phone attendance, leave, payroll with Indian statutory rules, hiring to exit, performance, learning (LMS), branch budgets, self-service, the "Ask Laxmi" assistant and an in-portal HR guide. Plain Node.js (no framework), PostgreSQL, no build step for the portal.

| Thing | Where |
| --- | --- |
| Code | GitHub **dsnai11/HRMS** (private), branch `main` |
| Live portal | https://hrms-production-cd71df61.up.railway.app (Railway project **laxmi-hrms**, service **hrms**, workspace "dsnai11's Projects" on the **Pro** plan, region US East (Virginia), next to the database; every merge to `main` deploys). Live there since 5 Dec 2026. |
| Old address (forwarder) | https://hrms-hfsr.onrender.com (Render service **HRMS**, id `srv-db940gu7bikc73djse2g`, free instance) runs with `RELAY_TO=https://hrms-production-cd71df61.up.railway.app`: no data, no jobs; phone API calls are forwarded and browser pages redirected to Railway. **Keep it until every phone has the new app build** (built with the Railway address), then suspend or delete it. |
| Health check | https://hrms-production-cd71df61.up.railway.app/health → `{"ok":true}` (the old address answers `{"ok":true,"relay":…}`) |
| Database | PostgreSQL 18, service **Postgres** in the same Railway project (moved from Neon on 16 December 2026 after Neon's free quota ran out) |
| Tests on GitHub | Action **Validate HRMS** (`.github/workflows/ci.yml`) on every push and pull request |
| Phone builds | Action **Build mobile apps** (`build-mobile.yml`): unsigned Android APK and iPhone IPA as downloadable artifacts |
| Nightly backups | Action **backup.yml**: encrypted database dump kept 14 days as an artifact (working since 26 Nov) |
| HR's how-to guide | Inside the portal: menu **HR guide** (51+ topics, kept in `server/hr-guide.js`) |

---

## 2. Accounts to hand over (do this first)

Nothing here is stored in the repository. Hand each one over deliberately.

| Account | What to do |
| --- | --- |
| **GitHub** `dsnai11/HRMS` | Add the new person as a collaborator (Settings → Collaborators), or transfer the repository to the company's GitHub organisation. Repository **secrets** (`DATABASE_URL`, `BACKUP_PASSPHRASE`) stay with the repo. Actions billing must stay valid or tests, phone builds and backups stop (this happened 15–26 Nov). |
| **Railway** (workspace "dsnai11's Projects", Pro) | The live site. Invite the new person to the workspace, or move the project to a company workspace. Environment variables live here (section 5). Billing must stay valid or the site stops. |
| **Render** (workspace "My Workspace") | Only the old-address forwarder (section 1); delete it once all phones run the new app build. |
| **Neon** project `square-frog-78622540` | Old database, no longer used since 16 December 2026. Keep for a short while (it holds entries made after the 15 December backup), then delete. |
| **`DATA_ENCRYPTION_KEY`** (on Railway; the same value is still on Render) | Copy it into the company password manager. It encrypts PAN, UAN, ESI number, bank details and two-factor secrets. **If lost, that data cannot be recovered. Never change it casually.** |
| **Backup passphrase** | Was generated into `MY HRMS/backup-passphrase-KEEP-SAFE.txt` (outside the repo). Move it into the password manager, then delete the file. Without it the nightly backups cannot be opened. |
| **Company mailbox** used for email | Whoever owns `hrms@…` (or the mailbox in `SMTP_USER`) keeps the password; it is typed only into Railway (and was on Render). |
| **Claude account** | The new person uses their own Claude account; this project needs no shared Claude login. |

---

## 3. Setting up a laptop

1. **Install:** Git, **Node.js 24 or newer**, and (for Claude Code) the Claude desktop app. On Windows use Git for Windows (it includes the credential manager).
2. **Get the code:**
   ```bash
   git clone https://github.com/dsnai11/HRMS.git hrms
   cd hrms
   npm ci
   cd mobile && npm ci && cd ..
   ```
   The first `git push` opens a browser to sign in to GitHub. Never type a GitHub password in the terminal.
3. **Run it locally** (an embedded database; no internet needed):
   ```bash
   cp .env.example .env        # set ADMIN_EMAIL, ADMIN_NAME, ADMIN_PASSWORD (12+ characters)
   npm run bootstrap           # creates the first administrator, once
   npm start                   # http://localhost:3000
   npm test                    # about 200 tests in 65 files, about 3 minutes; only push on "fail 0"
   ```
   Without `DATABASE_URL` the data lives in `./data/pglite`. **Never point a local copy at the live database** unless you mean to change real data.
4. **Phone app** (`mobile/`): before committing run `npx tsc --noEmit` and `npx eslint src`; add packages only with `npx expo install`. The app cannot run in a plain browser (maps); test it through the APK/IPA builds or Expo Go with the iOS simulator.
5. **Files that are not in git** (copy only if needed, keep them private):
   - `.env` (local settings; never commit).
   - The owner's working files in `MY HRMS/` (staff import sheets, the designation sheet `Book3-fixed.xlsx`, the branch salary sheet, the proposal PDF). They contain staff data: keep them off shared drives.
   - `AddettoHR.apk` (the old vendor's app, for layout reference only; never commit).

---

## 4. How the code is laid out

```
server/index.js            builds the app, lists every route module and static file, starts background jobs
server/router.js           small router: { public: true } (no login), { perm: "x.y" } (a role permission)
server/rbac.js             roles (super_admin, admin, hr, payroll, employee, custom) and permissions
server/routes/*.js         one file per area; each exports registerXxx(router, app)
server/migrations/*.sql    numbered, run once each at start-up (001 to 081 today)
server/payroll/            pay engine, statutory rules, tax slabs (update after each Budget)
server/notify.js           bell + email + Android push; email via SMTP (server/smtp.js) or Resend
server/smtp.js             built-in SMTP sender (STARTTLS/TLS, login, attachments), no extra packages
server/ats.js              ATS score of a candidate against a job description
server/field-force/        Field Force module (separate; off unless switched on)
server/hr-guide.js         the HR guide topics shown in the portal and used by Ask Laxmi
server/postgres.js         wrapper over pg; createGate lets punches and leave saves run side by side
public/*.js                portal pages: plain scripts sharing ONE global scope, no build step
public/styles.css          all portal styles (Day and Night themes, phone layout)
public/careers.html, join.html, alumni.html, verify.html, letter.html, payslip.html   public pages
mobile/                    Expo app (React Native, Expo Router); src/screens/*.tsx
test/*.test.js             node:test against PGlite with the real migrations
docs/                      OPERATIONS, PILOT, ROADMAP, COMPARISON, PROPOSAL-MATCH, LAUNCH-5000, this file
```

### Rules that will bite if forgotten

1. **Migrations** are append-only `NNN_name.sql` with `IF NOT EXISTS`. Never edit one that has been deployed. **The next number is 082.**
2. **The page security policy forbids inline scripts and styles:** no `onclick=`, no `style="…"` in HTML strings, no Google Fonts or outside files. Use classes in `styles.css`; setting `element.style.x` from JavaScript is fine. (Colours per department in the org chart are classes `dc0…dc11` for this reason.)
3. **Portal scripts share one global scope.** A new top-level name must not clash with another file's. A new script needs a `<script>` tag in `public/index.html` and an entry in the `STATIC` map in `server/index.js`.
4. **Route order matters:** register `/api/x/fixed` before `/api/x/:id`.
5. **Read a request body once** (`await body()`); uploads pass a limit, `body(3_000_000)`. Files are capped at 2 MB.
6. **Public routes** must rate-limit and reveal nothing (see `preboarding.js`, the careers routes in `recruitment-plus.js`, `alumni.js`).
7. **Sensitive data** (PAN, UAN, ESI number, bank, bureau key) is encrypted with `DATA_ENCRYPTION_KEY` (`server/crypto-store.js`), read through `readPrivate()`.
8. **The first admin is a `super_admin`.** It is deliberately left out of the org chart and out of HR alert lists (`staffWith`). Real HR people need the **admin** or **hr** role to get hiring alerts.
9. **Tests:** copy the `world()` helper from `test/hr-requests.test.js`. Employees sign in with a phone (`native: true` plus a `device`).
10. **Phone app colours** come from `T` in `src/theme.ts`, never typed-in reds.

---

## 5. Environment variables (Railway → laxmi-hrms → hrms → Variables)

| Variable | State on 28 Nov | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | set | `${{Postgres.DATABASE_URL}}` (the Railway database) |
| `DATA_ENCRYPTION_KEY` | set | encrypts sensitive fields. **Back it up (section 2).** |
| `APP_URL`, `PUBLIC_URL` | set (the Railway address) | links in emails, password reset, careers and apply links |
| `COMPANY_NAME`, `REPORT_TIMEZONE`, `NODE_ENV`, `REQUIRE_POSTGRES` | set | defaults |
| `SETUP_TOKEN` | not on Railway (still on the old Render service) | only for creating the first admin. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | set | email through the company mailbox. Render's free instance and Railway Hobby block SMTP; **Railway Pro allows it**, which is why the site moved there on 5 Dec 2026; the first email went out at 12:15 UTC that day. Earlier failed emails are not re-sent. |
| `RESEND_API_KEY` | not set | alternative email route over HTTPS (works on the free instance; needs a verified domain in Resend). If set, it is used instead of SMTP. |
| `FCM_SERVICE_ACCOUNT` | not set | Android push (Firebase) |
| `ANTHROPIC_API_KEY`, `BOT_MODEL` | not set (optional) | free-text answers in Ask Laxmi |
| `AI_PROVIDER`, `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY`, `AI_TIMEOUT_MS` | not set (optional) | AI in hiring: resume read, test writing and marking, interview questions, Write with AI. `AI_PROVIDER=local` with `AI_BASE_URL` (e.g. `https://<tunnel>/v1`) and `AI_MODEL` (e.g. `qwen2.5:7b`) uses a free model on an office PC running Ollama; `AI_PROVIDER=claude` uses `ANTHROPIC_API_KEY` (paid per use). Unset: hiring uses the keyword ATS score and HR-written tests. See "Free local AI" below. |
| `S3_*` | recommended before full launch | file storage for selfies, photos, documents (`docs/LAUNCH-5000.md`) |
| `AUM_FEED_URL`, `AUM_FEED_TOKEN` | not set | branch AUM from the loan system for salary-by-branch |
| `MAIL_REPLY_TO` | optional, not set | where replies to HRMS emails go (for example `hr@lifc.in`); without it replies go to `MAIL_FROM`. |
| `MAIL_STYLE` | optional, not set | every email goes out as a branded page (company logo, brand colour, button, footer) with the plain text alongside for mail programs that want it. `plain` switches back to plain text only. The logo and colour come from Administration → Appearance & branding. Only staff see the "Open the HR portal" button and footer link. Emails to candidates, new joiners and former employees never show it, even when the address also has a login (for example HR testing with their own email). |
| `KEEP_WARM_URL` | set on Railway (`https://hrms-hfsr.onrender.com/health`) | pinged every 10 minutes so the free Render forwarder never sleeps (otherwise the first phone request after 15 idle minutes waits up to a minute). Remove it together with the Render service. |
| `RELAY_TO` | empty on Railway; set on the old Render service | when set, the server becomes a relay to that address: no database, no jobs, phone API calls forwarded, pages redirected (`server/relay.js`). For a future move (e.g. to AWS), set it on the old host so installed phone apps keep working until they are rebuilt with the new address. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | not set | Google Meet links for video interviews (see "Google Meet for interviews" below). Without them, HR types meeting links by hand. |
| `FIELD_FORCE`, `WHATSAPP_*`, `SSO_*`, `FF_CALL_*` | optional | see `docs/OPERATIONS.md` and `server/field-force/README.md` |

**Free local AI (for hiring).** The web server has no room to run a model, so the model runs on an office PC and the HRMS calls it:
1. On a PC with 16 GB RAM (a graphics card helps; without one, expect 20–60 seconds per resume), install Ollama from ollama.com and run `ollama pull qwen2.5:7b`.
2. Make it reachable from the internet over HTTPS with a tunnel, e.g. Cloudflare Tunnel (`cloudflared tunnel --url http://localhost:11434`), ideally behind Cloudflare Access or a key so others cannot use it.
3. In Railway → hrms → Variables set `AI_PROVIDER=local`, `AI_BASE_URL=https://<tunnel-address>/v1`, `AI_MODEL=qwen2.5:7b` (and `AI_API_KEY` if the tunnel needs one).
4. The PC must stay on during office hours; when it is off, hiring falls back to the keyword score and tries the AI again later (3 tries per resume).

**Google Meet for interviews.** Once set up, every interview booked as *Video* with no link typed in gets a Google Meet link by itself. The candidate, the panel, the opening's hiring manager and recruiter, the HR person who booked it (and an optional shared address such as `hr@lifc.in`) get a branded email with a **Join the interview** button and a calendar invite, plus a portal alert for staff. About an hour before, everyone gets a reminder with the link. Moving or cancelling the interview updates the Google meeting and sends everyone an updated or cancelling invite. Google itself sends no emails; the HRMS does. One-time setup:
1. Go to console.cloud.google.com and sign in with a company Google account. Create a project (e.g. "HRMS"). Under *APIs & Services → Library* enable **Google Calendar API**.
2. *APIs & Services → OAuth consent screen:* if the company uses Google Workspace choose **Internal**. If it does not, choose External and then **Publish** the app. While it is left in "Testing", Google ends the sign-in after 7 days and HR would have to connect again every week.
3. *APIs & Services → Credentials → Create credentials → OAuth client ID*, type **Web application**. Under *Authorised redirect URIs* add `https://hrms-production-cd71df61.up.railway.app/api/admin/meetings/google/callback` (or `APP_URL` + `/api/admin/meetings/google/callback` if the address changes; the portal shows the exact address).
4. Copy the client ID and client secret into Railway → hrms → Variables as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (the owner does this; never paste them in chat or commit them). `DATA_ENCRYPTION_KEY` and `APP_URL` must already be set (they are).
5. In the portal, an HR person opens **Hiring → Openings → Video interviews → Connect Google Meet** and signs in with the Google account that should own the meetings (best a shared company account such as hr@…, not a personal one). The meetings appear in that account's Google Calendar. The sign-in is stored encrypted; *Disconnect* withdraws it. If Google later refuses (password changed, access removed), new bookings are still made without a link, the problem shows in the same window, and HR connects again.

**Recruiter scorecard.** Each opening has a **Recruiter** (the HR person credited with its hires): it defaults to whoever created the opening and can be changed in *Details*. Openings made before this change were given their creator as recruiter. Hiring → Recruitment insights → **Recruiter scorecard** shows, for any date range: open openings, candidates, interviewed, offers and offer acceptance, hires, hire rate, average days from application to hire, and how many hires were still working 90 days after joining, ranked by hires. *Download (Excel)* gives the same table.

**Chat with candidates.** Hiring → open a candidate → **Chat with candidate**. The recruiter picks a topic, an optional first message and the documents needed; the candidate is emailed a private link (template "Chat with HR" under Email templates) with the recruiter's name, the topic, their reference (C-00012), the documents to keep ready and how the chat works. When the candidate record has a mobile number, the candidate types its last 4 digits once on each phone or computer; five wrong tries lock the link until HR sends a **New link**. Both sides can type, use voice typing (English or Hindi, in Chrome, Edge and Safari), record voice messages (up to 5 minutes) and send PDFs, photos, Word or Excel files and videos up to 10 MB; files are checked by their content, not their name. A document request shows as a checklist that ticks off as the candidate sends each one, and HR can **Keep in candidate files** anything received. Chats stay open until HR closes them (and can be opened again); a candidate can have any number of chats. The candidate gets an email when HR writes (at most every 15 minutes); the recruiter gets a portal alert, and an email at most every 30 minutes. All chats: Hiring → **Candidate chats**. The chat is live both ways: while the chat is open on both sides, a message, "Seen", "… is typing", a deleted message or closing the chat shows on the other side at once (each open chat keeps a connection to `/live`; if it drops, the page reconnects and also checks every 30 seconds). This live push works within one server; if Railway is ever scaled to several copies, messages still arrive within 30 seconds.
Only people with the right use it: **Chat with candidates** (start and use their own chats) and **See all candidate chats** (read every chat, close, hand over). Administrators have both; the plain HR role has neither. Give them through Administration → Roles & rights with a custom role: the standard **Recruiter** template now includes the chat right, and **HR Manager** both (roles already created from a template are not changed: tick the boxes on them). Without S3 storage (`S3_*`), chat files are kept in the database: set up S3/R2 before heavy use.

**Approaching a candidate who has not applied.** Hiring → Add candidate: attach the resume HR already has (PDF, Word or a photo, up to 3 MB; it is read for skills and the match score) and tick **We are approaching this person**. No "application received" email goes out, the source is "Approached by HR", and (for people with the chat right) the chat window opens with the **Approach for an opening** template ready. The chat window has a **Start from a template** list (approach, documents, interview, offer, joining documents, background verification, blank); each fills the topic, first message and documents, and everything can be changed before sending. The approach email ("Approach a candidate" under Email templates) introduces the role and the recruiter, includes the first message and says they can ignore it if not interested; "Send link again" uses the same email.

**Chat link for every new candidate.** When someone with the chat right adds a candidate (Hiring → Add candidate, not ticked as approached), a chat called "Your application" opens in their name and its private link goes inside the "application received" email; no separate invite email is sent. The placeholder is `{{chat}}` in that template; a template HR edited earlier gets the link put in before its sign-off. HR without the chat right still sends the plain email. People applying through the careers page do not get a chat link yet.

**Editing a candidate.** Hiring → Candidates has an **Edit** button on each row, and the candidate window has **Edit details**. HR can correct the name, email, phone, opening, source, pay, notice, city, resume link, qualification, experience, skills and notes. Only real changes are saved; the candidate's history gets a line such as "Changed: email, phone" with who did it. The same email cannot be in one opening's pipeline twice. A changed email sends nothing by itself: to send the chat link to the new address, open the chat and choose **Email the link again**. The resume file is not replaced here.
**All joining documents in one PDF.** A joiner often sends every document scanned into one PDF. HR uploads it in the candidate's Joining portal panel (**Upload all documents as one PDF**), or the candidate uploads it on their pre-joining page. The server (`server/doc-sort.js`) cuts the PDF into pages, reads each page (scanned pages through OCR, on our own server, nothing sent outside), recognises it from its printed words, and files it: PAN card, Aadhaar (as ID proof, plus a copy as address proof when no other is given), passport, voter ID, driving licence, utility bill, 10th and 12th marksheets, degree, relieving or experience letter, salary slips, Form 16, bank statement, cancelled cheque, ESI, UAN and medical certificate. Pages of the same document stay together; a blank page after a long document is added to it with a note to check; anything else goes under "Not recognised". HR changes any file's type from the box in the Type column and verifies as usual; the original PDF stays under **View original**, and the history says how many documents were found. Limits: 20 MB, 60 pages, 5 combined PDFs per joiner. Black-and-white fax-style scans may not be readable and end up as "Not recognised". The passport-size photograph still has to be a separate JPG or PNG. Uses the `pdf-lib` package to cut pages.

**Onboarding journey (completion %, appointment letter, joining-day welcome).** `server/onboarding-journey.js`, migration `092_onboarding_journey.sql`.
- *Joining link on day one of onboarding:* sending the offer already emails the private joining link (unchanged).
- *New mandatory questions on the joining page:* "Does any relative work in the company?" (Yes needs the relative's name and relation, with their employee code and branch if known) and "Have you worked before?" (Yes shows the previous-employment rows; No skips them). A separate **Photograph for your ID card** section; the joiner cannot submit without it.
- *Completion %:* every mandatory step counts (offer accepted, personal details, relatives, experience, bank and ID numbers when encryption is on, required policies, ID proof, address proof, photo, submitted, and the appointment letter once it is sent). The joiner sees the bar on their page; HR sees it, with what is missing, in Hiring & exits → Onboarding → Joining soon, and in the candidate's Joining portal panel.
- *Appointment letter:* goes by itself (checked every 30 minutes) to the joiner's personal email a set number of days before joining (default 3; change it with **Appointment letter timing** in the Onboarding tab, 0 = only when HR presses **Send now**). It needs an accepted offer. The email has the letter as a PDF and a fresh joining link (the old link stops working) where the joiner accepts it by typing their name; the time, name and IP are kept. If not accepted before joining, the new employee sees the letter first when they sign in to the portal, and nothing except reading, punching attendance and changing the password works until they accept. The phone app shows the message to sign in on a browser; it has no accept screen of its own.
- *Welcome mail on the joining day:* from 9 am (India time) on the date of joining, to the personal and work email, with the portal address, manager, buddy and the **contacts list (SPoCs)**, kept in the Onboarding tab under "Joining day: welcome mail and contacts". The welcome mail with the password at the time of hire is unchanged. Both new emails are editable under Email templates ("Appointment letter (before joining)" and "Welcome on the joining day"). Only employees hired from now on get the joining-day mail.

**Candidate chats in the phone app.** People with a chat right see Menu → Hiring → **Candidate chats** in the Android and iPhone app (others don't see it). It does the same as the portal: the chat list with unread counts, opening a chat with a template (approach, documents, interview, offer, joining, background check, blank), messages, asking for documents, photos from the gallery or camera, documents and videos, voice messages (the app asks for the microphone the first time), resending or sharing the link, and closing or reopening. The app checks for new messages every 3 seconds inside a chat and every 15 seconds on the list (a phone can't hold the portal's live connection), so it is near-live rather than instant. Photos show inside the chat; other files open in the phone's browser through a link that works for 5 minutes. A voice message recorded in Chrome on a computer (WebM) can't play inside the iPhone app, so on iPhone it opens in the browser instead. There are no push notifications for candidate messages yet: the recruiter still gets the email and the portal alert. The app needs a new build to get this (it builds by itself when the change reaches `main`).

**Deleting a job opening.** Hiring → Openings → **Delete**. An opening with candidates asks first and keeps the candidates (under "No opening"); candidates with offers are named in the warning and their offers stay. Only an opening someone was hired through cannot be deleted; close it instead.

**Changing the built-in roles.** Administration → Roles & rights → Built-in roles → **Edit** on HR, Payroll or Employee. Tick the rights the role should have; it applies to everyone with that role from their next click (no sign-out needed). A "Changed" tag shows the role differs from standard, and **Reset to standard** undoes it. Administrator cannot be changed, so nobody can lock everyone out. Each change is in the Activity log (`builtin_role_changed` / `builtin_role_reset`, with what was added and removed). To give a right to only some people, make a role of your own instead. Stored in the `role_rights` table (migration 089).

The phone app's server address is the GitHub Actions variable `EXPO_PUBLIC_API_URL`. `.env.example` lists every variable with comments. Secrets are never committed.

---

## 6. Deploying, builds and backups

- **Work → pull request → merge to `main`** → Railway rebuilds and restarts (a minute or two; it waits for `/health` before switching over); migrations run at start-up. Then check `/health`.
- **Validate HRMS** runs the tests on the branch push, the PR and the merge (three runs is normal).
- **Phone apps:** open the latest **Build mobile apps** run and download the APK and IPA under *Artifacts*. A new build is needed whenever `mobile/` changes. The IPA is unsigned (install with Sideloadly and an Apple ID).
- **Backups:** `backup.yml` runs nightly. A green run can still be a skip: open the log and look for `Wrote out/hrms-…`, or check that the artifact is about 0.7 MB or more. Prove a restore once (`docs/OPERATIONS.md`).

---

## 7. What is built (all live on `main`)

- **Attendance:** geofenced phone punch with device binding and anti-spoofing, optional selfie and fingerprint/face check, shift rules and rosters, regularization (with clock picker), OD and Multiple OD, overtime, biometric CSV import, muster, punch map, daily team attendance mail to supervisors, **mail after 3 working days with no punch**.
- **Leave:** company types (PL 1, CL 1, SL ½ a month; PL carries forward to 30), half days, holidays and optional holidays, comp-off, notice-period rules, team calendar, delegation.
- **Payroll:** structure, runs, PF/ESI/PT/TDS/LWF, declarations, loans, claims, bonus, gratuity, full and final, bank advice, payslips, Form 16 bulk upload by PAN, **salary shared across branches by AUM**.
- **AI hiring automation** (branch `claude/ai-hiring`): per-job ATS benchmark set by HR or the hiring manager; AI read of every resume (local model or Claude); online timed screening test written and marked by AI, proctored with the camera on (photos every 30 s, tab/full-screen/copy-paste warnings; flagged passes wait for HR; photos deleted after 90 days); pass → Interview with the manager, who gets AI interview questions; manager's Shortlist → HR makes the offer. Write with AI for job descriptions. Job distribution: Google Jobs data, XML feed for Indeed and others, LinkedIn/WhatsApp share, and a connector for paid board APIs (LinkedIn/Naukri need the company's partner accounts).
- **Hiring:** requisitions, **one public apply link per opening** (careers page), resume upload and screening questions, **ATS score against the job description** (skills, experience, JD key words, qualification level, screening) with reasons, **hiring manager and department head see applicants** and send HR Shortlist / Hold / Not suitable, interviews, credit checks, offers (letter emailed as PDF), **ex-employee check with hold/accept/reject**, joining portal, onboarding, probation.
  - *Recruiter workspace (Recruitment menu), kept apart from employee records:* **Recruiter dashboard** (filters: position, department, job status, applied-from/to dates; totals for applications, under review = applied or screening, shortlisted = in interviews, rejected incl. withdrawn, selected = offered or hired, and openings with positions; a table by job), **Job openings** (each job's status chosen on its own: Open, On hold, Closed, Positions filled), **Candidates** (phone, email, position applied for and department; only people with recruitment rights see this list), **Interview feedback** (for every employee on an interview panel: feedback to give, with the CV and meeting link, and their feedback history), **Chat inbox** (all candidate chats; *New window* opens one chat in its own browser window). The employee side (onboarding, assets, exits, career changes) is under Administration → **Onboarding & exits**. Interview notices now open Interview feedback instead of Supervisor, and the job's recruiter (or the recruitment team if the job has none) gets an alert and email as soon as feedback is submitted. Alerts about applications, screening and chats open the matching recruiter page. Migration `093_recruiter_workspace.sql` adds the "Positions filled" status.
- **Exit:** resignation flow, clearance, settlement, letters emailed to personal email, **move a leaving manager's team**, **final settlement mail after N days (default 45)**, **private ex-employee documents link** with HR-chosen documents.
- **People:** employee master, designations with allowed grades (import from sheet), custom roles, profile photos, directory, **org chart as a tree** (colour by department, zoom, drag, HOD view, team CSV), 360° profile, career changes with **letters auto-mailed**, **transfer acknowledgement popup** (two skips, then must acknowledge), activity log by employee code, new temporary passwords for many people.
- **Documents:** per-employee documents, **ESI card and HR documents** shown in the app, **bulk upload of HR documents matched to employees by employee code, PAN or ESI number**, private to each employee.
  - *Employee file (Documents → Employee documents):* find the employee by name or employee ID; their file shows the Employee ID and folders **KYC** (ID, address, PAN, photo, bank), **Personal Documents** (education, experience, medical, other), **PF Document**, **Transfer** and **HR letters & tax** (offer letter, HR letters, Form 16, ESI card), each with a count. Search by file name, filter by type, and see category, file name, upload date and who uploaded; View, Verify, Upload (into the open folder) and Delete. Delete keeps a record in the activity log. HR can keep up to 100 files per employee; an employee uploading their own stays at 30. Two new types: *Transfer letter / order* (HR only; the employee sees it under HR documents and gets an alert) and *PF document* (Form 11, nomination, UAN; the employee may upload it too).
  - *Standard file name for bulk upload:* `EMPLOYEECODE_TYPE_anything.pdf`, e.g. `LIFC0101_PAN.pdf`, `LIFC0101_TRANSFER_Jaipur-to-Ajmer.pdf`. The type word fills in the type (and so the folder) for each file; files without one take the type chosen on the page, and HR can change any row before uploading. **File name format** shows the list of type words; **Download format (Excel)** gives it as a spreadsheet to send to branches. Bulk upload now takes every type; only HR-issued files (letters, ESI card, transfer order) send the employee an alert.
- **LMS:** courses, assignment, certificates (designer, five ornate designs, public verification), overdue escalation.
  - *Videos must be watched in full:* the course player cannot skip ahead and reports how much of an uploaded video was really played (`training_watch`, migration 094); the server refuses to mark the lesson done until at least 90% was played, and does not believe a figure that real time could not produce (up to 2x speed). The phone app opens videos in the phone browser, which cannot report, so there uploaded videos are watched on the website and the app only shows them as watched afterwards.
- **Branch budgets:** yearly budgets, manpower plan, approvals, budget vs actual.
- **Help and engagement:** helpdesk with **ticket escalation L1/L2**, announcements, surveys, cases, chat, Ask Laxmi, HR guide.
- **Field Force** (separate module, off by default): morning activation, escalation, WhatsApp/IVR hooks, tracking while punched in.
- **Email:** forgot-password reset links and all other emails through the company mailbox (SMTP) or Resend, once the hosting allows it (section 5).
- **Look and feel:** Day and Night themes on portal and app, Appearance & branding, phone app modelled on the old HR app's layout (own code and branding).

`docs/PROPOSAL-MATCH.md` maps the proposal to what is built.

---

## 8. The live system today (28 Nov 2026)

- **21 active accounts:** the super administrator, a few test accounts, and the HR team. Real staff have **not** been loaded yet.
- **16 people have no attendance workplace**, so they cannot punch from the phone (Employees → Manage → Attendance workplace).
- 182 branches (from the salary sheet), 3 departments (**only 1 has a head set**: heads are needed for the HOD org view, applicant visibility and escalations), 5 leave types, 2 trial payroll runs, 3 job openings, 3 approved phones.
- Database at migration **081**, about 20 MB.
- Email is **not** going out yet (section 5). Until it does, HR resets passwords (Employees → New temporary passwords) and copies links by hand.

---

## 9. What is left

### Needs the company (not code)

1. **Hosting:** live on Railway Pro since 5 Dec 2026 (owner's decision). The GitHub variable `EXPO_PUBLIC_API_URL` now holds the Railway address, so the next phone app build talks to Railway directly; once every phone has it, delete the Render forwarder. Better still before that build: point a company address such as `hrms.lifc.in` at Railway (Railway → hrms → Settings → Networking → custom domain), set it in `EXPO_PUBLIC_API_URL`, `APP_URL` and `PUBLIC_URL`, so a future host move needs no app rebuild.
2. **Secrets housekeeping:** back up `DATA_ENCRYPTION_KEY` and the backup passphrase; delete the Render service (with its `SETUP_TOKEN`) once the forwarder is no longer needed.
3. **Load real staff:** employee codes, branch, manager, department, designation, grade, salary; set workplaces and department heads.
4. **Designations:** HR makes the agreed renames in the portal, then imports `Book3-fixed.xlsx` (Organization → Designations → Import from sheet).
5. **Payroll:** a chartered accountant's review before the first real run; tax slabs after each Budget.
6. **Phone builds:** install the latest APK/IPA for staff and test on real phones (the ESI/HR document tiles, transfer popup, Night mode and Field Force tracking were checked in code and simulator only).
7. **Integrations to supply:** AUM feed (loan system) for salary-by-branch; Firebase for Android push; CIBIL partner API; Google Maps key for Android; LMS certificate signatory, signature and seal.
8. **Pilot:** one branch, 10–30 people, two weeks, one trial payroll (`docs/PILOT.md`).

### Code work ready or half-done

1. **ESI number matching for bulk documents:** branch `claude/esi-match-handover` (this document is on the same branch). Ready to merge.
2. **Reset password button** (Manage employee shows a generated password instead of a typed one; avoids Chrome autofill mistakes): built and tested, then parked at the owner's request. It is in a **git stash** on this Mac (`git stash list` → "reset-password-button"); it does not travel with the repository. Rebuild it if wanted.
3. **Old branches:** every `claude/*` branch is merged except two tiny leftovers (`claude/app-motion`: a test date pin; `claude/handover-items`: an LMS menu tweak that was merged another way). Check and delete them, and delete merged branches on GitHub.
4. **Open questions to settle with HR:** meaning of the "HO" day status in the supervisor mail and whether the SLM also gets it; whether the branch salary sheet amounts are per person or team totals.
5. **Ideas raised but not built:** SMS password reset; HR approval step for self-service password reset.

---

## 10. Known limits

- Offer and policy acceptance is recorded consent, not a certified e-signature.
- Form 16 is the TRACES-signed PDF uploaded by payroll; the HRMS does not generate it.
- The ATS score is a guide built from text matching (skills, key words, degree level, experience), not a judgement; HR decides.
- People count against the branch they are in today in cost and budget reports.
- The nightly GitHub backup reaches the database through Railway's TCP proxy (secrets `RESTORE_DB_HOST`, `RESTORE_DB_PASSWORD`); keep the proxy on. Railway also backs up the database volume daily, weekly and monthly.

---

## 11. Carrying on with Claude Code

Open the `hrms` folder in the Claude desktop app (Code tab) and start with:

> Read docs/HANDOVER.md. Then [the next task].

How the work has been done, and should continue:
- **One branch per piece of work** (`claude/<topic>`), tests added with the code, `npm test` green, a browser check of each new screen, then a commit, a pull request, and the owner merges.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; PR descriptions end with the Claude Code line.
- Plain, short explanations for a non-developer owner: what changed, what to click, what is still open.
- Claude never types passwords or keys into services on the owner's behalf, never solves CAPTCHAs, and asks before changing the live database (reading it to check things is fine).
- **Addetto** (the old vendor) screens are a reference for layout only: never copy their code, wording, images or logo.
- Do not install software on the owner's machine unless asked; project packages are fine.

---

## 12. Change log since the last handover (5 Nov → 28 Nov)

| PR | Merged | What |
| --- | --- | --- |
| 15 | 5 Nov | Saves run side by side (punch rush no longer queues) |
| 16 | 5 Nov | Designations and their grades from the company sheet |
| 17 | 6 Nov | Field Force module (off by default) |
| 18 | 7 Nov | Notice-period leave rules, letters by email, sanctioned-posts warning, app Day/Night |
| 19–20 | 7 Nov | LMS menu for course builders; employee code series and grade at hire |
| 21 | 8 Nov | Salary shared across branches by AUM |
| 22–23 | 9 Nov | LMS certificate designer, overdue escalation, ornate designs |
| 24–31 | 9–15 Nov | Interface polish, supervisor team mail, phone app redesign (bulk approvals, menu, punch card, clock picker, motion), automatic iPhone build |
| 32 | 15 Nov | Leave policy 1 PL + 1 CL + ½ SL a month |
| 33 | 26 Nov | Statutory deductions form fix |
| 34–35 | 26 Nov | HR's 15-point list (activity log by code, ESI card, escalation, HOD view, team moves, no-punch mail, ex-employee check, FNF mail, alumni documents, auto letters, transfer acknowledgement) and HR guide |
| 36 | 27 Nov | Org chart as a tree |
| 37 | 27 Nov | Apply link per opening, ATS scoring, department head view |
| 38 | 27 Nov | Bulk HR documents mapped to employees; clearer ATS score |
| 39 | 28 Nov | Email through the company mailbox (SMTP) for password reset links |
