// Shared by the candidate's chat page and the HR portal: voice messages, voice typing,
// files, and how a chat message looks.
(function () {
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const MAX_MB = 10;
  const ACCEPT =
    "application/pdf,image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm,audio/*,.doc,.docx,.xls,.xlsx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  const EXT_MIME = {
    pdf: "application/pdf",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    gif: "image/gif",
    mp4: "video/mp4",
    mov: "video/quicktime",
    webm: "video/webm",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xls: "application/vnd.ms-excel",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    mp3: "audio/mpeg",
    m4a: "audio/mp4",
    ogg: "audio/ogg",
    wav: "audio/wav",
  };

  const base64 = (blob) =>
    new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(",")[1] || "");
      r.onerror = () => reject(new Error("The file could not be read."));
      r.readAsDataURL(blob);
    });

  /** A picked file ready to send: { name, mime, data }. */
  async function fileForSend(file) {
    if (file.size > MAX_MB * 1024 * 1024) throw new Error(`"${file.name}" is larger than ${MAX_MB} MB. Send a smaller or compressed file.`);
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    const mime = (file.type || EXT_MIME[ext] || "").split(";")[0];
    if (!mime) throw new Error("This type of file cannot be sent.");
    return { name: file.name, mime, data: await base64(file) };
  }

  /** Voice message recorder. start() asks for the microphone; stop() gives { mime, data, seconds, url }. */
  function recorder() {
    let rec = null,
      chunks = [],
      started = 0,
      stream = null;
    const supported = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
    return {
      supported,
      get recording() {
        return Boolean(rec && rec.state === "recording");
      },
      seconds: () => (started ? Math.round((Date.now() - started) / 1000) : 0),
      async start() {
        if (!supported) throw new Error("This browser cannot record voice messages. Try Chrome, Edge or Safari.");
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch {
          throw new Error("The microphone is blocked. Allow it for this site in the browser's settings and try again.");
        }
        const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported?.(t));
        rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
        chunks = [];
        rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        rec.start();
        started = Date.now();
      },
      stop() {
        return new Promise((resolve) => {
          if (!rec) return resolve(null);
          const seconds = Math.max(1, Math.round((Date.now() - started) / 1000));
          rec.onstop = async () => {
            stream?.getTracks().forEach((t) => t.stop());
            const mime = (rec.mimeType || "audio/webm").split(";")[0];
            const blob = new Blob(chunks, { type: mime });
            rec = null;
            started = 0;
            resolve({ mime, seconds, data: await base64(blob), url: URL.createObjectURL(blob) });
          };
          rec.stop();
        });
      },
      cancel() {
        try {
          rec?.stop();
        } catch {
          /* already stopped */
        }
        stream?.getTracks().forEach((t) => t.stop());
        rec = null;
        started = 0;
      },
    };
  }

  /** Voice typing into a text box (speech to text by the browser). */
  function dictation(box, onState) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    let rec = null,
      on = false,
      before = "";
    return {
      supported: Boolean(SR),
      get on() {
        return on;
      },
      toggle(lang = "en-IN") {
        if (!SR) throw new Error("Voice typing works in Chrome, Edge and Safari. In this browser, use the microphone key on your phone's keyboard.");
        if (on) return rec.stop();
        rec = new SR();
        rec.lang = lang;
        rec.continuous = true;
        rec.interimResults = true;
        before = box.value ? `${box.value.replace(/\s+$/, "")} ` : "";
        rec.onresult = (e) => {
          let text = "";
          for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
          box.value = before + text;
          box.dispatchEvent(new Event("input"));
        };
        rec.onerror = (e) => {
          if (e.error === "not-allowed") alert("The microphone is blocked. Allow it for this site in the browser's settings.");
        };
        rec.onend = () => {
          on = false;
          onState?.(false);
        };
        rec.start();
        on = true;
        onState?.(true);
      },
      stop() {
        if (on) rec?.stop();
      },
    };
  }

  const size = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  const time = (iso) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  const linkify = (text) =>
    esc(text)
      .replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`)
      .replace(/\n/g, "<br>");

  /**
   * One message as HTML. side: "me" or "them" (or "system"). Media is filled in later by
   * fillMedia(), which fetches each file (the candidate's page must send its device key).
   */
  function messageHtml(m, { side, who, extra = "" }) {
    if (m.sender === "system") return `<div class="cc-system">${esc(m.body)} · ${time(m.created_at)}</div>`;
    let inner = "";
    if (m.deleted) inner = `<em class="muted">Message deleted</em>`;
    else {
      if (m.kind === "request")
        inner += `<div class="cc-request"><strong>📋 Documents needed</strong><ul>${(m.items || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`;
      if (m.kind === "voice") inner += `<div class="cc-media" data-media="${m.id}" data-mime="${esc(m.file?.mime)}" data-kind="voice"><span class="muted">🎤 Voice message · ${clock(m.seconds || 0)}</span></div>`;
      else if (m.file) {
        const media = /^(image|video|audio)\//.test(m.file.mime);
        inner += `${m.for_item ? `<div class="cc-for">For: <strong>${esc(m.for_item)}</strong></div>` : ""}<div class="cc-media" data-media="${m.id}" data-mime="${esc(m.file.mime)}" data-name="${esc(m.file.name)}" data-kind="${media ? "media" : "file"}"><button type="button" class="ghost cc-open" data-open="${m.id}">📎 ${esc(m.file.name)} <small>${size(m.file.size)}</small></button></div>`;
      }
      if (m.body) inner += `<div class="cc-text">${linkify(m.body)}</div>`;
    }
    return `<div class="cc-msg ${side}" data-id="${m.id}"><div class="cc-bubble">${who ? `<div class="cc-who">${esc(who)}</div>` : ""}${inner}<div class="cc-meta">${time(m.created_at)}${extra}</div></div></div>`;
  }

  // Files are fetched once and kept for the page's life.
  const cache = new Map();
  async function objectUrl(url, headers) {
    if (cache.has(url)) return cache.get(url);
    const p = fetch(url, { headers, credentials: "same-origin" }).then(async (r) => {
      if (!r.ok) throw new Error("The file could not be opened.");
      return URL.createObjectURL(await r.blob());
    });
    cache.set(url, p);
    p.catch(() => cache.delete(url));
    return p;
  }
  /** Shows pictures, videos and voice messages inside the chat, and opens documents on click. */
  function fillMedia(root, urlFor, headers = {}) {
    root.querySelectorAll(".cc-media:not([data-filled])").forEach(async (el) => {
      el.dataset.filled = "1";
      const id = el.dataset.media;
      const mime = el.dataset.mime || "";
      const open = async () => {
        try {
          const u = await objectUrl(urlFor(id), headers);
          const a = document.createElement("a");
          a.href = u;
          a.target = "_blank";
          a.rel = "noopener";
          if (!/pdf$|^image\/|^video\/|^audio\//.test(mime)) a.download = el.dataset.name || "file";
          a.click();
        } catch (e) {
          alert(e.message);
        }
      };
      el.querySelector(".cc-open")?.addEventListener("click", open);
      if (el.dataset.kind === "file") return;
      try {
        const u = await objectUrl(urlFor(id), headers);
        if (mime.startsWith("image/")) el.insertAdjacentHTML("afterbegin", `<img class="cc-img" alt="" src="${u}">`);
        else if (mime.startsWith("video/")) el.insertAdjacentHTML("afterbegin", `<video class="cc-video" controls preload="metadata" src="${u}"></video>`);
        else if (mime.startsWith("audio/")) {
          if (el.dataset.kind === "voice") el.innerHTML = "";
          el.insertAdjacentHTML("afterbegin", `<audio class="cc-audio" controls preload="metadata" src="${u}"></audio>`);
        }
        el.querySelector(".cc-img")?.addEventListener("click", open);
      } catch {
        /* the name stays as a button */
      }
    });
  }

  /** The writing area: text box, voice typing, voice message, attach. Calls send(payload). */
  function composer(root, { send, onError, requestItems, onTyping }) {
    root.innerHTML = `<div class="cc-compose">
      <div class="cc-rec" hidden><span class="cc-dot"></span> Recording <strong class="cc-secs">0:00</strong> <button type="button" class="ghost cc-rec-cancel">Cancel</button> <button type="button" class="cc-rec-send">Send voice</button></div>
      <div class="cc-attach-for" hidden><label>Which document are you sending? <select class="cc-for-sel"></select></label> <button type="button" class="cc-pick">Choose file</button> <button type="button" class="ghost cc-pick-cancel">Cancel</button></div>
      <div class="cc-row">
        <button type="button" class="ghost cc-icon cc-attach" title="Send a document, photo or video" aria-label="Attach a file">📎</button>
        <input type="file" class="cc-file" hidden multiple accept="${ACCEPT}">
        <textarea class="cc-box" rows="1" maxlength="4000" placeholder="Write a message…" aria-label="Message"></textarea>
        <button type="button" class="ghost cc-icon cc-dictate" title="Voice typing: speak and it is typed" aria-label="Voice typing">🗣️</button>
        <select class="cc-lang" title="Voice typing language" aria-label="Voice typing language"><option value="en-IN">English</option><option value="hi-IN">हिन्दी</option></select>
        <button type="button" class="ghost cc-icon cc-mic" title="Record a voice message" aria-label="Record a voice message">🎤</button>
        <button type="button" class="cc-send">Send</button>
      </div></div>`;
    const $ = (s) => root.querySelector(s);
    const box = $(".cc-box");
    const fail = (e) => onError?.(e.message || String(e));
    const grow = () => {
      box.style.height = "auto";
      box.style.height = `${Math.min(box.scrollHeight, 160)}px`;
    };
    box.addEventListener("input", grow);
    // Tells the other side "typing…" (at most every 3 seconds).
    let typedAt = 0;
    box.addEventListener("input", () => {
      if (!onTyping || !box.value.trim() || Date.now() - typedAt < 3000) return;
      typedAt = Date.now();
      Promise.resolve(onTyping()).catch(() => {});
    });
    const busy = async (fn) => {
      root.classList.add("busy");
      try {
        await fn();
      } catch (e) {
        fail(e);
      } finally {
        root.classList.remove("busy");
      }
    };
    const sendText = () =>
      busy(async () => {
        const text = box.value.trim();
        if (!text) return;
        dict.stop();
        await send({ body: text });
        box.value = "";
        grow();
      });
    $(".cc-send").onclick = sendText;
    box.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !matchMedia("(pointer: coarse)").matches) {
        e.preventDefault();
        sendText();
      }
    });
    // Voice typing
    const dict = dictation(box, (on) => $(".cc-dictate").classList.toggle("on", on));
    if (!dict.supported) $(".cc-lang").hidden = true;
    $(".cc-dictate").onclick = () => {
      try {
        dict.toggle($(".cc-lang").value);
      } catch (e) {
        fail(e);
      }
    };
    // Voice messages
    const rec = recorder();
    let tick = null;
    const stopUi = () => {
      clearInterval(tick);
      $(".cc-rec").hidden = true;
      $(".cc-row").hidden = false;
    };
    $(".cc-mic").onclick = () =>
      busy(async () => {
        await rec.start();
        $(".cc-rec").hidden = false;
        $(".cc-row").hidden = true;
        tick = setInterval(() => {
          const s = rec.seconds();
          $(".cc-secs").textContent = clock(s);
          if (s >= 300) $(".cc-rec-send").click();
        }, 500);
      });
    $(".cc-rec-cancel").onclick = () => {
      rec.cancel();
      stopUi();
    };
    $(".cc-rec-send").onclick = () =>
      busy(async () => {
        const v = await rec.stop();
        stopUi();
        if (v) await send({ voice: { mime: v.mime, data: v.data, seconds: v.seconds } });
      });
    // Files
    const fileInput = $(".cc-file");
    // When documents were asked for, the candidate first says which one the file is.
    $(".cc-attach").onclick = () => {
      const items = requestItems?.() || [];
      if (!items.length) return fileInput.click();
      $(".cc-for-sel").innerHTML = `${items.map((x) => `<option value="${esc(x.name)}">${esc(x.name)}${x.received ? " (sent)" : ""}</option>`).join("")}<option value="">Something else</option>`;
      const next = items.find((x) => !x.received);
      if (next) $(".cc-for-sel").value = next.name;
      $(".cc-attach-for").hidden = false;
    };
    $(".cc-pick").onclick = () => fileInput.click();
    $(".cc-pick-cancel").onclick = () => ($(".cc-attach-for").hidden = true);
    fileInput.onchange = () =>
      busy(async () => {
        const files = [...fileInput.files];
        fileInput.value = "";
        const forItem = $(".cc-for-sel").value || undefined;
        for (const f of files) await send({ file: await fileForSend(f), for_item: forItem, body: "" });
        $(".cc-attach-for").hidden = true;
      });
    return { box };
  }

  /**
   * Listens for changes to a chat as they happen (the server pushes a short event for each new
   * message, "seen", typing, deletion or close). Reconnects by itself after a drop, waiting a
   * little longer each time. onEvent gets { type, ... }; onState(true/false) says if it is live.
   * Returns { stop }.
   */
  function live(url, { headers = {}, onEvent, onState }) {
    let stopped = false;
    let ctrl = null;
    let wait = 1000;
    const run = async () => {
      while (!stopped) {
        ctrl = new AbortController();
        try {
          const res = await fetch(url, { headers, credentials: "same-origin", signal: ctrl.signal, cache: "no-store" });
          if (res.status === 401 || res.status === 403 || res.status === 404) {
            onState?.(false);
            onEvent({ type: "gone", status: res.status });
            return;
          }
          if (!res.ok || !res.body) throw new Error(String(res.status));
          onState?.(true);
          wait = 1000;
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          let buf = "";
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            let cut;
            while ((cut = buf.indexOf("\n\n")) >= 0) {
              const chunk = buf.slice(0, cut);
              buf = buf.slice(cut + 2);
              const data = chunk
                .split("\n")
                .filter((l) => l.startsWith("data:"))
                .map((l) => l.slice(5).trim())
                .join("");
              if (data) {
                try {
                  onEvent(JSON.parse(data));
                } catch {
                  /* a bad event is skipped */
                }
              }
            }
          }
        } catch {
          if (stopped) return;
        }
        onState?.(false);
        if (stopped) return;
        // Back online: catch up on anything missed while the connection was down.
        onEvent({ type: "reconnect" });
        await new Promise((r) => setTimeout(r, wait));
        wait = Math.min(wait * 2, 30000);
      }
    };
    run();
    return {
      stop() {
        stopped = true;
        ctrl?.abort();
      },
    };
  }
  // "… is typing" under the messages; shown for a few seconds after each typing signal.
  function typingLine(list, text) {
    const el = document.createElement("div");
    el.className = "cc-typing";
    el.hidden = true;
    el.setAttribute("aria-live", "polite");
    list.after(el);
    let t = null;
    return {
      show() {
        el.textContent = text;
        el.hidden = false;
        clearTimeout(t);
        t = setTimeout(() => (el.hidden = true), 5000);
      },
      hide() {
        clearTimeout(t);
        el.hidden = true;
      },
    };
  }

  window.ChatKit = { esc, messageHtml, fillMedia, composer, size, time, live, typingLine };
})();
