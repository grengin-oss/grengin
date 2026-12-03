// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

// ENGG-550 — custom-LLM-plugin flow (doc 05). Exercises the five endpoint
// contracts at the API layer and guards the bundled starter manifest.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  getAIEnginePluginSchema,
  validateAIEnginePlugin,
  testAIEngine,
  createCustomAIEngine,
  updateAIEngine,
} from '../src/lib/api/admin/AiEngines.js';
import type {
  CustomAIEngineCreate,
  PluginConfig,
} from '../src/lib/admin/types.js';
import { addManualChatModel, declaredEngineModels, mergeEngineModelOptions, savedModelOptions } from '../src/lib/admin/customEngineModels.js';

const originalFetch = globalThis.fetch;
const calls: Array<{ url: string; options?: RequestInit }> = [];
const body = (): any => JSON.parse(String(calls.at(-1)?.options?.body));

try {
  // --- Step 1: schema (GET) ---
  globalThis.fetch = async (input, options) => {
    calls.push({ url: String(input), options });
    return Response.json({ type: 'object' });
  };
  await getAIEnginePluginSchema();
  assert.equal(calls.at(-1)?.url, '/api/admin/ai-engines/plugin-schema');
  assert.equal(calls.at(-1)?.options?.method, 'GET');

  // --- Step 2: validate (POST, body wraps config under plugin_config) ---
  const config: PluginConfig = {
    manifest: { manifestVersion: '1.0', id: 'acme-llm' },
    configuration: {},
    baseUrlOverride: null,
    allowInsecureHttp: false,
    allowPrivateNetwork: false,
  };
  globalThis.fetch = async (input, options) => {
    calls.push({ url: String(input), options });
    return Response.json({
      valid: true,
      engine_key: 'acme-llm',
      version: '1.0',
      name: 'Acme',
      destination: 'https://llm.example.com/v1/',
      capabilities: { chat: { streaming: true } },
      credential_required: true,
      models: [{ key: 'acme-large', name: 'Acme Large' }],
      error: null,
    });
  };
  const validated = await validateAIEnginePlugin(config);
  assert.equal(calls.at(-1)?.url, '/api/admin/ai-engines/plugin-validate');
  assert.equal(calls.at(-1)?.options?.method, 'POST');
  assert.deepEqual(body(), { plugin_config: config });
  assert.equal(validated.valid, true);
  assert.equal(validated.engine_key, 'acme-llm');

  // --- Step 3: install (disabled; key only when the manifest needs one) ---
  globalThis.fetch = async (input, options) => {
    calls.push({ url: String(input), options });
    return Response.json({ engine_key: 'acme-llm' }, { status: 201 });
  };
  const withKey: CustomAIEngineCreate = {
    display_name: 'Acme',
    is_enabled: false,
    whitelisted_models: ['acme-large'],
    default_model: 'acme-large',
    plugin_config: config,
    api_key: 'sk-secret',
  };
  await createCustomAIEngine(withKey);
  assert.equal(calls.at(-1)?.url, '/api/admin/ai-engines');
  assert.equal(calls.at(-1)?.options?.method, 'POST');
  const installed = body();
  assert.equal(installed.is_enabled, false, 'engine must install disabled');
  assert.deepEqual(installed.plugin_config, config, 'sends the validated config verbatim');
  assert.equal(installed.api_key, 'sk-secret');
  assert.deepEqual(installed.whitelisted_models, ['acme-large']);

  // No credential slot → no api_key in the payload.
  const noKey: CustomAIEngineCreate = {
    display_name: 'Local',
    is_enabled: false,
    whitelisted_models: [],
    default_model: null,
    plugin_config: config,
  };
  await createCustomAIEngine(noKey);
  assert.equal('api_key' in body(), false, 'omit api_key when not required');

  // --- Step 4: test (POST to the engine) ---
  globalThis.fetch = async (input, options) => {
    calls.push({ url: String(input), options });
    return Response.json({ valid: true, mode: 'model_list', models_available: 2, error_class: null });
  };
  const tested = await testAIEngine('acme-llm');
  assert.equal(calls.at(-1)?.url, '/api/admin/ai-engines/acme-llm/test');
  assert.equal(calls.at(-1)?.options?.method, 'POST');
  assert.equal(tested.mode, 'model_list');

  // --- Step 5: enable (PUT is_enabled) + re-test edit (PUT plugin_config) ---
  globalThis.fetch = async (input, options) => {
    calls.push({ url: String(input), options });
    return Response.json({ engine_key: 'acme-llm', is_enabled: true });
  };
  await updateAIEngine('acme-llm', { is_enabled: true });
  assert.equal(calls.at(-1)?.url, '/api/admin/ai-engines/acme-llm');
  assert.equal(calls.at(-1)?.options?.method, 'PUT');
  assert.deepEqual(body(), { is_enabled: true });

  await updateAIEngine('acme-llm', { plugin_config: config, api_key: 'sk-new' });
  assert.deepEqual(body(), { plugin_config: config, api_key: 'sk-new' });

  // --- Bundled starter manifest must be a structurally valid v1 manifest ---
  const manifestPath = fileURLToPath(
    new URL('../src/lib/admin/data/openai-compatible.provider.json', import.meta.url),
  );
  const seed = JSON.parse(readFileSync(manifestPath, 'utf8'));
  for (const key of ['manifestVersion', 'id', 'version', 'name', 'baseUrl', 'capabilities', 'operations']) {
    assert.ok(seed[key] !== undefined, `starter manifest missing required key: ${key}`);
  }
  assert.equal('$schema' in seed, false, 'starter manifest must not carry $schema (rejected as unknown top-level key)');
  const allowedOps = new Set(['chatStream', 'embeddings', 'imageGeneration', 'imageEdit', 'listModels']);
  for (const op of Object.keys(seed.operations)) {
    assert.ok(allowedOps.has(op), `starter manifest uses a disallowed operation key: ${op}`);
  }
  const reserved = new Set(['openai', 'anthropic', 'mistral', 'gemini', 'grengin']);
  assert.equal(reserved.has(String(seed.id).toLowerCase()), false, 'starter manifest id must not be reserved');

  const seedConfig = { ...config, manifest: seed, configuration: { region: 'test' } };
  const configured = addManualChatModel(seedConfig, ' owner/model-v1 ');
  assert.ok(configured);
  assert.equal(declaredEngineModels(configured)[0]?.model_id, 'owner/model-v1');
  assert.deepEqual(configured.configuration, { region: 'test' });
  assert.equal(declaredEngineModels(seedConfig).length, 0, 'add must not mutate the previous draft');
  assert.equal(addManualChatModel(configured, 'owner/model-v1'), configured);
  assert.equal(addManualChatModel(seedConfig, 'bad model'), null);
  assert.equal(addManualChatModel(config, 'no-chat'), null);
  const declared = declaredEngineModels(configured);
  const live = [{ ...declared[0], display_name: 'Live metadata' }];
  assert.deepEqual(mergeEngineModelOptions(live, declared), live);
  // During a failed listing a saved live-only model stays an option; listed details still win.
  const options = mergeEngineModelOptions(live, declared, savedModelOptions([live[0].model_id, 'live-only']));
  assert.deepEqual(options.map((m) => m.model_id), [live[0].model_id, 'live-only']);
  assert.equal(options[0].display_name, 'Live metadata');

  console.log('ENGG-550 custom-LLM flow: schema/validate/install/test/enable contracts and starter manifest passed');
} finally {
  globalThis.fetch = originalFetch;
}
