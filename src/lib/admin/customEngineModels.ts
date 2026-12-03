// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import type { AIEngineModel, PluginConfig } from './types.js';

function record(value: unknown): Record<string, unknown> | undefined {
  return value != null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>) : undefined;
}

export function supportsManualChatModels(config: PluginConfig | null): boolean {
  return record(record(config?.manifest.capabilities)?.chat)?.streaming === true;
}

export function hasSelectableEngineModels(config: PluginConfig): boolean {
  const capabilities = record(config.manifest.capabilities);
  return !!record(capabilities?.chat) || capabilities?.imageGeneration === true;
}

export function declaredEngineModels(config: PluginConfig | null): AIEngineModel[] {
  const models = config?.manifest.models;
  if (!Array.isArray(models)) return [];
  return models.flatMap((row: unknown) => {
    const model = record(row);
    if (typeof model?.id !== 'string' || !model.id || model.modelType === 'text_embedder') return [];
    return [{
      model_id: model.id,
      display_name: typeof model.name === 'string' ? model.name : model.id,
      model_type: model.modelType === 'image_generator' ? 'image_generator' : 'text_generator',
      is_whitelisted: false,
    }];
  });
}

export function mergeEngineModelOptions(...groups: AIEngineModel[][]): AIEngineModel[] {
  const models = new Map<string, AIEngineModel>();
  for (const group of groups) {
    for (const model of group) if (!models.has(model.model_id)) models.set(model.model_id, model);
  }
  return [...models.values()];
}

export function addManualChatModel(config: PluginConfig, input: string): PluginConfig | null {
  const id = input.trim();
  if (!supportsManualChatModels(config) || !id || id.length > 256 || /[\s\p{Cc}]/u.test(id)) return null;
  const models = Array.isArray(config.manifest.models) ? config.manifest.models : [];
  const existing = models.find((row: unknown) => record(row)?.id === id);
  if (existing !== undefined) return record(existing)?.modelType === 'text_generator' ? config : null;
  return {
    ...config,
    manifest: {
      ...config.manifest,
      models: [...models, {
        id, name: id, modelType: 'text_generator', capabilities: { chat: { streaming: true } },
      }],
    },
  };
}

/** Saved selections as plain options; merge them last so listed details win. */
export function savedModelOptions(saved: readonly string[]): AIEngineModel[] {
  return saved.map((id) => ({ model_id: id, display_name: id, is_whitelisted: true }));
}
