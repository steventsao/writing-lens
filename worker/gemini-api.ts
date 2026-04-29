import {
  EMBEDDING_AXIS_PRESETS,
  GEMINI_EMBEDDING_MODEL,
  embeddingAxisRequestSchema,
  scoreEmbeddingAxis,
  type EmbeddingAxisUsage,
} from '../plugins/gemini-embedding-axis';
import { z } from 'zod';
import type { WorkerEnv } from './env';

const OPENROUTER_EMBEDDINGS_URL = 'https://openrouter.ai/api/v1/embeddings';
const BATCH_SIZE = 64;

type OpenRouterEmbeddingItem = {
  readonly index?: number;
  readonly embedding: readonly number[];
};

type OpenRouterEmbeddingResponse = {
  readonly data?: readonly OpenRouterEmbeddingItem[];
  readonly usage?: EmbeddingAxisUsage;
  readonly error?: { readonly message?: string };
};

type MutableEmbeddingAxisUsage = {
  prompt_tokens?: number;
  total_tokens?: number;
  cost?: number;
};

export async function handleGeminiEmbeddingAxis(request: Request, env: WorkerEnv): Promise<Response> {
  if (request.method === 'GET') {
    return json({
      ok: true,
      schemaVersion: 'writing-lens.embedding-axis.v1',
      provider: 'openrouter',
      model: GEMINI_EMBEDDING_MODEL,
      axes: Object.keys(EMBEDDING_AXIS_PRESETS),
      mode: 'post-only',
    });
  }
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const parsed = await parseRequest(request);
  if (!parsed.success) {
    return json({ error: 'invalid_embedding_axis_request', details: parsed.error }, { status: 400 });
  }

  const apiKey = env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return json({ error: 'missing_openrouter_api_key' }, { status: 500 });
  }

  const body = parsed.data;
  const preset = EMBEDDING_AXIS_PRESETS[body.axis];
  const inputs = [...preset.lowExamples, ...preset.highExamples, ...body.sentences];
  const { embeddings, usage } = await embedTexts(inputs, {
    apiKey,
    dimensions: body.dimensions,
    fetcher: globalThis.fetch.bind(globalThis),
  });
  const scores = scoreEmbeddingAxis(embeddings, preset.lowExamples.length, preset.highExamples.length);

  return json({
    schemaVersion: 'writing-lens.embedding-axis.v1',
    provider: 'openrouter',
    model: GEMINI_EMBEDDING_MODEL,
    axis: body.axis,
    dimensions: body.dimensions,
    scores,
    usage,
  });
}

async function parseRequest(
  request: Request,
): Promise<
  | { readonly success: true; readonly data: z.infer<typeof embeddingAxisRequestSchema> }
  | { readonly success: false; readonly error: string }
> {
  try {
    return { success: true, data: embeddingAxisRequestSchema.parse(await request.json()) };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

async function embedTexts(
  inputs: readonly string[],
  options: { readonly apiKey: string; readonly dimensions: number; readonly fetcher: typeof fetch },
): Promise<{ readonly embeddings: readonly (readonly number[])[]; readonly usage: EmbeddingAxisUsage }> {
  const embeddings: number[][] = [];
  const usage: MutableEmbeddingAxisUsage = {};

  for (let start = 0; start < inputs.length; start += BATCH_SIZE) {
    const chunk = inputs.slice(start, start + BATCH_SIZE);
    const response = await options.fetcher(OPENROUTER_EMBEDDINGS_URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${options.apiKey}`,
        'content-type': 'application/json',
        'http-referer': 'https://writing-lens.workers.dev',
        'x-title': 'Writing Lens Gemini Embedding Axis',
      },
      body: JSON.stringify({
        model: GEMINI_EMBEDDING_MODEL,
        input: chunk,
        encoding_format: 'float',
        dimensions: options.dimensions,
      }),
    });
    const rawText = await response.text();
    const payload = parseOpenRouterResponse(rawText);

    if (!response.ok || !payload.data) {
      throw new Error(payload.error?.message ?? rawText.slice(0, 500) ?? `OpenRouter embeddings failed: ${response.status}`);
    }

    const ordered = [...payload.data].sort((left, right) => (left.index ?? 0) - (right.index ?? 0));
    embeddings.push(...ordered.map((item) => validateEmbedding(item.embedding, options.dimensions)));
    usage.prompt_tokens = (usage.prompt_tokens ?? 0) + (payload.usage?.prompt_tokens ?? 0);
    usage.total_tokens = (usage.total_tokens ?? 0) + (payload.usage?.total_tokens ?? 0);
    usage.cost = (usage.cost ?? 0) + (payload.usage?.cost ?? 0);
  }

  return { embeddings, usage };
}

function parseOpenRouterResponse(rawText: string): OpenRouterEmbeddingResponse {
  try {
    return JSON.parse(rawText) as OpenRouterEmbeddingResponse;
  } catch {
    return { error: { message: rawText.slice(0, 500) } };
  }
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

function json(payload: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(payload), {
    status: init?.status ?? 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
}
