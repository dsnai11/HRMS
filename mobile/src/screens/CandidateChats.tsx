import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { File } from "expo-file-system";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";

import { T, themed } from "../theme";
import { tick } from "../ui";
import { type Api, Btn, Choice, Empty, type Files, Pill, Status, errorText, k, timeText } from "./kit";

// Chat with candidates on the phone: the same chats as Hiring → Candidate chats in the HR
// portal. Only people with the "Chat with candidates" or "See all candidate chats" right see
// it. Candidates reply from the private link emailed to them; here new messages arrive within
// a few seconds while the chat is open.

type Who = { name: string; ref: string; email?: string | null; phone?: string | null; position?: string | null; location?: string | null };
type Row = {
  id: number;
  topic: string;
  status: "open" | "closed";
  owner_name: string;
  unread: number;
  last_body: string | null;
  last_sender: string | null;
  last_message_at: string | null;
  candidate_seen_at: string | null;
  candidate: Who;
};
type Msg = {
  id: number;
  sender: "staff" | "candidate" | "system";
  user_id?: number | null;
  author: string | null;
  kind: "text" | "file" | "voice" | "request";
  body: string;
  deleted: boolean;
  items: string[] | null;
  for_item: string | null;
  file: { name: string; mime: string; size: number } | null;
  seconds: number | null;
  saved_file_id?: number | null;
  created_at: string;
};
type Chat = {
  id: number;
  candidate_id: number;
  topic: string;
  status: "open" | "closed";
  owner_name: string | null;
  mine: boolean;
  identity: Who;
  verified_at: string | null;
  candidate_seen_at: string | null;
  candidate_read_id: number;
  checklist: { name: string; received: boolean }[];
  messages: Msg[];
};
type Candidate = { id: number; name: string; email: string | null; phone: string | null; opening_title: string | null; source: string | null; stage: string };
type Outgoing = { body?: string; file?: { name: string; mime: string; data: string }; voice?: { mime: string; data: string; seconds: number }; for_item?: string; request_items?: string[] };

const MAX_FILE = 10 * 1024 * 1024;
const POLL_CHAT_MS = 3000;
const POLL_LIST_MS = 15000;
const COMMON_DOCS = [
  "PAN card",
  "Aadhaar card",
  "Latest resume",
  "Last 3 months' salary slips",
  "Relieving letter",
  "Experience letters",
  "Education certificates (10th, 12th, degree)",
  "Passport-size photo",
  "Cancelled cheque or bank passbook",
  "Address proof",
];
// The same ready-made starts as the HR portal. {first} {company} {recruiter} {position} {opening}.
const STARTERS = [
  {
    key: "approach",
    label: "Approach for an opening",
    approach: true,
    topic: "An opportunity at {company}: {position}",
    message:
      "Hello {first}, I am {recruiter} from the {company} HR team. We came across your profile and it matches {opening}. Would you be interested in hearing more about it?\n\nIf yes, please share your current and expected pay, your notice period and a good time for a short call.",
    docs: [] as string[],
  },
  {
    key: "documents",
    label: "Ask for documents",
    topic: "Documents for your application",
    message: "Hello {first}, please share the documents below so we can move your application for {position} forward.",
    docs: ["Latest resume", "PAN card", "Aadhaar card"],
  },
  { key: "interview", label: "Interview", topic: "About your interview", message: "Hello {first}, this is about your interview for {position} at {company}.", docs: [] },
  { key: "offer", label: "Offer", topic: "About your offer", message: "Hello {first}, this is about your offer for {position} at {company}.", docs: [] },
  {
    key: "joining",
    label: "Joining documents",
    topic: "Joining documents",
    message: "Hello {first}, welcome to {company}! Please share the documents below before your joining date.",
    docs: ["PAN card", "Aadhaar card", "Relieving letter", "Last 3 months' salary slips", "Education certificates (10th, 12th, degree)", "Passport-size photo", "Cancelled cheque or bank passbook"],
  },
  {
    key: "bgv",
    label: "Background check",
    topic: "Background verification",
    message: "Hello {first}, as part of background verification for {position}, please share the documents below.",
    docs: ["Address proof", "Experience letters", "Relieving letter"],
  },
  { key: "blank", label: "Blank", topic: "", message: "", docs: [] },
] as const;
const EXT_MIME: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  mp4: "video/mp4",
  mov: "video/quicktime",
};
const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const short = (iso: string | null) => (iso ? timeText(iso) : "");

