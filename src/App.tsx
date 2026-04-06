import React, { useState, useEffect } from "react";
import { auth, db } from "./firebase";
import { signInWithPopup, GoogleAuthProvider, onAuthStateChanged, signOut } from "firebase/auth";
import { doc, getDoc, setDoc, Timestamp } from "firebase/firestore";
import { motion, AnimatePresence } from "framer-motion";
import { LogIn, LogOut, Shield, MessageSquare, Database, Loader2, Globe } from "lucide-react";
import { ChatInterface } from "./components/ChatInterface";
import { AdminPanel } from "./components/AdminPanel";
import { Scene3D } from "./components/Scene3D";
import { Sidebar } from "./components/Sidebar";
import { ChatProvider } from "./components/ChatContext";

export default function App() {
  const [user, setUser] = useState<any>(null);
  const [role, setRole] = useState<"admin" | "user" | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"chat" | "admin">("chat");

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (u) => {
      if (u) {
        setUser(u);
        // Fetch or create user profile
        const userDoc = await getDoc(doc(db, "users", u.uid));
        if (userDoc.exists()) {
          setRole(userDoc.data().role);
        } else {
          // Default role is user, unless it's the admin email
          const newRole = u.email === "aachalpandey2611@gmail.com" ? "admin" : "user";
          await setDoc(doc(db, "users", u.uid), {
            uid: u.uid,
            email: u.email,
            role: newRole,
            displayName: u.displayName,
            photoURL: u.photoURL,
            createdAt: Timestamp.now()
          });
          setRole(newRole);
        }
      } else {
        setUser(null);
        setRole(null);
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const handleLogin = async () => {
    const provider = new GoogleAuthProvider();
    try {
      await signInWithPopup(auth, provider);
    } catch (error) {
      console.error("Login error:", error);
    }
  };

  const handleLogout = () => signOut(auth);

  if (loading) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#0a0a0a]">
        <Loader2 className="w-8 h-8 animate-spin text-indigo-500" />
      </div>
    );
  }

  return (
    <div className="min-h-screen text-white font-sans selection:bg-indigo-500/30">
      <Scene3D />

      {!user ? (
        <div className="h-screen flex flex-col items-center justify-center p-6 text-center">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="max-w-md space-y-8 backdrop-blur-2xl bg-white/5 border border-white/10 p-12 rounded-3xl shadow-2xl"
          >
            <div className="space-y-4">
              <div className="w-20 h-20 bg-indigo-600 rounded-2xl mx-auto flex items-center justify-center shadow-lg shadow-indigo-500/20">
                <Globe className="w-10 h-10 text-white" />
              </div>
              <h1 className="text-4xl font-bold tracking-tight">NexusRAG</h1>
              <p className="text-indigo-200/60 text-sm leading-relaxed">
                Enterprise-grade AI knowledge assistant. Secure, grounded, and intelligent document querying.
              </p>
            </div>
            
            <button
              onClick={handleLogin}
              className="w-full py-4 bg-white text-black font-bold rounded-xl flex items-center justify-center gap-3 hover:bg-white/90 transition-all active:scale-95"
            >
              <LogIn className="w-5 h-5" />
              Continue with Google
            </button>
            
            <p className="text-[10px] text-white/20 uppercase tracking-widest">
              Powered by Gemini & Firebase
            </p>
          </motion.div>
        </div>
      ) : (
        <ChatProvider>
          <div className="h-screen flex flex-col max-w-7xl mx-auto px-4 md:px-8 py-4 gap-4">
            <div className="flex flex-1 gap-4 min-h-0">
              <Sidebar />

              <div className="flex flex-col flex-1 min-w-0">
                {/* Navbar */}
                <header className="flex items-center justify-between backdrop-blur-xl bg-white/5 border border-white/10 px-4 py-3 rounded-2xl shadow-lg">
            <div className="flex items-center gap-4">
              <div className="w-10 h-10 bg-indigo-600 rounded-xl flex items-center justify-center">
                <Globe className="w-6 h-6" />
              </div>
              <div>
                <h1 className="font-bold text-lg leading-none">NexusRAG</h1>
                <p className="text-[10px] text-indigo-300/60 uppercase tracking-wider mt-1">Enterprise Portal</p>
              </div>
            </div>

                <div className="flex items-center gap-6">
              <nav className="hidden md:flex items-center gap-1 bg-white/5 p-1 rounded-xl border border-white/10">
                <button
                  onClick={() => setActiveTab("chat")}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-2 ${
                    activeTab === "chat" ? "bg-indigo-600 text-white shadow-lg shadow-indigo-500/20" : "text-white/40 hover:text-white/80"
                  }`}
                >
                  <MessageSquare className="w-4 h-4" />
                  Chat
                </button>
                {role === "admin" && (
                  <button
                    onClick={() => setActiveTab("admin")}
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-2 ${
                      activeTab === "admin" ? "bg-indigo-600 text-white shadow-lg shadow-indigo-500/20" : "text-white/40 hover:text-white/80"
                    }`}
                  >
                    <Database className="w-4 h-4" />
                    Admin
                  </button>
                )}
              </nav>

                  <div className="flex items-center gap-4">
                    <div className="text-right hidden sm:block">
                      <p className="text-sm font-medium text-white/90">{user.displayName}</p>
                      <div className="flex items-center justify-end gap-1.5">
                        <Shield className={`w-3 h-3 ${role === "admin" ? "text-amber-400" : "text-emerald-400"}`} />
                        <span className="text-[10px] uppercase font-bold text-white/40">{role}</span>
                      </div>
                    </div>
                    <button onClick={handleLogout} className="p-2 hover:bg-red-500/20 hover:text-red-400 rounded-lg text-white/40 transition-colors">
                      <LogOut className="w-5 h-5" />
                    </button>
                  </div>
            </div>
                </header>

                {/* Main Content */}
                <main className="flex-1 grid grid-cols-1 mt-3 min-h-0">
                  <AnimatePresence mode="wait">
                    {activeTab === "chat" ? (
                      <motion.div
                        key="chat"
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.95 }}
                        transition={{ duration: 0.2 }}
                        className="h-full"
                      >
                        <ChatInterface />
                      </motion.div>
                    ) : (
                      <motion.div
                        key="admin"
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.95 }}
                        transition={{ duration: 0.2 }}
                        className="max-w-4xl mx-auto w-full h-full"
                      >
                        <AdminPanel />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </main>

                <footer className="text-center py-2 text-[10px] text-white/30">
                  <p className="uppercase tracking-[0.2em]">NexusRAG v1.0 • Secure Enterprise AI</p>
                </footer>
              </div>
            </div>
          </div>
        </ChatProvider>
      )}
    </div>
  );
}
