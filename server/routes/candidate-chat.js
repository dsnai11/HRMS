import { randomBytes } from "node:crypto";
import { HttpError, clientIp, integer, string } from "../http.js";
import { tokenHash } from "../db.js";
import { can } from "../rbac.js";
import { loadRole } from "../security-policy.js";
import { decryptJson, encryptJson, encryptionKey } from "../crypto-store.js";
import { candidateMail } from "./recruitment-plus.js";

// Chat with candidates: a recruiter opens a private chat for one candidate, the HRMS emails the
// candidate a link, and both sides write, send voice messages, documents, photos and videos
// until HR closes the chat. Only people with the "Chat with candidates" right use it; each sees
// the chats they own, and people with "See all candidate chats" see every chat.
//
// The link is the key to the chat, so it goes only to the candidate's own email. When the
// candidate record has a mobile number, the candidate also confirms its last 4 digits once on
// each phone or computer they use; five wrong tries lock the link until HR sends a new one.

const MB = 1024 * 1024;
const MAX_FILE = 10 * MB;
const MAX_VOICE_SECONDS = 300;
const MAX_TRIES = 5;
const STAFF_MAIL_GAP = 30 * 60000; // at most one "new message" email to the recruiter per chat per 30 min
const CANDIDATE_MAIL_GAP = 15 * 60000;

// What may be sent, and how the first bytes of each kind of file start (a renamed program is refused).
const at = (offset, text) => (b) => b.subarray(offset, offset + text.length).toString("latin1") === text;
const any = (...tests) => (b) => tests.some((t) => t(b));
const ZIP = at(0, "PK\x03\x04");
const OLE = at(0, "\xd0\xcf\x11\xe0");
const FTYP = at(4, "ftyp");
const EBML = at(0, "\x1a\x45\xdf\xa3");
export const MEDIA = {
  "application/pdf": { label: "PDF", ok: at(0, "%PDF") },
  "image/jpeg": { label: "photo", ok: at(0, "\xff\xd8\xff") },
  "image/png": { label: "photo", ok: at(0, "\x89PNG") },
  "image/webp": { label: "photo", ok: (b) => at(0, "RIFF")(b) && at(8, "WEBP")(b) },
  "image/gif": { label: "picture", ok: at(0, "GIF8") },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { label: "Word file", ok: ZIP },
  "application/msword": { label: "Word file", ok: OLE },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { label: "Excel file", ok: ZIP },
  "application/vnd.ms-excel": { label: "Excel file", ok: OLE },
  "video/mp4": { label: "video", ok: FTYP },
  "video/quicktime": { label: "video", ok: FTYP },
  "video/webm": { label: "video", ok: EBML },
  "audio/webm": { label: "voice message", ok: EBML },
  "audio/ogg": { label: "voice message", ok: at(0, "OggS") },
  "audio/mp4": { label: "voice message", ok: FTYP },
  "audio/x-m4a": { label: "voice message", ok: FTYP },
  "audio/mpeg": { label: "voice message", ok: any(at(0, "ID3"), (b) => b[0] === 0xff && (b[1] & 0xe0) === 0xe0) },
  "audio/wav": { label: "voice message", ok: (b) => at(0, "RIFF")(b) && at(8, "WAVE")(b) },
};

/** A sent file checked: allowed type, real content of that type, at most 10 MB. */
export function checkMedia(f, { voice = false } = {}) {
  if (!f || typeof f !== "object") throw new HttpError(400, "The file is missing.");
  const mime = String(f.mime || "").split(";")[0].trim().toLowerCase();
  const kind = MEDIA[mime];
  if (!kind || (voice && !mime.startsWith("audio/")))
    throw new HttpError(400, voice ? "This voice recording type is not supported." : "This type of file cannot be sent. Send a PDF, photo, Word or Excel file, video or voice message.");
  const data = string(f.data, "File", MAX_FILE * 2);
  if (!/^[A-Za-z0-9+/=]+$/.test(data)) throw new HttpError(400, "The file is not valid.");
  const bytes = Buffer.from(data, "base64");
  if (!bytes.length) throw new HttpError(400, "The file is empty.");
  if (bytes.length > MAX_FILE) throw new HttpError(413, "Files can be up to 10 MB. Send a smaller or compressed file.");
  if (!kind.ok(bytes)) throw new HttpError(400, `The file does not look like a ${kind.label}.`);
  const name = voice
    ? `Voice message.${mime.split("/")[1].replace("x-", "").replace("mpeg", "mp3")}`
    : string(f.name || "file", "File name", 120).replace(/[\\/\r\n]/g, "_");
  return { mime, data, size: bytes.length, name };
}

