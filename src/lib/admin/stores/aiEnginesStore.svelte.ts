// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

// AI Engines Store - AI engine management state using Svelte 5 runes
import type {
  AIEngine,
  AIEngineModels,
  AIEnginePatch,
  Branding,
  CustomAIEngineCreate,
  PluginConfig,
  PluginTestResponse,
  PluginValidateResponse,
} from '../types.js';
import {
  getAIEngines,
  getAIProviderSuggestions,
  saveAIEngineKey,
  updateAIEngine,
  validateAIEngineKey,
  getAIEngineModels,
  deleteAIEngineKey,
  deleteCustomAIEngine,
  createCustomAIEngine,
  getAIEnginePluginSchema,
  validateAIEnginePlugin,
  testAIEngine,
} from '../../api/admin/AiEngines.js';
import { getBranding, updateBranding } from '../../api/admin/branding.js';
import {
  type ProviderCategoriesData,
} from '../providerCategories.js';
import { _ } from 'svelte-i18n';
import { get } from 'svelte/store';
import { onboarding } from '../../features/onboarding/onboardingState.svelte.js';
import { mergeProviderSuggestions } from '../providerSuggestions.js';

type ApiKeyStatus = 'valid' | 'invalid' | 'not_validated' | 'not_configured';
type ApiKeyMode = 'cta' | 'add' | 'view' | 'update';

