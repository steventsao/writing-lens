export type RateLimitBinding = {
  readonly limit: (input: { readonly key: string }) => Promise<{ readonly success: boolean }>;
};

export type WorkerEnv = {
  readonly ASSETS: Fetcher;
  readonly LOADER: WorkerLoader;
  readonly SESSIONS: DurableObjectNamespace;
  readonly ARTIFACTS: R2Bucket;
  readonly GEMINI_LIMITER: RateLimitBinding;
  readonly INSTALL_LIMITER: RateLimitBinding;
  readonly OPENROUTER_API_KEY?: string;
};
