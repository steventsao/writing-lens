import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  EMBEDDING_AXIS_PRESETS,
  GEMINI_EMBEDDING_MODEL,
  createEmbeddingAxisLensResult,
  scoreEmbeddingAxis,
  type EmbeddingAxisId,
  type EmbeddingAxisUsage,
} from '../plugins/gemini-embedding-axis';
import { buildSentenceUnits, type AnalyzeDocumentInput, type PdfLensResult } from '../plugins/interface';

const OPENROUTER_EMBEDDINGS_URL = 'https://openrouter.ai/api/v1/embeddings';
const BATCH_SIZE = 64;
const REQUEST_TIMEOUT_MS = 30_000;

type OpenRouterEmbeddingResponse = {
  readonly data?: readonly { readonly index?: number; readonly embedding: readonly number[] }[];
  readonly usage?: EmbeddingAxisUsage;
  readonly error?: { readonly message?: string };
};

/** Whether the gemini-embedding lens can run in this process (Node, needs a key). */
export function geminiLensAvailable(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY);
}

/**
 * Run the Gemini embedding-axis lens in-process for the stdio MCP server.
 * The browser plugin issues a relative fetch that only resolves in the SPA; this
 * calls OpenRouter directly. Requires OPENROUTER_API_KEY in the environment.
 */
export async function runGeminiEmbeddingAxisLens(input: AnalyzeDocumentInput): Promise<PdfLensResult> {
  const axis: EmbeddingAxisId = input.settings.axis === 'sad-happy' ? 'sad-happy' : 'concrete-abstract';
  const dimensions =
    input.settings.dimensions === 1536 || input.settings.dimensions === 3072
      ? input.settings.dimensions
      : DEFAULT_EMBEDDING_DIMENSIONS;
  const preset = EMBEDDING_AXIS_PRESETS[axis];
  const sentences = buildSentenceUnits(input.runs, 'words');

  if (sentences.length === 0) {
    return createEmbeddingAxisLensResult(preset, [], [], { dimensions });
  }

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error(
      'The gemini-embedding lens needs an OpenRouter API key. Set OPENROUTER_API_KEY in the environment.',
    );
  }

  const inputs = [...preset.lowExamples, ...preset.highExamples, ...sentences.map((s) => s.text)];
  const { embeddings, usage } = await embedTexts(inputs, apiKey, dimensions);
  const scores = scoreEmbeddingAxis(embeddings, preset.lowExamples.length, preset.highExamples.length);

  return createEmbeddingAxisLensResult(preset, sentences, scores, { dimensions, usage });
}

async function embedTexts(
  inputs: readonly string[],
  apiKey: string,
  dimensions: number,
): Promise<{ readonly embeddings: number[][]; readonly usage: EmbeddingAxisUsage }> {
  const embeddings: number[][] = [];
  const usage: { prompt_tokens?: number; total_tokens?: number; cost?: number } = {};

  for (let start = 0; start < inputs.length; start += BATCH_SIZE) {
    const chunk = inputs.slice(start, start + BATCH_SIZE);
    let response: Response;
    try {
      response = await fetch(OPENROUTER_EMBEDDINGS_URL, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
          'http-referer': 'https://github.com/steventsao/writing-lens',
          'x-title': 'Writing Lens MCP',
        },
        body: JSON.stringify({ model: GEMINI_EMBEDDING_MODEL, input: chunk, encoding_format: 'float', dimensions }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new Error(`OpenRouter embeddings request timed out after ${REQUEST_TIMEOUT_MS / 1000}s.`);
      }
      throw error;
    }

    const rawText = await response.text();
    let payload: OpenRouterEmbeddingResponse;
    try {
      payload = JSON.parse(rawText) as OpenRouterEmbeddingResponse;
    } catch {
      payload = { error: { message: rawText.slice(0, 500) } };
    }

    if (!response.ok || !payload.data) {
      throw new Error(payload.error?.message ?? `OpenRouter embeddings failed: ${response.status}`);
    }
    if (payload.data.length !== chunk.length) {
      throw new Error(
        `OpenRouter returned ${payload.data.length} embeddings for ${chunk.length} inputs — refusing to score on a partial response.`,
      );
    }

    const ordered = [...payload.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    embeddings.push(...ordered.map((item) => validateEmbedding(item.embedding, dimensions)));
    usage.prompt_tokens = (usage.prompt_tokens ?? 0) + (payload.usage?.prompt_tokens ?? 0);
    usage.total_tokens = (usage.total_tokens ?? 0) + (payload.usage?.total_tokens ?? 0);
    usage.cost = (usage.cost ?? 0) + (payload.usage?.cost ?? 0);
  }

  if (embeddings.length !== inputs.length) {
    throw new Error(`Expected ${inputs.length} embeddings, got ${embeddings.length}.`);
  }

  return { embeddings, usage };
}

function validateEmbedding(embedding: readonly number[], dimensions: number): number[] {
  if (!Array.isArray(embedding) || embedding.length !== dimensions) {
    throw new Error(`OpenRouter returned an invalid embedding dimension: expected ${dimensions}, got ${embedding?.length ?? 0}`);
  }
  if (!embedding.every((value) => typeof value === 'number' && Number.isFinite(value))) {
    throw new Error('OpenRouter returned a non-numeric embedding value');
  }
  return [...embedding];
}
