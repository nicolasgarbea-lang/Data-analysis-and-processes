import { useSyncExternalStore } from "react";

/**
 * The AI assistant's chats (api/agent.py). One module-level store, so a chat and a running answer survive
 * switching tabs. The last MAX_CHATS chats are also kept in this browser (localStorage), so the user can go
 * back to them after a reload. If the server has forgotten a chat (restart, 6 h), the questions and answers
 * are sent back with the next message so the assistant keeps the context.
 */

const API = (import.meta.env.VITE_API_BASE ?? "").replace(/\/$/, "");
const STORAGE_KEY = "limmat-assistant-chats-v1";
const MAX_CHATS = 5;

export type ToolStep = { id: string; name: string; title: string; input: unknown; state: "running" | "ok" | "error"; summary?: string };
export type AppAction = { page: "predict" | "battery" | "how_it_works"; date?: string | null; label: string };
export type AppVisual = { id: string; title: string; html: string; height?: number };
/** An assistant reply is a sequence of parts in the order they happened. */
export type Part =
  | { kind: "text"; text: string }
  | { kind: "tool"; step: ToolStep }
  | { kind: "action"; action: AppAction }
  | { kind: "visual"; visual: AppVisual }
  | { kind: "error"; message: string };
export type Turn = { role: "user"; text: string } | { role: "assistant"; parts: Part[]; done: boolean; thinking: boolean };
export type Chat = { id: string; title: string; updatedAt: number; sessionId: string | null; turns: Turn[] };

type State = { chats: Chat[]; activeId: string | null; busy: boolean };

// ---------- browser storage (best effort: private windows or blocked storage simply keep nothing) ----------

/** A chat saved while an answer was still running is restored as finished. */
function settle(chat: Chat): Chat {
  return {
    ...chat,
    turns: chat.turns.map((t) =>
      t.role === "assistant" && !t.done
        ? {
            ...t,
            done: true,
            thinking: false,
            parts: [...t.parts.map((p) => (p.kind === "tool" && p.step.state === "running" ? { ...p, step: { ...p.step, state: "error" as const, summary: "interrupted" } } : p)), { kind: "error" as const, message: "This answer was interrupted." }],
          }
        : t,
    ),
  };
}

function load(): Pick<State, "chats" | "activeId"> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { chats: [], activeId: null };
    const saved = JSON.parse(raw) as { chats?: Chat[]; activeId?: string | null };
    const chats = (Array.isArray(saved.chats) ? saved.chats : []).slice(0, MAX_CHATS).map(settle);
    const activeId = chats.some((c) => c.id === saved.activeId) ? (saved.activeId ?? null) : null;
    return { chats, activeId };
  } catch {
    return { chats: [], activeId: null };
  }
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ chats: state.chats, activeId: state.activeId }));
  } catch {
    /* storage full or blocked: the chats still live in this tab */
  }
}

// ---------- store ----------

