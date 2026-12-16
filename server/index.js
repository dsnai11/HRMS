import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { openConfiguredDatabase, tokenHash } from "./db.js";
import { HttpError, clientIp, readBody } from "./http.js";
import { createRelay } from "./relay.js";
import { createRouter } from "./router.js";
import { can } from "./rbac.js";
import { loadPolicy } from "./policy.js";
import { registerAuth } from "./routes/auth.js";
import { registerAttendance, scheduleStaleShiftClose } from "./routes/attendance.js";
import { registerOrg } from "./routes/org.js";
import { registerDesignationGrades } from "./routes/designation-grades.js";
import { registerEmployees } from "./routes/employees.js";
import { registerReports } from "./routes/reports.js";
import { registerAdmin } from "./routes/admin.js";
import { registerTeam } from "./routes/team.js";
import { registerLeave } from "./routes/leave.js";
import { registerRegularization } from "./routes/regularization.js";
import { registerSummary } from "./routes/summary.js";
import { registerPayrollSetup } from "./routes/payroll-setup.js";
import { registerPayrollCompare } from "./routes/payroll-compare.js";
import { registerPayrollRuns } from "./routes/payroll-runs.js";
import { registerPayrollExtras } from "./routes/payroll-extras.js";
import { registerRecruitment } from "./routes/recruitment.js";
import { registerExit } from "./routes/exit.js";
import { registerAlumni, scheduleFnfMails } from "./routes/alumni.js";
import { registerHiringTeam } from "./routes/hiring-team.js";
import { registerDocuments } from "./routes/documents.js";
import { registerPerformance } from "./routes/performance.js";
import { registerShiftPolicies } from "./routes/shift-policies.js";
import { registerAttendanceImport } from "./routes/attendance-import.js";
import { registerPerformanceExtras } from "./routes/performance-extras.js";
import { registerBulk } from "./routes/bulk.js";
import { registerPeople } from "./routes/people.js";
import { registerSecurity } from "./routes/security.js";
import { registerEngagement } from "./routes/engagement.js";
import { registerInsights } from "./routes/insights.js";
import { registerRoles } from "./routes/roles.js";
import { registerHome } from "./routes/home.js";
import { scheduleApprovalReminders } from "./approval-chain.js";
import { scheduleTicketEscalation } from "./ticket-escalation.js";
import { scheduleNoPunchMails } from "./no-punch-mail.js";
import { scheduleOnboardingJourney } from "./onboarding-journey.js";
import { registerFeedbackRounds } from "./routes/feedback-rounds.js";
import { registerForm16 } from "./routes/form16.js";
import { registerBulkDocuments } from "./routes/bulk-documents.js";
import { registerTrainingMedia } from "./routes/training-media.js";
import { registerAiHiring, scheduleHiringPipeline } from "./routes/ai-hiring.js";
import { registerEmployeeDetails } from "./routes/employee-details.js";
import { registerGallery } from "./routes/gallery.js";
import { registerDownloadLinks } from "./routes/download-links.js";
import { registerRms } from "./routes/rms.js";
import { registerReportBuilder } from "./routes/report-builder.js";
import { registerPunchMap } from "./routes/punch-map.js";
import { registerOdVisits } from "./routes/od-visits.js";
import { registerCases } from "./routes/cases.js";
import { registerSurveys } from "./routes/surveys.js";
import { registerDelegations } from "./routes/delegations.js";
import { registerOvertime } from "./routes/overtime.js";
import { registerSeparation } from "./routes/separation.js";
import { registerSalaryBills } from "./routes/salary-bills.js";
import { registerBudgets } from "./routes/budgets.js";
import { scheduleTeamAttendanceMails } from "./team-attendance-mail.js";
import { registerCertificateDesign } from "./routes/certificate-design.js";
import { registerTrainingFollowup } from "./training-followup.js";
import { registerSalaryAllocation, scheduleSalaryAllocation } from "./salary-allocation.js";
import { registerOptionalHolidays } from "./routes/optional-holidays.js";
import { registerBranding } from "./routes/branding.js";
import { registerMapTiles } from "./routes/map-tiles.js";
import { registerMeetings } from "./routes/meetings.js";
import { registerRecruiterScorecard } from "./routes/recruiter-scorecard.js";
import { registerCandidateChat } from "./routes/candidate-chat.js";
import { registerCompetencies } from "./routes/competencies.js";
import { registerTrainingSessions } from "./routes/training-sessions.js";
import { registerSso } from "./routes/sso.js";
import { registerRmsPlus } from "./routes/rms-plus.js";
import { registerWhatsapp } from "./routes/whatsapp.js";
import { scheduleMailboxes } from "./mailbox.js";
import { ipAllowed, isStaff, loadRole, outsideOffice } from "./security-policy.js";
import {
  registerScheduledReports,
  scheduleReports,
} from "./scheduled-reports.js";
import { scheduleRetention } from "./retention.js";
import { createBlobStore } from "./blob-store.js";
import { createAi } from "./ai.js";
import {
  registerLearning,
  scheduleLearningReminders,
} from "./routes/learning.js";
import { registerCompOff, scheduleCompOffExpiry } from "./routes/compoff.js";
// Field Force (the activation plan) is a separate module; FIELD_FORCE=off leaves it out.
import { registerFieldForce, scheduleFieldForce } from "./field-force/index.js";
import { registerTaxDeclarations } from "./routes/tax-declarations.js";
import { registerPayrollReports } from "./routes/payroll-reports.js";
import { registerChat } from "./routes/chat.js";
import { registerBot } from "./routes/bot.js";
import { createLlm } from "./bot.js";
import { registerEssPlus } from "./routes/ess-plus.js";
import { registerPeoplePlus } from "./routes/people-plus.js";
import { registerOnboardingPlus } from "./routes/onboarding-plus.js";
import { registerCredit } from "./routes/credit.js";
import { registerInterviewsPlus } from "./routes/interviews-plus.js";
import { registerRecruitmentPlus } from "./routes/recruitment-plus.js";
import { registerPreboarding } from "./routes/preboarding.js";
import {
  registerProbation,
  scheduleProbationReminders,
} from "./routes/probation.js";
import { createPush } from "./push.js";
import { createNotifier, notifyFromAudit } from "./notify.js";

