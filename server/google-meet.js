// Google Meet links for video interviews, through the Google Calendar API, with no extra packages.
//
// Setup (once, see docs/HANDOVER.md → "Google Meet for interviews"):
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET  an OAuth client ("Web application") from Google Cloud,
//                                           with redirect address APP_URL/api/admin/meetings/google/callback
// Then HR clicks "Connect Google Meet" in the portal (Hiring → Openings → Video interviews) and
// signs in with the Google account that should own the interviews (for example hr@lifc.in).
// The HRMS keeps that account's sign-in (refresh token) encrypted with DATA_ENCRYPTION_KEY.
//
// Each video interview becomes an event in that account's calendar with a Meet link. The guests
// (candidate, panel, hiring manager, HR) are on the event so Meet lets them straight in, but Google
// sends them nothing (sendUpdates=none): the HRMS sends its own branded email and calendar invite.
const AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const EVENTS = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
export const GOOGLE_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/calendar.events"];

export const googleConfigured = (env = process.env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
const base = (env) => (env.APP_URL || env.PUBLIC_URL || "").replace(/\/$/, "");
export const googleRedirect = (env = process.env) => `${base(env)}/api/admin/meetings/google/callback`;

export function googleAuthUrl(state, env = process.env) {
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: googleRedirect(env),
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    // Always ask, so Google always gives a refresh token (it gives one only on consent).
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `${AUTH}?${q}`;
}

// A Google error answer turned into words HR can act on.
async function failure(res, what) {
  let detail = "";
  try {
    const j = await res.json();
    detail = j.error_description || j.error?.message || (typeof j.error === "string" ? j.error : "");
  } catch {
    /* not JSON */
  }
  const e = new Error(`Google could not ${what} (${res.status}${detail ? `: ${detail}` : ""}).`);
  e.status = res.status;
  // The sign-in was withdrawn or expired: HR has to connect again.
  e.reconnect = res.status === 401 || /invalid_grant/i.test(detail);
  return e;
}

/** Swaps the one-time code from Google's sign-in page for a lasting sign-in. */
export async function exchangeCode(code, { env = process.env, fetchImpl = fetch } = {}) {
  const res = await fetchImpl(TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: googleRedirect(env),
      grant_type: "authorization_code",
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw await failure(res, "finish the sign-in");
  const t = await res.json();
  if (!t.refresh_token) throw new Error("Google did not give a lasting sign-in. Remove the HRMS from the Google account's third-party access and connect again.");
  if (!String(t.scope || "").includes("calendar.events"))
    throw new Error("Calendar access was not allowed. Connect again and tick the calendar permission.");
  // The id_token comes straight from Google over HTTPS; only the email is read from it.
  let email = null;
  try {
    email = JSON.parse(Buffer.from(String(t.id_token).split(".")[1], "base64url").toString()).email ?? null;
  } catch {
    /* no email: shown as "connected" */
  }
  return { refreshToken: t.refresh_token, email };
}

/** Calendar access for one company, refreshing the short-lived access token as needed. */
export function googleCalendar(refreshToken, { env = process.env, fetchImpl = fetch } = {}) {
  let access = null;
  let until = 0;
  async function token() {
    if (access && Date.now() < until - 60000) return access;
    const res = await fetchImpl(TOKEN, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw await failure(res, "sign in to the connected account");
    const t = await res.json();
    access = t.access_token;
    until = Date.now() + (Number(t.expires_in) || 3600) * 1000;
    return access;
  }
  const call = async (method, url, body, what) => {
    const res = await fetchImpl(url, {
      method,
      headers: { Authorization: `Bearer ${await token()}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(20000),
    });
    return { res, what };
  };
  const times = (start, minutes) => ({
    start: { dateTime: new Date(start).toISOString() },
    end: { dateTime: new Date(Date.parse(start) + minutes * 60000).toISOString() },
  });
  return {
    /** A calendar event with a new Meet link: { id, url }. */
    async createMeeting({ summary, description, start, minutes, guests = [], requestId }) {
      const { res } = await call(
        "POST",
        `${EVENTS}?conferenceDataVersion=1&sendUpdates=none`,
        {
          summary,
          description,
          ...times(start, minutes),
          attendees: [...new Set(guests.filter(Boolean).map((g) => g.toLowerCase()))].map((email) => ({ email })),
          guestsCanSeeOtherGuests: false,
          guestsCanInviteOthers: false,
          reminders: { useDefault: true },
          conferenceData: { createRequest: { requestId, conferenceSolutionKey: { type: "hangoutsMeet" } } },
        },
      );
      if (!res.ok) throw await failure(res, "create the meeting");
      const ev = await res.json();
      const url = ev.hangoutLink || ev.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri;
      if (!url) throw new Error("Google created the event but gave no Meet link. Check that Google Meet is turned on for this account.");
      return { id: ev.id, url };
    },
    /** Moves the meeting to a new time (the Meet link stays the same). */
    async moveMeeting(id, { start, minutes }) {
      const { res } = await call("PATCH", `${EVENTS}/${encodeURIComponent(id)}?sendUpdates=none`, times(start, minutes));
      if (!res.ok) throw await failure(res, "move the meeting");
    },
    /** Cancels the meeting; one already gone is fine. */
    async cancelMeeting(id) {
      const { res } = await call("DELETE", `${EVENTS}/${encodeURIComponent(id)}?sendUpdates=none`);
      if (!res.ok && res.status !== 404 && res.status !== 410) throw await failure(res, "cancel the meeting");
    },
  };
}
