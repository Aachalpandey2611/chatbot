import React from "react";
import { Plus, MessageSquare } from "lucide-react";
import { useChat } from "./ChatContext";
import { auth } from "../firebase";

export const Sidebar: React.FC = () => {
  const { sessions, activeSessionId, setActiveSession, createNewSession } = useChat();
  const user = auth.currentUser;

  return (
    <aside className="hidden md:flex flex-col w-64 h-full bg-black/40 border border-white/10 rounded-2xl p-3 gap-3 backdrop-blur-xl">
      <button
        type="button"
        onClick={createNewSession}
        className="flex items-center justify-center gap-2 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 transition-colors"
      >
        <Plus className="w-4 h-4" />
        New Chat
      </button>

      <div className="text-[11px] uppercase tracking-wide text-white/40 px-1 mt-1">Recent chats</div>

      <div className="flex-1 overflow-y-auto space-y-1 pr-1 scrollbar-thin scrollbar-thumb-white/10">
        {sessions.length === 0 && (
          <div className="text-xs text-white/30 px-2 py-4 text-center">No chats yet</div>
        )}
        {sessions.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setActiveSession(s.id)}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-left text-xs transition-colors ${
              s.id === activeSessionId
                ? "bg-white/10 text-white border border-white/20"
                : "text-white/60 hover:bg-white/5"
            }`}
          >
            <div className="w-7 h-7 rounded-lg bg-indigo-600/30 flex items-center justify-center">
              <MessageSquare className="w-3.5 h-3.5 text-indigo-300" />
            </div>
            <div className="flex-1 truncate">
              <div className="truncate">{s.title || "Untitled chat"}</div>
              <div className="text-[9px] text-white/30 mt-0.5">
                {new Date(s.createdAt).toLocaleDateString()}
              </div>
            </div>
          </button>
        ))}
      </div>

      <div className="border-t border-white/10 pt-3 mt-1 flex items-center gap-2 px-2 text-xs text-white/60">
        {user?.photoURL && (
          <img
            src={user.photoURL}
            alt={user.displayName || "User"}
            className="w-8 h-8 rounded-lg border border-white/20 object-cover"
          />
        )}
        <div className="flex-1 truncate">
          <div className="truncate text-[11px] font-medium">{user?.displayName || user?.email}</div>
          <div className="text-[9px] text-white/30 truncate">{user?.email}</div>
        </div>
      </div>
    </aside>
  );
};