const publicDir = new URL("../public/", import.meta.url);
const STATIC = {
  "/": ["index.html", "text/html"],
  "/app.js": ["app.js", "text/javascript"],
  "/timeoff.js": ["timeoff.js", "text/javascript"],
  "/payroll.js": ["payroll.js", "text/javascript"],
  "/payroll-more.js": ["payroll-more.js", "text/javascript"],
  "/payroll-plus.js": ["payroll-plus.js", "text/javascript"],
  "/hiring.js": ["hiring.js", "text/javascript"],
  "/engage.js": ["engage.js", "text/javascript"],
  "/more.js": ["more.js", "text/javascript"],
  "/people.js": ["people.js", "text/javascript"],
  "/bulk.js": ["bulk.js", "text/javascript"],
  "/learning.js": ["learning.js", "text/javascript"],
  "/recruit.js": ["recruit.js", "text/javascript"],
  "/profile360.js": ["profile360.js", "text/javascript"],
  "/designation-grades.js": ["designation-grades.js", "text/javascript"],
  "/field-force.js": ["field-force.js", "text/javascript"],
  "/timeplus.js": ["timeplus.js", "text/javascript"],
  "/ess-plus.js": ["ess-plus.js", "text/javascript"],
  "/chat.js": ["chat.js", "text/javascript"],
  "/candidate-chats.js": ["candidate-chats.js", "text/javascript"],
  "/reports.js": ["reports.js", "text/javascript"],
  "/punchmap.js": ["punchmap.js", "text/javascript"],
  "/cases.js": ["cases.js", "text/javascript"],
  "/surveys.js": ["surveys.js", "text/javascript"],
  "/overtime.js": ["overtime.js", "text/javascript"],
  "/rms-plus.js": ["rms-plus.js", "text/javascript"],
  "/separation.js": ["separation.js", "text/javascript"],
  "/salary-bills.js": ["salary-bills.js", "text/javascript"],
  "/appraisal.js": ["appraisal.js", "text/javascript"],
  "/sessions.js": ["sessions.js", "text/javascript"],
  "/hr-guide.js": ["hr-guide.js", "text/javascript"],
  "/dashboard.js": ["dashboard.js", "text/javascript"],
  "/budgets.js": ["budgets.js", "text/javascript"],
  "/learning-followup.js": ["learning-followup.js", "text/javascript"],
  "/certificate-view.js": ["certificate-view.js", "text/javascript"],
  "/salary-allocation.js": ["salary-allocation.js", "text/javascript"],
  "/branding.js": ["branding.js", "text/javascript"],
  "/ai-hiring.js": ["ai-hiring.js", "text/javascript"],
  "/theme.js": ["theme.js", "text/javascript"],
  "/vendor/leaflet.js": ["../node_modules/leaflet/dist/leaflet.js", "text/javascript"],
  "/vendor/leaflet.css": ["../node_modules/leaflet/dist/leaflet.css", "text/css"],
  "/join.html": ["join.html", "text/html"],
  "/join.js": ["join.js", "text/javascript"],
  "/careers.html": ["careers.html", "text/html"],
  "/careers.js": ["careers.js", "text/javascript"],
  "/test.html": ["test.html", "text/html"],
  "/test.js": ["test.js", "text/javascript"],
  "/candidate-chat.html": ["candidate-chat.html", "text/html"],
  "/candidate-chat.js": ["candidate-chat.js", "text/javascript"],
  "/chat-voice.js": ["chat-voice.js", "text/javascript"],
  "/agency.html": ["agency.html", "text/html"],
  "/agency.js": ["agency.js", "text/javascript"],
  "/letter.html": ["letter.html", "text/html"],
  "/letter.js": ["letter.js", "text/javascript"],
  "/verify.html": ["verify.html", "text/html"],
  "/alumni.html": ["alumni.html", "text/html"],
  "/alumni.js": ["alumni.js", "text/javascript"],
  "/verify.js": ["verify.js", "text/javascript"],
  "/payslip.html": ["payslip.html", "text/html"],
  "/payslip.js": ["payslip.js", "text/javascript"],
  "/styles.css": ["styles.css", "text/css"],
  "/fonts/cinzel-latin-600-normal.woff2": ["fonts/cinzel-latin-600-normal.woff2", "font/woff2"],
  "/fonts/cinzel-latin-700-normal.woff2": ["fonts/cinzel-latin-700-normal.woff2", "font/woff2"],
  "/fonts/cormorant-garamond-latin-500-normal.woff2": ["fonts/cormorant-garamond-latin-500-normal.woff2", "font/woff2"],
  "/fonts/cormorant-garamond-latin-500-italic.woff2": ["fonts/cormorant-garamond-latin-500-italic.woff2", "font/woff2"],
  "/fonts/cormorant-garamond-latin-700-normal.woff2": ["fonts/cormorant-garamond-latin-700-normal.woff2", "font/woff2"],
  "/fonts/pinyon-script-latin-400-normal.woff2": ["fonts/pinyon-script-latin-400-normal.woff2", "font/woff2"],
  "/brand/logo.png": ["brand/logo.png", "image/png"],
  "/brand/favicon.png": ["brand/favicon.png", "image/png"],
  "/brand/icon-192.png": ["brand/icon-192.png", "image/png"],
  "/favicon.ico": ["brand/favicon.png", "image/png"],
};

