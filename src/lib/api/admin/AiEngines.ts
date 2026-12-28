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

/** Whether the workspace is connected to the Grengin service (grengin-api `GrenginConnectionState`). */
export type GrenginConnectionState =
  | 'setup_needed'
  | 'connected'
  | 'disconnected'
  | 'unavailable';

/**
 * `GET /admin/ai-engines/grengin/status` — the Grengin workspace's connection and credit balance,
 * used by the Overview "Credit balance" card (grengin-api `GrenginStatus`). Amounts are microdollars
 * (1e-6 USD) and are `null`, never `0`, when the service does not report them, so the card never
 * shows a false "$0.00". `balance_microdollars` is the total purchased credit; `available_microdollars`
 * is the current spendable balance; `low_balance_microdollars` is the "Low" threshold.
 */
export interface GrenginStatus {
  installed: boolean;
  local_enabled: boolean;
  connection_state: GrenginConnectionState;
  engine_state: string | null;
  balance_microdollars: number | null;
  available_microdollars: number | null;
  low_balance_microdollars: number | null;
  balance_url: string | null;
  top_up_url: string | null;
  observed_at: string | null;
  stale: boolean;
  error_code: string | null;
}

/**
 * Fetch the Grengin workspace status (connection + credit balance). Needs the AI-engines view
 * permission; callers should gate on it and hide the credit card when it is absent or the workspace
 * is not connected to the Grengin service.
 */
export async function getGrenginStatus(): Promise<GrenginStatus> {
  return request<GrenginStatus>('/admin/ai-engines/grengin/status', {
    method: 'GET',
  });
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
