import type { StaticPluginManifest } from '../interface';

export type RuntimePluginRecord = {
  readonly uuid: string;
  readonly installedAt: number;
  readonly manifest: StaticPluginManifest;
};

export function runtimeLensId(uuid: string): string {
  return `runtime:${uuid}`;
}

export function upsertRuntimePlugin(
  plugins: readonly RuntimePluginRecord[],
  next: RuntimePluginRecord,
): readonly RuntimePluginRecord[] {
  return [next, ...plugins.filter((plugin) => plugin.uuid !== next.uuid)];
}

export function removeRuntimePlugin(
  plugins: readonly RuntimePluginRecord[],
  uuid: string,
): readonly RuntimePluginRecord[] {
  return plugins.filter((plugin) => plugin.uuid !== uuid);
}
