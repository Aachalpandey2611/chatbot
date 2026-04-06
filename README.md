<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/354c45bb-15ad-4aa3-a22a-410f91bc92fc

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Create a `.env` file (see `.env.example`) and set at least:
   - `GEMINI_API_KEY` – API key for Gemini
   - `USE_OLLAMA` (optional) – set to `true` to use a local Ollama model
   - `MAX_UPLOAD_SIZE_MB`, `MAX_PROMPT_LENGTH`, `RATE_LIMIT_PER_MINUTE` (optional) – to tune operational limits
3. Run the app:
   `npm run dev`

## Backend APIs (for integration)

- `POST /api/parse` – Parse and OCR supported documents. Accepts multipart `file`, returns `{ text, metadata }`.
- `POST /api/embed` – Compute a single embedding for given `text`.
- `POST /api/embed-batch` – Compute batched embeddings for `texts[]`.
- `POST /api/chat` – Generate a grounded answer from `prompt + context + history + mode`.

All APIs:
- Expect `x-user-id` header (added automatically by the frontend) for logging and multi-user isolation.
- Are protected with basic rate limiting and input validation so they can be safely called from other systems (CRMs, internal tools, dashboards) as long as authentication is wired in front of them.
