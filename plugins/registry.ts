import type { LensSettingValue, StaticLensPlugin } from './interface';
import { concreteAbstractnessPlugin } from './concrete-abstractness';
import { geminiEmbeddingAxisPlugin } from './gemini-embedding-axis';
import { punctuationDensityPlugin } from './punctuation-density';
import { sentenceLengthPlugin } from './sentence-length';

export type LensPluginEntry = {
  readonly id: string;
  readonly plugin: StaticLensPlugin;
  readonly label: string;
  readonly source?: 'static' | 'runtime';
  readonly runtimeId?: string;
};

export const DEFAULT_LENS_PLUGIN_ID = 'sentence-length';

export const LENS_PLUGINS: readonly LensPluginEntry[] = [
  { id: 'sentence-length', plugin: sentenceLengthPlugin, label: 'Length' },
  { id: 'abstractness', plugin: concreteAbstractnessPlugin, label: 'Abstract' },
  { id: 'gemini-embedding', plugin: geminiEmbeddingAxisPlugin, label: 'Gemini Embedding' },
  { id: 'punctuation-density', plugin: punctuationDensityPlugin, label: 'Punctuation' },
];

export const LENS_PLUGIN_MAP = createLensPluginMap(LENS_PLUGINS);

export function createLensPluginMap(entries: readonly LensPluginEntry[]): Record<string, StaticLensPlugin> {
  return Object.fromEntries(entries.map((entry) => [entry.id, entry.plugin])) as Record<string, StaticLensPlugin>;
}

export function initialLensSettings(
  entries: readonly LensPluginEntry[] = LENS_PLUGINS,
): Record<string, Record<string, LensSettingValue>> {
  return Object.fromEntries(entries.map((entry) => [entry.id, defaultPluginSettings(entry.plugin)]));
}

export function defaultPluginSettings(plugin: StaticLensPlugin): Record<string, LensSettingValue> {
  return Object.fromEntries((plugin.manifest.controls ?? []).map((control) => [control.id, control.defaultValue]));
}
