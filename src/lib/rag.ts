/**
 * Simple recursive text chunker.
 */
export const chunkText = (text: string, chunkSize: number = 1000, overlap: number = 200): string[] => {
  const chunks: string[] = [];
  let start = 0;

  while (start < text.length) {
    let end = start + chunkSize;
    if (end > text.length) end = text.length;
    
    // Try to find a good break point (newline or space)
    if (end < text.length) {
      const lastNewline = text.lastIndexOf("\n", end);
      if (lastNewline > start + chunkSize / 2) {
        end = lastNewline + 1;
      } else {
        const lastSpace = text.lastIndexOf(" ", end);
        if (lastSpace > start + chunkSize / 2) {
          end = lastSpace + 1;
        }
      }
    }

    chunks.push(text.substring(start, end).trim());
    start = end - overlap;
    if (start < 0) start = 0;
    if (start >= text.length) break;
    if (end === text.length) break;
  }

  return chunks.filter(c => c.length > 0);
};

/**
 * Cosine similarity between two vectors.
 */
export const cosineSimilarity = (v1: number[], v2: number[]): number => {
  let dotProduct = 0;
  let mag1 = 0;
  let mag2 = 0;
  for (let i = 0; i < v1.length; i++) {
    dotProduct += v1[i] * v2[i];
    mag1 += v1[i] * v1[i];
    mag2 += v2[i] * v2[i];
  }
  return dotProduct / (Math.sqrt(mag1) * Math.sqrt(mag2));
};

export interface VectorLikeChunk {
  embedding: number[];
  [key: string]: any;
}

export interface SimilaritySearchOptions {
  topK?: number;
  minScore?: number;
}

/**
 * Select top-K most similar items for a given query embedding.
 * This currently runs in-memory using cosine similarity, but can be
 * swapped out to call a vector database without changing callers.
 */
export const selectTopKSimilar = <T extends VectorLikeChunk>(
  queryEmbedding: number[],
  items: T[],
  options: SimilaritySearchOptions = {}
): Array<T & { similarity: number }> => {
  const topK = options.topK ?? 5;
  const minScore = options.minScore ?? 0;

  return items
    .map((item) => ({
      ...item,
      similarity: cosineSimilarity(queryEmbedding, item.embedding),
    }))
    .sort((a, b) => b.similarity - a.similarity)
    .filter((item) => item.similarity >= minScore)
    .slice(0, topK);
};