async function openFile(api: Api, files: Files, id: number) {
  try {
    const link = await api<{ url: string }>("/download-links", { kind: "candidate_chat_file", id });
    await Linking.openURL(files.base + link.url);
  } catch (e) {
    Alert.alert("Could not open", errorText(e));
  }
}

export function CandidateChatsScreen({
  api,
  files,
  canUse,
  canOversee,
  me,
}: {
  api: Api;
  files: Files;
  canUse: boolean;
  canOversee: boolean;
  me: { name: string; company: string };
}) {
  const [open, setOpen] = useState<number | null>(null);
  const [starting, setStarting] = useState(false);
  if (open !== null)
    return <ChatView api={api} files={files} id={open} canUse={canUse} onBack={() => setOpen(null)} />;
  if (starting)
    return (
      <NewChat
        api={api}
        me={me}
        onCancel={() => setStarting(false)}
        onOpened={(id) => {
          setStarting(false);
          setOpen(id);
        }}
      />
    );
  return <ChatList api={api} canUse={canUse} canOversee={canOversee} onOpen={setOpen} onNew={() => setStarting(true)} />;
}

// ---- the list ------------------------------------------------------------------------------
function ChatList({
  api,
  canUse,
  canOversee,
  onOpen,
  onNew,
}: {
  api: Api;
  canUse: boolean;
  canOversee: boolean;
  onOpen: (id: number) => void;
  onNew: () => void;
}) {
  const [status, setStatus] = useState<"open" | "closed" | "">("open");
  const [mine, setMine] = useState(false);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const q = [status && `status=${status}`, mine && "mine=1"].filter(Boolean).join("&");
    try {
      setRows(await api<Row[]>(`/admin/candidate-chats${q ? `?${q}` : ""}`));
      setError("");
    } catch (e) {
      setError(errorText(e));
    }
  }, [api, status, mine]);
  useEffect(() => {
    // Loads now and every few seconds while the list is showing.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const t = setInterval(() => AppState.currentState === "active" && void load(), POLL_LIST_MS);
    return () => clearInterval(t);
  }, [load]);
  return (
    <View style={k.card}>
      <Text style={k.heading}>Candidate chats</Text>
      <Text style={k.note}>
        Private chats with candidates. They open them from the link emailed to them. {canOversee ? "You see every recruiter's chats." : "You see the chats you started or were handed."}
      </Text>
      {canUse && <Btn title="+ Chat with a candidate" onPress={onNew} />}
      <Choice
        options={[
          ["open", "Open"],
          ["closed", "Closed"],
          ["", "All"],
        ]}
        value={status}
        onChange={(v) => setStatus(v as typeof status)}
      />
      {canOversee && (
        <Choice
          options={[
            ["all", "Everyone's"],
            ["mine", "Mine"],
          ]}
          value={mine ? "mine" : "all"}
          onChange={(v) => setMine(v === "mine")}
        />
      )}
      <Status loading={rows === null && !error} error={error} />
      {rows?.length === 0 && <Empty text="No chats here yet." />}
      {rows?.map((r) => (
        <Pressable
          key={r.id}
          accessibilityRole="button"
          accessibilityLabel={`${r.candidate.name}, ${r.topic}${r.unread ? `, ${r.unread} new` : ""}`}
          style={k.item}
          onPress={() => {
            tick();
            onOpen(r.id);
          }}
        >
          <View style={c.rowTop}>
            <Text style={[k.sub, { flex: 1 }]} numberOfLines={1}>
              {r.candidate.name}
            </Text>
            {r.unread > 0 && <Text style={c.badge}>{r.unread} new</Text>}
            {r.status === "closed" && <Pill text="Closed" />}
          </View>
          <Text style={k.note} numberOfLines={1}>
            {r.candidate.ref}
            {r.candidate.position ? ` · ${r.candidate.position}` : ""} · {r.topic}
          </Text>
          {!!r.last_body && (
            <Text style={k.body} numberOfLines={2}>
              {r.last_sender === "candidate" ? "↩︎ " : ""}
              {r.last_body}
            </Text>
          )}
          <Text style={k.note}>
            {short(r.last_message_at)}
            {canOversee ? ` · ${r.owner_name}` : ""}
            {r.status === "open" && !r.candidate_seen_at ? " · not opened yet" : ""}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

// ---- one chat ------------------------------------------------------------------------------
function ChatView({ api, files, id, canUse, onBack }: { api: Api; files: Files; id: number; canUse: boolean; onBack: () => void }) {
  const [chat, setChat] = useState<Chat | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const last = useRef(0);
  const scroller = useRef<ScrollView>(null);
  const typedAt = useRef(0);
  const polling = useRef(false);

  const merge = useCallback((list: Msg[]) => {
    if (!list.length) return;
    last.current = Math.max(last.current, ...list.map((m) => m.id));
    setMessages((old) => {
      const byId = new Map(old.map((m) => [m.id, m]));
      for (const m of list) byId.set(m.id, m);
      return [...byId.values()].sort((a, b) => a.id - b.id);
    });
    setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 50);
  }, []);
  const refresh = useCallback(async () => {
    if (polling.current) return;
    polling.current = true;
    try {
      const c = await api<Chat>(`/admin/candidate-chats/${id}${last.current ? `?after=${last.current}` : ""}`);
      setChat(c);
      merge(c.messages);
      setError("");
    } catch (e) {
      setError(errorText(e));
    } finally {
      polling.current = false;
    }
  }, [api, id, merge]);
  useEffect(() => {
    // Opens the chat, then checks for new messages every few seconds while the app is in front.
    void refresh();
    const t = setInterval(() => AppState.currentState === "active" && void refresh(), POLL_CHAT_MS);
    const sub = AppState.addEventListener("change", (s) => s === "active" && void refresh());
    return () => {
      clearInterval(t);
      sub.remove();
    };
  }, [refresh]);

  const send = async (payload: Outgoing) => {
    setBusy(true);
    try {
      await api(`/admin/candidate-chats/${id}/messages`, payload);
      await refresh();
      return true;
    } catch (e) {
      Alert.alert("Could not send", errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const sendText = async () => {
    const text = draft.trim();
    if (text && (await send({ body: text }))) setDraft("");
  };
  const typing = (v: string) => {
    setDraft(v);
    if (v.trim() && Date.now() - typedAt.current > 3000) {
      typedAt.current = Date.now();
      api(`/admin/candidate-chats/${id}/typing`, {}).catch(() => {});
    }
  };
  const pickDocument = async () => {
    try {
      const r = await DocumentPicker.getDocumentAsync({ type: Object.values(EXT_MIME), copyToCacheDirectory: true });
      if (r.canceled || !r.assets?.length) return;
      const a = r.assets[0];
      const mime = EXT_MIME[a.name.split(".").pop()?.toLowerCase() ?? ""] ?? a.mimeType ?? "";
      if (!Object.values(EXT_MIME).includes(mime)) throw new Error("Send a PDF, photo, Word or Excel file, or a video.");
      if ((a.size ?? 0) > MAX_FILE) throw new Error("Files can be up to 10 MB.");
      await send({ body: "", file: { name: a.name, mime, data: await new File(a.uri).base64() } });
    } catch (e) {
      Alert.alert("Could not send", errorText(e));
    }
  };
  const pickPhoto = async (camera: boolean) => {
    try {
      const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) throw new Error(camera ? "Allow the camera in Settings to take a photo." : "Allow photos in Settings to send one.");
      const picked = camera
        ? await ImagePicker.launchCameraAsync({ quality: 1 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 });
      if (picked.canceled || !picked.assets?.length) return;
      // Always a JPEG (iPhones save HEIC), at most 1600 px wide: small and readable.
      const a = picked.assets[0];
      let img = ImageManipulator.manipulate(a.uri);
      if ((a.width ?? 0) > 1600) img = img.resize({ width: 1600 });
      const out = await (await img.renderAsync()).saveAsync({ compress: 0.8, format: SaveFormat.JPEG, base64: true });
      if (!out.base64) throw new Error("The photo could not be read.");
      await send({ body: "", file: { name: `photo-${Date.now()}.jpg`, mime: "image/jpeg", data: out.base64 } });
    } catch (e) {
      Alert.alert("Could not send", errorText(e));
    }
  };
  const attach = () =>
    Alert.alert("Send", "What would you like to send?", [
      { text: "Photo from gallery", onPress: () => void pickPhoto(false) },
      { text: "Take a photo", onPress: () => void pickPhoto(true) },
      { text: "Document or video", onPress: () => void pickDocument() },
      { text: "Cancel", style: "cancel" },
    ]);
  const act = async (path: string, done: string, body: object = {}) => {
    try {
      await api(`/admin/candidate-chats/${id}${path}`, body);
      Alert.alert(done);
      await refresh();
    } catch (e) {
      Alert.alert("Could not complete", errorText(e));
    }
  };
  const more = () => {
    if (!chat) return;
    const options: { text: string; style?: "cancel" | "destructive"; onPress?: () => void }[] =
      chat.status === "open"
        ? [
            { text: "Ask for documents", onPress: () => setAsking(true) },
            { text: "Email the link again", onPress: () => void act("/resend", "The link was emailed again.") },
            {
              text: "Share the link",
              onPress: async () => {
                try {
                  const r = await api<{ link: string }>(`/admin/candidate-chats/${id}/link`);
                  await Share.share({ message: r.link });
                } catch (e) {
                  Alert.alert("Could not share", errorText(e));
                }
              },
            },
            {
              text: "Close chat",
              style: "destructive",
              onPress: () =>
                Alert.alert("Close this chat?", "The candidate can read it but not write. You can open it again.", [
                  { text: "Keep open", style: "cancel" },
                  { text: "Close", style: "destructive", onPress: () => void act("/close", "Chat closed.") },
                ]),
            },
          ]
        : [{ text: "Open again", onPress: () => void act("/reopen", "Chat opened again.") }];
    Alert.alert(chat.identity.name, chat.topic, [...options, { text: "Cancel", style: "cancel" }]);
  };
  const removeMine = (m: Msg) =>
    Alert.alert("Delete this message?", "The candidate will see that a message was deleted.", [
      { text: "Keep", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await api(`/admin/candidate-chats/messages/${m.id}`, undefined, "DELETE");
            setMessages((list) => list.map((x) => (x.id === m.id ? { ...x, deleted: true, body: "", file: null, items: null } : x)));
          } catch (e) {
            Alert.alert("Could not delete", errorText(e));
          }
        },
      },
    ]);
  const keep = async (m: Msg) => {
    try {
      const r = await api<{ file_id: number }>(`/admin/candidate-chats/messages/${m.id}/save`, {});
      setMessages((list) => list.map((x) => (x.id === m.id ? { ...x, saved_file_id: r.file_id } : x)));
      Alert.alert("Kept with the candidate's files (next to the resume).");
    } catch (e) {
      Alert.alert("Could not keep", errorText(e));
    }
  };

  if (!chat)
    return (
      <View style={k.card}>
        <Pressable accessibilityRole="button" onPress={onBack}>
          <Text style={k.link}>‹ Candidate chats</Text>
        </Pressable>
        <Status loading={!error} error={error} />
      </View>
    );
  const who = chat.identity;
  const writable = chat.status === "open" && (chat.mine || canUse);
  return (
    <View style={[k.card, { gap: 10 }]}>
      <View style={c.rowTop}>
        <Pressable accessibilityRole="button" onPress={onBack} hitSlop={10}>
          <Text style={k.link}>‹ Chats</Text>
        </Pressable>
        <View style={{ flex: 1 }} />
        <Pressable accessibilityRole="button" accessibilityLabel="Chat options" onPress={more} hitSlop={10}>
          <Text style={k.link}>Options</Text>
        </Pressable>
      </View>
      <View>
        <Text style={k.heading}>{who.name}</Text>
        <Text style={k.note}>
          {[who.ref, who.position, who.location].filter(Boolean).join(" · ")}
          {chat.status === "closed" ? " · Closed" : ""}
        </Text>
        <Text style={k.note}>
          {chat.topic} · Recruiter: {chat.owner_name}
          {chat.candidate_seen_at ? ` · last seen ${short(chat.candidate_seen_at)}` : " · not opened yet"}
        </Text>
      </View>
      {chat.checklist.length > 0 && (
        <View style={c.check}>
          <Text style={k.strong}>
            Documents: {chat.checklist.filter((x) => x.received).length} of {chat.checklist.length} received
          </Text>
          {chat.checklist.map((x) => (
            <Text key={x.name} style={[k.note, x.received && { color: T.ink }]}>
              {x.received ? "✅" : "⬜"} {x.name}
            </Text>
          ))}
        </View>
      )}
      {!!error && <Text style={k.error}>{error}</Text>}
      <ScrollView ref={scroller} style={c.list} contentContainerStyle={{ gap: 8, paddingVertical: 6 }} onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: false })}>
        {messages.map((m) => (
          <Bubble
            key={m.id}
            m={m}
            api={api}
            files={files}
            name={who.name}
            seen={m.sender === "staff" && m.id <= chat.candidate_read_id}
            onDelete={chat.mine && m.sender === "staff" && !m.deleted ? () => removeMine(m) : undefined}
            onKeep={m.sender === "candidate" && m.file && !m.deleted && !m.saved_file_id ? () => void keep(m) : undefined}
          />
        ))}
      </ScrollView>
      {writable ? (
        <Composer draft={draft} busy={busy} onDraft={typing} onSend={() => void sendText()} onAttach={attach} onVoice={(v) => send({ voice: v })} />
      ) : (
        <Text style={k.note}>
          {chat.status === "open" ? "You can read this chat; only its recruiter writes in it." : "Closed: the candidate can read the chat but cannot write. Use Options → Open again to continue."}
        </Text>
      )}
      <AskDocuments
        visible={asking}
        onClose={() => setAsking(false)}
        onAsk={async (items) => {
          if (await send({ request_items: items, body: "" })) setAsking(false);
        }}
      />
    </View>
  );
}

