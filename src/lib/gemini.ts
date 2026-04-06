import { auth } from "../firebase";

const UNANSWERABLE_MESSAGE = "I don’t know based on the provided data.";

const buildAuthHeaders = () => {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  const user = auth.currentUser;
  if (user?.uid) {
    headers["x-user-id"] = user.uid;
  }

  return headers;
};

export const getEmbedding = async (text: string): Promise<number[]> => {
  const res = await fetch("/api/embed", {
    method: "POST",
    headers: buildAuthHeaders(),
    body: JSON.stringify({ text }),
  });

  if (!res.ok) {
    console.error("/api/embed failed", await res.text());
    throw new Error("Failed to compute embedding");
  }

  const data = await res.json();
  return data.embedding as number[];
};

export const getEmbeddings = async (texts: string[]): Promise<number[][]> => {
  const res = await fetch("/api/embed-batch", {
    method: "POST",
    headers: buildAuthHeaders(),
    body: JSON.stringify({ texts }),
  });

  if (!res.ok) {
    console.error("/api/embed-batch failed", await res.text());
    throw new Error("Failed to compute batched embeddings");
  }

  const data = await res.json();
  return data.embeddings as number[][];
};

export const generateResponse = async (
  prompt: string,
  context: string,
  history: { role: string; content: string }[] = [],
  mode: "auto" | "beginner" | "developer" | "interview" = "auto"
): Promise<string> => {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: buildAuthHeaders(),
    body: JSON.stringify({ prompt, context, history, mode }),
  });

  if (!res.ok) {
    console.error("/api/chat failed", await res.text());
    throw new Error("Failed to generate response");
  }

  const data = await res.json();
  return (data.text as string) ?? UNANSWERABLE_MESSAGE;
};

export default {};
