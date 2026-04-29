import type { WorkerEnv } from './env';
import { handleGeminiEmbeddingAxis } from './gemini-api';
import { handlePluginsApi } from './plugins-api';

export { SessionDurableObject } from './durable-object';

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/gemini-embedding-axis') {
      if (request.method === 'POST') {
        const limited = await rateLimit(env.GEMINI_LIMITER, request);
        if (limited) return limited;
      }
      return handleGeminiEmbeddingAxis(request, env);
    }

    if (url.pathname === '/api/plugins' || url.pathname.startsWith('/api/plugins/')) {
      if (url.pathname === '/api/plugins' && request.method === 'POST') {
        const limited = await rateLimit(env.INSTALL_LIMITER, request);
        if (limited) return limited;
      }
      try {
        return await handlePluginsApi(request, env, url);
      } catch (error) {
        return new Response(
          JSON.stringify({ error: error instanceof Error ? error.message : String(error) }),
          { status: 500, headers: { 'content-type': 'application/json' } },
        );
      }
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<WorkerEnv>;

async function rateLimit(
  limiter: WorkerEnv['GEMINI_LIMITER'],
  request: Request,
): Promise<Response | null> {
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  const { success } = await limiter.limit({ key: ip });
  if (success) return null;
  return new Response(
    JSON.stringify({ error: 'rate_limited', message: 'Try again in a minute.' }),
    {
      status: 429,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'retry-after': '60',
      },
    },
  );
}
