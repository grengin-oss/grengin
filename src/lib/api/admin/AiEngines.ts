// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import { request } from '../client.js';
import type { ProviderCategoryDef } from '../../admin/providerCategories.js';
import type {
  AIEngine,
  AIEngineModels,
  AIEnginePatch,
  CustomAIEngineCreate,
  PluginConfig,
  PluginTestResponse,
  PluginValidateResponse,
} from '../../admin/types.js';

export async function getAIEngines(): Promise<AIEngine[]> {
  const response = await request<AIEngine[]>('/admin/ai-engines', {
    method: 'GET',
  });
  return response;
}

export async function getAIProviderSuggestions(): Promise<{ providers: (AIEngine & { category?: string; model_count?: number })[]; categories: ProviderCategoryDef[] }> {
  const response = await request<{
    providers: Array<{ id: string; name: string; icon?: string | null; icon_dark?: string | null; category?: string; model_count?: number | null }>;
    categories?: ProviderCategoryDef[];
  }>('/discovery/ai-providers', { method: 'GET' });
  return { categories: response.categories ?? [], providers: response.providers.map((provider) => ({
    category: provider.category,
    // Models the provider's manifest ships, known before it is connected.
    model_count: typeof provider.model_count === 'number' ? provider.model_count : undefined,
    engine_key: provider.id,
    display_name: provider.name,
    icon: provider.icon ?? undefined,
    icon_dark: provider.icon_dark ?? undefined,
    is_enabled: false,
    api_key_configured: false,
    api_key_status: 'not_configured',
  })) };
}

export async function saveAIEngineKey(
  engineKey: string,
  apiKey: string,
  installed: boolean,
): Promise<AIEngine> {
  if (installed) return updateAIEngine(engineKey, { api_key: apiKey });
  return request<AIEngine>('/admin/ai-engines', {
    method: 'POST',
    body: JSON.stringify({ engine_key: engineKey, api_key: apiKey }),
  });
}

export async function getAIEngine(engineKey: string): Promise<AIEngine> {
  const response = await request<AIEngine>(`/admin/ai-engines/${engineKey}`, {
    method: 'GET',
  });
  return response;
}

export async function updateAIEngine(
  engineKey: string,
  data: Omit<AIEnginePatch, 'is_default'>,
): Promise<AIEngine> {
  const response = await request<AIEngine>(`/admin/ai-engines/${engineKey}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
  return response;
}

export async function validateAIEngineKey(
  engineKey: string
): Promise<{ valid: boolean; message: string; models_available?: number }> {
  const response = await request<{ valid: boolean; message: string; models_available?: number }>(
    `/admin/ai-engines/${engineKey}/validate`,
    {
      method: 'POST',
    }
  );
  return response;
}

export async function getAIEngineModels(engineKey: string): Promise<AIEngineModels> {
  const response = await request<AIEngineModels>(`/admin/ai-engines/${engineKey}/models`, {
    method: 'GET',
  });
  return response;
}

export async function deleteAIEngineKey(engineKey: string): Promise<AIEngine> {
  const response = await request<AIEngine>(`/admin/ai-engines/${engineKey}/api-key`, {
    method: 'DELETE',
  });
  return response;
}

/**
 * Register a custom, OpenAI-compatible engine (ai-engines.html
 * "Add Custom Engine"). Installs disabled (doc 05, §3).
 */
export async function createCustomAIEngine(
  data: CustomAIEngineCreate
): Promise<AIEngine> {
  const response = await request<AIEngine>('/admin/ai-engines', {
    method: 'POST',
    body: JSON.stringify(data),
  });
  return response;
}

/**
 * Permanently remove a custom engine (one installed from a manifest via
 * "Add Custom Engine"). The API answers 204; built-in providers are refused
 * with a 400.
 */
export async function deleteCustomAIEngine(engineKey: string): Promise<void> {
  await request<void>(`/admin/ai-engines/${encodeURIComponent(engineKey)}`, {
    method: 'DELETE',
  });
}

/**
 * Step 1 "Format": the JSON Schema (draft 2020-12) a provider manifest is
 * checked against, used to drive the editor. Fetch once per session and cache;
 * it changes only with a backend release (doc 05, §1).
 */
export async function getAIEnginePluginSchema(): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>('/admin/ai-engines/plugin-schema', {
    method: 'GET',
  });
}

/**
 * Step 2 "Validate": full server-side check and compile of a plugin config,
 * without saving or contacting the provider. Always resolves HTTP 200 — read
 * `valid` and `error` from the body, not the status (doc 05, §2).
 */
export async function validateAIEnginePlugin(
  pluginConfig: PluginConfig
): Promise<PluginValidateResponse> {
  return request<PluginValidateResponse>('/admin/ai-engines/plugin-validate', {
    method: 'POST',
    body: JSON.stringify({ plugin_config: pluginConfig }),
  });
}

/**
 * Step 4 "Test": call the provider with the saved key and endpoint, recording
 * the result as the engine's key status (doc 05, §4).
 */
export async function testAIEngine(
  engineKey: string
): Promise<PluginTestResponse> {
  return request<PluginTestResponse>(`/admin/ai-engines/${engineKey}/test`, {
    method: 'POST',
  });
}