const APPOINTMENT_OPEN = new Set(["/api/my-appointment/accept", "/api/punch", "/api/logout", "/api/password", "/api/2fa/setup", "/api/2fa/enable", "/api/push/register", "/api/push/unregister"]);
const TWO_FACTOR_SETUP = new Set(["/api/me", "/api/2fa", "/api/2fa/setup", "/api/2fa/enable", "/api/logout", "/api/password"]);

// The employee an activity-log entry is about, when the entry names one.
function auditSubject(action, detail) {
  const n = (v) => (typeof v === "number" || typeof v === "string") && Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null;
  if (!detail || typeof detail !== "object") return null;
  return (
    n(detail.employeeId) ??
    n(detail.userId) ??
    (["employee_created", "employee_updated"].includes(action) ? n(detail.id) : null)
  );
}

export function createApp({
  db,
  production = process.env.NODE_ENV === "production",
  company = process.env.COMPANY_NAME || "Company",
  timezone = process.env.REPORT_TIMEZONE || "Asia/Kolkata",
  policy = loadPolicy(),
  clock = Date.now,
  blobs = null,
  ai = null,
} = {}) {
  if (!db) throw new Error("createApp requires a database.");
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const limits = new Map();
  const app = {
    db,
    // Optional modules that are switched on, for the portal (GET /api/config).
    features: {},
    // Modules that take some incoming WhatsApp messages: (value, message) => true if taken.
    whatsappHandlers: [],
    whatsappStatusHandlers: [],
    production,
    company,
    timezone,
    policy,
    clock,
    dayOf: (iso) => formatter.format(new Date(iso)),
    transaction: (fn) => db.transaction(fn),
    rateLimit(key, max, window = 900000) {
      const now = Date.now();
      for (const [k, v] of limits) if (v.until < now) limits.delete(k);
      const limit = limits.get(key) || { count: 0, until: now + window };
      limit.count++;
      limits.set(key, limit);
      if (limit.count > max)
        throw new HttpError(
          429,
          "Too many attempts. Please wait 15 minutes and retry.",
        );
    },
    // actor is a user row (or null); the entry is filed under their company
    // unless one is given.
    audit: (actor, action, detail, companyId = actor?.company_id ?? null) =>
      db
        .prepare(
          "INSERT INTO audit(actor_id,action,detail,created_at,company_id,subject_id) VALUES(?,?,?,?,?,?)",
        )
        .run(
          actor?.id ?? null,
          action,
          JSON.stringify(detail),
          new Date(clock()).toISOString(),
          companyId,
          auditSubject(action, detail),
        ),
  };
  app.notify = createNotifier(app);
  // Laxmi's free-text fallback; null unless ANTHROPIC_API_KEY is set (tests replace it).
  app.botLlm = createLlm();
  app.push = createPush(app);
  app.blobs = blobs ?? createBlobStore();
  app.ai = ai ?? createAi();
  const writeAudit = app.audit;
  app.audit = async (
    actor,
    action,
    detail,
    companyId = actor?.company_id ?? null,
  ) => {
    const result = await writeAudit(actor, action, detail, companyId);
    try {
      await notifyFromAudit(app, actor, action, detail, companyId);
    } catch (e) {
      console.error("notification failed:", e.message);
    }
    return result;
  };
  const router = createRouter();
  for (const register of [
    registerAuth,
    registerAttendance,
    registerOrg,
    registerDesignationGrades,
    registerFieldForce,
    registerEmployees,
    registerReports,
    registerAdmin,
    registerTeam,
    registerLeave,
    registerRegularization,
    registerSummary,
    registerPayrollSetup,
    registerPayrollCompare,
    registerPayrollReports, // before the payslip :runId route, so /payslips/ytd is not read as an id
    registerPayrollRuns,
    registerPayrollExtras,
    registerRecruitment,
    registerRecruitmentPlus,
    registerInterviewsPlus,
    registerCredit,
    registerOnboardingPlus,
    registerPeoplePlus,
    registerCompOff,
    registerTaxDeclarations,
    registerEssPlus,
    registerChat,
    registerBot,
    registerPreboarding,
    registerProbation,
    registerTrainingMedia,
    registerAiHiring,
    registerLearning,
    registerExit,
    registerAlumni,
    registerHiringTeam,
    registerEngagement,
    registerSecurity,
    registerPeople,
    registerBulk,
    registerPerformanceExtras,
    registerAttendanceImport,
    registerShiftPolicies,
    registerDocuments,
    registerPerformance,
    registerInsights,
    registerRoles,
    registerHome,
    registerScheduledReports,
    registerFeedbackRounds,
    registerForm16,
    registerBulkDocuments,
    registerEmployeeDetails,
    registerGallery,
    registerDownloadLinks,
    registerRms,
    registerReportBuilder,
    registerPunchMap,
    registerOdVisits,
    registerCases,
    registerSurveys,
    registerDelegations,
    registerOvertime,
    registerSeparation,
    registerSalaryBills,
    registerBudgets,
    registerCertificateDesign,
    registerTrainingFollowup,
    registerSalaryAllocation,
    registerOptionalHolidays,
    registerBranding,
    registerMapTiles,
    registerMeetings,
    registerRecruiterScorecard,
    registerCandidateChat,
    registerCompetencies,
    registerTrainingSessions,
    registerSso,
    registerRmsPlus,
    registerWhatsapp,
  ])
    register(router, app);

  async function authenticate(req) {
    const token = req.headers.authorization?.startsWith("Bearer ")
      ? req.headers.authorization.slice(7)
      : /(?:^|;\s*)hrms_session=([^;]+)/.exec(req.headers.cookie || "")?.[1];
    const row =
      token &&
      (await db
        .prepare(
          `SELECT u.*,s.native session_native,s.last_seen_at session_seen,s.via session_via,c.staff_ip_allowlist policy_ips,
             c.idle_minutes policy_idle,c.require_staff_2fa policy_2fa
           FROM sessions s JOIN users u ON u.id=s.user_id JOIN companies c ON c.id=u.company_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1 AND c.active=1`,
        )
        .get(tokenHash(token), Date.now()));
    if (!row) throw new HttpError(401, "Please sign in again.");
    const { session_native, session_seen, session_via, policy_ips, policy_idle, policy_2fa, ...user } = row;
    await loadRole(db, user);
    // The company's security policy applies to browser sessions; the phone app is bound
    // to an approved device instead.
    if (!session_native) {
      const now = clock();
      const seen = Number(session_seen ?? 0);
      if (policy_idle > 0 && seen && now - seen > policy_idle * 60000) {
        await db.prepare("DELETE FROM sessions WHERE token_hash=?").run(tokenHash(token));
        throw new HttpError(
          401,
          `You were signed out after ${policy_idle} minutes without activity. Sign in again.`,
          "idle",
        );
      }
      if (isStaff(user) && !ipAllowed(clientIp(req), JSON.parse(policy_ips || "[]")))
        throw outsideOffice();
      if (now - seen > 60000)
        await db.prepare("UPDATE sessions SET last_seen_at=? WHERE token_hash=?").run(now, tokenHash(token));
      // A Google or Microsoft sign-in counts: the company account has its own second factor.
      user.needs_2fa =
        Boolean(policy_2fa) && isStaff(user) && !user.totp_enabled && !String(session_via ?? "").startsWith("sso:");
    }
    return { user, token };
  }
  // Super administrators may act inside another company by naming it.
  async function companyScope(user, req) {
    const wanted = req.headers["x-company-id"];
    if (user.role !== "super_admin" || !wanted) return user.company_id;
    const id = Number(wanted);
    if (
      !Number.isSafeInteger(id) ||
      !(await db.prepare("SELECT id FROM companies WHERE id=?").get(id))
    )
      throw new HttpError(400, "Unknown company.");
    return id;
  }

  const handle = async (req, res, lane = "exclusive") => {
    const headers = {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Permissions-Policy": "geolocation=(self), camera=(self), microphone=(self)",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; form-action 'self'",
    };
    if (production) headers["Strict-Transport-Security"] = "max-age=31536000";
    const send = (status, data, extra = {}) => {
      res.writeHead(status, {
        ...headers,
        "Content-Type": "application/json; charset=utf-8",
        ...extra,
      });
      res.end(JSON.stringify(data));
    };
    try {
      const url = new URL(req.url, "http://localhost");
      const path = url.pathname;
      const method = req.method;
      if (path === "/health" && method === "GET") {
        await db.prepare("SELECT 1").get();
        return send(200, { ok: true });
      }
      if (!path.startsWith("/api/")) {
        if (method !== "GET") throw new HttpError(405, "Method not allowed.");
        if (!STATIC[path]) throw new HttpError(404, "Not found.");
        const [file, type] = STATIC[path];
        const content = await readFile(new URL(file, publicDir));
        res.writeHead(200, {
          ...headers,
          "Content-Type": type.startsWith("image/") ? type : `${type}; charset=utf-8`,
        });
        return res.end(content);
      }
      if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method))
        throw new HttpError(405, "Method not allowed.");
      // Browser requests must be same-origin. Native requests do not carry Origin.
      if (req.headers.origin) {
        const expected = process.env.PUBLIC_URL
          ? new URL(process.env.PUBLIC_URL).origin
          : `${production ? "https" : "http"}://${req.headers.host}`;
        if (req.headers.origin !== expected)
          throw new HttpError(403, "Cross-origin request rejected.");
      }
      if (
        method !== "GET" &&
        method !== "DELETE" &&
        !req.headers["content-type"]?.startsWith("application/json")
      )
        throw new HttpError(415, "Use application/json.");
      const { route, params, pathMatched } = router.match(method, path);
      if (!route)
        throw new HttpError(
          pathMatched ? 405 : 404,
          pathMatched ? "Method not allowed." : "Not found.",
        );
      const c = {
        req,
        res,
        url,
        params,
        query: url.searchParams,
        send,
        headers,
        app,
        body: (limit) => readBody(req, limit),
      };
      if (!route.options.public) {
        Object.assign(c, await authenticate(req));
        if (c.user.must_change_password && !route.options.allowTemp)
          throw new HttpError(
            403,
            "Change your temporary password before continuing.",
          );
        // Two-factor login required: until it is on, only the steps to turn it on work.
        if (c.user.needs_2fa && !TWO_FACTOR_SETUP.has(path))
          throw new HttpError(
            403,
            "Your company requires two-factor login for HR and admin accounts. Turn it on to continue.",
            "totp_setup_required",
          );
        // First day: a new joiner accepts the appointment letter before doing anything else.
        // Reading, punching attendance, signing out and changing the password still work.
        if (
          c.user.appointment_required &&
          !c.user.appointment_accepted_at &&
          method !== "GET" &&
          !APPOINTMENT_OPEN.has(path)
        )
          throw new HttpError(
            403,
            "Please read and accept your appointment letter first (sign in to the HR portal on a computer or phone browser).",
            "appointment_pending",
          );
        c.companyId = await companyScope(c.user, req);
        if (route.options.perm && !can(c.user, route.options.perm))
          throw new HttpError(
            403,
            "You do not have permission for this action.",
          );
        c.audit = (action, detail) =>
          app.audit(c.user, action, detail, c.companyId);
      }
      // A personal save waits only for the same person's other saves.
      if (lane === "self")
        return await (c.user
          ? db.gate.personal(c.user.id, () => route.handler(c))
          : db.gate.exclusive(() => route.handler(c)));
      return await route.handler(c);
    } catch (e) {
      // Unique-constraint violations from the database become a clean conflict.
      if (e?.code === "23505")
        e = new HttpError(409, "That value is already in use.");
      if (!e.status) console.error(e);
      if (!res.headersSent)
        send(e.status || 500, {
          error: e.status
            ? e.message
            : "Unexpected server error. Please retry.",
          ...(e.status && e.code ? { code: e.code } : {}),
        });
    }
  };
  // One log line for slow or failing requests, so problems show up in Render's
  // logs without logging every request.
  const timed = async (req, res, fn) => {
    const started = Date.now();
    try {
      return await fn();
    } finally {
      const ms = Date.now() - started;
      if (ms > 1000 || res.statusCode >= 500)
        console.warn(
          JSON.stringify({
            status: res.statusCode,
            ms,
            method: req.method,
            path: req.url.split("?")[0],
          }),
        );
    }
  };
  const server = http.createServer((req, res) => {
    req.setTimeout(20000, () => req.destroy());
    const route = router.match(req.method, (req.url || "/").split("?")[0]).route;
    // GETs, and routes marked { concurrent: true } (slow, self-contained work such as
    // the assistant's fallback), do not wait behind other saves. Routes marked
    // { lane: "self" } change only the caller's own records: they sign in first and then
    // wait only for that person's other saves (see createGate). Every other save runs alone.
    const lane =
      req.method === "GET" || route?.options.concurrent
        ? "none"
        : route?.options.lane === "self"
          ? "self"
          : "exclusive";
    const run = () => timed(req, res, () => handle(req, res, lane));
    void (lane === "exclusive"
      ? db.serialized(run)
      : lane === "self"
        ? Promise.resolve().then(run)
        : db.serialized(run, { concurrent: true })
    )
      .catch(() => {
        if (!res.headersSent)
          res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unable to complete request." }));
      });
  });
  return { server, db, app };
}
// After a host move the old address keeps forwarding installed phone apps (RELAY_TO there).
// A free Render instance sleeps after 15 idle minutes, so the first phone request would wait
// up to a minute. KEEP_WARM_URL (the old address's /health) is called every 10 minutes so the
// forwarder stays awake. Remove it once every phone has the app built with the new address.
export function keepWarm(url, { every = 10 * 60_000, fetchImpl = fetch } = {}) {
  if (!url) return null;
  const ping = () =>
    fetchImpl(url, { signal: AbortSignal.timeout(90_000) }).catch((e) => console.error("Keep-warm:", e.message));
  void ping();
  return setInterval(ping, every).unref();
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.env.RELAY_TO) {
  // Relay mode (see relay.js): no database, no jobs; traffic goes on to RELAY_TO.
  const relay = createRelay(process.env.RELAY_TO, { clientIp: (req) => clientIp(req) });
  relay.listen(Number(process.env.PORT) || 3000, "0.0.0.0", () =>
    console.log(`HRMS relay on port ${process.env.PORT || 3000} -> ${process.env.RELAY_TO}`),
  );
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => relay.close(() => process.exit(0)));
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { server, db, app } = createApp({
    db: await openConfiguredDatabase(),
  });
  scheduleRetention(db, app.blobs);
  scheduleProbationReminders(app);
  scheduleApprovalReminders(app);
  scheduleStaleShiftClose(app);
  scheduleMailboxes(app);
  scheduleHiringPipeline(app);
  app.notify.resumeQueue().catch((e) => console.error("Mail queue:", e.message));
  scheduleReports(app);
  scheduleLearningReminders(app);
  scheduleCompOffExpiry(app);
  scheduleFieldForce(app);
  scheduleSalaryAllocation(app);
  scheduleTeamAttendanceMails(app);
  scheduleTicketEscalation(app);
  scheduleFnfMails(app);
  scheduleNoPunchMails(app);
  scheduleOnboardingJourney(app);
  // Interview reminders with the meeting link, about an hour before (checked every 5 minutes).
  setInterval(() => app.sendInterviewReminders?.().catch((e) => console.error("Interview reminders:", e.message)), 5 * 60000).unref();
  keepWarm(process.env.KEEP_WARM_URL);
  server.listen(Number(process.env.PORT) || 3000, "0.0.0.0", () =>
    console.log(`HRMS listening on port ${process.env.PORT || 3000}`),
  );
  for (const signal of ["SIGTERM", "SIGINT"])
    process.on(signal, () =>
      server.close(async () => {
        await db.close();
        process.exit(0);
      }),
    );
}