function createAIEnginesStore() {
  let engines = $state<AIEngine[]>([]);
  let providerSuggestions = $state<AIEngine[]>([]);
  let catalogError = $state<string | null>(null);
  // Grouping from the same discovery response as provider suggestions.
  let providerCategoriesData = $state<ProviderCategoriesData | null>(null);
  // Model counts from the same discovery response, keyed by lower-cased
  // provider id. Kept apart from the suggestions because an installed engine
  // record replaces its suggestion in `suggestedEngines`.
  let providerModelCounts = $state<Record<string, number>>({});
  let isLoading = $state(false);
  let error = $state<any | null>(null);
  let defaultEngineKey = $state<string | undefined>(undefined);

  // Modal state
  let showConfigModal = $state(false);
  // The design splits configuring an engine from connecting one: an engine with
  // no key gets the "Connect <engine>" dialog, which only asks for the key.
  let showConnectModal = $state(false);
  // ai-engines.html adds two more dialogs off the page header: the provider
  // picker (.bp-modal) and the custom-engine form (.ace-modal).
  let showBrowseModal = $state(false);
  let showCustomModal = $state(false);
  let creating = $state(false);
  let selectedEngine = $state<AIEngine | null>(null);
  let configRequest = 0;
  let modelsRequest = 0;
  let modelsLoadFailed = $state(false);

  // Custom-engine plugin flow (doc 05). The manifest JSON Schema is fetched
  // once and cached for the session — it changes only with a backend release.
  let pluginSchema = $state<Record<string, unknown> | null>(null);
  let pluginSchemaLoading = $state(false);
  let pluginSchemaPromise: Promise<Record<string, unknown> | null> | null = null;

  // Models state
  let availableModels = $state<AIEngineModels | null>(null);
  let loadingModels = $state(false);
  let loadingOrganization = $state(false);

  // API key form state
  let apiKeyInput = $state('');
  let apiKeyStatus = $state<ApiKeyStatus>('not_configured');
  let apiKeyMessage = $state<string | null>(null);
  let apiKeyLoading = $state(false);
  let showApiKey = $state(false);
  let apiKeyMode = $state<ApiKeyMode>('cta');
  let apiKeyDeleteConfirm = $state(false);

  // Form data for configuring engines
  let formData = $state({
    is_enabled: true,
    whitelisted_models: [] as string[],
    default_model: null as string | null | undefined,
    is_default: false,
  });

  // Saving state
  let saving = $state(false);

  function getStatusMessage(status: ApiKeyStatus): string {
    const t = get(_);
    if (status === 'valid') return t('aiEngines.apiKey.valid');
    if (status === 'invalid')
      return t('aiEngines.apiKey.invalidDetailed');
    if (status === 'not_validated')
      return t('aiEngines.apiKey.notValidated');
    return t('aiEngines.apiKey.notConfigured');
  }

  async function fetch() {
    isLoading = true;
    error = null;
    catalogError = null;

    try {
      // Fetch engines and branding settings in parallel
      const [enginesData, branding, suggestions] = await Promise.all([
        getAIEngines(),
        getBranding(),
        getAIProviderSuggestions().catch((err: unknown) => {
          catalogError = err instanceof Error ? err.message : String(err);
          return { providers: [], categories: [] };
        }),
      ]);

      // Store default engine key from branding settings
      defaultEngineKey = branding.settings?.default_engine;
      engines = enginesData;
      providerSuggestions = suggestions.providers;
      providerCategoriesData = {
        categories: suggestions.categories,
        providers: Object.fromEntries(suggestions.providers
          .filter((provider) => provider.category)
          .map((provider) => [provider.engine_key.toLowerCase(), provider.category!])),
      };
      providerModelCounts = Object.fromEntries(suggestions.providers
        .filter((provider) => provider.model_count !== undefined)
        .map((provider) => [provider.engine_key.toLowerCase(), provider.model_count!]));
    } catch (err: any) {
      error = err;
      throw err;
    } finally {
      isLoading = false;
    }
  }

  async function toggleEngineStatus(engine: AIEngine) {
    // Optimistically update the local state first for smooth animation
    const newStatus = !engine.is_enabled;
    const engineIndex = engines.findIndex((e) => e.engine_key === engine.engine_key);
    const originalStatus = engine.is_enabled;
    
    if (engineIndex !== -1) {
      engines[engineIndex] = {
        ...engines[engineIndex],
        is_enabled: newStatus,
      };
    }

    try {
      await updateAIEngine(engine.engine_key, {
        is_enabled: newStatus,
      });
      // Refresh to sync with server state after a short delay to allow animation to complete
      await new Promise((resolve) => setTimeout(resolve, 300));
      await fetch();
    } catch (err: any) {
      // Revert optimistic update on error
      if (engineIndex !== -1) {
        engines[engineIndex] = {
          ...engines[engineIndex],
          is_enabled: originalStatus,
        };
      }
      error = err;
      throw err;
    }
  }

  async function openConfigModal(engine: AIEngine) {
    const requestId = ++configRequest;
    selectedEngine = engine;

    // Initialize form data immediately with available engine data
    formData = {
      is_enabled: engine.is_enabled,
      whitelisted_models: engine.whitelisted_models || [],
      default_model: engine.default_model,
      is_default: false, // Will be updated when organization data loads
    };

    // Initialize API key state immediately
    apiKeyInput = '';
    apiKeyStatus = engine.api_key_status || 'not_configured';
    apiKeyMessage = getStatusMessage(apiKeyStatus);
    apiKeyMode = engine.api_key_configured ? 'view' : 'cta';
    showApiKey = false;
    apiKeyDeleteConfirm = false;

    // Set loading states immediately to prevent flash of "No models available"
    loadingModels = true;
    loadingOrganization = true;
    availableModels = null; // Reset to ensure clean state

    // Open modal immediately
    showConfigModal = true;
    void loadModelsForSelected();

    // Load branding data and models asynchronously
    // Fetch current branding settings to get accurate default engine
    try {
      const branding = await getBranding();
      if (requestId !== configRequest) return;
      const isDefault = branding.settings?.default_engine === engine.engine_key;
      // Update cached default engine key
      defaultEngineKey = branding.settings?.default_engine;
      // Update form data with default engine status
      formData = {
        ...formData,
        is_default: isDefault,
      };
    } catch (err: any) {
      if (requestId !== configRequest) return;
      // Fallback to cached default engine key
      const isDefault = defaultEngineKey === engine.engine_key;
      formData = {
        ...formData,
        is_default: isDefault,
      };
    } finally {
      if (requestId === configRequest) loadingOrganization = false;
    }
  }

  function openConnectModal(engine: AIEngine) {
    selectedEngine = engine;
    apiKeyInput = '';
    apiKeyStatus = engine.api_key_status || 'not_configured';
    apiKeyMessage = null;
    apiKeyMode = 'add';
    showApiKey = false;
    apiKeyDeleteConfirm = false;
    showConnectModal = true;
  }

  function closeConnectModal() {
    showConnectModal = false;
    selectedEngine = null;
    apiKeyInput = '';
    apiKeyMessage = null;
    apiKeyLoading = false;
    apiKeyMode = 'cta';
  }

  function openBrowseModal() {
    showBrowseModal = true;
  }

  function closeBrowseModal() {
    showBrowseModal = false;
  }

  function openCustomModal() {
    showCustomModal = true;
  }

  function closeCustomModal() {
    showCustomModal = false;
  }

  /** Register a custom OpenAI-compatible engine, then refresh the list. */
  async function createEngine(data: CustomAIEngineCreate): Promise<AIEngine> {
    creating = true;
    try {
      const engine = await createCustomAIEngine(data);
      rememberEngine(engine);
      return engine;
    } catch (err: any) {
      error = err;
      throw err;
    } finally {
      creating = false;
    }
  }

  function rememberEngine(engine: AIEngine) {
    const index = engines.findIndex((existing) => existing.engine_key === engine.engine_key);
    if (index === -1) engines = [engine, ...engines];
    else engines[index] = engine;
    if (selectedEngine?.engine_key === engine.engine_key) selectedEngine = engine;
  }

  /**
   * Fetch the manifest JSON Schema once and cache it for the session (doc 05,
   * §1). Concurrent callers share the one in-flight request; a failure is
   * swallowed to null so the editor still works without schema hints.
   */
  async function fetchPluginSchema(): Promise<Record<string, unknown> | null> {
    if (pluginSchema) return pluginSchema;
    if (pluginSchemaPromise) return pluginSchemaPromise;
    pluginSchemaLoading = true;
    pluginSchemaPromise = getAIEnginePluginSchema()
      .then((schema) => {
        pluginSchema = schema;
        return schema;
      })
      .catch(() => null)
      .finally(() => {
        pluginSchemaLoading = false;
        pluginSchemaPromise = null;
      });
    return pluginSchemaPromise;
  }

  /**
   * Validate (and compile) a plugin config server-side without saving or
   * contacting the provider (doc 05, §2). Always resolves with the body — the
   * endpoint returns 200 whether the manifest is valid or not.
   */
  async function validatePlugin(
    config: PluginConfig,
  ): Promise<PluginValidateResponse> {
    return validateAIEnginePlugin(config);
  }

  /** Call the provider with the saved key and endpoint (doc 05, §4). */
  async function testEngine(engineKey: string): Promise<PluginTestResponse> {
    return testAIEngine(engineKey);
  }

  /**
   * Update an installed custom engine's plugin config and/or key so it can be
   * re-tested after a failing test (doc 05, suggested modal flow). Refreshes
   * the list on success.
   */
  async function updateCustomEngine(
    engineKey: string,
    data: Omit<AIEnginePatch, 'is_default'>,
  ): Promise<AIEngine> {
    const engine = await updateAIEngine(engineKey, data);
    rememberEngine(engine);
    return engine;
  }

  function closeConfigModal() {
    configRequest++;
    modelsRequest++;
    showConfigModal = false;
    selectedEngine = null;
    availableModels = null;
    apiKeyInput = '';
    apiKeyMessage = null;
    apiKeyLoading = false;
    apiKeyMode = 'cta';
    apiKeyDeleteConfirm = false;
  }

  async function refreshSelectedEngine() {
    if (!selectedEngine) return;
    await fetch();
    const refreshed = engines.find(
      (e) => e.engine_key === selectedEngine?.engine_key,
    );
    if (refreshed) {
      selectedEngine = refreshed;
      apiKeyStatus = refreshed.api_key_status || 'not_configured';
      apiKeyMessage = getStatusMessage(apiKeyStatus);
      apiKeyMode = refreshed.api_key_configured ? 'view' : 'cta';
    }
  }

  async function loadModelsForSelected() {
    if (!selectedEngine) return;
    const key = selectedEngine.engine_key;
    const requestId = ++modelsRequest;
    try {
      loadingModels = true;
      modelsLoadFailed = false;
      const models = await getAIEngineModels(key);
      if (requestId === modelsRequest && selectedEngine?.engine_key === key) availableModels = models;
    } catch (err: any) {
      if (requestId === modelsRequest && selectedEngine?.engine_key === key) {
        error = err;
        modelsLoadFailed = true;
      }
    } finally {
      if (requestId === modelsRequest && selectedEngine?.engine_key === key) loadingModels = false;
    }
  }

  async function updateEngine(
    engineKey: string,
    data: AIEnginePatch,
  ) {
    saving = true;
    try {
      // If setting default engine, update branding settings
      if (data.is_default === true) {
        const branding = await getBranding();
        const engine = engines.find((e) => e.engine_key === engineKey);
        if (!engine) {
          const t = get(_);
          throw new Error(t('aiEngines.toasts.engineNotFound'));
        }

        // Determine the default model to use:
        // 1. Use the model from data if provided (from form)
        // 2. Fall back to engine's current default_model
        // 3. Fall back to first whitelisted model from form data if available
        const defaultModel =
          data.default_model ||
          engine.default_model ||
          (data.whitelisted_models && data.whitelisted_models.length > 0
            ? data.whitelisted_models[0]
            : undefined);

        if (!defaultModel) {
          const t = get(_);
          throw new Error(t('aiEngines.toasts.cannotSetDefaultWithoutModel'));
        }

        // Update branding with new default engine and model
        // Construct the full request body as required by the API
        await updateBranding({
          name: branding.name,
          domain: branding.domain,
          allowed_domains: branding.allowed_domains || [],
          logo_url: branding.logo_url,
          settings: {
            ...branding.settings,
            default_engine: engineKey,
            default_model: defaultModel,
          },
        });
      }

      // Update engine configuration (excluding is_default as it's handled by organization)
      const { is_default, ...engineUpdateData } = data;
      const saved = await updateAIEngine(engineKey, engineUpdateData);
      rememberEngine(saved);
      
      if (is_default) defaultEngineKey = engineKey;
    } catch (err: any) {
      error = err;
      throw err;
    } finally {
      saving = false;
    }
  }

  async function addOrUpdateApiKey() {
    if (!selectedEngine) return;
    const trimmedKey = apiKeyInput.trim();
    if (!trimmedKey) {
      const t = get(_);
      throw new Error(t('aiEngines.apiKey.enterKey'));
    }

    apiKeyLoading = true;
    try {
      await saveAIEngineKey(
        selectedEngine.engine_key,
        trimmedKey,
        engines.some((engine) => engine.engine_key === selectedEngine?.engine_key),
      );
      apiKeyStatus = 'not_validated';
      apiKeyMessage = getStatusMessage('not_validated');
      apiKeyMode = 'view';
      await refreshSelectedEngine();
      apiKeyInput = '';
      // A first key completes half of the Setup guide (ENGG-447).
      void onboarding.refreshSetupStatus();
    } catch (err: any) {
      const t = get(_);
      apiKeyStatus = 'invalid';
      apiKeyMessage =
        err?.message ||
        t('aiEngines.apiKey.invalidDetailed');
      throw err;
    } finally {
      apiKeyLoading = false;
    }
  }

  async function validateApiKey() {
    if (!selectedEngine) {
      const t = get(_);
      throw new Error(t('aiEngines.toasts.noEngineSelected'));
    }
    apiKeyLoading = true;
    try {
      const result = await validateAIEngineKey(selectedEngine.engine_key);
      const t = get(_);
      apiKeyStatus = result.valid ? 'valid' : 'invalid';
      apiKeyMessage =
        result.message ||
        (result.valid
          ? t('aiEngines.apiKey.valid')
          : t('aiEngines.apiKey.invalidDetailed'));
      await refreshSelectedEngine();
      return result;
    } catch (err: any) {
      const t = get(_);
      apiKeyStatus = 'invalid';
      apiKeyMessage =
        err?.message ||
        t('aiEngines.apiKey.invalidDetailed');
      throw err;
    } finally {
      apiKeyLoading = false;
    }
  }

  /**
   * Permanently delete a custom engine, then drop it from the list (and from
   * the open Configure dialog) without a full reload.
   */
  async function deleteCustomEngine(engineKey: string) {
    await deleteCustomAIEngine(engineKey);
    engines = engines.filter((engine) => engine.engine_key !== engineKey);
    if (defaultEngineKey === engineKey) defaultEngineKey = undefined;
    if (selectedEngine?.engine_key === engineKey) closeConfigModal();
  }

  async function removeApiKey() {
    if (!selectedEngine) return;
    apiKeyLoading = true;
    try {
      await deleteAIEngineKey(selectedEngine.engine_key);
      availableModels = null;
      apiKeyMode = 'cta';
      apiKeyStatus = 'not_configured';
      apiKeyMessage = null;
      apiKeyDeleteConfirm = false;
      await refreshSelectedEngine();
      await loadModelsForSelected();
      void onboarding.refreshSetupStatus();
    } catch (err: any) {
      error = err;
      throw err;
    } finally {
      apiKeyLoading = false;
    }
  }

  function resetApiKeyState() {
    apiKeyInput = '';
    apiKeyMessage = null;
    apiKeyStatus = 'not_configured';
    apiKeyLoading = false;
    showApiKey = false;
    apiKeyDeleteConfirm = false;
  }

  function clearError() {
    error = null;
  }

  function isDefaultEngine(engineKey: string): boolean {
    return defaultEngineKey === engineKey;
  }

  function reset() {
    engines = [];
    providerSuggestions = [];
    catalogError = null;
    providerCategoriesData = null;
    providerModelCounts = {};
    isLoading = false;
    error = null;
    defaultEngineKey = undefined;
    showConfigModal = false;
    showConnectModal = false;
    showBrowseModal = false;
    showCustomModal = false;
    selectedEngine = null;
    availableModels = null;
    loadingModels = false;
    loadingOrganization = false;
    saving = false;
    creating = false;
    resetApiKeyState();
    formData = {
      is_enabled: true,
      whitelisted_models: [],
      default_model: null,
      is_default: false,
    };
  }

  return {
    // State getters
    get engines() {
      return engines;
    },
    get suggestedEngines() {
      return mergeProviderSuggestions(engines, providerSuggestions);
    },
    get catalogError() {
      return catalogError;
    },
    get providerCategoriesData() {
      return providerCategoriesData;
    },
    get providerModelCounts() {
      return providerModelCounts;
    },
    get isLoading() {
      return isLoading;
    },
    get error() {
      return error;
    },
    get showConfigModal() {
      return showConfigModal;
    },
    get showConnectModal() {
      return showConnectModal;
    },
    get showBrowseModal() {
      return showBrowseModal;
    },
    get showCustomModal() {
      return showCustomModal;
    },
    get creating() {
      return creating;
    },
    get pluginSchema() {
      return pluginSchema;
    },
    get pluginSchemaLoading() {
      return pluginSchemaLoading;
    },
    get selectedEngine() {
      return selectedEngine;
    },
    get availableModels() {
      return availableModels;
    },
    get loadingModels() {
      return loadingModels;
    },
    get loadingOrganization() {
      return loadingOrganization;
    },
    get apiKeyInput() {
      return apiKeyInput;
    },
    get apiKeyStatus() {
      return apiKeyStatus;
    },
    get apiKeyMessage() {
      return apiKeyMessage;
    },
    get apiKeyLoading() {
      return apiKeyLoading;
    },
    get showApiKey() {
      return showApiKey;
    },
    get apiKeyMode() {
      return apiKeyMode;
    },
    get apiKeyDeleteConfirm() {
      return apiKeyDeleteConfirm;
    },
    get formData() {
      return formData;
    },
    get saving() {
      return saving;
    },

    // State setters
    set apiKeyInput(value: string) {
      apiKeyInput = value;
    },
    set apiKeyStatus(value: ApiKeyStatus) {
      apiKeyStatus = value;
      apiKeyMessage = getStatusMessage(value);
    },
    set apiKeyMessage(value: string | null) {
      apiKeyMessage = value;
    },
    set showApiKey(value: boolean) {
      showApiKey = value;
    },
    set apiKeyMode(value: ApiKeyMode) {
      apiKeyMode = value;
    },
    set apiKeyDeleteConfirm(value: boolean) {
      apiKeyDeleteConfirm = value;
    },
    set formData(value: typeof formData) {
      formData = value;
    },
    set showBrowseModal(value: boolean) {
      showBrowseModal = value;
    },
    set showCustomModal(value: boolean) {
      showCustomModal = value;
    },

    // Methods
    get modelsLoadFailed() { return modelsLoadFailed; },
    rememberEngine,
    fetch,
    toggleEngineStatus,
    openConfigModal,
    closeConfigModal,
    openConnectModal,
    closeConnectModal,
    openBrowseModal,
    closeBrowseModal,
    openCustomModal,
    closeCustomModal,
    createEngine,
    fetchPluginSchema,
    validatePlugin,
    testEngine,
    updateCustomEngine,
    refreshSelectedEngine,
    loadModelsForSelected,
    updateEngine,
    addOrUpdateApiKey,
    validateApiKey,
    removeApiKey,
    deleteCustomEngine,
    resetApiKeyState,
    getStatusMessage,
    clearError,
    isDefaultEngine,
    reset,
  };
}

export const aiEnginesStore = createAIEnginesStore();

