import React, { createContext, useContext, useEffect, useState } from "react";

export type ChatMode = "auto" | "beginner" | "developer" | "interview";

export interface ChatSession {
  id: string;
  title: string;
  createdAt: number;
}

interface ChatContextValue {
  sessions: ChatSession[];
  activeSessionId: string | null;
  mode: ChatMode;
  setMode: (mode: ChatMode) => void;
  setActiveSession: (id: string) => void;
  createNewSession: () => string;
}

const ChatContext = createContext<ChatContextValue | undefined>(undefined);

const STORAGE_KEY = "nexusrag.chat.sessions";

function loadSessions(): { sessions: ChatSession[]; activeId: string | null } {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { sessions: [], activeId: null };
    const parsed = JSON.parse(raw) as { sessions: ChatSession[]; activeId: string | null };
    return parsed;
  } catch {
    return { sessions: [], activeId: null };
  }
}

function persist(sessions: ChatSession[], activeId: string | null) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ sessions, activeId }));
  } catch {
    // ignore
  }
}

export const ChatProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [mode, setMode] = useState<ChatMode>("auto");

  useEffect(() => {
    const { sessions: initial, activeId } = loadSessions();
    if (initial.length === 0) {
      const id = Date.now().toString();
      const first: ChatSession = { id, title: "New chat", createdAt: Date.now() };
      setSessions([first]);
      setActiveSessionId(id);
      persist([first], id);
    } else {
      setSessions(initial);
      setActiveSessionId(activeId || (initial[0]?.id ?? null));
    }
  }, []);

  useEffect(() => {
    if (sessions.length) {
      persist(sessions, activeSessionId);
    }
  }, [sessions, activeSessionId]);

  const createNewSession = () => {
    const id = Date.now().toString();
    const session: ChatSession = {
      id,
      title: "New chat",
      createdAt: Date.now(),
    };
    setSessions((prev) => [session, ...prev]);
    setActiveSessionId(id);
    persist([session, ...sessions], id);
    return id;
  };

  const setActiveSession = (id: string) => {
    setActiveSessionId(id);
  };

  const value: ChatContextValue = {
    sessions,
    activeSessionId,
    mode,
    setMode,
    setActiveSession,
    createNewSession,
  };

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
};

export function useChat() {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error("useChat must be used within ChatProvider");
  return ctx;
}
