import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { HttpError, integer, number, string } from "../http.js";

// Videos uploaded for course lessons (LMS → Manage courses → Edit → Upload a video).
// The page sends a video in parts of PART bytes; each part is kept as its own row (or object in
// file storage), so playing from the middle of a video fetches only the parts needed.
// A lesson points at a video with the body "media:<id>". Learners get a play link signed for
// them that lasts PLAY_HOURS, which works in the portal and in the phone app's browser alike.

export const PART = 1_572_864; // 1.5 MB
const MAX_SIZE = 150 * 1024 * 1024;
const PLAY_HOURS = 6;
const TYPES = { "video/mp4": "mp4", "video/webm": "webm" };
export const MEDIA_BODY = /^media:(\d+)$/;

const sign = (key, userId, exp, id) =>
  createHmac("sha256", key).update(`${id}.${userId}.${exp}`).digest("base64url");

/** Base address of the site, for links the phone app opens outside its own session. */
export function siteBase(req) {
  const set = (process.env.PUBLIC_URL || process.env.APP_URL || "").replace(/\/$/, "");
  if (set) return set;
  const proto = String(req?.headers?.["x-forwarded-proto"] || "http").split(",")[0];
  return `${proto}://${req?.headers?.host || "localhost"}`;
}

/** A play link for one person, valid for a few hours. */
export function playUrl(base, media, userId, now) {
  const exp = Math.floor(now / 1000) + PLAY_HOURS * 3600;
  return `${base}/api/learning/media/${media.id}?u=${userId}&e=${exp}&t=${sign(media.play_key, userId, exp, media.id)}`;
}

/** The company's finished videos named in these lesson bodies, by id. */
export async function mediaFor(db, companyId, bodies) {
  const ids = [...new Set(bodies.map((b) => MEDIA_BODY.exec(String(b))?.[1]).filter(Boolean).map(Number))];
  if (!ids.length) return new Map();
  const rows = await db
    .prepare(
      `SELECT id,name,size,play_key FROM training_media WHERE company_id=? AND complete=1 AND id IN (${ids.map(() => "?").join(",")})`,
    )
    .all(companyId, ...ids);
  return new Map(rows.map((r) => [r.id, r]));
}