export function registerCandidateChat(router, app) {
  const { db, transaction, clock, rateLimit } = app;
  const nowIso = () => new Date(clock()).toISOString();
  const base = () => (process.env.APP_URL || process.env.PUBLIC_URL || "").replace(/\/$/, "");
  const linkFor = (token) => `${base()}/candidate-chat.html#${token}`;
  const USE = "candidatechat.use";
  const ALL = "candidatechat.oversee";
  const mayUse = (user) => can(user, USE) || can(user, ALL);
  const digits = (phone) => String(phone || "").replace(/\D/g, "");
  const mustVerify = (chat) => digits(JSON.parse(chat.identity).phone).length >= 4;

  // ---- live updates: each open chat window keeps one connection; the server pushes a short
  // event (new message, seen, typing, deleted, closed) and the page fetches what changed.
  // Works on one server; if there are ever several, the pages' slow check still catches up.
  const live = new Map(); // chat id -> Set of { res, side }
  let liveCount = 0;
  const MAX_LIVE = 2000;
  const MAX_LIVE_PER_CHAT = 20;
  const LIVE_FOR = 30 * 60000; // then the page reconnects (and is checked again)
  function publish(chatId, event, only = null) {
    const set = live.get(chatId);
    if (!set) return;
    const line = `data: ${JSON.stringify(event)}\n\n`;
    for (const c of set) if (!only || c.side === only) c.res.write(line);
  }
  function dropLive(chatId, side) {
    for (const c of live.get(chatId) ?? []) if (c.side === side) c.res.end();
  }
  function openLive(req, res, headers, chatId, side) {
    const set = live.get(chatId) ?? new Set();
    if (liveCount >= MAX_LIVE || set.size >= MAX_LIVE_PER_CHAT) throw new HttpError(503, "Too many open chat windows. The page will check for new messages every so often.");
    req.setTimeout(0);
    res.writeHead(200, {
      ...headers,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    });
    res.write(": connected\n\n");
    const conn = { res, side };
    set.add(conn);
    live.set(chatId, set);
    liveCount += 1;
    const ping = setInterval(() => res.write(": ping\n\n"), 15000);
    const stop = setTimeout(() => res.end(), LIVE_FOR);
    let gone = false;
    const done = () => {
      if (gone) return;
      gone = true;
      clearInterval(ping);
      clearTimeout(stop);
      set.delete(conn);
      if (!set.size) live.delete(chatId);
      liveCount -= 1;
    };
    res.on("close", done);
    res.on("finish", done);
  }
  const typingSeen = new Map(); // `${chat}:${side}` -> last time it was sent on
  function typing(chatId, side) {
    const key = `${chatId}:${side}`;
    const now = Date.now();
    if (now - (typingSeen.get(key) ?? 0) < 2000) return;
    typingSeen.set(key, now);
    if (typingSeen.size > 5000) typingSeen.clear();
    publish(chatId, { type: "typing", side }, side === "staff" ? "candidate" : "staff");
  }

  // ---- identity: what HR and the candidate see to know they have the right person -----------------
  async function identityOf(c) {
    const o = c.opening_id ? await db.prepare("SELECT title,location FROM job_openings WHERE id=?").get(c.opening_id) : null;
    return {
      name: c.name,
      ref: `C-${String(c.id).padStart(5, "0")}`,
      email: c.email ?? null,
      phone: c.phone ?? null,
      position: o?.title ?? null,
      location: o?.location ?? null,
      applied_on: (c.created_at || "").slice(0, 10),
      source: c.source ?? null,
      stage: c.stage,
    };
  }

  // ---- staff side ----------------------------------------------------------------------------
  const staffGate = (user) => {
    if (!mayUse(user)) throw new HttpError(403, "You do not have the right to chat with candidates. An administrator can give it under Roles & rights.");
  };
  async function chatForStaff(user, companyId, id) {
    staffGate(user);
    const chat = await db.prepare("SELECT * FROM candidate_chats WHERE id=? AND company_id=?").get(integer(Number(id)), companyId);
    if (!chat || (chat.owner_id !== user.id && !can(user, ALL))) throw new HttpError(404, "Chat not found.");
    return chat;
  }
  const MESSAGE_COLS =
    "m.id,m.sender,m.user_id,u.name author,m.kind,m.body,m.items,m.for_item,m.file_name,m.file_mime,m.file_size,m.seconds,m.saved_file_id,m.created_at,m.deleted_at";
  const shape = (m, forCandidate) => ({
    id: m.id,
    sender: m.sender,
    ...(forCandidate ? {} : { user_id: m.user_id, saved_file_id: m.saved_file_id ?? null }),
    author: m.sender === "staff" ? m.author : null,
    kind: m.deleted_at ? "text" : m.kind,
    body: m.deleted_at ? "" : m.body,
    deleted: Boolean(m.deleted_at),
    items: m.items && !m.deleted_at ? JSON.parse(m.items) : null,
    for_item: m.for_item ?? null,
    file: m.file_mime && !m.deleted_at ? { name: m.file_name, mime: m.file_mime, size: m.file_size } : null,
    seconds: m.seconds ?? null,
    created_at: m.created_at,
  });
  const messagesOf = async (chatId, after = 0, forCandidate = false) =>
    (
      await db
        .prepare(`SELECT ${MESSAGE_COLS} FROM candidate_chat_messages m LEFT JOIN users u ON u.id=m.user_id WHERE m.chat_id=? AND m.id>? ORDER BY m.id LIMIT 500`)
        .all(chatId, after)
    ).map((m) => shape(m, forCandidate));

  // Which asked-for documents have come in.
  async function checklist(chatId) {
    const rows = await db.prepare("SELECT kind,items,for_item FROM candidate_chat_messages WHERE chat_id=? AND deleted_at IS NULL ORDER BY id").all(chatId);
    const asked = [];
    for (const r of rows) if (r.kind === "request") for (const it of JSON.parse(r.items || "[]")) if (!asked.includes(it)) asked.push(it);
    const got = new Set(rows.filter((r) => r.for_item).map((r) => r.for_item));
    return asked.map((name) => ({ name, received: got.has(name) }));
  }

  async function addMessage(chat, sender, userId, b) {
    if (chat.status !== "open") throw new HttpError(409, "This chat is closed.");
    let kind = "text",
      file = null,
      seconds = null,
      items = null,
      forItem = null;
    if (b.voice) {
      file = checkMedia(b.voice, { voice: true });
      kind = "voice";
      seconds = Math.max(1, Math.min(MAX_VOICE_SECONDS, Math.round(Number(b.voice.seconds) || 1)));
      if (Number(b.voice.seconds) > MAX_VOICE_SECONDS + 2) throw new HttpError(400, "Voice messages can be up to 5 minutes.");
    } else if (b.file) {
      file = checkMedia(b.file);
      kind = "file";
    }
    if (sender === "staff" && Array.isArray(b.request_items)) {
      items = [...new Set(b.request_items.map((x) => string(x, "Document", 80).trim()).filter(Boolean))];
      if (!items.length) throw new HttpError(400, "List the documents you need.");
      if (items.length > 20) throw new HttpError(400, "Ask for up to 20 documents at a time.");
      kind = "request";
    }
    if (sender === "candidate" && file && b.for_item) {
      forItem = string(b.for_item, "Document", 80);
      if (!(await checklist(chat.id)).some((x) => x.name === forItem)) throw new HttpError(400, "That document was not asked for.");
    }
    const text = typeof b.body === "string" ? b.body.trim() : "";
    if (text.length > 4000) throw new HttpError(400, "Messages can be up to 4,000 characters.");
    if (!text && !file && !items) throw new HttpError(400, "Write a message.");
    const stored = file ? await app.blobs.put(file.data, "candidate-chat") : null;
    const when = nowIso();
    const id = Number(
      (
        await db
          .prepare(
            `INSERT INTO candidate_chat_messages(chat_id,sender,user_id,kind,body,items,for_item,file_name,file_mime,file_size,file_data,seconds,created_at)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          )
          .run(chat.id, sender, userId, kind, text, items ? JSON.stringify(items) : null, forItem, file?.name ?? null, file?.mime ?? null, file?.size ?? null, stored, seconds, when)
      ).lastInsertRowid,
    );
    await db
      .prepare(`UPDATE candidate_chats SET last_message_at=?,${sender === "staff" ? "staff_read_id" : "candidate_read_id"}=? WHERE id=?`)
      .run(when, id, chat.id);
    publish(chat.id, { type: "message", side: sender === "staff" ? "staff" : "candidate", id });
    return { id, kind, created_at: when };
  }

  const tokenOf = (chat) => {
    const key = encryptionKey();
    if (!chat.token_enc || !key) return null;
    try {
      return decryptJson(chat.token_enc, key).token;
    } catch {
      return null;
    }
  };
  // A newly added candidate: a chat opened in the name of the HR person who added them, whose
  // link goes inside the "application received" email (no separate invite email).
  // Returns null when that person has no chat right or the candidate has no email.
  app.openChatForNewCandidate = async (candidateId, user) => {
    if (!can(user, USE)) return null;
    const c = await db.prepare("SELECT * FROM candidates WHERE id=? AND company_id=?").get(candidateId, user.company_id);
    if (!c?.email) return null;
    const topic = "Your application";
    const token = randomBytes(24).toString("base64url");
    const key = encryptionKey();
    const id = Number(
      (
        await db
          .prepare(
            "INSERT INTO candidate_chats(company_id,candidate_id,owner_id,topic,identity,token_hash,token_enc,created_by,created_at,last_message_at,invite_key,candidate_mailed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
          )
          .run(c.company_id, c.id, user.id, topic, JSON.stringify(await identityOf(c)), tokenHash(token), key ? encryptJson({ token }, key) : null, user.id, nowIso(), nowIso(), "chat_invite", nowIso())
      ).lastInsertRowid,
    );
    await db
      .prepare("INSERT INTO candidate_events(candidate_id,kind,detail,actor_id,created_at) VALUES(?,?,?,?,?)")
      .run(c.id, "chat_opened", `${topic} (link in the application email)`, user.id, nowIso());
    const chat = await db.prepare("SELECT * FROM candidate_chats WHERE id=?").get(id);
    const owner = await db.prepare("SELECT name FROM users WHERE id=?").get(user.id);
    const text = [
      `If you have a question, or we need a document from you, you can chat privately with ${owner.name} from our HR team here:`,
      linkFor(token),
      [
        "The link is private to you: please do not forward it.",
        ...(mustVerify(chat) ? ["The first time on each device you confirm the last 4 digits of your mobile number."] : []),
        "You can type, record voice messages and send documents or photos.",
      ].join(" "),
    ].join("\n\n");
    return { id, link: linkFor(token), text };
  };

  async function newToken(chatId) {
    const token = randomBytes(24).toString("base64url");
    const key = encryptionKey();
    await db
      .prepare("UPDATE candidate_chats SET token_hash=?,token_enc=?,verify_fails=0 WHERE id=?")
      .run(tokenHash(token), key ? encryptJson({ token }, key) : null, chatId);
    return token;
  }

  // The invitation email: who is writing, why, what to keep ready, how the chat works, the link.
  async function sendInvite(chat, token, firstNote) {
    const c = await db.prepare("SELECT * FROM candidates WHERE id=?").get(chat.candidate_id);
    const owner = await db.prepare("SELECT name,email,phone FROM users WHERE id=?").get(chat.owner_id);
    const list = await checklist(chat.id);
    const details = [
      `Recruiter: ${owner.name}${owner.email ? ` (${owner.email})` : ""}`,
      `About: ${chat.topic}`,
      `Your reference: ${JSON.parse(chat.identity).ref}`,
      ...(firstNote ? [`Message: ${firstNote}`] : []),
      ...(list.length ? [`Please keep these ready to send:\n${list.map((x) => `• ${x.name}`).join("\n")}`] : []),
      [
        "How it works:",
        "• Open the link on your phone or computer. It is private to you: do not forward it.",
        ...(mustVerify(chat) ? ["• The first time on each device you confirm the last 4 digits of your mobile number."] : []),
        "• You can type, use voice typing, record voice messages, and send documents, photos and videos (up to 10 MB each).",
        "• The chat stays open until our HR team closes it. Use the same link each time.",
      ].join("\n"),
    ].join("\n\n");
    const key = chat.invite_key === "chat_approach" ? "chat_approach" : "chat_invite";
    return candidateMail(app, c, key, { details, link: linkFor(token), topic: chat.topic, recruiter: owner.name }, undefined);
  }

  // A new message from the recruiter: the candidate gets an email with the link, not for every
  // message (first unread one, then at most every 15 minutes).
  async function tellCandidate(chat, messageId) {
    const token = tokenOf(chat);
    if (!token) return;
    void messageId;
    if (chat.candidate_mailed_at && clock() - Date.parse(chat.candidate_mailed_at) < CANDIDATE_MAIL_GAP) return;
    const c = await db.prepare("SELECT * FROM candidates WHERE id=?").get(chat.candidate_id);
    const owner = await db.prepare("SELECT name FROM users WHERE id=?").get(chat.owner_id);
    await db.prepare("UPDATE candidate_chats SET candidate_mailed_at=? WHERE id=?").run(nowIso(), chat.id);
    await candidateMail(app, c, "chat_message", { link: linkFor(token), topic: chat.topic, recruiter: owner.name, details: `About: ${chat.topic}` });
  }

  // A new message from the candidate: the owner gets a portal alert, and an email at most every 30 minutes.
  async function tellOwner(chat, messageId) {
    const earlierUnread = await db
      .prepare("SELECT 1 FROM candidate_chat_messages WHERE chat_id=? AND sender='candidate' AND id<? AND id>? AND deleted_at IS NULL LIMIT 1")
      .get(chat.id, messageId, chat.staff_read_id);
    if (earlierUnread) return;
    const who = JSON.parse(chat.identity).name;
    await app.notify([chat.owner_id], { companyId: chat.company_id, kind: "candidate_chat", title: `New message from ${who}`, body: chat.topic, link: "hiring" });
    if (chat.staff_mailed_at && clock() - Date.parse(chat.staff_mailed_at) < STAFF_MAIL_GAP) return;
    const owner = await db.prepare("SELECT email,active FROM users WHERE id=?").get(chat.owner_id);
    if (!owner?.email || !owner.active) return;
    await db.prepare("UPDATE candidate_chats SET staff_mailed_at=? WHERE id=?").run(nowIso(), chat.id);
    await app.notify.mail(
      chat.company_id,
      owner.email,
      `New message from candidate ${who}`,
      `${who} (${JSON.parse(chat.identity).ref}) wrote in the chat "${chat.topic}".\n\n${base() || ""}\n\nOpen Hiring → Candidate chats in the HR portal to read and reply.`,
    );
  }

  router.get("/api/admin/candidate-chats", {}, async ({ user, companyId, query, send }) => {
    staffGate(user);
    const status = ["open", "closed"].includes(query.get("status")) ? query.get("status") : null;
    const cand = query.get("candidate_id") ? integer(Number(query.get("candidate_id"))) : null;
    const mine = !can(user, ALL) || query.get("mine") === "1";
    const rows = await db
      .prepare(
        `SELECT h.id,h.candidate_id,h.topic,h.identity,h.status,h.owner_id,o.name owner_name,h.created_at,h.last_message_at,h.closed_at,h.verified_at,h.candidate_seen_at,
           (SELECT COUNT(*) FROM candidate_chat_messages m WHERE m.chat_id=h.id AND m.sender='candidate' AND m.id>h.staff_read_id AND m.deleted_at IS NULL) unread,
           (SELECT CASE WHEN m.deleted_at IS NOT NULL THEN 'Message deleted' WHEN m.kind='voice' THEN '🎤 Voice message' WHEN m.kind='request' THEN '📋 Documents asked for' WHEN m.kind='file' AND m.body='' THEN '📎 ' || m.file_name ELSE m.body END
              FROM candidate_chat_messages m WHERE m.chat_id=h.id ORDER BY m.id DESC LIMIT 1) last_body,
           (SELECT m.sender FROM candidate_chat_messages m WHERE m.chat_id=h.id ORDER BY m.id DESC LIMIT 1) last_sender
         FROM candidate_chats h JOIN users o ON o.id=h.owner_id
         WHERE h.company_id=? ${status ? "AND h.status=?" : ""} ${cand ? "AND h.candidate_id=?" : ""} ${mine ? "AND h.owner_id=?" : ""}
         ORDER BY COALESCE(h.last_message_at,h.created_at) DESC LIMIT 300`,
      )
      .all(companyId, ...(status ? [status] : []), ...(cand ? [cand] : []), ...(mine ? [user.id] : []));
    return send(
      200,
      rows.map(({ identity, ...r }) => ({ ...r, candidate: JSON.parse(identity), last_body: r.last_body ? String(r.last_body).slice(0, 120) : null })),
    );
  });
  router.get("/api/admin/candidate-chats/unread", {}, async ({ user, companyId, send }) => {
    if (!mayUse(user)) return send(200, { unread: 0 });
    const r = await db
      .prepare(
        `SELECT COUNT(*) n FROM candidate_chat_messages m JOIN candidate_chats h ON h.id=m.chat_id
         WHERE h.company_id=? AND h.owner_id=? AND m.sender='candidate' AND m.id>h.staff_read_id AND m.deleted_at IS NULL`,
      )
      .get(companyId, user.id);
    return send(200, { unread: Number(r.n) });
  });

  router.post("/api/admin/candidates/:id/chats", {}, async ({ user, companyId, params, body, send, audit }) => {
    staffGate(user);
    if (!can(user, USE)) throw new HttpError(403, "You do not have the right to start candidate chats.");
    const c = await db.prepare("SELECT * FROM candidates WHERE id=? AND company_id=?").get(integer(Number(params.id)), companyId);
    if (!c) throw new HttpError(404, "Candidate not found.");
    if (!c.email) throw new HttpError(409, "This candidate has no email address. Add one first: the chat link is sent by email.");
    const b = await body(16384);
    const topic = string(b.topic, "Topic", 120).trim();
    const note = typeof b.message === "string" && b.message.trim() ? string(b.message, "Message", 2000).trim() : null;
    const docs = Array.isArray(b.documents) ? b.documents.map((d) => String(d).trim()).filter(Boolean) : [];
    // "approach": HR is reaching out first, so the email introduces the role instead of
    // talking about an application.
    const inviteKey = b.approach === true ? "chat_approach" : "chat_invite";
    const token = randomBytes(24).toString("base64url");
    const key = encryptionKey();
    const id = await transaction(async () => {
      const chatId = Number(
        (
          await db
            .prepare(
              "INSERT INTO candidate_chats(company_id,candidate_id,owner_id,topic,identity,token_hash,token_enc,created_by,created_at,last_message_at,invite_key) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            )
            .run(companyId, c.id, user.id, topic, JSON.stringify(await identityOf(c)), tokenHash(token), key ? encryptJson({ token }, key) : null, user.id, nowIso(), nowIso(), inviteKey)
        ).lastInsertRowid,
      );
      return chatId;
    });
    let chat = await db.prepare("SELECT * FROM candidate_chats WHERE id=?").get(id);
    if (note) await addMessage(chat, "staff", user.id, { body: note });
    if (docs.length) await addMessage(chat, "staff", user.id, { request_items: docs, body: "" });
    chat = await db.prepare("SELECT * FROM candidate_chats WHERE id=?").get(id);
    const emailed = await sendInvite(chat, token, note);
    await db.prepare("UPDATE candidate_chats SET candidate_mailed_at=? WHERE id=?").run(nowIso(), id);
    await db
      .prepare("INSERT INTO candidate_events(candidate_id,kind,detail,actor_id,created_at) VALUES(?,?,?,?,?)")
      .run(c.id, "chat_opened", inviteKey === "chat_approach" ? `Approached: ${topic}` : topic, user.id, nowIso());
    await audit("candidate_chat_opened", { id, candidateId: c.id, topic, ...(inviteKey === "chat_approach" ? { approach: true } : {}) });
    return send(201, { id, link: linkFor(token), emailed });
  });

  router.get("/api/admin/candidate-chats/:id", {}, async ({ user, companyId, params, query, send }) => {
    const chat = await chatForStaff(user, companyId, params.id);
    const after = query.get("after") ? integer(Number(query.get("after"))) : 0;
    const messages = await messagesOf(chat.id, after);
    const last = messages.at(-1)?.id ?? 0;
    // Only the owner reading marks the candidate's messages as read.
    if (chat.owner_id === user.id && last > chat.staff_read_id) {
      await db.prepare("UPDATE candidate_chats SET staff_read_id=? WHERE id=? AND staff_read_id<?").run(last, chat.id, last);
      publish(chat.id, { type: "read", side: "staff", id: last }, "candidate");
    }
    const owner = await db.prepare("SELECT name FROM users WHERE id=?").get(chat.owner_id);
    const cand = await db.prepare("SELECT stage,email,phone FROM candidates WHERE id=?").get(chat.candidate_id);
    return send(200, {
      id: chat.id,
      candidate_id: chat.candidate_id,
      topic: chat.topic,
      status: chat.status,
      owner_id: chat.owner_id,
      owner_name: owner?.name ?? null,
      mine: chat.owner_id === user.id,
      identity: JSON.parse(chat.identity),
      now: cand ?? null,
      created_at: chat.created_at,
      closed_at: chat.closed_at,
      verified_at: chat.verified_at,
      candidate_seen_at: chat.candidate_seen_at,
      candidate_read_id: chat.candidate_read_id,
      link_known: Boolean(tokenOf(chat)),
      checklist: await checklist(chat.id),
      messages,
    });
  });

  router.post("/api/admin/candidate-chats/:id/messages", {}, async ({ user, companyId, params, body, send }) => {
    const chat = await chatForStaff(user, companyId, params.id);
    if (chat.owner_id !== user.id && !can(user, USE)) throw new HttpError(403, "You can read this chat but not write in it.");
    rateLimit(`cchat:${user.id}`, 300);
    const r = await addMessage(chat, "staff", user.id, await body(15 * MB));
    await tellCandidate(await db.prepare("SELECT * FROM candidate_chats WHERE id=?").get(chat.id), r.id);
    return send(201, r);
  });

  router.post("/api/admin/candidate-chats/:id/close", {}, async ({ user, companyId, params, send, audit }) => {
    const chat = await chatForStaff(user, companyId, params.id);
    if (chat.status === "closed") return send(200, { ok: true });
    await db.prepare("UPDATE candidate_chats SET status='closed',closed_at=?,closed_by=? WHERE id=?").run(nowIso(), user.id, chat.id);
    await db
      .prepare("INSERT INTO candidate_chat_messages(chat_id,sender,user_id,kind,body,created_at) VALUES(?,?,?,?,?,?)")
      .run(chat.id, "system", user.id, "text", "HR closed this chat. You can no longer send messages here.", nowIso());
    publish(chat.id, { type: "status", status: "closed" });
    await audit("candidate_chat_closed", { id: chat.id });
    return send(200, { ok: true });
  });
  router.post("/api/admin/candidate-chats/:id/reopen", {}, async ({ user, companyId, params, send, audit }) => {
    const chat = await chatForStaff(user, companyId, params.id);
    if (chat.status === "open") return send(200, { ok: true });
    await db.prepare("UPDATE candidate_chats SET status='open',closed_at=NULL,closed_by=NULL WHERE id=?").run(chat.id);
    await db
      .prepare("INSERT INTO candidate_chat_messages(chat_id,sender,user_id,kind,body,created_at) VALUES(?,?,?,?,?,?)")
      .run(chat.id, "system", user.id, "text", "HR opened this chat again.", nowIso());
    publish(chat.id, { type: "status", status: "open" });
    await audit("candidate_chat_reopened", { id: chat.id });
    return send(200, { ok: true });
  });
  // Sends the link again; "new_link" makes a new one and the old link stops working.
  router.post("/api/admin/candidate-chats/:id/resend", {}, async ({ user, companyId, params, body, send, audit }) => {
    const chat = await chatForStaff(user, companyId, params.id);
    if (chat.status !== "open") throw new HttpError(409, "Open the chat again first.");
    const b = await body();
    let token = b.new_link ? null : tokenOf(chat);
    if (!token) {
      token = await newToken(chat.id);
      await db.prepare("DELETE FROM candidate_chat_devices WHERE chat_id=?").run(chat.id);
      dropLive(chat.id, "candidate");
    }
    const emailed = await sendInvite(await db.prepare("SELECT * FROM candidate_chats WHERE id=?").get(chat.id), token, null);
    await audit("candidate_chat_link_sent", { id: chat.id, new_link: Boolean(b.new_link) });
    return send(200, { emailed, link: linkFor(token) });
  });
  // The link, to copy and send another way. Made again when it cannot be read back.
  router.get("/api/admin/candidate-chats/:id/link", {}, async ({ user, companyId, params, send, audit }) => {
    const chat = await chatForStaff(user, companyId, params.id);
    if (chat.status !== "open") throw new HttpError(409, "Open the chat again first.");
    let token = tokenOf(chat);
    if (!token) {
      token = await newToken(chat.id);
      await db.prepare("DELETE FROM candidate_chat_devices WHERE chat_id=?").run(chat.id);
      dropLive(chat.id, "candidate");
    }
    await audit("candidate_chat_link_copied", { id: chat.id });
    return send(200, { link: linkFor(token) });
  });
  // Someone else takes over the chat (for example when a recruiter leaves).
  router.patch("/api/admin/candidate-chats/:id", {}, async ({ user, companyId, params, body, send, audit }) => {
    const chat = await chatForStaff(user, companyId, params.id);
    if (!can(user, ALL)) throw new HttpError(403, "Only people who see all candidate chats can hand one over.");
    const to = integer(Number((await body()).owner_id));
    const u = await db.prepare("SELECT * FROM users WHERE id=? AND company_id=? AND active=1").get(to, companyId);
    if (!u) throw new HttpError(404, "That person was not found.");
    if (!can(await loadRole(db, { ...u }), USE))
      throw new HttpError(400, `${u.name} does not have the right to chat with candidates.`);
    await db.prepare("UPDATE candidate_chats SET owner_id=?,staff_read_id=0 WHERE id=?").run(u.id, chat.id);
    await db
      .prepare("INSERT INTO candidate_chat_messages(chat_id,sender,user_id,kind,body,created_at) VALUES(?,?,?,?,?,?)")
      .run(chat.id, "system", user.id, "text", `${u.name} is now looking after this chat.`, nowIso());
    publish(chat.id, { type: "status", status: chat.status });
    await audit("candidate_chat_handed_over", { id: chat.id, to: u.id });
    return send(200, { ok: true });
  });

  async function messageForStaff(user, companyId, id) {
    const m = await db.prepare("SELECT * FROM candidate_chat_messages WHERE id=?").get(integer(Number(id)));
    if (!m) throw new HttpError(404, "Message not found.");
    const chat = await chatForStaff(user, companyId, m.chat_id);
    return { m, chat };
  }
  const sendFile = async (res, headers, m) => {
    res.writeHead(200, {
      ...headers,
      "Content-Type": m.file_mime,
      "Content-Disposition": `${/^(image|audio|video)\/|pdf$/.test(m.file_mime) ? "inline" : "attachment"}; filename="${m.file_name.replace(/[^A-Za-z0-9._ -]/g, "_")}"`,
      "Cache-Control": "private, no-store",
    });
    res.end(await app.blobs.bytes(m.file_data));
  };
  // The open chat window listens here for changes as they happen.
  router.get("/api/admin/candidate-chats/:id/live", {}, async ({ user, companyId, params, req, res, headers }) => {
    const chat = await chatForStaff(user, companyId, params.id);
    openLive(req, res, headers, chat.id, "staff");
  });
  router.post("/api/admin/candidate-chats/:id/typing", { concurrent: true }, async ({ user, companyId, params, send }) => {
    const chat = await chatForStaff(user, companyId, params.id);
    if (chat.status === "open" && (chat.owner_id === user.id || can(user, USE))) typing(chat.id, "staff");
    return send(200, { ok: true });
  });
  router.get("/api/admin/candidate-chats/files/:id", {}, async ({ user, companyId, params, res, headers }) => {
    const { m } = await messageForStaff(user, companyId, params.id);
    if (!m.file_data || m.deleted_at) throw new HttpError(404, "File not found.");
    return sendFile(res, headers, m);
  });
  // Keeps a document the candidate sent with the candidate's other files (next to the resume).
  router.post("/api/admin/candidate-chats/messages/:id/save", {}, async ({ user, companyId, params, send, audit }) => {
    const { m, chat } = await messageForStaff(user, companyId, params.id);
    if (!m.file_data || m.deleted_at || m.sender !== "candidate") throw new HttpError(400, "Only files the candidate sent can be kept.");
    if (m.saved_file_id) return send(200, { file_id: m.saved_file_id });
    const name = m.for_item ? `${m.for_item} - ${m.file_name}`.slice(0, 160) : m.file_name;
    const fileId = Number(
      (
        await db
          .prepare("INSERT INTO candidate_files(candidate_id,kind,name,mime,size,data,created_at) VALUES(?,?,?,?,?,?,?)")
          .run(chat.candidate_id, "chat", name, m.file_mime, m.file_size, m.file_data, nowIso())
      ).lastInsertRowid,
    );
    await db.prepare("UPDATE candidate_chat_messages SET saved_file_id=? WHERE id=?").run(fileId, m.id);
    await audit("candidate_chat_file_kept", { id: chat.id, file: fileId });
    return send(201, { file_id: fileId });
  });
  router.delete("/api/admin/candidate-chats/messages/:id", {}, async ({ user, companyId, params, send }) => {
    const { m } = await messageForStaff(user, companyId, params.id);
    if (m.sender !== "staff" || m.user_id !== user.id) throw new HttpError(403, "You can delete only your own messages.");
    await db.prepare("UPDATE candidate_chat_messages SET deleted_at=? WHERE id=?").run(nowIso(), m.id);
    publish(m.chat_id, { type: "deleted", id: m.id });
    return send(200, { ok: true });
  });

  // ---- candidate side (public, by link) ------------------------------------------------------
  async function chatByToken(req, token, limit = ["cchat-public", 240]) {
    rateLimit(`${limit[0]}:${clientIp(req)}`, limit[1]);
    const chat = await db.prepare("SELECT * FROM candidate_chats WHERE token_hash=?").get(tokenHash(String(token)));
    if (!chat) throw new HttpError(404, "This chat link is not valid. Ask HR to send it again.");
    return chat;
  }
  // The device key the page keeps after the candidate confirms who they are.
  async function verified(req, chat) {
    if (!mustVerify(chat)) return true;
    const key = String(req.headers["x-chat-device"] || "");
    if (key.length < 20) return false;
    const d = await db.prepare("SELECT id FROM candidate_chat_devices WHERE chat_id=? AND key_hash=?").get(chat.id, tokenHash(key));
    if (d) await db.prepare("UPDATE candidate_chat_devices SET last_seen_at=? WHERE id=?").run(nowIso(), d.id);
    return Boolean(d);
  }
  async function verifiedChat(req, token, limit) {
    const chat = await chatByToken(req, token, limit);
    if (!(await verified(req, chat))) throw new HttpError(401, "Confirm the last 4 digits of your mobile number first.");
    return chat;
  }
  async function publicView(chat, ok, after = 0) {
    const company = await db.prepare("SELECT name FROM companies WHERE id=?").get(chat.company_id);
    const owner = await db.prepare("SELECT name FROM users WHERE id=?").get(chat.owner_id);
    const who = JSON.parse(chat.identity);
    const view = {
      company: company.name,
      recruiter: owner?.name ?? "HR team",
      topic: chat.topic,
      position: who.position,
      name: ok ? who.name : who.name.split(/\s+/)[0],
      ref: ok ? who.ref : null,
      status: chat.status,
      verified: ok,
      locked: chat.verify_fails >= MAX_TRIES,
      max_file_mb: MAX_FILE / MB,
    };
    if (!ok) return view;
    const messages = await messagesOf(chat.id, after, true);
    return { ...view, checklist: await checklist(chat.id), staff_read_id: chat.staff_read_id, messages };
  }
  router.get("/api/candidate-chat/:token", { public: true }, async ({ req, params, query, send }) => {
    const chat = await chatByToken(req, params.token);
    const ok = await verified(req, chat);
    const view = await publicView(chat, ok, query.get("after") ? integer(Number(query.get("after"))) : 0);
    if (ok) {
      const last = view.messages.at(-1)?.id ?? 0;
      await db
        .prepare("UPDATE candidate_chats SET candidate_seen_at=?,candidate_read_id=GREATEST(candidate_read_id,?) WHERE id=?")
        .run(nowIso(), last, chat.id);
      if (last > chat.candidate_read_id) publish(chat.id, { type: "read", side: "candidate", id: last }, "staff");
    }
    return send(200, view);
  });
  router.post("/api/candidate-chat/:token/verify", { public: true }, async ({ req, params, body, send }) => {
    const chat = await chatByToken(req, params.token);
    rateLimit(`cchat-verify:${clientIp(req)}`, 20);
    if (!mustVerify(chat)) return send(200, { ok: true });
    if (chat.verify_fails >= MAX_TRIES) throw new HttpError(423, "Too many wrong tries. Ask HR to send you a new link.");
    const b = await body();
    const want = digits(JSON.parse(chat.identity).phone).slice(-4);
    if (String(b.last4 || "").replace(/\D/g, "") !== want) {
      await db.prepare("UPDATE candidate_chats SET verify_fails=verify_fails+1 WHERE id=?").run(chat.id);
      const left = MAX_TRIES - chat.verify_fails - 1;
      throw new HttpError(400, left > 0 ? `That does not match the mobile number we have. ${left} ${left === 1 ? "try" : "tries"} left.` : "Too many wrong tries. Ask HR to send you a new link.");
    }
    const key = randomBytes(24).toString("base64url");
    await db.prepare("INSERT INTO candidate_chat_devices(chat_id,key_hash,created_at,last_seen_at) VALUES(?,?,?,?)").run(chat.id, tokenHash(key), nowIso(), nowIso());
    await db.prepare("UPDATE candidate_chats SET verify_fails=0,verified_at=COALESCE(verified_at,?) WHERE id=?").run(nowIso(), chat.id);
    return send(200, { ok: true, device: key });
  });
  router.post("/api/candidate-chat/:token/messages", { public: true }, async ({ req, params, body, send }) => {
    const chat = await verifiedChat(req, params.token);
    rateLimit(`cchat-send:${chat.id}`, 120);
    const b = await body(15 * MB);
    const r = await addMessage(chat, "candidate", null, { body: b.body, file: b.file, voice: b.voice, for_item: b.for_item });
    await db.prepare("UPDATE candidate_chats SET candidate_seen_at=? WHERE id=?").run(nowIso(), chat.id);
    await tellOwner(await db.prepare("SELECT * FROM candidate_chats WHERE id=?").get(chat.id), r.id);
    return send(201, r);
  });
  router.get("/api/candidate-chat/:token/live", { public: true }, async ({ req, res, params, headers }) => {
    const chat = await verifiedChat(req, params.token, ["cchat-live", 120]);
    openLive(req, res, headers, chat.id, "candidate");
  });
  router.post("/api/candidate-chat/:token/typing", { public: true, concurrent: true }, async ({ req, params, send }) => {
    const chat = await verifiedChat(req, params.token, ["cchat-typing", 600]);
    if (chat.status === "open") typing(chat.id, "candidate");
    return send(200, { ok: true });
  });
  router.get("/api/candidate-chat/:token/files/:id", { public: true }, async ({ req, params, res, headers }) => {
    const chat = await verifiedChat(req, params.token);
    const m = await db.prepare("SELECT * FROM candidate_chat_messages WHERE id=? AND chat_id=?").get(integer(Number(params.id)), chat.id);
    if (!m?.file_data || m.deleted_at) throw new HttpError(404, "File not found.");
    return sendFile(res, headers, m);
  });
}
