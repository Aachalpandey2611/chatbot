import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Upload, File, CheckCircle, AlertCircle, Loader2, Database, Trash2, RefreshCw, Shield } from "lucide-react";
import { db, auth } from "../firebase";
import { collection, addDoc, query, orderBy, onSnapshot, deleteDoc, doc, Timestamp, writeBatch, updateDoc } from "firebase/firestore";
import { getEmbeddings } from "../lib/gemini";
import { chunkText } from "../lib/rag";

interface Document {
  id: string;
  name: string;
  type: string;
  uploadedAt: any;
  status: "processing" | "indexed" | "error";
}

export const AdminPanel = () => {
  const [files, setFiles] = useState<File[] | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [documents, setDocuments] = useState<Document[]>([]);
  const [progress, setProgress] = useState(0);
  const [processedFiles, setProcessedFiles] = useState(0);
  const [currentStep, setCurrentStep] = useState<string>("");

  useEffect(() => {
    const q = query(collection(db, "documents"), orderBy("uploadedAt", "desc"));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      setDocuments(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })) as Document[]);
    });
    return () => unsubscribe();
  }, []);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!files || files.length === 0 || !auth.currentUser) return;

    setIsUploading(true);
    setProgress(0);
    setProcessedFiles(0);

    const filesToProcess = [...files];
    const totalFiles = filesToProcess.length;

    const processFile = async (file: File, index: number) => {
      const fullPath = (file as any).webkitRelativePath || file.name;
      let docRef: any = null;
      try {
        setCurrentStep(`Extracting: ${fullPath}`);
        // 1. Create document entry
        docRef = await addDoc(collection(db, "documents"), {
          name: fullPath,
          type: file.type,
          uploadedAt: Timestamp.now(),
          uploadedBy: auth.currentUser!.uid,
          status: "processing"
        });

        // 2. Parse file on backend (same-origin API)
        const formData = new FormData();
        formData.append("file", file);
        const headers: HeadersInit = {};
        if (auth.currentUser?.uid) {
          headers["x-user-id"] = auth.currentUser.uid;
        }
        const response = await fetch("/api/parse", {
          method: "POST",
          headers,
          body: formData
        });
        const { text, metadata } = await response.json();

        setCurrentStep(`Chunking: ${fullPath}`);
        // 3. Chunk and batch-embed
        const chunks = chunkText(text);

        setCurrentStep(`Embedding: ${fullPath}`);
        const embeddings = chunks.length ? await getEmbeddings(chunks) : [];

        const batch = writeBatch(db);
        setCurrentStep(`Storing: ${fullPath}`);

        if (chunks.length) {
          for (let j = 0; j < chunks.length; j++) {
            const chunkTextContent = chunks[j];
            const embedding = embeddings[j];

            const chunkRef = doc(collection(db, "chunks"));
            batch.set(chunkRef, {
              docId: docRef.id,
              content: chunkTextContent,
              embedding,
              metadata: {
                name: fullPath,
                page: metadata.pages ? Math.floor(j / (chunks.length / metadata.pages)) + 1 : "N/A"
              }
            });
          }

          await batch.commit();
        }

        // 4. Update status to indexed
        await updateDoc(doc(db, "documents", docRef.id), {
          status: "indexed"
        });
      } catch (error) {
        console.error("Upload error:", error);
        try {
          if (docRef) {
            await updateDoc(doc(db, "documents", docRef.id), {
              status: "error"
            });
          }
        } catch (statusError) {
          console.error("Failed to update document status after error:", statusError);
        }
      } finally {
        setProcessedFiles((prev) => prev + 1);
        setProgress(Math.round(((index + 1) / totalFiles) * 100));
      }
    };

    await Promise.all(filesToProcess.map((file, index) => processFile(file, index)));

    setIsUploading(false);
    setFiles(null);
    setCurrentStep("");
  };

  const handleDelete = async (docId: string) => {
    // In a real app, also delete chunks. Here we just delete the doc entry.
    await deleteDoc(doc(db, "documents", docId));
  };

  return (
    <div className="p-6 space-y-8 backdrop-blur-xl bg-white/5 border border-white/10 rounded-2xl shadow-2xl">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-indigo-500/20 rounded-lg">
            <Database className="w-6 h-6 text-indigo-400" />
          </div>
          <div>
            <h2 className="font-semibold text-white">Admin Knowledge Base</h2>
            <p className="text-xs text-indigo-300/60">Manage and index enterprise documents</p>
          </div>
        </div>
        <button className="p-2 hover:bg-white/5 rounded-lg text-white/40 hover:text-white/80 transition-colors">
          <RefreshCw className="w-5 h-5" />
        </button>
      </div>

      {/* Upload Section */}
      <form onSubmit={handleUpload} className="space-y-4">
        <div className="relative group">
          <input
            type="file"
            multiple
            onChange={(e) => setFiles(e.target.files ? Array.from(e.target.files) : null)}
            ref={(el) => {
              if (el) {
                (el as any).webkitdirectory = true;
                (el as any).directory = true;
              }
            }}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
          />
          <div className="border-2 border-dashed border-white/10 group-hover:border-indigo-500/50 rounded-xl p-8 flex flex-col items-center justify-center gap-4 transition-colors bg-white/5">
            <div className="p-4 bg-indigo-500/10 rounded-full">
              <Upload className="w-8 h-8 text-indigo-400" />
            </div>
            <div className="text-center">
              <p className="text-sm text-white/80 font-medium">
                {files ? `${files.length} items selected` : "Click or drag folders or files to upload"}
              </p>
              <p className="text-xs text-white/40 mt-1">PDF, Excel, CSV, JSON, TXT supported</p>
            </div>
          </div>
        </div>

        {/* Security & Privacy Section */}
        <div className="p-4 bg-indigo-500/10 border border-indigo-500/20 rounded-xl flex items-start gap-3">
          <Shield className="w-5 h-5 text-indigo-400 mt-0.5" />
          <div className="space-y-1">
            <h4 className="text-xs font-bold text-indigo-200">Corporate Privacy & Security</h4>
            <p className="text-[10px] text-indigo-200/60 leading-relaxed">
              Your data is stored in a private, encrypted Firestore instance. It is <strong>never</strong> shared with the public internet or used to train public AI models. All queries are grounded strictly in your uploaded documents.
            </p>
          </div>
        </div>

        {isUploading && (
          <div className="space-y-2">
            <div className="flex justify-between text-xs text-white/60">
              <span>
                {processedFiles}/{files?.length ?? 0} files • {currentStep || "Indexing Knowledge..."}
              </span>
              <span>{progress}%</span>
            </div>
            <div className="h-1.5 w-full bg-white/5 rounded-full overflow-hidden">
              <motion.div
                className="h-full bg-indigo-500"
                initial={{ width: 0 }}
                animate={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        <button
          type="submit"
          disabled={!files || isUploading}
          className="w-full py-3 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl text-sm font-semibold text-white transition-colors flex items-center justify-center gap-2"
        >
          {isUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Database className="w-4 h-4" />}
          {isUploading ? "Processing Documents..." : "Index Knowledge Base"}
        </button>
      </form>

      {/* Document List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-white/40 uppercase tracking-wider">Indexed Documents</h3>
          <div className="group relative">
            <AlertCircle className="w-4 h-4 text-white/20 cursor-help" />
            <div className="absolute right-0 bottom-full mb-2 w-64 p-3 bg-[#1a1a1a] border border-white/10 rounded-xl shadow-2xl opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-50">
              <h4 className="text-[10px] font-bold text-indigo-400 uppercase mb-1">Format Guide</h4>
              <p className="text-[10px] text-white/60 leading-relaxed">
                Upload PDFs, Excels, CSVs, or JSON files. Note: <strong>.msi</strong> files are installers and cannot be indexed directly. Please extract any documentation or data from them into PDF or Text before uploading.
              </p>
            </div>
          </div>
        </div>
        <div className="space-y-2 max-h-[300px] overflow-y-auto pr-2 scrollbar-thin scrollbar-thumb-white/10">
          <AnimatePresence>
            {documents.map((doc) => (
              <motion.div
                key={doc.id}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 10 }}
                className="flex items-center justify-between p-3 bg-white/5 border border-white/10 rounded-xl group hover:border-white/20 transition-colors"
              >
                <div className="flex items-center gap-3">
                  <File className="w-5 h-5 text-indigo-400" />
                  <div>
                    <p className="text-sm text-white/90 font-medium truncate max-w-[200px]">{doc.name}</p>
                    <p className="text-[10px] text-white/40">
                      {new Date(doc.uploadedAt?.toDate()).toLocaleDateString()}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-4">
                  <div className="flex items-center gap-1.5">
                    {doc.status === "indexed" ? (
                      <CheckCircle className="w-4 h-4 text-emerald-400" />
                    ) : doc.status === "processing" ? (
                      <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-red-400" />
                    )}
                    <span className={`text-[10px] font-medium uppercase ${
                      doc.status === "indexed" ? "text-emerald-400" : "text-indigo-400"
                    }`}>
                      {doc.status}
                    </span>
                  </div>
                  <button
                    onClick={() => handleDelete(doc.id)}
                    className="p-1.5 text-white/20 hover:text-red-400 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
          {documents.length === 0 && (
            <div className="text-center py-8 text-white/20">
              <Database className="w-12 h-12 mx-auto mb-2 opacity-10" />
              <p className="text-sm italic">No documents indexed yet</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
