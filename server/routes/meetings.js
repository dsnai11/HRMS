import { randomBytes } from "node:crypto";
import { HttpError, email as validEmail } from "../http.js";
import { decryptJson, encryptJson, encryptionKey } from "../crypto-store.js";
import { exchangeCode, googleAuthUrl, googleCalendar, googleConfigured, googleRedirect } from "../google-meet.js";

// Video interviews on Google Meet: HR connects the Google account that owns the meetings once;
// after that every video interview gets its Meet link by itself (see interviews-plus.js).
export function registerMeetings(router, app) {
  const { db, clock } = app;
  const nowIso = () => new Date(clock()).toISOString();
  const env = () => process.env;
  const fetchImpl = (...a) => (app.googleFetch ?? fetch)(...a);
  const settingsOf = (companyId) => db.prepare("SELECT * FROM meeting_settings WHERE company_id=?").get(companyId);

  // ---- used when interviews are scheduled ---------------------------------------------------
  const clients = new Map(); // company -> { token_enc, calendar }
  app.meetings = {
    /** The company's Google Calendar, or null when Google Meet is not connected. */
    async calendar(companyId) {
      const s = await settingsOf(companyId);
      const key = encryptionKey();
      if (!s?.token_enc || !key || !googleConfigured(env())) return null;
      const hit = clients.get(companyId);
      if (hit?.token_enc === s.token_enc) return hit.calendar;
      const calendar = googleCalendar(decryptJson(s.token_enc, key).refresh_token, { env: env(), fetchImpl });
      clients.set(companyId, { token_enc: s.token_enc, calendar });
      return calendar;
    },
    /** Also copied on every interview (for example hr@lifc.in). */
    async copyEmail(companyId) {
      return (await settingsOf(companyId))?.copy_email ?? null;
    },
    /** Kept so HR sees why the last link was not made. */
    async failed(companyId, e) {
      await db
        .prepare("UPDATE meeting_settings SET last_error=?,last_error_at=? WHERE company_id=?")
        .run(`${e.message}${e.reconnect ? " Connect Google Meet again." : ""}`.slice(0, 400), nowIso(), companyId);
    },
    async worked(companyId) {
      await db.prepare("UPDATE meeting_settings SET last_error=NULL,last_error_at=NULL WHERE company_id=? AND last_error IS NOT NULL").run(companyId);
    },
  };

  // ---- settings -------------------------------------------------------------------------------
  router.get("/api/admin/meetings", { perm: "recruitment.manage" }, async ({ companyId, send }) => {
    const s = await settingsOf(companyId);
    return send(200, {
      provider: "google_meet",
      ready: googleConfigured(env()) && Boolean(encryptionKey()) && Boolean(env().APP_URL || env().PUBLIC_URL),
      missing: [
        !env().GOOGLE_CLIENT_ID && "GOOGLE_CLIENT_ID",
        !env().GOOGLE_CLIENT_SECRET && "GOOGLE_CLIENT_SECRET",
        !encryptionKey() && "DATA_ENCRYPTION_KEY",
        !(env().APP_URL || env().PUBLIC_URL) && "APP_URL",
      ].filter(Boolean),
      redirect_uri: googleRedirect(env()),
      connected: Boolean(s?.token_enc),
      account_email: s?.account_email ?? null,
      connected_at: s?.connected_at ?? null,
      copy_email: s?.copy_email ?? null,
      last_error: s?.last_error ?? null,
      last_error_at: s?.last_error_at ?? null,
    });
  });
  router.put("/api/admin/meetings", { perm: "recruitment.manage" }, async ({ companyId, body, send, audit }) => {
    const b = await body();
    const copy = b.copy_email ? validEmail(b.copy_email) : null;
    await db
      .prepare("INSERT INTO meeting_settings(company_id,copy_email) VALUES(?,?) ON CONFLICT (company_id) DO UPDATE SET copy_email=EXCLUDED.copy_email")
      .run(companyId, copy);
    await audit("meetings_settings", { copy_email: copy });
    return send(200, { ok: true });
  });

  // ---- connecting the Google account ----------------------------------------------------------
  // The sign-in cookie is not sent when Google sends the browser back (it is SameSite=Strict), so
  // the return trip is matched by a one-time code instead, valid for 10 minutes.
  const pending = new Map(); // state -> { companyId, userId, until }
  router.post("/api/admin/meetings/google/start", { perm: "recruitment.manage" }, async ({ user, companyId, send }) => {
    if (!googleConfigured(env())) throw new HttpError(409, "Google is not set up on the server yet: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are missing.");
    if (!encryptionKey()) throw new HttpError(409, "DATA_ENCRYPTION_KEY is not set on the server, so the Google sign-in cannot be kept safely.");
    for (const [k, v] of pending) if (v.until < Date.now()) pending.delete(k);
    const state = randomBytes(24).toString("base64url");
    pending.set(state, { companyId, userId: user.id, until: Date.now() + 600000 });
    return send(200, { url: googleAuthUrl(state, env()) });
  });

  const page = (res, headers, ok, text) => {
    res.writeHead(ok ? 200 : 400, { ...headers, "Content-Type": "text/html; charset=utf-8" });
    // A short page of our own, then back to the portal: from here the sign-in cookie is sent again.
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="${ok ? 2 : 8};url=/"><title>Google Meet</title><link rel="stylesheet" href="/styles.css"></head><body><main class="login-page"><div class="card"><h1>${ok ? "Google Meet connected" : "Google Meet was not connected"}</h1><p>${text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])}</p><p><a href="/">Back to the HR portal</a></p></div></main></body></html>`);
  };
  router.get("/api/admin/meetings/google/callback", { public: true }, async ({ query, res, headers }) => {
    const p = pending.get(query.get("state") || "");
    pending.delete(query.get("state") || "");
    if (!p || p.until < Date.now()) return page(res, headers, false, "This sign-in link has expired. Start again from Hiring → Openings → Video interviews.");
    if (query.get("error"))
      return page(res, headers, false, query.get("error") === "access_denied" ? "Access was not allowed on Google's page." : `Google said: ${query.get("error")}.`);
    try {
      const { refreshToken, email } = await exchangeCode(query.get("code") || "", { env: env(), fetchImpl });
      await db
        .prepare(
          `INSERT INTO meeting_settings(company_id,provider,account_email,token_enc,connected_by,connected_at) VALUES(?,?,?,?,?,?)
           ON CONFLICT (company_id) DO UPDATE SET provider=EXCLUDED.provider,account_email=EXCLUDED.account_email,token_enc=EXCLUDED.token_enc,
             connected_by=EXCLUDED.connected_by,connected_at=EXCLUDED.connected_at,last_error=NULL,last_error_at=NULL`,
        )
        .run(p.companyId, "google_meet", email, encryptJson({ refresh_token: refreshToken }, encryptionKey()), p.userId, nowIso());
      const who = await db.prepare("SELECT * FROM users WHERE id=?").get(p.userId);
      await app.audit(who, "meetings_connected", { account: email }, p.companyId);
      return page(res, headers, true, `Video interviews will now get a Google Meet link${email ? ` from ${email}` : ""}. Returning to the portal…`);
    } catch (e) {
      return page(res, headers, false, e.message);
    }
  });
  router.delete("/api/admin/meetings/google", { perm: "recruitment.manage" }, async ({ companyId, send, audit }) => {
    const s = await settingsOf(companyId);
    // Best effort: also withdraw the access at Google.
    if (s?.token_enc && encryptionKey())
      await fetchImpl(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(decryptJson(s.token_enc, encryptionKey()).refresh_token)}`, {
        method: "POST",
        signal: AbortSignal.timeout(10000),
      }).catch(() => {});
    await db.prepare("UPDATE meeting_settings SET token_enc=NULL,account_email=NULL,last_error=NULL,last_error_at=NULL WHERE company_id=?").run(companyId);
    clients.delete(companyId);
    await audit("meetings_disconnected", {});
    return send(200, { ok: true });
  });
}
