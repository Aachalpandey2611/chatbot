import React, { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Send, User, Bot, ThumbsUp, ThumbsDown, FileText, Loader2, History, Copy, Edit3, RefreshCw } from "lucide-react";
import { db, auth } from "../firebase";
import { collection, addDoc, query, where, orderBy, onSnapshot, limit, getDocs, Timestamp } from "firebase/firestore";
import { getEmbedding, generateResponse } from "../lib/gemini";
import { selectTopKSimilar } from "../lib/rag";
import ReactMarkdown from "react-markdown";
import { ModeSelector, ChatMode } from "./ModeSelector";
import { useChat } from "./ChatContext";

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: any;
  sources?: any[];
  feedback?: "like" | "dislike";
}

type SourceScope =
  | { kind: "all" }
  | { kind: "name"; term: string };

const detectSourceScope = (question: string): SourceScope => {
  const lower = question.toLowerCase();

  let rawTerm: string | null = null;

  // Pattern 1: "answer only from X" or "only from X"
  let m = lower.match(/(?:answer\s+)?only\s+from\s+(.+)/i);
  if (m && m[1]) {
    rawTerm = m[1];
  }

  // Pattern 2: "from X file/folder/image only"
  if (!rawTerm) {
    m = lower.match(/from\s+(.+?)\s+(?:file|folder|image|images)\s+only/i);
    if (m && m[1]) {
      rawTerm = m[1];
    }
  }

  if (!rawTerm) {
    return { kind: "all" };
  }

  let normalized = rawTerm.trim();
  normalized = normalized.replace(/[?.!]+$/g, "").trim();
  normalized = normalized.toLowerCase();

  // Map common abbreviations
  if (normalized === "imgs" || normalized === "img") {
    normalized = "images";
  }

  // Normalize slashes and quotes
  normalized = normalized.replace(/\\/g, "/").replace(/["']/g, "");

  // Remove generic words like "folder", "file", "image"
  normalized = normalized
    .replace(/\b(folder|file|files|document|doc|image|images)\b/g, "")
    .trim();

  if (!normalized) {
    return { kind: "all" };
  }

  return { kind: "name", term: normalized };
};

export const ChatInterface = () => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [mode, setMode] = useState<ChatMode>("auto");
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const { activeSessionId, setMode: setGlobalMode } = useChat();

  useEffect(() => {
    if (!auth.currentUser || !activeSessionId) return;

    const q = query(
      collection(db, "chats"),
      where("userId", "==", auth.currentUser.uid),
      where("chatId", "==", activeSessionId),
      orderBy("timestamp", "asc"),
      limit(200)
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const msgs = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as Message[];
      setMessages(msgs);
    });

    return () => unsubscribe();
  }, [activeSessionId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    setGlobalMode(mode);
  }, [mode, setGlobalMode]);

  const runAssistantForQuestion = async (userMsg: string, historyMessages: Message[]) => {
    const scope = detectSourceScope(userMsg);

    try {
      // a. Get query embedding
      const queryVector = await getEmbedding(userMsg);

      // b. Fetch chunks (in-memory for now; vector DB-ready via selectTopKSimilar)
      const chunksSnap = await getDocs(collection(db, "chunks"));
      const allChunks = chunksSnap.docs.map(doc => doc.data());

      let candidateChunks =
        scope.kind === "name"
          ? (allChunks as any[]).filter((chunk) => {
              const rawName = String(chunk.metadata?.name || "");
              let nameLower = rawName.toLowerCase();
              nameLower = nameLower.replace(/\\/g, "/");

              // Also compare without extension and without spaces
              const nameNoExt = nameLower.replace(/\.[^/.]+$/, "");
              const nameNoSpace = nameNoExt.replace(/\s+/g, "");
              const termNoSpace = scope.term.replace(/\s+/g, "");

              return (
                nameLower.includes(scope.term) ||
                nameNoExt.includes(scope.term) ||
                nameNoSpace.includes(termNoSpace)
              );
            })
          : (allChunks as any[]);

      // If user requested a specific source but nothing matches, short-circuit
      if (scope.kind === "name" && candidateChunks.length === 0) {
        await addDoc(collection(db, "chats"), {
          userId: auth.currentUser!.uid,
          chatId: activeSessionId,
          role: "assistant",
          content: "Not found in selected source.",
          timestamp: Timestamp.now(),
          sources: [],
        });
        return;
      }

      // If scoped by name and we have matches, narrow down to the single best-matching file
      let chunksForSimilarity: any[] = candidateChunks as any[];
      if (scope.kind === "name" && chunksForSimilarity.length) {
        const termNoSpace = scope.term.replace(/\s+/g, "");

        const groups = new Map<string, { chunks: any[]; score: number }>();

        for (const chunk of chunksForSimilarity) {
          const rawName = String(chunk.metadata?.name || "");
          let nameLower = rawName.toLowerCase().replace(/\\/g, "/");
          const baseWithExt = (nameLower.split("/").pop() as string) || nameLower;
          const base = baseWithExt.replace(/\.[^/.]+$/, "");
          const baseNoSpace = base.replace(/\s+/g, "");

          let score = 0;
          if (baseNoSpace === termNoSpace) {
            score = 3;
          } else if (baseNoSpace.includes(termNoSpace) || termNoSpace.includes(baseNoSpace)) {
            score = 2;
          } else if (nameLower.includes(scope.term)) {
            score = 1;
          }

          const existing = groups.get(rawName);
          if (existing) {
            existing.chunks.push(chunk);
            if (score > existing.score) existing.score = score;
          } else {
            groups.set(rawName, { chunks: [chunk], score });
          }
        }

        let bestKey: string | null = null;
        let bestScore = 0;
        for (const [key, info] of groups) {
          if (info.score > bestScore) {
            bestScore = info.score;
            bestKey = key;
          }
        }

        if (bestKey && bestScore > 0) {
          chunksForSimilarity = groups.get(bestKey)!.chunks;
        } else {
          // We couldn't confidently map the phrase to a single file
          await addDoc(collection(db, "chats"), {
            userId: auth.currentUser!.uid,
            chatId: activeSessionId,
            role: "assistant",
            content: "Not found in selected source.",
            timestamp: Timestamp.now(),
            sources: [],
          });
          return;
        }
      }

      // c. Calculate similarity and pick top K via helper
      const topChunks = selectTopKSimilar(queryVector, chunksForSimilarity as any[], {
        topK: 5,
        minScore: 0.5,
      });

      const noChunksFallback = scope.kind === "name"
        ? "Not found in selected source."
        : "I don’t know based on the provided data.";

      // If no relevant chunks found, respond with constrained fallback
      if (!topChunks.length) {
        await addDoc(collection(db, "chats"), {
          userId: auth.currentUser!.uid,
          chatId: activeSessionId,
          role: "assistant",
          content: noChunksFallback,
          timestamp: Timestamp.now(),
          sources: [],
        });
        return;
      }

      const context = topChunks.map(c => c.content).join("\n\n");
      const sources = topChunks.map(c => ({
        name: c.metadata?.name || "Unknown Source",
        page: c.metadata?.page || "N/A"
      }));

      // d. Generate response via backend (Gemini/Ollama on server)
      const history = historyMessages.slice(-10).map(m => ({ role: m.role, content: m.content }));
      const response = await generateResponse(userMsg, context, history, mode);

      // 3. Save assistant message
      await addDoc(collection(db, "chats"), {
        userId: auth.currentUser!.uid,
        chatId: activeSessionId,
        role: "assistant",
        content: response,
        timestamp: Timestamp.now(),
        sources: Array.from(new Set(sources.map(s => JSON.stringify(s)))).map(s => JSON.parse(s))
      });
    } catch (error) {
      console.error("runAssistantForQuestion error:", error);
      if (auth.currentUser && activeSessionId) {
        await addDoc(collection(db, "chats"), {
          userId: auth.currentUser.uid,
          chatId: activeSessionId,
          role: "assistant",
          content: "There was an error processing your request. Please try again later.",
          timestamp: Timestamp.now(),
          sources: [],
        });
      }
    }
  };

  const sendMessage = async () => {
    if (!input.trim() || isLoading || !auth.currentUser || !activeSessionId) return;

    const userMsg = input.trim();
    setInput("");
    setIsLoading(true);

    try {
      // 1. Save user message
      await addDoc(collection(db, "chats"), {
        userId: auth.currentUser.uid,
        chatId: activeSessionId,
        role: "user",
        content: userMsg,
        timestamp: Timestamp.now(),
      });

      await runAssistantForQuestion(userMsg, messages);
    } catch (error) {
      console.error("Chat error:", error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendMessage();
  };

  const handleKeyDown = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      await sendMessage();
    }
  };

  const handleFeedback = async (msgId: string, type: "like" | "dislike") => {
    if (!auth.currentUser) return;
    await addDoc(collection(db, "feedback"), {
      chatId: msgId,
      userId: auth.currentUser.uid,
      type,
      timestamp: Timestamp.now()
    });
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch (err) {
      console.error("Copy failed", err);
    }
  };

  const handleRegenerate = async (assistantId: string) => {
    if (!auth.currentUser || !activeSessionId || isLoading) return;

    const idx = messages.findIndex(m => m.id === assistantId);
    if (idx === -1) return;

    // Find the nearest preceding user message for this assistant
    let userIndex = -1;
    for (let i = idx - 1; i >= 0; i--) {
      if (messages[i].role === "user") {
        userIndex = i;
        break;
      }
    }

    if (userIndex === -1) {
      // Fallback: use the last user message in the thread
      userIndex = [...messages].reverse().findIndex(m => m.role === "user");
      if (userIndex !== -1) {
        userIndex = messages.length - 1 - userIndex;
      }
    }

    if (userIndex === -1) return;

    const userMsg = messages[userIndex].content;
    const historyBefore = messages.slice(0, userIndex);

    setIsLoading(true);
    try {
      await runAssistantForQuestion(userMsg, historyBefore);
    } catch (error) {
      console.error("Regenerate error:", error);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full w-full max-w-4xl mx-auto backdrop-blur-xl bg-white/5 border border-white/10 rounded-2xl overflow-hidden shadow-2xl">
      {/* Header */}
      <div className="p-4 border-b border-white/10 flex items-center justify-between bg-white/5">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-indigo-500/20 rounded-lg">
            <Bot className="w-6 h-6 text-indigo-400" />
          </div>
          <div>
            <h2 className="font-semibold text-white">Nexus AI</h2>
            <p className="text-xs text-indigo-300/60">Enterprise Knowledge Assistant</p>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <ModeSelector mode={mode} onChange={setMode} />
          <History className="w-5 h-5 text-white/40 cursor-pointer hover:text-white/80 transition-colors" />
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4 md:space-y-6 scrollbar-thin scrollbar-thumb-white/10">
        <AnimatePresence initial={false}>
          {messages.map((msg) => (
            <motion.div
              key={msg.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className={`flex gap-4 ${msg.role === "user" ? "flex-row-reverse" : ""}`}
            >
              <div className={`p-2 rounded-full h-fit ${msg.role === "user" ? "bg-indigo-600" : "bg-white/10"}`}>
                {msg.role === "user" ? <User className="w-5 h-5 text-white" /> : <Bot className="w-5 h-5 text-indigo-400" />}
              </div>
              <div className={`max-w-[72%] space-y-2 ${msg.role === "user" ? "items-end" : ""}`}>
                <div className={`p-4 rounded-2xl text-sm leading-relaxed ${
                  msg.role === "user" 
                    ? "bg-indigo-600/20 text-indigo-50 border border-indigo-500/30 rounded-tr-none" 
                    : "bg-white/5 text-white/90 border border-white/10 rounded-tl-none"
                }`}>
                  <div className="markdown-body">
                    <ReactMarkdown>
                      {msg.content}
                    </ReactMarkdown>
                  </div>
                </div>
                
                {msg.sources && msg.sources.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-2">
                    {msg.sources.map((src, i) => (
                      <div key={i} className="flex items-center gap-1.5 px-2 py-1 bg-white/5 border border-white/10 rounded-md text-[10px] text-white/40">
                        <FileText className="w-3 h-3" />
                        <span>{src.name}</span>
                        {src.page !== "N/A" && <span>• p.{src.page}</span>}
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-3 mt-1 text-[11px] text-white/30">
                  {msg.role === "user" && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.content)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-white/10 transition-colors"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setInput(msg.content)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-white/10 transition-colors"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>Edit &amp; resend</span>
                      </button>
                    </>
                  )}

                  {msg.role === "assistant" && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.content)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-white/10 transition-colors"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRegenerate(msg.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-white/10 transition-colors"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Regenerate</span>
                      </button>
                      <div className="flex gap-2 ml-auto">
                        <button onClick={() => handleFeedback(msg.id, "like")} className="p-1 hover:text-indigo-400 text-white/20 transition-colors">
                          <ThumbsUp className="w-3 h-3" />
                        </button>
                        <button onClick={() => handleFeedback(msg.id, "dislike")} className="p-1 hover:text-red-400 text-white/20 transition-colors">
                          <ThumbsDown className="w-3 h-3" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
        {isLoading && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex gap-4">
            <div className="p-2 rounded-full bg-white/10 h-fit">
              <Bot className="w-5 h-5 text-indigo-400" />
            </div>
            <div className="p-4 bg-white/5 border border-white/10 rounded-2xl rounded-tl-none flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
              <span className="text-xs text-white/40">Nexus is thinking...</span>
            </div>
          </motion.div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <form onSubmit={handleSubmit} className="p-4 bg-white/5 border-t border-white/10">
        <div className="relative flex items-center">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask anything about your company data..."
            className="w-full bg-white/5 border border-white/10 rounded-xl py-3 pl-4 pr-12 text-sm text-white placeholder:text-white/20 focus:outline-none focus:border-indigo-500/50 transition-colors"
          />
          <button
            type="submit"
            disabled={isLoading || !input.trim()}
            className="absolute right-2 p-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg text-white transition-colors"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
        <p className="mt-2 text-[10px] text-center text-white/20">
          Nexus uses Retrieval-Augmented Generation. Responses are grounded in your documents.
        </p>
      </form>
    </div>
  );
};