export function registerTrainingMedia(router, app) {
  const { db, clock } = app;
  const nowIso = () => new Date(clock()).toISOString();
  const mine = async (id, companyId) => {
    const m = await db
      .prepare("SELECT * FROM training_media WHERE id=? AND company_id=?")
      .get(integer(Number(id)), companyId);
    if (!m) throw new HttpError(404, "Video not found.");
    return m;
  };
  const partCount = (m) => Math.ceil(Number(m.size) / m.part_size);
  const partLength = (m, seq) =>
    seq < partCount(m) - 1 ? m.part_size : Number(m.size) - m.part_size * (partCount(m) - 1);

  router.post("/api/admin/learning/media", { perm: "performance.manage" }, async ({ user, companyId, body, send, audit }) => {
    const b = await body();
    const mime = String(b.mime || "");
    if (!TYPES[mime]) throw new HttpError(400, "Upload the video as an MP4 (or WebM) file.");
    const size = Math.round(number(b.size, "Video size", 1, Number.MAX_SAFE_INTEGER));
    if (size > MAX_SIZE)
      throw new HttpError(400, "The video is larger than 150 MB. Export it at 720p (about 25 MB for 3 minutes) and try again.");
    const name = string(b.name, "Video name", 200).replace(/[\\/\r\n"]/g, "_");
    const id = Number(
      (
        await db
          .prepare(
            "INSERT INTO training_media(company_id,name,mime,size,part_size,play_key,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)",
          )
          .run(companyId, name, mime, size, PART, randomBytes(24).toString("base64url"), user.id, nowIso())
      ).lastInsertRowid,
    );
    await audit("training_video_started", { id, size });
    return send(201, { id, part_size: PART, parts: Math.ceil(size / PART) });
  });

  router.post(
    "/api/admin/learning/media/:id/parts/:seq",
    { perm: "performance.manage", concurrent: true },
    async ({ companyId, params, body, send }) => {
      const m = await mine(params.id, companyId);
      if (m.complete) throw new HttpError(409, "This video is already uploaded.");
      const seq = Number(params.seq); // parts count from 0
      if (!Number.isInteger(seq) || seq < 0 || seq >= partCount(m)) throw new HttpError(400, "Unknown part.");
      const data = String((await body(2_400_000)).data || "");
      const bytes = Buffer.from(data, "base64");
      if (bytes.length !== partLength(m, seq)) throw new HttpError(400, "That part arrived incomplete. Try the upload again.");
      if (seq === 0) {
        const mp4 = bytes.subarray(4, 8).toString("latin1") === "ftyp";
        const webm = bytes.subarray(0, 4).toString("hex") === "1a45dfa3";
        if (!(m.mime === "video/mp4" ? mp4 : webm)) throw new HttpError(400, "This file is not a playable MP4 / WebM video.");
      }
      const stored = await app.blobs.put(bytes.toString("base64"), "training-media");
      await db
        .prepare(
          "INSERT INTO training_media_parts(media_id,seq,data) VALUES(?,?,?) ON CONFLICT (media_id,seq) DO UPDATE SET data=excluded.data",
        )
        .run(m.id, seq, stored);
      return send(200, { ok: true });
    },
  );

  router.post("/api/admin/learning/media/:id/finish", { perm: "performance.manage" }, async ({ user, req, companyId, params, send, audit }) => {
    const m = await mine(params.id, companyId);
    const have = Number((await db.prepare("SELECT COUNT(*) n FROM training_media_parts WHERE media_id=?").get(m.id)).n);
    if (have !== partCount(m)) throw new HttpError(409, `Only ${have} of ${partCount(m)} parts arrived. Try the upload again.`);
    await db.prepare("UPDATE training_media SET complete=1 WHERE id=?").run(m.id);
    await audit("training_video_uploaded", { id: m.id, size: Number(m.size) });
    return send(200, { id: m.id, body: `media:${m.id}`, name: m.name, url: playUrl(siteBase(req), m, user.id, clock()) });
  });

  // Playing a video. The signed link stands in for the sign-in (a <video> tag and the phone's
  // browser cannot send the app's session), and it names the one person it was made for.
  router.get("/api/learning/media/:id", { public: true }, async ({ params, query, req, res, headers }) => {
    const m = await db.prepare("SELECT * FROM training_media WHERE id=? AND complete=1").get(integer(Number(params.id)));
    const userId = Number(query.get("u"));
    const exp = Number(query.get("e"));
    const given = Buffer.from(String(query.get("t") || ""));
    const want = m && Number.isSafeInteger(userId) && Number.isSafeInteger(exp) ? Buffer.from(sign(m.play_key, userId, exp, m.id)) : null;
    if (!want || given.length !== want.length || !timingSafeEqual(given, want))
      throw new HttpError(404, "Video not found.");
    if (exp * 1000 < clock()) throw new HttpError(403, "This play link has expired. Open the course again.");
    const who = await db.prepare("SELECT id FROM users WHERE id=? AND company_id=? AND active=1").get(userId, m.company_id);
    if (!who) throw new HttpError(404, "Video not found.");

    const size = Number(m.size);
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || "").trim());
    let start = 0;
    let end = size - 1;
    if (range && (range[1] || range[2])) {
      if (range[1]) {
        start = Number(range[1]);
        end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      } else start = Math.max(size - Number(range[2]), 0); // the last N bytes
      if (start >= size || start > end) {
        res.writeHead(416, { ...headers, "Content-Range": `bytes */${size}` });
        return res.end();
      }
      // An open-ended request gets a couple of parts at a time; the player asks for more.
      end = Math.min(end, start + 2 * m.part_size - 1);
    }
    const first = Math.floor(start / m.part_size);
    const last = Math.floor(end / m.part_size);
    res.writeHead(range && (range[1] || range[2]) ? 206 : 200, {
      ...headers,
      "Content-Type": m.mime,
      "Content-Length": end - start + 1,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600",
      ...(range && (range[1] || range[2]) ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
    });
    for (let seq = first; seq <= last; seq++) {
      const row = await db.prepare("SELECT data FROM training_media_parts WHERE media_id=? AND seq=?").get(m.id, seq);
      const bytes = await app.blobs.bytes(row.data);
      const from = seq === first ? start - seq * m.part_size : 0;
      const to = seq === last ? end - seq * m.part_size + 1 : bytes.length;
      if (!res.write(bytes.subarray(from, to))) await new Promise((r) => res.once("drain", r));
    }
    res.end();
  });
}
