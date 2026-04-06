import express from "express";
import cors from "cors";
import { createServer as createViteServer } from "vite";
import path from "path";
import multer from "multer";
import os from "os";
import fs from "fs";
import { promisify } from "util";
import { execFile } from "child_process";
// @ts-ignore pdf-parse has no typed default export in ESM
import * as pdf from "pdf-parse";
import * as xlsx from "xlsx";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";
import { attachRequestMeta, errorHandler, logger, requestLogger, RequestWithMeta } from "./src/server/logger.ts";
import { createRateLimiter } from "./src/server/rateLimit.ts";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const execFileAsync = promisify(execFile);

const UNANSWERABLE_MESSAGE = "I don’t know based on the provided data.";

const MAX_UPLOAD_SIZE_MB = Number(process.env.MAX_UPLOAD_SIZE_MB || "25");
const MAX_UPLOAD_BYTES = MAX_UPLOAD_SIZE_MB * 1024 * 1024;
const MAX_PROMPT_LENGTH = Number(process.env.MAX_PROMPT_LENGTH || "4000");
const RATE_LIMIT_PER_MINUTE = Number(process.env.RATE_LIMIT_PER_MINUTE || "60");

const ALLOWED_MIME_TYPES = new Set<string>([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "text/csv",
  "application/json",
  "text/plain",
]);

async function runOcrOnBuffer(buffer: Buffer, extension: string): Promise<string> {
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "nexusrag-ocr-"));
  const tmpPath = path.join(tmpDir, `input${extension}`);

  try {
    await fs.promises.writeFile(tmpPath, buffer);
    const pythonCmd = process.env.OCR_PYTHON_CMD || "python";
    const scriptPath = path.join(__dirname, "ocr_extract.py");

    const { stdout } = await execFileAsync(pythonCmd, [scriptPath, tmpPath], {
      maxBuffer: 50 * 1024 * 1024,
    });

    try {
      const parsed = JSON.parse(stdout.toString());
      if (parsed && typeof parsed.text === "string") {
        return parsed.text;
      }
    } catch {
      return stdout.toString();
    }

    return "";
  } finally {
    try {
      await fs.promises.unlink(tmpPath);
    } catch {}
    try {
      await fs.promises.rmdir(tmpDir);
    } catch {}
  }
}

function getPortFromArgs(defaultPort: number): number {
  const envPort = process.env.PORT;
  if (envPort && !Number.isNaN(Number(envPort))) {
    return Number(envPort);
  }

  const idx = process.argv.indexOf("--port");
  if (idx !== -1 && process.argv[idx + 1] && !Number.isNaN(Number(process.argv[idx + 1] as any))) {
    return Number(process.argv[idx + 1]);
  }

  return defaultPort;
}