function Bubble({
  m,
  api,
  files,
  name,
  seen,
  onDelete,
  onKeep,
}: {
  m: Msg;
  api: Api;
  files: Files;
  name: string;
  seen: boolean;
  onDelete?: () => void;
  onKeep?: () => void;
}) {
  if (m.sender === "system")
    return (
      <Text style={c.system}>
        {m.body} · {short(m.created_at)}
      </Text>
    );
  const mine = m.sender === "staff";
  const fileUrl = `${files.base}/api/admin/candidate-chats/files/${m.id}`;
  return (
    <View style={[c.bubble, mine ? c.mine : c.theirs]}>
      <Text style={c.who}>{mine ? m.author : name}</Text>
      {m.deleted ? (
        <Text style={[k.note, { fontStyle: "italic" }]}>Message deleted</Text>
      ) : (
        <>
          {m.kind === "request" && (
            <View>
              <Text style={k.strong}>📋 Documents needed</Text>
              {(m.items ?? []).map((x) => (
                <Text key={x} style={k.body}>
                  • {x}
                </Text>
              ))}
            </View>
          )}
          {!!m.for_item && <Text style={k.note}>For: {m.for_item}</Text>}
          {m.kind === "voice" && m.file && <Voice uri={fileUrl} headers={files.headers()} mime={m.file.mime} seconds={m.seconds ?? 0} onOpen={() => void openFile(api, files, m.id)} />}
          {m.kind === "file" && m.file && m.file.mime.startsWith("image/") && (
            <Pressable accessibilityRole="imagebutton" accessibilityLabel={`Open ${m.file.name}`} onPress={() => void openFile(api, files, m.id)}>
              <Image source={{ uri: fileUrl, headers: files.headers() }} style={c.photo} resizeMode="cover" />
            </Pressable>
          )}
          {m.kind === "file" && m.file && !m.file.mime.startsWith("image/") && (
            <Pressable accessibilityRole="button" onPress={() => void openFile(api, files, m.id)} style={c.fileRow}>
              <Text style={k.link}>
                {m.file.mime.startsWith("video/") ? "🎬" : "📎"} {m.file.name}
              </Text>
              <Text style={k.note}>{size(m.file.size)} · tap to open</Text>
            </Pressable>
          )}
          {!!m.body && (
            <Text style={k.body} selectable>
              {m.body}
            </Text>
          )}
        </>
      )}
      <Text style={c.meta}>
        {short(m.created_at)}
        {mine && seen ? " · Seen" : ""}
        {m.saved_file_id ? " · kept in candidate files" : ""}
      </Text>
      {(onDelete || onKeep) && (
        <View style={k.actions}>
          {onKeep && (
            <Text style={k.link} onPress={onKeep}>
              Keep in candidate files
            </Text>
          )}
          {onDelete && (
            <Text style={[k.link, { color: T.danger }]} onPress={onDelete}>
              Delete
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

// A voice message played inside the app. iPhones cannot play the WebM recordings some
// browsers make, so those open in the browser instead.
function Voice({ uri, headers, mime, seconds, onOpen }: { uri: string; headers: Record<string, string>; mime: string; seconds: number; onOpen: () => void }) {
  const unsupported = Platform.OS === "ios" && /webm|ogg/.test(mime);
  if (unsupported)
    return (
      <Pressable accessibilityRole="button" onPress={onOpen} style={c.fileRow}>
        <Text style={k.link}>🎤 Voice message · {clock(seconds)}</Text>
        <Text style={k.note}>Tap to play</Text>
      </Pressable>
    );
  return <VoicePlayer uri={uri} headers={headers} seconds={seconds} />;
}
function VoicePlayer({ uri, headers, seconds }: { uri: string; headers: Record<string, string>; seconds: number }) {
  const player = useAudioPlayer({ uri, headers });
  const st = useAudioPlayerStatus(player);
  const toggle = async () => {
    tick();
    if (st.playing) return player.pause();
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});
    if (st.duration && st.currentTime >= st.duration - 0.2) await player.seekTo(0);
    player.play();
  };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={st.playing ? "Pause voice message" : "Play voice message"} onPress={() => void toggle()} style={c.voice}>
      <Text style={c.voiceBtn}>{st.playing ? "❚❚" : "▶"}</Text>
      <Text style={k.body}>
        🎤 {clock(st.playing || st.currentTime ? st.currentTime : 0)} / {clock(st.duration || seconds)}
      </Text>
    </Pressable>
  );
}

function Composer({
  draft,
  busy,
  onDraft,
  onSend,
  onAttach,
  onVoice,
}: {
  draft: string;
  busy: boolean;
  onDraft: (v: string) => void;
  onSend: () => void;
  onAttach: () => void;
  onVoice: (v: { mime: string; data: string; seconds: number }) => Promise<boolean>;
}) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const rec = useAudioRecorderState(recorder, 500);
  const [recording, setRecording] = useState(false);
  const start = async () => {
    try {
      const p = await requestRecordingPermissionsAsync();
      if (!p.granted) throw new Error("Allow the microphone in Settings to record a voice message.");
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecording(true);
      tick();
    } catch (e) {
      Alert.alert("Could not record", errorText(e));
    }
  };
  const finish = async (keepIt: boolean) => {
    const secs = Math.round(rec.durationMillis / 1000);
    try {
      await recorder.stop();
    } catch {
      /* already stopped */
    }
    setRecording(false);
    await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    if (!keepIt || !recorder.uri) return;
    if (secs < 1) return Alert.alert("Too short", "Hold on a little longer to record a voice message.");
    try {
      const data = await new File(recorder.uri).base64();
      await onVoice({ mime: "audio/mp4", data, seconds: Math.min(300, secs) });
    } catch (e) {
      Alert.alert("Could not send", errorText(e));
    }
  };
  // Voice messages are up to 5 minutes: a timer sends the recording when the time is up.
  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  });
  useEffect(() => {
    if (!recording) return;
    const t = setTimeout(() => void finishRef.current(true), 300000);
    return () => clearTimeout(t);
  }, [recording]);
  if (recording)
    return (
      <View style={c.recBar}>
        <View style={c.dot} />
        <Text style={[k.strong, { flex: 1 }]}>Recording {clock(rec.durationMillis / 1000)}</Text>
        <Text style={k.link} onPress={() => void finish(false)}>
          Cancel
        </Text>
        <Pressable accessibilityRole="button" style={c.sendBtn} onPress={() => void finish(true)}>
          <Text style={c.sendText}>Send voice</Text>
        </Pressable>
      </View>
    );
  return (
    <View style={{ gap: 8 }}>
      <TextInput
        accessibilityLabel="Message"
        style={[k.input, { minHeight: 48, maxHeight: 140, textAlignVertical: "top" }]}
        value={draft}
        onChangeText={onDraft}
        placeholder="Write a message (the keyboard's mic types what you say)"
        placeholderTextColor={T.faint}
        maxLength={4000}
        multiline
      />
      <View style={c.tools}>
        <Pressable accessibilityRole="button" accessibilityLabel="Send a photo, document or video" style={c.tool} onPress={onAttach} disabled={busy}>
          <Text style={c.toolText}>📎</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Record a voice message" style={c.tool} onPress={() => void start()} disabled={busy}>
          <Text style={c.toolText}>🎤</Text>
        </Pressable>
        <View style={{ flex: 1 }} />
        {busy && <ActivityIndicator color={T.primary} />}
        <Pressable accessibilityRole="button" style={[c.sendBtn, (!draft.trim() || busy) && { opacity: 0.5 }]} disabled={!draft.trim() || busy} onPress={onSend}>
          <Text style={c.sendText}>Send</Text>
        </Pressable>
      </View>
    </View>
  );
}

