import { z } from 'zod';
import type { WorkerEnv } from './env';
import type { StoredManifest, StoredPluginRecord } from './durable-object';

type SessionStub = {
  readonly listPlugins: () => Promise<readonly StoredPluginRecord[]>;
  readonly getPlugin: (uuid: string) => Promise<StoredPluginRecord | null>;
  readonly insertPlugin: (record: StoredPluginRecord) => Promise<void>;
  readonly deletePlugin: (uuid: string) => Promise<boolean>;
};
import { ENTRY_MODULE_SOURCE, HOST_SHIM_SOURCE } from './runtime-source';
import { staticPluginManifestSchema } from '../plugins/interface';

const SESSION_COOKIE = 'wl_session';
const PLUGIN_COMPATIBILITY_DATE = '2026-04-25';

const installRequestSchema = z.object({
  compiledCode: z.string().min(1).max(2 * 1024 * 1024),
});

export async function handlePluginsApi(
  request: Request,
  env: WorkerEnv,
  url: URL,
): Promise<Response> {
  const { sessionId, setCookie } = resolveSession(request);
  const stub = sessionStub(env, sessionId);
  const path = url.pathname.replace(/^\/api\/plugins/, '') || '/';

  if (path === '/' || path === '') {
    if (request.method === 'GET') {
      const records = await stub.listPlugins();
      return jsonResponse({ plugins: records.map(toPublic) }, setCookie);
    }
    if (request.method === 'POST') {
      return installPlugin(request, env, stub, sessionId, setCookie);
    }
    return new Response('Method not allowed', { status: 405 });
  }

  const callMatch = path.match(/^\/([^/]+)\/analyze-document$/);
  if (callMatch && request.method === 'POST') {
    return analyzePlugin(request, env, stub, sessionId, callMatch[1], setCookie);
  }

  const uuidMatch = path.match(/^\/([^/]+)$/);
  if (uuidMatch && request.method === 'DELETE') {
    return deletePlugin(env, stub, sessionId, uuidMatch[1], setCookie);
  }

  return new Response('Not found', { status: 404 });
}

async function installPlugin(
  request: Request,
  env: WorkerEnv,
  stub: SessionStub,
  sessionId: string,
  setCookie: string | null,
): Promise<Response> {
  let body: { compiledCode: string };
  try {
    body = installRequestSchema.parse(await request.json());
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? error.message : String(error) },
      setCookie,
      400,
    );
  }

  const compiled = body.compiledCode;
  const uuid = crypto.randomUUID();
  let manifest: StoredManifest;
  try {
    manifest = await readManifestFromIsolate(env, uuid, compiled);
  } catch (error) {
    return jsonResponse(
      { error: 'Manifest read failed: ' + (error instanceof Error ? error.message : String(error)) },
      setCookie,
      400,
    );
  }

  try {
    staticPluginManifestSchema.parse(manifest);
  } catch (error) {
    return jsonResponse(
      { error: 'Manifest invalid: ' + (error instanceof Error ? error.message : String(error)) },
      setCookie,
      400,
    );
  }

  const artifactKey = `sessions/${sessionId}/plugins/${uuid}/0.js`;
  await env.ARTIFACTS.put(artifactKey, compiled, {
    httpMetadata: { contentType: 'application/javascript' },
  });

  const record: StoredPluginRecord = {
    uuid,
    artifactKey,
    manifest,
    installedAt: Date.now(),
  };
  await stub.insertPlugin(record);

  return jsonResponse({ plugin: toPublic(record) }, setCookie);
}

async function analyzePlugin(
  request: Request,
  env: WorkerEnv,
  stub: SessionStub,
  _sessionId: string,
  uuid: string,
  setCookie: string | null,
): Promise<Response> {
  const record = await stub.getPlugin(uuid);
  if (!record) return jsonResponse({ error: 'Unknown plugin' }, setCookie, 404);

  const compiled = await loadArtifact(env, record.artifactKey);
  let input: unknown;
  try {
    input = await request.json();
  } catch (error) {
    return jsonResponse(
      { error: 'Invalid JSON body: ' + (error instanceof Error ? error.message : String(error)) },
      setCookie,
      400,
    );
  }

  const isolate = env.LOADER.get(uuid, async () => bundle(compiled));
  const entrypoint = isolate.getEntrypoint();
  const response = await entrypoint.fetch('https://writing-lens.invalid/analyze', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });

  const text = await response.text();
  return new Response(text, {
    status: response.status,
    headers: jsonHeaders(setCookie),
  });
}

async function deletePlugin(
  env: WorkerEnv,
  stub: SessionStub,
  _sessionId: string,
  uuid: string,
  setCookie: string | null,
): Promise<Response> {
  const record = await stub.getPlugin(uuid);
  if (!record) return jsonResponse({ ok: false, error: 'Unknown plugin' }, setCookie, 404);

  await env.ARTIFACTS.delete(record.artifactKey).catch(() => undefined);
  await stub.deletePlugin(uuid);
  return jsonResponse({ ok: true }, setCookie);
}

async function readManifestFromIsolate(
  env: WorkerEnv,
  uuid: string,
  compiled: string,
): Promise<StoredManifest> {
  const isolate = env.LOADER.get(`probe-${uuid}`, async () => bundle(compiled));
  const entrypoint = isolate.getEntrypoint();
  const response = await entrypoint.fetch('https://writing-lens.invalid/manifest');
  if (!response.ok) {
    const message = await response.text().catch(() => `Status ${response.status}`);
    throw new Error(message);
  }
  return (await response.json()) as StoredManifest;
}

async function loadArtifact(env: WorkerEnv, key: string): Promise<string> {
  const obj = await env.ARTIFACTS.get(key);
  if (!obj) throw new Error('Plugin artifact missing in R2: ' + key);
  return obj.text();
}

function bundle(compiled: string) {
  return {
    compatibilityDate: PLUGIN_COMPATIBILITY_DATE,
    mainModule: 'index.js',
    modules: {
      'index.js': ENTRY_MODULE_SOURCE,
      'plugin.js': compiled,
      'host.js': HOST_SHIM_SOURCE,
    },
    globalOutbound: null,
    limits: { cpuMs: 1000 },
  };
}

function sessionStub(env: WorkerEnv, sessionId: string): SessionStub {
  return env.SESSIONS.get(env.SESSIONS.idFromName(sessionId)) as unknown as SessionStub;
}

function resolveSession(request: Request): { sessionId: string; setCookie: string | null } {
  const cookieHeader = request.headers.get('cookie') ?? '';
  const cookies = Object.fromEntries(
    cookieHeader.split(';').map((part) => {
      const [key, ...rest] = part.trim().split('=');
      return [key, rest.join('=')];
    }),
  );
  const existing = cookies[SESSION_COOKIE];
  if (existing && /^[a-f0-9-]{16,}$/.test(existing)) {
    return { sessionId: existing, setCookie: null };
  }
  const sessionId = crypto.randomUUID();
  const setCookie = `${SESSION_COOKIE}=${sessionId}; Path=/; Max-Age=${60 * 60 * 24 * 30}; HttpOnly; SameSite=Lax`;
  return { sessionId, setCookie };
}

function toPublic(record: StoredPluginRecord) {
  return {
    uuid: record.uuid,
    manifest: record.manifest,
    installedAt: record.installedAt,
  };
}

function jsonResponse(body: unknown, setCookie: string | null, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: jsonHeaders(setCookie),
  });
}

function jsonHeaders(setCookie: string | null): Headers {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  if (setCookie) headers.set('set-cookie', setCookie);
  return headers;
}
