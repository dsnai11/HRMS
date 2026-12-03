# Field Force module

Built from the *Field Force Activation & Monitoring* plan (Collection FOS on CLU, Sales
RO / SRO / ABM-RO on Synoriq). It is kept separate from the rest of the HRMS on purpose:
other features never read its tables or call its code, so it can be switched off or
removed without affecting them.

## Switching it off

Set `FIELD_FORCE=off` on the server (Render → Environment). Its routes, morning clock,
portal menu and app card all disappear. Its tables stay in the database, untouched and unused.
Within the module, each company also has its own on/off switch (Field Force → Activation →
Morning messages), which is off until HR turns it on.

## What belongs to it

| Part | Where |
| --- | --- |
| Server code | `server/field-force/` (this folder): `index.js` is the only entry point; `activation.js` (Phase 1), `channels.js` (Phase 2), `tracking.js` (Phase 3), `plan.js` (day plan), `leave.js` (automatic leave), `dashboard.js` (dashboard and log) |
| Database | `server/migrations/067_field_force.sql`, `068_field_force_escalation.sql`, `069_field_force_tracking.sql`, `086_field_force_brd.sql`: tables `ff_staff`, `ff_settings`, `ff_days`, `ff_reports`, `ff_contacts`, `ff_consents`, `ff_pings`, `ff_visits`, `ff_alerts`, `ff_plans` (one shared column: `email_outbox.cc`, used by any email with a copy) |
| API | everything under `/api/field-force/` |
| Portal | `public/field-force.js`, the **Field Force** menu group |
| Phone app | `mobile/src/screens/FieldForce.tsx` (Home card), `mobile/src/fieldForceTask.ts` (background location) |
| Tests | `test/field-force-*.test.js` |

## Where it plugs into the rest (the only shared lines)

1. `server/index.js`: the import of `./field-force/index.js`, `registerFieldForce` in the
   route list, `scheduleFieldForce(app)` at start-up, and `/field-force.js` in `STATIC`.
2. `public/index.html`: the `<script src="/field-force.js">` tag.
3. `public/app.js`: the **Field Force** menu group (shown only when `config.features.field_force`),
   its icon, and the `fieldforce` page line.
4. `mobile/src/screens/More.tsx`: `<FieldForceCard … />` on the Home screen; `mobile/index.js`: the
   import of `./src/fieldForceTask` (Expo needs background tasks defined at start-up);
   `mobile/app.config.js`: the `expo-location` options for tracking while punched in
   ("Allow all the time" stays blocked); the `expo-task-manager` package.
5. Generic hooks it uses, not specific to it: `app.features` (listed in `GET /api/config`),
   `app.whatsappHandlers` (the shared WhatsApp webhook offers each incoming message to these
   first; Field Force takes only its own reason buttons, `ff:` payloads),
   `app.whatsappStatusHandlers` (delivery receipts from the same webhook), `app.notify` and
   `app.notify.mail` (with `cc`), and the `{ lane: "self" }` route option.

To remove the module completely: delete the parts in the first table and these lines, then
drop the `ff_` tables.

## What it reads from the HRMS, and the one thing it writes

Employees, branches, managers, punches (`shifts`), leave days, on-duty requests, holidays,
optional-holiday choices, rosters and weekly offs: to know who is working today and who
has punched in. It never changes attendance.

The one write: **automatic leave** (`leave.js`), only when HR switches it on and chooses the
leave type. At the report time, each person still not punched in, with no reason by any
route, gets a full-day approved leave request, two `leave_days` rows and a `used` ledger
entry, exactly as a normal approval makes (`decided_by` empty, a note saying it was
automatic). Skipped: existing leave for any part of the day, not enough balance of a
limited type. If they punch in later that day, it is cancelled with a `reversal` ledger
entry. Both are audited (`ff_leave_marked`, `ff_leave_undone`).

## Phases

**Phase 1, activation (built).** Field staff (per person: Collection or Sales) get a phone
notification at the morning time if not punched in, a reminder asking for a reason at the
reminder time (answered on the app's Home screen), and their manager and HR get a report at
the report time. The report is emailed to HR with the manager in copy, one email per
manager's team.

**Phase 2, escalation (built, off until set up).**
- WhatsApp: the morning message and the reminder also go as WhatsApp templates; the
  reminder's four quick-reply buttons save the reason. Needs `WHATSAPP_TOKEN` (plus
  `WHATSAPP_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN` for replies) and `FF_WHATSAPP_PHONE_ID`,
  and two templates approved by Meta (names and wording on the portal setup card).
- IVR and AI calls: at the set times, anyone still not punched in and without a reason is
  called by the company's calling provider, once each. The HRMS sends the request to
  `FF_CALL_URL` with `Authorization: Bearer FF_CALL_TOKEN`; the provider reports the key
  pressed to `/api/field-force/calls/callback` with the same token. The message format is at
  the top of `channels.js`, for the provider or a small adapter (Exotel, Knowlarity, a voice-AI
  vendor). `APP_URL` must be set so the provider knows where to call back.
- Every message and call, and its outcome, is kept in `ff_contacts` and shown per person.

**Phase 3, tracking (built, off until switched on).** Field staff are asked in the app to
agree to sharing their location while punched in (they can refuse or withdraw; both are
logged). The phone sends a point every few minutes (default 15) only while the server says
so: company switch on, agreement given, shift open. It stops at punch-out. Android shows a
"Field tracking is on" notification; iPhone shows its location indicator; "Allow all the
time" is never asked. Every check period (default 2 hours) someone who moved less than the
set distance (default 200 m) without logging a customer visit gets a nudge; if it happens
again before they move, their manager is told; no points at all is reported as "no
signal". HR and the person's own manager see distance, visits and alerts per day and the
route on a map (each view logged). Points can also come from a tracker CSV. Points are
deleted after the retention period (default 90 days); visits are kept.

**Synoriq BRD (built, each part off until switched on).**
- Day plan (To-Do, FR-02): field staff list today's customers or markets in the app (up to
  20 places: name, area, purpose, time) by the plan time (default 9:30). The first save
  decides on time or late; it can be changed all day. A reminder goes once after the plan
  time; the report lists those without one. Kept in the HRMS, not in Synoriq.
- Automatic leave (FR-07): see above.
- WhatsApp receipts (FR-01): delivered and read times on each message, from Meta's status
  callbacks; failures after sending are marked failed.
- No-movement WhatsApp (FR-06): when tracking finds no movement, the person also gets the
  `wa_still_template` WhatsApp (first name, hours), as well as the app notification.
- Dashboard and log (sections 4 and 6): `GET /api/field-force/dashboard` (counts by day,
  up to 31 days) and `GET /api/field-force/log?format=csv` (one line per person per day;
  each download audited).

**Not built yet (needs outside access or decisions):** customer visit verification calls
(customer and loan phone numbers, customer consent, RBI calling-hour rules). Visits logged
in the app are the starting point.