function AskDocuments({ visible, onClose, onAsk }: { visible: boolean; onClose: () => void; onAsk: (items: string[]) => Promise<void> }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [other, setOther] = useState("");
  const items = [...picked, ...other.split("\n").map((x) => x.trim()).filter(Boolean)];
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={k.sheetWrap} accessibilityLabel="Close" onPress={onClose}>
        <Pressable style={k.sheet} accessibilityRole="none">
          <Text style={k.heading}>Ask for documents</Text>
          <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 10 }}>
            <View style={k.wrap}>
              {COMMON_DOCS.map((d) => {
                const on = picked.includes(d);
                return (
                  <Pressable
                    key={d}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    style={[k.chip, on && k.chipOn]}
                    onPress={() => setPicked((p) => (on ? p.filter((x) => x !== d) : [...p, d]))}
                  >
                    <Text style={[k.chipText, on && { color: "#fff" }]}>{d}</Text>
                  </Pressable>
                );
              })}
            </View>
            <TextInput
              accessibilityLabel="Other documents, one per line"
              style={[k.input, { minHeight: 70, textAlignVertical: "top" }]}
              value={other}
              onChangeText={setOther}
              placeholder="Other documents, one per line"
              placeholderTextColor={T.faint}
              multiline
            />
          </ScrollView>
          <Btn
            title={items.length ? `Ask for ${items.length} document${items.length === 1 ? "" : "s"}` : "Choose documents"}
            disabled={!items.length}
            onPress={async () => {
              await onAsk(items);
              setPicked([]);
              setOther("");
            }}
          />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