let state: State = { ...load(), busy: false };
const listeners = new Set<() => void>();
const set = (next: Partial<State>, persist = false) => {
  state = { ...state, ...next };
  if (persist) save();
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const useAgent = () => useSyncExternalStore(subscribe, () => state);
export const activeChat = (s: State) => s.chats.find((c) => c.id === s.activeId) ?? null;

function updateChat(id: string, fn: (c: Chat) => Chat, persist = false) {
  set({ chats: state.chats.map((c) => (c.id === id ? fn(c) : c)) }, persist);
}

/** Applies a change to the reply being written (always the chat's last turn). */
function updateReply(id: string, fn: (reply: Extract<Turn, { role: "assistant" }>) => void, persist = false) {
  updateChat(
    id,
    (c) => {
      const turns = [...c.turns];
      const last = turns[turns.length - 1];
      if (!last || last.role !== "assistant") return c;
      const reply = { ...last, parts: [...last.parts] };
      fn(reply);
      turns[turns.length - 1] = reply;
      return { ...c, turns, updatedAt: Date.now() };
    },
    persist,
  );
}

function handle(id: string, ev: Record<string, unknown>) {
  switch (ev.type) {
    case "session":
      updateChat(id, (c) => ({ ...c, sessionId: ev.session_id as string }), true);
      break;
    case "thinking":
      updateReply(id, (r) => (r.thinking = true));
      break;
    case "text":
      updateReply(id, (r) => {
        r.thinking = false;
        const tail = r.parts[r.parts.length - 1];
        if (tail?.kind === "text") r.parts[r.parts.length - 1] = { kind: "text", text: tail.text + (ev.text as string) };
        else r.parts.push({ kind: "text", text: ev.text as string });
      });
      break;
    case "tool_start":
      updateReply(id, (r) => {
        r.thinking = false;
        r.parts.push({ kind: "tool", step: { id: ev.id as string, name: ev.name as string, title: ev.title as string, input: ev.input, state: "running" } });
      });
      break;
    case "tool_end":
      updateReply(id, (r) => {
        r.parts = r.parts.map((p) => (p.kind === "tool" && p.step.id === ev.id ? { kind: "tool", step: { ...p.step, state: ev.ok ? "ok" : "error", summary: ev.summary as string } } : p));
      });
      break;
    case "action":
      updateReply(id, (r) => r.parts.push({ kind: "action", action: { page: ev.page as AppAction["page"], date: ev.date as string | null, label: ev.label as string } }));
      break;
    case "visual":
      updateReply(id, (r) =>
        r.parts.push({
          kind: "visual",
          visual: { id: ev.id as string, title: ev.title as string, html: ev.html as string, height: typeof ev.height === "number" ? ev.height : undefined },
        }),
      );
      break;
    case "error":
      updateReply(id, (r) => {
        r.thinking = false;
        r.parts.push({ kind: "error", message: ev.message as string });
      });
      break;
    case "done":
      updateReply(
        id,
        (r) => {
          r.done = true;
          r.thinking = false;
        },
        true,
      );
      break;
  }
}

/** The chat so far as plain questions and answers, for a server that has forgotten it. */
function history(chat: Chat) {
  const out: { role: "user" | "assistant"; text: string }[] = [];
  for (const t of chat.turns) {
    if (t.role === "user") out.push({ role: "user", text: t.text });
    else out.push({ role: "assistant", text: t.parts.map((p) => (p.kind === "text" ? p.text : "")).join("").trim() || "(no answer)" });
  }
  return out.slice(-20);
}

const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export async function ask(text: string, page = "assistant") {
  if (state.busy || !text.trim()) return;
  let chat = activeChat(state);
  if (!chat) {
    chat = { id: newId(), title: text.slice(0, 80), updatedAt: Date.now(), sessionId: null, turns: [] };
    // newest first; the oldest chat goes when there are more than MAX_CHATS
    set({ chats: [chat, ...state.chats].slice(0, MAX_CHATS), activeId: chat.id });
  }
  const id = chat.id;
  const past = history(chat);
  const sessionId = chat.sessionId;
  // the chat moves to the top of the list
  const moved = { ...chat, updatedAt: Date.now(), turns: [...chat.turns, { role: "user" as const, text }, { role: "assistant" as const, parts: [], done: false, thinking: true }] };
  set({ busy: true, chats: [moved, ...state.chats.filter((c) => c.id !== id)] }, true);
  try {
    const res = await fetch(`${API}/api/agent/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sessionId, message: text, page, history: past }),
    });
    if (!res.ok || !res.body) {
      let message = `The assistant could not answer (${res.status}).`;
      try {
        const j = await res.json();
        if (typeof j.detail === "string") message = j.detail;
      } catch {
        /* keep the generic message */
      }
      handle(id, { type: "error", message });
      handle(id, { type: "done" });
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let cut;
      while ((cut = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        for (const line of chunk.split("\n")) if (line.startsWith("data: ")) handle(id, JSON.parse(line.slice(6)));
      }
    }
    const last = state.chats.find((c) => c.id === id)?.turns.at(-1);
    if (last?.role === "assistant" && !last.done) handle(id, { type: "done" });
  } catch {
    handle(id, { type: "error", message: "The connection to the assistant was lost. Please try again." });
    handle(id, { type: "done" });
  } finally {
    set({ busy: false }, true);
  }
}

/** Starts an empty chat; earlier chats stay in the list. */
export function newConversation() {
  if (state.busy) return;
  set({ activeId: null }, true);
}

export function openChat(id: string) {
  if (state.busy) return;
  set({ activeId: id }, true);
}

export function deleteChat(id: string) {
  if (state.busy && state.activeId === id) return;
  const chat = state.chats.find((c) => c.id === id);
  set({ chats: state.chats.filter((c) => c.id !== id), activeId: state.activeId === id ? null : state.activeId }, true);
  if (chat?.sessionId)
    fetch(`${API}/api/agent/reset`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session_id: chat.sessionId }) }).catch(() => {});
}

export async function getAgentStatus(): Promise<{ configured: boolean; model: string }> {
  const res = await fetch(`${API}/api/agent/status`);
  if (!res.ok) throw new Error("down");
  return res.json();
}