async function startServer() {
  const app = express();
  const PORT = getPortFromArgs(3000);

  app.use(cors());
  app.use(express.json({ limit: "50mb" }));

   app.use(attachRequestMeta);
   app.use(requestLogger);

  const rateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: RATE_LIMIT_PER_MINUTE,
  });

  app.use(rateLimiter);

  app.use((req: RequestWithMeta, res, next) => {
    if (req.path.startsWith("/api/") && !req.userId) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    next();
  });

  const upload = multer({ storage: multer.memoryStorage() });

  // --- Model configuration ---
  const apiKey = process.env.GEMINI_API_KEY;
  const useOllama = process.env.USE_OLLAMA === "true";
  const ollamaBaseUrl = process.env.OLLAMA_BASE_URL || "http://localhost:11434";
  const ollamaChatModel = process.env.OLLAMA_CHAT_MODEL || "llama3.1";
  const ollamaEmbedModel = process.env.OLLAMA_EMBED_MODEL || "nomic-embed-text";

  if (!useOllama && !apiKey) {
    logger.warn("GEMINI_API_KEY is not set and USE_OLLAMA is not true. /api/embed and /api/chat will fail.");
  }

  const ai = !useOllama && apiKey ? new GoogleGenAI({ apiKey }) : null;

  // API: Parse Document
  app.post("/api/parse", upload.single("file"), async (req: any, res: any) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "No file uploaded" });
      }

      const { buffer, originalname, mimetype } = req.file;

      if (buffer.length > MAX_UPLOAD_BYTES) {
        logger.warn("Uploaded file exceeds maximum allowed size", {
          requestId: (req as RequestWithMeta).requestId,
          userId: (req as RequestWithMeta).userId,
          fileName: originalname,
          size: buffer.length,
        });
        return res.status(400).json({ error: `File too large. Maximum allowed size is ${MAX_UPLOAD_SIZE_MB}MB.` });
      }

      const isAllowedType = ALLOWED_MIME_TYPES.has(mimetype) || mimetype.startsWith("image/");
      if (!isAllowedType) {
        logger.warn("Blocked unsupported file type", {
          requestId: (req as RequestWithMeta).requestId,
          userId: (req as RequestWithMeta).userId,
          fileName: originalname,
          mimetype,
        });
        return res.status(400).json({ error: "Unsupported file type." });
      }
      let text = "";
      let metadata: any = { name: originalname, type: mimetype };

      if (mimetype === "application/pdf") {
        const pdfParse: any = (pdf as any).default ?? (pdf as any);
        const data = await pdfParse(buffer);
        text = data.text || "";
        metadata.pages = data.numpages;

        if (!text.trim()) {
          try {
            const ocrText = await runOcrOnBuffer(buffer, ".pdf");
            if (ocrText && ocrText.trim()) {
              text = ocrText;
            }
          } catch (ocrError) {
            console.error("OCR fallback for PDF failed:", ocrError);
          }
        }
      } else if (mimetype.startsWith("image/")) {
        try {
          const ocrText = await runOcrOnBuffer(buffer, ".png");
          text = ocrText || "";
          metadata.pages = 1;
        } catch (ocrError) {
          console.error("OCR for image failed:", ocrError);
          text = "";
        }
      } else if (
        mimetype === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
        mimetype === "application/vnd.ms-excel" ||
        mimetype === "text/csv"
      ) {
        const workbook = xlsx.read(buffer, { type: "buffer" });
        const sheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[sheetName];
        text = xlsx.utils.sheet_to_txt(sheet);
      } else if (mimetype === "application/json") {
        text = buffer.toString("utf-8");
      } else {
        text = buffer.toString("utf-8");
      }

      res.json({ text, metadata });
    } catch (error: any) {
      logger.error("/api/parse error", {
        requestId: (req as RequestWithMeta).requestId,
        userId: (req as RequestWithMeta).userId,
        error: error?.message ?? String(error),
        stack: error?.stack,
      });
      res.status(500).json({ error: "Failed to parse document. Please try again later." });
    }
  });

  // API: Get text embedding (Gemini or Ollama)
  app.post("/api/embed", async (req, res) => {
    try {
      const { text } = req.body as { text?: string };
      if (!text || typeof text !== "string" || !text.trim()) {
        return res.status(400).json({ error: "Missing 'text' in request body" });
      }

      if (text.length > MAX_PROMPT_LENGTH) {
        logger.warn("/api/embed text too long", {
          requestId: (req as RequestWithMeta).requestId,
          userId: (req as RequestWithMeta).userId,
          length: text.length,
        });
        return res.status(400).json({ error: "Text is too long for embedding." });
      }

      if (useOllama) {
        const resp = await fetch(`${ollamaBaseUrl}/api/embeddings`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: ollamaEmbedModel, prompt: text }),
        });

        if (!resp.ok) {
          const errorText = await resp.text();
          logger.error("Ollama embeddings failed", {
            requestId: (req as RequestWithMeta).requestId,
            userId: (req as RequestWithMeta).userId,
            status: resp.status,
            body: errorText,
          });
          return res.status(500).json({ error: "Failed to compute embedding. Please try again later." });
        }

        const data = await resp.json();
        return res.json({ embedding: data.embedding });
      }

      if (!ai) {
        logger.error("/api/embed missing GEMINI_API_KEY", {
          requestId: (req as RequestWithMeta).requestId,
          userId: (req as RequestWithMeta).userId,
        });
        return res.status(500).json({ error: "Embedding service is not configured on the server." });
      }

      const result = await ai.models.embedContent({
        model: "gemini-embedding-2-preview",
        contents: [text],
      });

      const embedding = result.embeddings?.[0]?.values;
      if (!embedding) {
        logger.error("/api/embed empty embedding from provider", {
          requestId: (req as RequestWithMeta).requestId,
          userId: (req as RequestWithMeta).userId,
        });
        return res.status(500).json({ error: "Failed to compute embedding." });
      }

      res.json({ embedding });
    } catch (error: any) {
      logger.error("/api/embed error", {
        requestId: (req as RequestWithMeta).requestId,
        userId: (req as RequestWithMeta).userId,
        error: error?.message ?? String(error),
        stack: error?.stack,
      });
      res.status(500).json({ error: "Failed to compute embedding. Please try again later." });
    }
  });

  // API: Get batched text embeddings (Gemini or Ollama)
  app.post("/api/embed-batch", async (req, res) => {
    try {
      const { texts } = req.body as { texts?: string[] };
      if (!Array.isArray(texts) || texts.length === 0) {
        return res.status(400).json({ error: "Missing 'texts' array in request body" });
      }

      if (texts.length > 256) {
        logger.warn("/api/embed-batch too many texts", {
          requestId: (req as RequestWithMeta).requestId,
          userId: (req as RequestWithMeta).userId,
          count: texts.length,
        });
        return res.status(400).json({ error: "Too many texts for a single batch." });
      }

      const sanitizedTexts = texts.map((t) => (typeof t === "string" ? t : "").trim()).filter(Boolean);
      if (sanitizedTexts.length === 0) {
        return res.status(400).json({ error: "No valid texts provided for embedding." });
      }

      if (useOllama) {
        const allEmbeddings: number[][] = [];
        for (const t of sanitizedTexts) {
          const resp = await fetch(`${ollamaBaseUrl}/api/embeddings`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model: ollamaEmbedModel, prompt: t }),
          });

          if (!resp.ok) {
            const errorText = await resp.text();
            logger.error("Ollama batch embeddings failed", {
              requestId: (req as RequestWithMeta).requestId,
              userId: (req as RequestWithMeta).userId,
              status: resp.status,
              body: errorText,
            });
            return res.status(500).json({ error: "Failed to compute embeddings. Please try again later." });
          }

          const data = await resp.json();
          allEmbeddings.push(data.embedding as number[]);
        }

        return res.json({ embeddings: allEmbeddings });
      }

      if (!ai) {
        logger.error("/api/embed-batch missing GEMINI_API_KEY", {
          requestId: (req as RequestWithMeta).requestId,
          userId: (req as RequestWithMeta).userId,
        });
        return res.status(500).json({ error: "Embedding service is not configured on the server." });
      }

      const result = await ai.models.embedContent({
        model: "gemini-embedding-2-preview",
        contents: sanitizedTexts,
      });

      const embeddings = result.embeddings?.map((e: any) => e.values as number[]);
      if (!embeddings || embeddings.length !== sanitizedTexts.length) {
        logger.error("/api/embed-batch incomplete embeddings from provider", {
          requestId: (req as RequestWithMeta).requestId,
          userId: (req as RequestWithMeta).userId,
          expected: sanitizedTexts.length,
          received: embeddings ? embeddings.length : 0,
        });
        return res.status(500).json({ error: "Failed to compute all embeddings." });
      }

      res.json({ embeddings });
    } catch (error: any) {
      logger.error("/api/embed-batch error", {
        requestId: (req as RequestWithMeta).requestId,
        userId: (req as RequestWithMeta).userId,
        error: error?.message ?? String(error),
        stack: error?.stack,
      });
      res.status(500).json({ error: "Failed to compute embeddings. Please try again later." });
    }
  });

  function formatAnswerFromJson(
    mode: "auto" | "beginner" | "developer" | "interview",
    data: any
  ): string {
    try {
      if (!data || typeof data !== "object") return UNANSWERABLE_MESSAGE;

      if (mode === "beginner") {
        const simple: string[] = Array.isArray(data.simple_explanation) ? data.simple_explanation : [];
        const steps: string[] = Array.isArray(data.steps) ? data.steps : [];
        const example: string = typeof data.example === "string" ? data.example : "";

        let out = "## Simple Explanation\n";
        for (const line of simple) {
          out += `- ${line}\n`;
        }
        out += "\n## Steps\n";
        for (const step of steps) {
          out += `- ${step}\n`;
        }
        out += "\n## Example\n";
        if (example) {
          out += `- ${example}`;
        }
        return out.trim() || UNANSWERABLE_MESSAGE;
      }

      if (mode === "developer") {
        const overview: string = typeof data.overview === "string" ? data.overview : "";
        const components: string[] = Array.isArray(data.components) ? data.components : [];
        const flow: string[] = Array.isArray(data.flow) ? data.flow : [];
        const keyLogic: string[] = Array.isArray(data.key_logic) ? data.key_logic : [];

        let out = "## Overview\n";
        if (overview) out += `${overview}\n`;

        out += "\n## Components Involved\n";
        for (const c of components) {
          out += `- ${c}\n`;
        }

        out += "\n## Flow\n";
        flow.forEach((step, idx) => {
          out += `${idx + 1}. ${step}\n`;
        });

        out += "\n## Key Logic\n";
        for (const k of keyLogic) {
          out += `- ${k}\n`;
        }

        return out.trim() || UNANSWERABLE_MESSAGE;
      }

      if (mode === "interview") {
        const definition: string = typeof data.definition === "string" ? data.definition : "";
        const keyPoints: string[] = Array.isArray(data.key_points) ? data.key_points : [];
        const flow: string[] = Array.isArray(data.flow) ? data.flow : [];

        let out = "## Definition\n";
        if (definition) out += `${definition}\n`;

        out += "\n## Key Points\n";
        for (const p of keyPoints) {
          out += `- ${p}\n`;
        }

        out += "\n## Flow\n";
        flow.forEach((step, idx) => {
          out += `${idx + 1}. ${step}\n`;
        });

        return out.trim() || UNANSWERABLE_MESSAGE;
      }

      // auto (balanced)
      const simple: string = typeof data.simple_explanation === "string" ? data.simple_explanation : "";
      const flow: string[] = Array.isArray(data.flow) ? data.flow : [];
      const keyPoints: string[] = Array.isArray(data.key_points) ? data.key_points : [];

      let out = "## Simple Explanation\n";
      if (simple) out += `${simple}\n`;

      out += "\n## Step-by-step Flow\n";
      flow.forEach((step, idx) => {
        out += `${idx + 1}. ${step}\n`;
      });

      out += "\n## Key Points\n";
      for (const p of keyPoints) {
        out += `- ${p}\n`;
      }

      return out.trim() || UNANSWERABLE_MESSAGE;
    } catch {
      return UNANSWERABLE_MESSAGE;
    }
  }

  // API: Generate chat response (Gemini or Ollama) using provided context + history
  app.post("/api/chat", async (req, res) => {
    try {
      const { prompt, context, history, mode } = req.body as {
        prompt?: string;
        context?: string;
        history?: { role: string; content: string }[];
        mode?: "auto" | "beginner" | "developer" | "interview";
      };

      if (!prompt || typeof prompt !== "string") {
        return res.status(400).json({ error: "Missing 'prompt' in request body" });
      }

      if (prompt.length > MAX_PROMPT_LENGTH) {
        logger.warn("/api/chat prompt too long", {
          requestId: (req as RequestWithMeta).requestId,
          userId: (req as RequestWithMeta).userId,
          length: prompt.length,
        });
        return res.status(400).json({ error: "Prompt is too long." });
      }

      const safeContext = typeof context === "string" ? context : "";
      const safeHistory = Array.isArray(history) ? history : [];
      const safeMode = (mode ?? "auto") as "auto" | "beginner" | "developer" | "interview";

      if (!safeContext.trim()) {
        return res.json({ text: UNANSWERABLE_MESSAGE });
      }

      let modeGuidance: string;
      switch (safeMode) {
        case "beginner":
          modeGuidance = `BEGINNER MODE (VERY SIMPLE)
Return ONLY valid JSON (no Markdown, no explanations) with this exact shape:
{
  "simple_explanation": ["short sentence 1", "short sentence 2"],
  "steps": ["step 1", "step 2", "step 3"],
  "example": "one real-life analogy in a single short sentence"
}
- Use only simple, everyday language.
- Do NOT use technical terms like OCS, SAP HANA, routing, cache, API gateway, etc.`;
          break;
        case "developer":
          modeGuidance = `DEVELOPER MODE (TECHNICAL)
Return ONLY valid JSON with this exact shape:
{
  "overview": "2-3 sentence technical summary",
  "components": ["component 1", "component 2"],
  "flow": ["technical step 1", "technical step 2"],
  "key_logic": ["rule or edge case 1", "rule or edge case 2"]
}`;
          break;
        case "interview":
          modeGuidance = `INTERVIEW MODE (CRISP)
Return ONLY valid JSON with this exact shape:
{
  "definition": "1-2 line definition",
  "key_points": ["key point 1", "key point 2"],
  "flow": ["short step 1", "short step 2"]
}`;
          break;
        default:
          modeGuidance = `AUTO MODE (BALANCED)
Return ONLY valid JSON with this exact shape:
{
  "simple_explanation": "short balanced explanation",
  "flow": ["step 1", "step 2", "step 3"],
  "key_points": ["key point 1", "key point 2"]
}`;
      }

      const systemInstruction = `You are an Enterprise Telecom Knowledge Assistant that answers strictly from the provided documentation context.

CRITICAL RULES
- Use ONLY the provided context. If the answer is not clearly supported by the context, reply exactly with this JSON: {"unanswerable": true}.
- Never invent APIs, parameters, or flows.
- Assume the domain is telecom (e.g., balance inquiry, charging, routing).
- ALWAYS rewrite; never copy long spans of text verbatim from context.

OUTPUT FORMAT
- You MUST respond with a single valid JSON object and nothing else (no Markdown, no commentary, no backticks).
- The JSON schema depends on the current mode.
- Current mode: ${safeMode}
${modeGuidance}

CONTEXT (SOURCE OF TRUTH)
Use ONLY the information below to answer. Do not use the internet or outside knowledge.

${safeContext}`;

      if (useOllama) {
        const messages = [
          {
            role: "system",
            content: systemInstruction,
          },
          ...safeHistory.map((h) => ({
            role: h.role === "assistant" ? "assistant" : "user",
            content: h.content,
          })),
          { role: "user", content: prompt },
        ];

        const resp = await fetch(`${ollamaBaseUrl}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: ollamaChatModel,
            messages,
            stream: false,
            options: { temperature: 0.7 },
          }),
        });

        if (!resp.ok) {
          return res.status(500).json({ error: `Ollama chat failed: ${await resp.text()}` });
        }

        const data = await resp.json();
        const raw = data.message?.content;
        if (!raw || typeof raw !== "string") {
          return res.json({ text: UNANSWERABLE_MESSAGE });
        }

        try {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.unanswerable) {
            return res.json({ text: UNANSWERABLE_MESSAGE });
          }
          const formatted = formatAnswerFromJson(safeMode, parsed);
          return res.json({ text: formatted });
        } catch {
          // Fallback to raw text if JSON parsing fails
          return res.json({ text: raw });
        }
      }

      if (!ai) {
        logger.error("/api/chat missing GEMINI_API_KEY", {
          requestId: (req as RequestWithMeta).requestId,
          userId: (req as RequestWithMeta).userId,
        });
        return res.status(500).json({ error: "Chat service is not configured on the server." });
      }

      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: [
          ...safeHistory.map((h) => ({
            role: h.role === "assistant" ? "model" : "user",
            parts: [{ text: h.content }],
          })),
          { role: "user", parts: [{ text: prompt }] },
        ],
        config: {
          systemInstruction,
          temperature: 0.7,
        },
      });

      const rawTextFn = (response as any).text;
      const rawText = typeof rawTextFn === "function" ? rawTextFn() : rawTextFn;

      if (!rawText || typeof rawText !== "string") {
        return res.json({ text: UNANSWERABLE_MESSAGE });
      }

      try {
        const parsed = JSON.parse(rawText);
        if (parsed && parsed.unanswerable) {
          return res.json({ text: UNANSWERABLE_MESSAGE });
        }
        const formatted = formatAnswerFromJson(safeMode, parsed);
        return res.json({ text: formatted });
      } catch {
        // Fallback to raw text if JSON parsing fails
        return res.json({ text: rawText });
      }
    } catch (error: any) {
      logger.error("/api/chat error", {
        requestId: (req as RequestWithMeta).requestId,
        userId: (req as RequestWithMeta).userId,
        error: error?.message ?? String(error),
        stack: error?.stack,
      });
      res.status(500).json({ error: "Failed to generate response. Please try again later." });
    }
  });

  app.use(errorHandler as any);

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    logger.info("Server started", { port: PORT });
  });

  server.on("error", (err: any) => {
    if (err && err.code === "EADDRINUSE") {
      logger.error("Port already in use", { port: PORT });
    } else {
      logger.error("Server error", { error: err?.message ?? String(err), stack: err?.stack });
    }
  });
}

startServer();