// ---- starting a chat -----------------------------------------------------------------------
function NewChat({ api, me, onCancel, onOpened }: { api: Api; me: { name: string; company: string }; onCancel: () => void; onOpened: (id: number) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Candidate[] | null>(null);
  const [error, setError] = useState("");
  const [cand, setCand] = useState<Candidate | null>(null);
  const [starter, setStarter] = useState<string>("documents");
  const [topic, setTopic] = useState("");
  const [message, setMessage] = useState("");
  const [docs, setDocs] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        setFound(await api<Candidate[]>(`/admin/candidates${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`));
        setError("");
      } catch (e) {
        setError(errorText(e));
      }
    }, 300);
    return () => clearTimeout(t);
  }, [api, q]);
  const choose = (c: Candidate, key: string) => {
    const t = STARTERS.find((x) => x.key === key) ?? STARTERS[1];
    const vars: Record<string, string> = {
      first: c.name.split(/\s+/)[0],
      company: me.company,
      recruiter: me.name,
      position: c.opening_title || "a role with us",
      opening: c.opening_title ? `our opening for ${c.opening_title}` : "a role we are hiring for",
    };
    const fill = (s: string) => s.replace(/\{(\w+)\}/g, (m, v) => vars[v] ?? m);
    setStarter(t.key);
    setTopic(fill(t.topic));
    setMessage(fill(t.message));
    setDocs([...t.docs]);
  };
  if (!cand)
    return (
      <View style={k.card}>
        <Pressable accessibilityRole="button" onPress={onCancel}>
          <Text style={k.link}>‹ Candidate chats</Text>
        </Pressable>
        <Text style={k.heading}>Chat with a candidate</Text>
        <Text style={k.note}>Find the candidate. To approach someone new, add them in the HR portal first (with the resume you have).</Text>
        <TextInput accessibilityLabel="Search by name or email" style={k.input} value={q} onChangeText={setQ} placeholder="Search by name or email" placeholderTextColor={T.faint} autoCapitalize="none" />
        <Status loading={found === null && !error} error={error} />
        {found?.length === 0 && <Empty text="No candidates found." />}
        {found?.slice(0, 40).map((c) => (
          <Pressable
            key={c.id}
            accessibilityRole="button"
            style={k.item}
            onPress={() => {
              if (!c.email) return Alert.alert("No email address", "Add the candidate's email in the HR portal first: the chat link is sent by email.");
              setCand(c);
              choose(c, /approach/i.test(c.source || "") ? "approach" : "documents");
            }}
          >
            <Text style={k.sub}>{c.name}</Text>
            <Text style={k.note}>{[c.opening_title || "No opening", c.email || "no email", c.stage].join(" · ")}</Text>
          </Pressable>
        ))}
      </View>
    );
  const approach = Boolean(STARTERS.find((x) => x.key === starter && "approach" in x && x.approach));
  return (
    <View style={k.card}>
      <Pressable accessibilityRole="button" onPress={() => setCand(null)}>
        <Text style={k.link}>‹ Choose another candidate</Text>
      </Pressable>
      <Text style={k.heading}>Chat with {cand.name}</Text>
      <Text style={k.note}>{[cand.email, cand.phone, cand.opening_title].filter(Boolean).join(" · ")}</Text>
      <Choice label="Start from a template" options={STARTERS.map((t) => [t.key, t.label] as [string, string])} value={starter} onChange={(v) => choose(cand, v)} />
      <Text style={k.label}>What is it about?</Text>
      <TextInput accessibilityLabel="What is it about?" style={k.input} value={topic} onChangeText={setTopic} maxLength={120} placeholderTextColor={T.faint} placeholder="Topic" />
      <Text style={k.label}>First message (you can change it)</Text>
      <TextInput accessibilityLabel="First message" style={[k.input, { minHeight: 110, textAlignVertical: "top" }]} value={message} onChangeText={setMessage} maxLength={2000} multiline />
      <Text style={k.label}>Ask for documents (optional)</Text>
      <View style={k.wrap}>
        {COMMON_DOCS.map((d) => {
          const on = docs.includes(d);
          return (
            <Pressable key={d} accessibilityRole="checkbox" accessibilityState={{ checked: on }} style={[k.chip, on && k.chipOn]} onPress={() => setDocs((p) => (on ? p.filter((x) => x !== d) : [...p, d]))}>
              <Text style={[k.chipText, on && { color: "#fff" }]}>{d}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={k.note}>
        {approach
          ? "They get an introduction email about the role from you, with your message and a private link to the chat. They have not applied, so no \"application received\" email is sent."
          : "They get an email with a private link to the chat, your name, the topic and the documents to keep ready."}{" "}
        The chat stays open until you close it.
      </Text>
      <Btn
        title={sending ? "Opening…" : "Open chat and email the link"}
        disabled={sending || !topic.trim()}
        onPress={async () => {
          setSending(true);
          try {
            const r = await api<{ id: number; emailed: boolean }>(`/admin/candidates/${cand.id}/chats`, { topic: topic.trim(), message, documents: docs, approach });
            if (!r.emailed) Alert.alert("Chat opened", "The email could not be sent. Use Options → Share the link to send it yourself.");
            onOpened(r.id);
          } catch (e) {
            Alert.alert("Could not open the chat", errorText(e));
          } finally {
            setSending(false);
          }
        }}
      />
    </View>
  );
}

const c = themed(() =>
  StyleSheet.create({
    rowTop: { flexDirection: "row", alignItems: "center", gap: 8 },
    badge: { backgroundColor: T.primary, color: "#fff", fontSize: 11, fontWeight: "700", paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, overflow: "hidden" },
    check: { backgroundColor: T.fill, borderRadius: 12, padding: 12, gap: 4 },
    list: { maxHeight: 460, minHeight: 200 },
    bubble: { maxWidth: "86%", borderRadius: 14, padding: 10, gap: 4 },
    mine: { alignSelf: "flex-end", backgroundColor: T.softer },
    theirs: { alignSelf: "flex-start", backgroundColor: T.fill, borderWidth: 1, borderColor: T.line },
    who: { fontSize: 11, fontWeight: "700", color: T.primaryText },
    meta: { fontSize: 11, color: T.faint, textAlign: "right" },
    system: { alignSelf: "center", textAlign: "center", fontSize: 12, color: T.muted, paddingHorizontal: 12 },
    photo: { width: 220, height: 220, borderRadius: 10, backgroundColor: T.line },
    fileRow: { gap: 2, paddingVertical: 4 },
    voice: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 4 },
    voiceBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: T.primary, color: "#fff", textAlign: "center", lineHeight: 34, fontSize: 13, overflow: "hidden" },
    tools: { flexDirection: "row", alignItems: "center", gap: 8 },
    tool: { width: 44, height: 44, borderRadius: 22, backgroundColor: T.softer, alignItems: "center", justifyContent: "center" },
    toolText: { fontSize: 20 },
    sendBtn: { backgroundColor: T.primary, borderRadius: 22, paddingHorizontal: 20, minHeight: 44, justifyContent: "center" },
    sendText: { color: "#fff", fontWeight: "700", fontSize: 15 },
    recBar: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: T.fill, borderRadius: 14, padding: 10 },
    dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: "#e53935" },
  }),
);
