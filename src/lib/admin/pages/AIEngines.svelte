<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import { onMount, tick } from "svelte";
  import { _ } from "svelte-i18n";
  import AdminEmptyState from "../components/AdminEmptyState.svelte";
  import AdminPanelCard from "../components/AdminPanelCard.svelte";
  import GridIcon from "../../components/icons/GridIcon.svelte";
  import ListIcon from "../../components/icons/ListIcon.svelte";
  import PageHeader from "../components/PageHeader.svelte";
  import LoadingSpinner from "../components/LoadingSpinner.svelte";
  import Modal from "../components/Modal.svelte";
  import DestructiveConfirmModal from "../components/DestructiveConfirmModal.svelte";
  import { toast } from "../../components/Toaster.svelte";
  import { ApiError } from "../../api/client.js";
  import { getAnalyticsOverview } from "../../api/admin/analytics.js";
  import { getAIEngine, getAIEngineModels } from "../../api/admin/AiEngines.js";
  import { getModels } from "../../api/models.js";
  import type { SpecialtyInfo, PriceTierInfo } from "../../api/models.js";
  import {
    specialtyLabel,
    priceTierLabel,
    shouldShowSpecialtyBadge,
  } from "../../features/chat/modelCatalog.js";
  import { getLocalizedError } from "../../utils/errorLocalization.js";
  import {
    providerIconSvg,
    providerIconUrl,
  } from "../../utils/providerIcon.js";
  import type {
    AIEngine,
    AIEngineModel,
    AIEngineModels,
    AIEnginePatch,
    PluginConfig,
    PluginTestResponse,
    PluginValidateResponse,
  } from "../types.js";
  import { formatNumber } from "../../utils/format.js";
  import { addManualChatModel, declaredEngineModels, hasSelectableEngineModels, mergeEngineModelOptions, savedModelOptions, supportsManualChatModels } from "../customEngineModels.js";
  import {
    categoryForEngine,
    categoryOrder,
    categoryLabel as categoryLabelFor,
  } from "../providerCategories.js";
  import openaiCompatibleManifest from "../data/openai-compatible.provider.json";
  import { aiEnginesStore } from "../stores/index.js";
  import { permissionsStore } from "../../features/auth/index.js";
  import { PERMISSIONS } from "../../features/auth/permissions.js";
  import { setPageTitle } from "../../utils/pageTitle";

  $effect(() => {
    setPageTitle($_("aiEngines.title"));
  });

  const store = aiEnginesStore;
  const canManageEngines = $derived(permissionsStore.canManageAiEngines());
  // The "most used this week" tile reads the analytics overview. Engine admins
  // do not necessarily hold analytics:view, so the tile is best-effort: without
  // the grant (or if the call fails) it falls back to "no usage recorded".
  const canViewAnalytics = $derived(
    permissionsStore.hasPermission(PERMISSIONS.analytics.view),
  );

  /** ".status-filters" — the three pills under the section heading. */
  type EngineFilter = "all" | "connected" | "attention";
  /** ".view-switcher" — the design opens on the list. */
  type EngineView = "list" | "grid";

  /** Cards a ".bp-group" shows before its "+ Show N more". */
  const BROWSE_GROUP_PREVIEW = 3;

  /**
   * Seed for the "Add Custom Engine" dialog's manifest editor: the backend's own
   * reference manifest for OpenAI-compatible HTTP/SSE APIs
   * (`llm-plugin/examples/openai-compatible.provider.json`), so an untouched
   * dialog validates cleanly (doc 05, §1). `$schema` is stripped in the bundled
   * copy because the backend rejects unknown top-level keys.
   */
  const DEFAULT_PLUGIN_JSON = JSON.stringify(
    openaiCompatibleManifest,
    null,
    2,
  );

  let query = $state("");
  // For now the page lists connected engines only; the status-filter pills
  // are commented out below. Restore "all" as the default when they come back.
  let filter = $state<EngineFilter>("connected");
  let view = $state<EngineView>("grid");
  let modelQuery = $state("");
  let configModelId = $state("");
  let configPluginDraft = $state<PluginConfig | null>(null);

  // ---- "Browse Providers" dialog (.bp-modal) ----
  let browseQuery = $state("");
  // "all", a published category id, or OTHER_CATEGORY_ID for the fallback group.
  let browseCategory = $state<string>("all");
  /** Categories the reader expanded past their preview row. */
  let expandedGroups = $state<Record<string, boolean>>({});

  // ---- "Add Custom Engine" dialog (.ace-modal) — the five-step plugin flow
  //      from doc 05: Format → Validate → Install (disabled) → Test → Enable. ----
  let customForm = $state({
    display_name: "",
    /** Optional endpoint override (plugin_config.baseUrlOverride). */
    base_url: "",
    plugin_json: DEFAULT_PLUGIN_JSON,
    api_key: "",
  });
  let customError = $state<string | null>(null);
  let customNameEl = $state<HTMLInputElement | null>(null);

  // Advanced opt-ins that the validate/install payload carries.
  let allowInsecureHttp = $state(false);
  let allowPrivateNetwork = $state(false);
  let showAdvanced = $state(false);

  // Step 2 (Validate) — always a 200; `valid` drives the preview vs. error.
  let validating = $state(false);
  let validation = $state<PluginValidateResponse | null>(null);
  /** The exact plugin_config that produced `validation` — install reuses it verbatim. */
  let validatedConfig = $state<PluginConfig | null>(null);
  let validateTimer: ReturnType<typeof setTimeout> | null = null;
  /** Monotonic tag so a superseded validate response can't overwrite a newer one. */
  let validateSeq = 0;

  // Preview-phase model whitelist (prefilled from the validated models).
  let customWhitelist = $state<string[]>([]);
  let customDefaultModel = $state<string | null>(null);
  let customDiscovered = $state<AIEngineModel[]>([]);
  let customDiscoveryStatus = $state<string | null>(null);
  let customSavedModels = $state<string[]>([]);
  let customModelId = $state("");
  let modelDiscoveryNote = $state("");
  let refreshingModels = $state(false);
  let resumeKey = $state<string | null>(null);
  let resuming = $state(false);
  let initialModelSelectionSet = false;
  let customConfigurationJson = $state("{}");

  // Step 3 (Install) — the engine, installed disabled.
  let installedEngineKey = $state<string | null>(null);

  // Step 4 (Test) — the recorded key-status result.
  let testing = $state(false);
  let testResult = $state<PluginTestResponse | null>(null);

  // Step 5 (Enable).
  let enabling = $state(false);

  const customWhitelistSet = $derived(new Set(customWhitelist));

  /** True once the editor holds a parseable JSON object (gates Validate). */
  const customJsonParses = $derived.by(() => {
    try {
      const parsed = JSON.parse(customForm.plugin_json);
      return !!parsed && typeof parsed === "object" && !Array.isArray(parsed);
    } catch {
      return false;
    }
  });

  /** Parse the editor text into a manifest object, or throw with line/column. */
  function parseManifest(): Record<string, unknown> {
    const parsed = JSON.parse(customForm.plugin_json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not an object");
    }
    return parsed as Record<string, unknown>;
  }

  /** The current editor state as a plugin_config payload (doc 05, §2/§3). */
  function buildPluginConfig(): PluginConfig {
    const baseUrl = customForm.base_url.trim();
    const configuration = JSON.parse(customConfigurationJson);
    if (!configuration || typeof configuration !== "object" || Array.isArray(configuration)) {
      throw new Error("configuration must be an object");
    }
    return {
      manifest: parseManifest(),
      configuration,
      baseUrlOverride: baseUrl ? baseUrl : null,
      allowInsecureHttp,
      allowPrivateNetwork,
    };
  }

  /** Human label for a capability chip row from the validate response. */
  const customCapabilityChips = $derived.by(() => {
    const caps = validation?.capabilities;
    if (!caps) return [] as string[];
    const chips: string[] = [];
    const chat = caps.chat;
    if (chat && typeof chat === "object") {
      chips.push($_("aiEngines.custom.caps.chat"));
      if (chat.streaming) chips.push($_("aiEngines.custom.caps.streaming"));
      if (chat.tools) chips.push($_("aiEngines.custom.caps.tools"));
      if (chat.vision) chips.push($_("aiEngines.custom.caps.vision"));
      if (chat.reasoning) chips.push($_("aiEngines.custom.caps.reasoning"));
    }
    if (caps.embeddings) chips.push($_("aiEngines.custom.caps.embeddings"));
    if (caps.imageGeneration) chips.push($_("aiEngines.custom.caps.imageGen"));
    if (caps.modelListing) chips.push($_("aiEngines.custom.caps.modelListing"));
    return chips;
  });

  /**
   * Progress across the four flow actions: 0 before a valid manifest, 1 once
   * valid (ready to install), 2 once installed (ready to test), 3 once the test
   * passes (ready to enable).
   */
  const customStepIndex = $derived(
    installedEngineKey
      ? testResult?.valid
        ? 3
        : 2
      : validation?.valid
        ? 1
        : 0,
  );

  /** Ask for the key only when the manifest declares a credential slot. */
  const showCustomKeyField = $derived(
    validation?.credential_required === true ||
      (!!installedEngineKey && validation?.credential_required !== false),
  );

  /** Model choices must outlive toggling one of them off. */
  const customModelOptions = $derived.by(() => {
    const declared = declaredEngineModels(validatedConfig);
    // Only a complete listing shows that a saved model is gone; a failed or pending one
    // hides live-only models, which must stay selected rather than be dropped on save.
    const complete = customDiscoveryStatus === "live" || customDiscoveryStatus === "configured_only";
    return mergeEngineModelOptions(customDiscovered, declared, complete ? [] : savedModelOptions(customSavedModels))
      .map((m) => ({ id: m.model_id, name: m.display_name }));
  });
  const selectedCustomModels = $derived(customWhitelist.filter((id) =>
    customModelOptions.some((model) => model.id === id)
  ));
  const hasSelectedCustomModel = $derived(selectedCustomModels.length > 0);
  // A failed live listing may still enable the configured models, but never a rejected key,
  // including one rejected by an earlier test that a later outage could not re-check.
  const keyRejected = $derived(
    testResult?.api_key_status === "invalid" ||
    testResult?.error_class === "unauthorized" || testResult?.error_class === "missing_credential",
  );
  const customCanEnable = $derived(
    !keyRejected &&
    (testResult?.valid || (testResult?.mode === "model_list" && hasSelectedCustomModel)) &&
    (hasSelectedCustomModel || (validation?.capabilities?.embeddings &&
      !validation.capabilities.chat && !validation.capabilities.imageGeneration)),
  );
  /** Requests per engine key over the last 7 days. Empty until analytics loads. */
  let weeklyRequests = $state<Record<string, number>>({});
  /**
   * Brand marks from the models catalog (GET /models), keyed by provider key and
   * name. The engine list does not always carry `icon`; the catalog that the chat
   * composer draws its provider logos from does, and the keys line up, so it is
   * the fallback rather than dropping to a bare initial.
   */
  let providerIcons = $state<
    Record<string, { icon?: string; icon_dark?: string }>
  >({});
  /**
   * Models the catalog lists per provider, keyed the same way. Backs the
   * "N models available" line on a ".bp-card"; an engine with no key usually
   * contributes nothing to the catalog, so it falls back to the whitelist.
   */
  let providerModelCounts = $state<Record<string, number>>({});

  /**
   * Per-model catalog metadata from GET /models (specialty + price tier), keyed
   * by `<providerKeyOrName>::<modelId>` (both lower-cased). Lets the admin
   * Configure screen show the same "fast / cheap" badges — with descriptions —
   * that end users see, by joining the public catalog to the engine's models.
   * The admin models endpoint itself doesn't carry these fields.
   */
  let modelCatalogMeta = $state<
    Record<string, { specialty?: string; price_tier?: string }>
  >({});
  /** Specialty catalog (codes → English label + description) from GET /models. */
  let catalogSpecialties = $state<SpecialtyInfo[]>([]);
  /** Price-tier catalog (codes → English label) from GET /models. */
  let catalogPriceTiers = $state<PriceTierInfo[]>([]);

  /** Catalog metadata for one engine model, or undefined when the catalog omits it. */
  function catalogMetaFor(
    engineKey: string | undefined,
    modelId: string | undefined,
  ): { specialty?: string; price_tier?: string } | undefined {
    if (!engineKey || !modelId) return undefined;
    return modelCatalogMeta[`${engineKey.toLowerCase()}::${modelId.toLowerCase()}`];
  }

  /** The human description for a specialty code, from the catalog (for tooltips). */
  function specialtyDescription(code: string | undefined): string | undefined {
    if (!code) return undefined;
    return catalogSpecialties.find((s) => s.id === code)?.description;
  }

  // A distinct hue per specialty / price tier so each tag is its own colour.
  // The pill CSS turns the hue into a light-tint (light mode) or soft-dark
  // (dark mode) fill, so all tags stay legible without hand-tuning each one.
  // An unknown code falls back to a neutral slate hue.
  const SPECIALTY_HUE: Record<string, number> = {
    general: 220,
    frontier: 270,
    reasoning: 238,
    coding: 212,
    agentic: 184,
    'fast-cheap': 146,
    'long-context': 46,
    multimodal: 322,
    research: 200,
    writing: 344,
    multilingual: 24,
    'image-generation': 292,
  };
  const PRICE_HUE: Record<string, number> = {
    free: 150,
    cheap: 176,
    moderate: 44,
    expensive: 26,
    premium: 348,
  };
  const NEUTRAL_HUE = 220;

  function specialtyHue(code: string | undefined): number {
    return (code ? SPECIALTY_HUE[code] : undefined) ?? NEUTRAL_HUE;
  }
  function priceHue(code: string | undefined): number {
    return (code ? PRICE_HUE[code] : undefined) ?? NEUTRAL_HUE;
  }

  // Whether a whitelist model generates images (vs. text). Prefer the registry
  // `model_type` when the backend provides it; otherwise fall back to a
  // name-based heuristic covering the known image models (gpt-image-*, the
  // gemini "*-image" / Nano Banana family).
  function isImageEngineModel(model: {
    model_type?: string;
    model_id?: string;
    display_name?: string;
  }): boolean {
    if (model.model_type) return model.model_type === "image_generator";
    const hint =
      `${model.model_id ?? ""} ${model.display_name ?? ""}`.toLowerCase();
    return /image/.test(hint);
  }

  const apiKeyMessageId = "ai-engine-api-key-message";
  const defaultModelHintId = "ai-engine-default-model-hint";
  const systemDefaultHintId = "ai-engine-system-default-hint";
  const modalEngineStatusLabelId = "ai-engine-modal-status-label";
  let isDarkMode = $state(false);
  let apiKeyInputEl = $state<HTMLInputElement | null>(null);
  let connectInputEl = $state<HTMLInputElement | null>(null);

  function focusApiKeyInput() {
    tick().then(() => {
      apiKeyInputEl?.focus();
      apiKeyInputEl?.select();
    });
  }

  function syncThemeState() {
    isDarkMode =
      document.documentElement.classList.contains("dark") ||
      window.matchMedia("(prefers-color-scheme: dark)").matches;
  }

  function getIconForTheme(iconSource?: {
    icon?: string;
    icon_dark?: string;
  }): string | undefined {
    if (!iconSource) return undefined;
    return isDarkMode
      ? iconSource.icon_dark || iconSource.icon
      : iconSource.icon;
  }

  /** The engine's own mark, else the models catalog's, else nothing. */
  function engineIcon(engine?: AIEngine | null): string | undefined {
    if (!engine) return undefined;
    if (engine.icon) return getIconForTheme(engine);
    const fallback =
      providerIcons[engine.engine_key.toLowerCase()] ??
      providerIcons[engine.display_name.toLowerCase()];
    return getIconForTheme(fallback);
  }

  /** An engine is "connected" once it holds a key — the design's card split. */
  function isConnected(engine: AIEngine): boolean {
    return Boolean(engine.api_key_configured || engine.plugin_config);
  }

  function initialOf(name: string): string {
    return (name.trim()[0] ?? "?").toUpperCase();
  }

  // Optimize .includes() lookups from O(n) to O(1)
  const whitelistedSet = $derived(new Set(store.formData.whitelisted_models));

  const connectedCount = $derived(store.engines.filter(isConnected).length);

  const whitelistedTotal = $derived(
    store.engines.reduce(
      (sum, e) => sum + (e.whitelisted_models?.length ?? 0),
      0,
    ),
  );

  const mostUsed = $derived.by(() => {
    let best: { engine: AIEngine; requests: number } | null = null;
    for (const engine of store.engines) {
      const requests = weeklyRequests[engine.engine_key.toLowerCase()] ?? 0;
      if (requests > 0 && (!best || requests > best.requests)) {
        best = { engine, requests };
      }
    }
    return best;
  });

  function matchesQuery(engine: AIEngine, q: string): boolean {
    if (!q) return true;
    return (
      engine.display_name.toLowerCase().includes(q) ||
      engine.engine_key.toLowerCase().includes(q)
    );
  }

  /**
   * "Connected" is a live key, not merely a stored one: the design's green dot
   * means the engine is enabled and its key last validated clean. Everything
   * else — no key, an invalid key, an unvalidated key, a disabled engine —
   * is what the third pill calls "needs attention".
   */
  function isHealthy(engine: AIEngine): boolean {
    return (
      engine.api_key_configured &&
      engine.is_enabled &&
      engine.api_key_status === "valid"
    );
  }

  /** The list the search box has narrowed; the pills count within it. */
  const searchedEngines = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return store.engines.filter((engine) => matchesQuery(engine, q));
  });

  const healthyCount = $derived(searchedEngines.filter(isHealthy).length);

  const attentionCount = $derived(searchedEngines.length - healthyCount);

  const visibleEngines = $derived.by(() =>
    searchedEngines.filter((engine) => {
      // "Your Engines" lists every engine the user has configured a key for —
      // matching the "N of 18 connected" stat — even when it is still disabled
      // or its key is unvalidated (e.g. a key just added, is_enabled: false,
      // not_validated). Such an engine renders in a disabled state with the
      // enable toggle active, so the user can turn it on from here.
      if (filter === "connected") return isConnected(engine);
      // Hidden for now along with their pills: engines that need attention
      // (no key, invalid or unvalidated key, disabled) and the "All" view.
      // if (filter === "attention") return !isHealthy(engine);
      // return true;
      return false;
    }),
  );

  /** Providers you have not connected yet — what ".bp-modal" offers to add. */
  const availableProviders = $derived(
    store.suggestedEngines.filter((engine) => !isConnected(engine)),
  );

  /** Grouping published by the backend; `null` → a single "Other" bucket. */
  const categoriesData = $derived(store.providerCategoriesData);
  /** The category id an engine belongs to, per the published map. */
  const engineCategory = (engine: AIEngine): string =>
    categoryForEngine(categoriesData, engine.engine_key);
  /** Render order of the groups, filtered later to those with engines. */
  const categoryIdOrder = $derived(categoryOrder(categoriesData));

  const browseMatches = $derived.by(() => {
    const q = browseQuery.trim().toLowerCase();
    return availableProviders.filter((engine) => {
      if (
        browseCategory !== "all" &&
        engineCategory(engine) !== browseCategory
      ) {
        return false;
      }
      return matchesQuery(engine, q);
    });
  });

  /** Every category that has at least one provider, with its engines. */
  const browseGroups = $derived.by(() => {
    const buckets = new Map<string, AIEngine[]>();
    for (const engine of browseMatches) {
      const key = engineCategory(engine);
      const bucket = buckets.get(key);
      if (bucket) bucket.push(engine);
      else buckets.set(key, [engine]);
    }
    return categoryIdOrder
      .filter((key) => buckets.has(key))
      .map((key) => ({ key, engines: buckets.get(key) as AIEngine[] }));
  });

  /** Tab strip counts — computed before the tab filter, over the search only. */
  const browseTabCounts = $derived.by(() => {
    const q = browseQuery.trim().toLowerCase();
    const counts: Record<string, number> = {};
    let total = 0;
    for (const engine of availableProviders) {
      if (!matchesQuery(engine, q)) continue;
      total += 1;
      const key = engineCategory(engine);
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return { counts, total };
  });

  const browseTabs = $derived(
    categoryIdOrder.filter((key) => browseTabCounts.counts[key] > 0),
  );

  /**
   * Models for a ".bp-card": the discovery manifest's count first (known before
   * the provider is connected), then the chat catalog, then the whitelist.
   */
  function providerModelCount(engine: AIEngine): number {
    return (
      store.providerModelCounts[engine.engine_key.toLowerCase()] ??
      providerModelCounts[engine.engine_key.toLowerCase()] ??
      providerModelCounts[engine.display_name.toLowerCase()] ??
      engine.whitelisted_models?.length ??
      0
    );
  }

  /**
   * The group heading: the label the backend publishes for a category, with a
   * localized fallback for the synthetic "Other" bucket (and for any id the
   * document does not define).
   */
  function categoryLabel(key: string): string {
    return (
      categoryLabelFor(categoriesData, key) ??
      $_("aiEngines.browse.categories.other")
    );
  }

  // A failed listing, or a failed request for it, cannot show that a saved model is gone,
  // so saved models stay listed and editable.
  const allModels = $derived(mergeEngineModelOptions(
    store.availableModels?.models ?? [],
    declaredEngineModels(configPluginDraft ?? store.selectedEngine?.plugin_config ?? null),
    store.modelsLoadFailed || store.availableModels?.discovery?.status === "failed"
      ? savedModelOptions(store.selectedEngine?.whitelisted_models ?? []) : [],
  ));

  const visibleModels = $derived.by(() => {
    const q = modelQuery.trim().toLowerCase();
    if (!q) return allModels;
    return allModels.filter(
      (model) =>
        model.model_id.toLowerCase().includes(q) ||
        model.display_name.toLowerCase().includes(q),
    );
  });

  const whitelistedModels = $derived(
    allModels.filter((model) => whitelistedSet.has(model.model_id)),
  );

  const defaultModelIsImage = $derived.by(() => {
    const model = allModels.find(
      (m) => m.model_id === store.formData.default_model,
    );
    return !!model && isImageEngineModel(model);
  });

  function toISODate(date: Date): string {
    return date.toISOString().split("T")[0];
  }

  async function fetchProviderIcons() {
    try {
      const catalog = await getModels();
      const providers = catalog.providers;
      const map: Record<string, { icon?: string; icon_dark?: string }> = {};
      const counts: Record<string, number> = {};
      const meta: Record<string, { specialty?: string; price_tier?: string }> = {};
      const recordMeta = (brandKey: string | undefined, model: { key?: string; name?: string; specialty?: string; price_tier?: string }) => {
        if (!brandKey) return;
        const entry = { specialty: model.specialty, price_tier: model.price_tier };
        if (model.key) meta[`${brandKey.toLowerCase()}::${model.key.toLowerCase()}`] = entry;
        // Also key by display name: the admin endpoint's model_id usually matches
        // the catalog key, but some engines surface the name instead.
        if (model.name) meta[`${brandKey.toLowerCase()}::${model.name.toLowerCase()}`] = entry;
      };
      for (const provider of providers ?? []) {
        const mark = { icon: provider.icon, icon_dark: provider.icon_dark };
        const total = provider.models?.length ?? 0;
        if (provider.key) {
          map[provider.key.toLowerCase()] = mark;
          counts[provider.key.toLowerCase()] = total;
        }
        if (provider.name) {
          map[provider.name.toLowerCase()] = mark;
          counts[provider.name.toLowerCase()] = total;
        }
        for (const model of provider.models ?? []) {
          recordMeta(provider.key, model);
          recordMeta(provider.name, model);
        }
      }
      providerIcons = map;
      providerModelCounts = counts;
      modelCatalogMeta = meta;
      catalogSpecialties = catalog.specialties ?? [];
      catalogPriceTiers = catalog.price_tiers ?? [];
    } catch {
      // Logos/metadata are decoration — fall back to the initial-letter tile and
      // no badges.
      providerIcons = {};
      providerModelCounts = {};
      modelCatalogMeta = {};
      catalogSpecialties = [];
      catalogPriceTiers = [];
    }
  }

  async function fetchWeeklyUsage() {
    if (!canViewAnalytics) return;
    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - 7);

    try {
      const overview = await getAnalyticsOverview({
        start_date: toISODate(start),
        end_date: toISODate(end),
      });
      const totals: Record<string, number> = {};
      for (const model of overview.top_models ?? []) {
        const provider = (model.model_provider ?? "").toLowerCase();
        if (!provider) continue;
        totals[provider] =
          (totals[provider] ?? 0) + (model.total_requests ?? 0);
      }
      weeklyRequests = totals;
    } catch {
      // Supplementary tile — the rest of the page still reads without it.
      weeklyRequests = {};
    }
  }

  /** Micros sentinel the backend uses for an unmetered / unlimited allowance. */
  const UNLIMITED_MICROS = Number.MAX_SAFE_INTEGER;

  /**
   * Format a micros amount (1e-6 of a currency unit) for display. ISO 4217
   * codes get the locale's currency formatting ("$120.50", "-$0.20"); a
   * provider token like "credits" falls back to a plain number plus the token.
   */
  function formatMoney(micros: number, currency: string): string {
    const amount = micros / 1_000_000;
    const code = (currency || "").toUpperCase();
    if (/^[A-Z]{3}$/.test(code)) {
      try {
        return formatNumber(amount, {
          style: "currency",
          currency: code,
          maximumFractionDigits: 2,
        });
      } catch {
        // Not a currency Intl recognises — fall through to the plain form.
      }
    }
    const n = formatNumber(amount, { maximumFractionDigits: 2 });
    return currency ? `${n} ${currency}` : n;
  }

  type BalanceTone = "ok" | "warn" | "danger" | "neutral";

  /**
   * Normalize the engine's embedded balance into what the card draws, or `null`
   * when there is nothing worth showing (no balance object, or a provider that
   * reports no figure — `unsupported` / `unavailable` / an unconfigured key).
   */
  function balanceView(engine: AIEngine) {
    const raw = engine.balance;
    if (!raw) return null;
    const status = (raw.status || "").toLowerCase();
    const primary = raw.balances?.[0];
    if (!primary) return null;

    const unlimited = primary.available_micros >= UNLIMITED_MICROS;
    // An engine that can't serve requests is a hard warning, whatever the
    // headline status reads (e.g. "available" but overdrawn).
    const canUse = raw.can_use !== false;

    let tone: BalanceTone;
    let statusKey: string;
    if (!canUse) {
      tone = "danger";
      statusKey = "insufficient";
    } else if (status === "available") {
      tone = "ok";
      statusKey = "available";
    } else if (status === "low") {
      tone = "warn";
      statusKey = "low";
    } else if (status === "exhausted") {
      tone = "danger";
      statusKey = "exhausted";
    } else if (status === "error") {
      tone = "warn";
      statusKey = "error";
    } else {
      tone = "neutral";
      statusKey = status || "available";
    }

    // Usage bar only when the grant is a sensible ceiling for a non-negative
    // balance — the backend sometimes sends granted 0, omits it, or reports it
    // below the available amount, none of which make a meaningful gauge.
    const granted = primary.granted_micros;
    const hasBar =
      !unlimited &&
      typeof granted === "number" &&
      granted > 0 &&
      primary.available_micros >= 0 &&
      primary.available_micros <= granted;
    const fillPct = hasBar
      ? Math.min(
          100,
          Math.max(
            0,
            Math.round((primary.available_micros / granted!) * 100),
          ),
        )
      : 0;

    return {
      tone,
      statusKey,
      canUse,
      unlimited,
      amountText: unlimited
        ? $_("aiEngines.balance.unlimited")
        : formatMoney(primary.available_micros, primary.currency),
      grantedText: hasBar ? formatMoney(granted!, primary.currency) : "",
      hasBar,
      fillPct,
      extraCount: Math.max(0, (raw.balances?.length ?? 0) - 1),
      topUpUrl: raw.top_up_url || null,
      checkedAt: raw.checked_at,
    };
  }

  async function toggleEngineStatus(engine: AIEngine) {
    try {
      await store.toggleEngineStatus(engine);
      toast.success(
        $_(
          "aiEngines.toasts." + (!engine.is_enabled ? "enabled" : "disabled"),
          {
            values: { name: engine.display_name },
          },
        ),
      );
    } catch (err: any) {
      const errorMessage =
        err instanceof ApiError
          ? getLocalizedError(err, "description", $_)
          : err.message;
      toast.error(errorMessage || $_("aiEngines.toasts.failedToUpdate"));
    }
  }

  function openConfig(engine: AIEngine) {
    modelQuery = "";
    configModelId = "";
    configPluginDraft = null;
    store.openConfigModal(engine);
  }

  function addConfiguredModel() {
    const config = configPluginDraft ?? store.selectedEngine?.plugin_config;
    if (!config) return;
    const result = addManualChatModel(config, configModelId);
    if (!result) {
      toast.error($_("aiEngines.custom.errors.manualModel"));
      return;
    }
    if (result !== config) configPluginDraft = result;
    const id = configModelId.trim();
    if (!store.formData.whitelisted_models.includes(id)) toggleModelSelection(id);
    configModelId = "";
  }

  async function handleConfigSubmit() {
    if (!store.selectedEngine) return;
    const plugin = configPluginDraft ?? store.selectedEngine.plugin_config;

    // Validate: at least one model must be whitelisted if API key is configured
    if (
      (plugin ? hasSelectableEngineModels(plugin) : store.selectedEngine.api_key_configured) &&
      store.formData.is_enabled &&
      store.formData.whitelisted_models.length === 0
    ) {
      toast.error($_("aiEngines.toasts.pleaseWhitelistModel"));
      return;
    }

    // Validate: default model is required when models are whitelisted
    if (
      (store.selectedEngine.api_key_configured || store.selectedEngine.plugin_config) &&
      store.formData.whitelisted_models.length > 0 &&
      !store.formData.default_model
    ) {
      toast.error($_("aiEngines.toasts.selectDefaultModel"));
      return;
    }

    // Validate: default model must be in whitelisted models
    if (
      store.formData.default_model &&
      !store.formData.whitelisted_models.includes(store.formData.default_model)
    ) {
      toast.error($_("aiEngines.toasts.defaultMustBeWhitelisted"));
      return;
    }

    // Prevent unsetting the default engine if it's currently the default
    const isCurrentlyDefault = store.isDefaultEngine(
      store.selectedEngine.engine_key,
    );
    if (isCurrentlyDefault && !store.formData.is_default) {
      toast.error($_("aiEngines.toasts.cannotRemoveDefault"));
      return;
    }

    try {
      const updateData: AIEnginePatch = {
        is_enabled: store.formData.is_enabled,
        whitelisted_models: store.formData.whitelisted_models,
        // Each engine has its own default_model (independent of is_default flag)
        default_model: store.formData.default_model || "",
        // is_default marks which engine is THE system default
        is_default: store.formData.is_default,
        ...(configPluginDraft ? { plugin_config: configPluginDraft } : {}),
      };

      // Backend will automatically unset other engines when is_default: true
      await store.updateEngine(store.selectedEngine.engine_key, updateData);

      const action = store.formData.is_default
        ? $_("aiEngines.toasts.setAsDefault", {
            values: { name: store.selectedEngine.display_name },
          })
        : $_("aiEngines.toasts.updated", {
            values: { name: store.selectedEngine.display_name },
          });
      toast.success(action);
      store.closeConfigModal();
    } catch (err: any) {
      const errorMessage =
        err instanceof ApiError
          ? getLocalizedError(err, "description", $_)
          : err.message;
      toast.error(errorMessage || $_("aiEngines.toasts.failedToUpdate"));
    }
  }

  async function handleAddOrUpdateApiKey() {
    try {
      await store.addOrUpdateApiKey();
      toast.success($_("aiEngines.apiKey.added"));
    } catch (err: any) {
      const errorMessage =
        err instanceof ApiError
          ? getLocalizedError(err, "description", $_)
          : err.message;
      toast.error(
        errorMessage || store.apiKeyMessage || $_("aiEngines.apiKey.invalid"),
      );
    }
  }

  function openConnect(engine: AIEngine) {
    store.openConnectModal(engine);
    tick().then(() => connectInputEl?.focus());
  }

  async function handleConnectSubmit() {
    const engine = store.selectedEngine;
    if (!engine) return;
    try {
      await store.addOrUpdateApiKey();
      toast.success(
        $_("aiEngines.connect.connected", {
          values: { name: engine.display_name },
        }),
      );
      store.closeConnectModal();
    } catch (err: any) {
      const errorMessage =
        err instanceof ApiError
          ? getLocalizedError(err, "description", $_)
          : err.message;
      toast.error(
        errorMessage || store.apiKeyMessage || $_("aiEngines.apiKey.invalid"),
      );
    }
  }

  async function handleValidateApiKey() {
    try {
      const result = await store.validateApiKey();
      const message = store.apiKeyMessage || $_("aiEngines.apiKey.valid");
      if (result.valid) {
        toast.success(message);
      } else {
        toast.error(message);
      }
    } catch (err: any) {
      const errorMessage =
        err instanceof ApiError
          ? getLocalizedError(err, "description", $_)
          : err.message;
      toast.error(
        errorMessage || store.apiKeyMessage || $_("aiEngines.apiKey.invalid"),
      );
    }
  }

  // ===== Delete a custom engine (DELETE /admin/ai-engines/{engine_key}) =====
  /** The custom engine awaiting the destructive confirm, or null. */
  let engineToDelete = $state<AIEngine | null>(null);
  let deletingEngine = $state(false);

  /** Only engines installed from a manifest ("Add Custom Engine") can be deleted. */
  function isCustomEngine(engine: AIEngine | null | undefined): boolean {
    return Boolean(engine?.plugin_config);
  }

  /** What deleting takes with it — shown in the confirm's impact box. */
  const deleteEngineImpacts = $derived.by(() => {
    const engine = engineToDelete;
    if (!engine) return [];
    const lines = [
      $_("aiEngines.deleteEngine.impacts.config"),
      $_("aiEngines.deleteEngine.impacts.key"),
      $_("aiEngines.deleteEngine.impacts.models", {
        values: { count: engine.whitelisted_models?.length ?? 0 },
      }),
      $_("aiEngines.deleteEngine.impacts.chats"),
    ];
    if (store.isDefaultEngine(engine.engine_key)) {
      lines.push($_("aiEngines.deleteEngine.impacts.default"));
    }
    return lines;
  });

  /** Swap the Configure dialog for the confirm, so only one dialog is open. */
  function requestDeleteEngine() {
    const engine = store.selectedEngine;
    if (!isCustomEngine(engine)) return;
    store.closeConfigModal();
    engineToDelete = engine;
  }

  /** Cancel returns the admin to the Configure dialog they came from. */
  function cancelDeleteEngine() {
    if (deletingEngine) return;
    const engine = engineToDelete;
    engineToDelete = null;
    if (engine) openConfig(engine);
  }

  async function confirmDeleteEngine() {
    const engine = engineToDelete;
    if (!engine || deletingEngine) return;
    deletingEngine = true;
    try {
      await store.deleteCustomEngine(engine.engine_key);
      engineToDelete = null;
      toast.success(
        $_("aiEngines.deleteEngine.deleted", {
          values: { name: engine.display_name },
        }),
      );
    } catch (err: any) {
      const errorMessage =
        err instanceof ApiError
          ? getLocalizedError(err, "description", $_)
          : err?.message;
      toast.error(errorMessage || $_("aiEngines.deleteEngine.failed"));
    } finally {
      deletingEngine = false;
    }
  }

  async function handleDeleteApiKey() {
    try {
      await store.removeApiKey();
      toast.success($_("aiEngines.apiKey.removed"));
    } catch (err: any) {
      const errorMessage =
        err instanceof ApiError
          ? getLocalizedError(err, "description", $_)
          : err.message;
      toast.error(errorMessage || $_("aiEngines.toasts.failedToDeleteKey"));
    }
  }

  function toggleModelSelection(modelId: string) {
    // Prevent unchecking the default model
    if (
      modelId === store.formData.default_model &&
      store.formData.whitelisted_models.includes(modelId)
    ) {
      toast.error($_("aiEngines.modelWhitelist.cannotRemoveDefault"));
      return;
    }

    const index = store.formData.whitelisted_models.indexOf(modelId);

    // Calculate new values without updating state yet
    let newWhitelistedModels: string[];
    let newDefaultModel = store.formData.default_model;

    if (index > -1) {
      // Removing model
      newWhitelistedModels = store.formData.whitelisted_models.filter(
        (id) => id !== modelId,
      );

      // If we removed a model and default becomes invalid, clear default
      if (
        store.formData.default_model &&
        !newWhitelistedModels.includes(store.formData.default_model)
      ) {
        newDefaultModel = null;
      }
    } else {
      // Adding model
      newWhitelistedModels = [...store.formData.whitelisted_models, modelId];

      // Auto-select first model as default if none is set
      if (!store.formData.default_model && newWhitelistedModels.length === 1) {
        newDefaultModel = modelId;
      }
    }

    // Single update - only one re-render
    store.formData = {
      ...store.formData,
      whitelisted_models: newWhitelistedModels,
      default_model: newDefaultModel,
    };
  }

  // Uses the options shown in the dialog, so saved models kept during a listing outage stay checked.
  function selectAllModels() {
    if (allModels.length > 0) {
      const allModelIds = allModels.map((m) => m.model_id);

      // Auto-select first model as default if none is set
      const newDefaultModel =
        !store.formData.default_model && allModelIds.length > 0
          ? allModelIds[0]
          : store.formData.default_model;

      // Single update
      store.formData = {
        ...store.formData,
        whitelisted_models: allModelIds,
        default_model: newDefaultModel,
      };
    }
  }

  function deselectAllModels() {
    // Keep the default model in the whitelist
    if (store.formData.default_model) {
      store.formData = {
        ...store.formData,
        whitelisted_models: [store.formData.default_model],
      };
      toast.error($_("aiEngines.modelWhitelist.mustRemainWhitelisted"));
    } else {
      store.formData = {
        ...store.formData,
        whitelisted_models: [],
      };
    }
  }

  function toggleSystemDefault() {
    if (
      store.formData.is_default &&
      store.isDefaultEngine(store.selectedEngine?.engine_key || "")
    ) {
      toast.error($_("aiEngines.systemDefault.cannotRemove"));
      return;
    }
    store.formData = {
      ...store.formData,
      is_default: !store.formData.is_default,
    };
  }

  // ===== "Browse Providers" (.bp-modal) =====
  function openBrowse() {
    browseQuery = "";
    browseCategory = "all";
    expandedGroups = {};
    store.openBrowseModal();
  }

  function toggleGroup(key: string) {
    expandedGroups = { ...expandedGroups, [key]: !expandedGroups[key] };
  }

  /** A "+" on a provider card hands straight over to the Connect dialog. */
  function connectFromBrowse(engine: AIEngine) {
    store.closeBrowseModal();
    openConnect(engine);
  }

  /** The browse dialog's footer hands over to the Add Custom Engine flow. */
  function addCustomFromBrowse() {
    store.closeBrowseModal();
    openCustom();
  }

  // ===== "Add Custom Engine" (.ace-modal) — the five-step plugin flow =====
  // Set while an installed engine has unsaved manifest/key edits (post-install).
  let customDirty = $state(false);

  /** Any custom-flow request in flight — disables the footer actions. */
  const customBusy = $derived(
    validating || store.creating || testing || enabling || refreshingModels || resuming,
  );

  function resetCustomFlow() {
    if (validateTimer) {
      clearTimeout(validateTimer);
      validateTimer = null;
    }
    validateSeq++;
    customForm = {
      display_name: "",
      base_url: "",
      plugin_json: DEFAULT_PLUGIN_JSON,
      api_key: "",
    };
    customError = null;
    allowInsecureHttp = false;
    allowPrivateNetwork = false;
    showAdvanced = false;
    validating = false;
    validation = null;
    validatedConfig = null;
    customWhitelist = [];
    customDefaultModel = null;
    customDiscovered = [];
    customDiscoveryStatus = null;
    customSavedModels = [];
    customModelId = "";
    modelDiscoveryNote = "";
    refreshingModels = false;
    resumeKey = null;
    initialModelSelectionSet = false;
    customConfigurationJson = "{}";
    installedEngineKey = null;
    testing = false;
    testResult = null;
    enabling = false;
    customDirty = false;
  }

  function openCustom() {
    resetCustomFlow();
    store.openCustomModal();
    // Fetch the manifest schema once and cache it for the session (doc 05, §1).
    void store.fetchPluginSchema();
    tick().then(() => customNameEl?.focus());
  }

  function closeCustom() {
    resetCustomFlow();
    store.closeCustomModal();
  }

  /** Line/column of a JSON parse error, from the thrown message's position. */
  function jsonParseErrorLocation(
    text: string,
    err: unknown,
  ): { line: number; col: number } | null {
    const msg = err instanceof Error ? err.message : String(err);
    // Firefox already reports "line 3 column 5"; use it directly.
    const lineCol = /line\s+(\d+)\s+column\s+(\d+)/i.exec(msg);
    if (lineCol) {
      return { line: Number(lineCol[1]), col: Number(lineCol[2]) };
    }
    // Chrome reports a character "position N"; derive line/column from it.
    // (Safari gives no location — callers fall back to the generic message.)
    const m = /position\s+(\d+)/i.exec(msg);
    if (!m) return null;
    const pos = Number(m[1]);
    let line = 1;
    let col = 1;
    for (let i = 0; i < pos && i < text.length; i++) {
      if (text[i] === "\n") {
        line += 1;
        col = 1;
      } else {
        col += 1;
      }
    }
    return { line, col };
  }

  /** Step 1 "Format": pretty-print the manifest; on a parse error, point at it. */
  function formatManifest() {
    customError = null;
    try {
      const parsed = JSON.parse(customForm.plugin_json);
      customForm.plugin_json = JSON.stringify(parsed, null, 2);
    } catch (err) {
      const loc = jsonParseErrorLocation(customForm.plugin_json, err);
      customError = loc
        ? $_("aiEngines.custom.errors.parseAt", {
            values: { line: loc.line, col: loc.col },
          })
        : $_("aiEngines.custom.errors.pluginInvalid");
    }
  }

  /** Prefill the model whitelist from the validated models (doc 05, §3). */
  function applyValidationPrefill(result: PluginValidateResponse) {
    if (initialModelSelectionSet || !validatedConfig) return;
    initialModelSelectionSet = true;
    const selectable = new Set(declaredEngineModels(validatedConfig).map((m) => m.model_id));
    const ids = result.models.map((m) => m.key).filter((id) => selectable.has(id));
    customWhitelist = ids;
    customDefaultModel = ids[0] ?? null;
  }

  /** Step 2 "Validate" — server-side check + compile; always a 200 body. */
  async function runValidate() {
    if (validateTimer) {
      clearTimeout(validateTimer);
      validateTimer = null;
    }
    customError = null;
    if (!customJsonParses) {
      customError = $_("aiEngines.custom.errors.pluginInvalid");
      return;
    }
    let config: PluginConfig;
    try {
      config = buildPluginConfig();
    } catch {
      customError = $_("aiEngines.custom.errors.configurationJson");
      return;
    }
    // Tag this request so a slow, superseded response can't overwrite a newer
    // one's result (debounced auto-validate fires on every edit).
    const seq = ++validateSeq;
    validating = true;
    try {
      const result = await store.validatePlugin(config);
      if (seq !== validateSeq) return; // a newer edit or request has taken over
      validation = result;
      if (result.valid) {
        validatedConfig = config;
        if (!customForm.display_name.trim() && result.name) {
          customForm.display_name = result.name;
        }
        applyValidationPrefill(result);
      } else {
        validatedConfig = null;
      }
    } catch (err: any) {
      if (seq !== validateSeq) return;
      validation = null;
      validatedConfig = null;
      customError =
        err instanceof ApiError
          ? getLocalizedError(err, "description", $_)
          : err?.message || $_("aiEngines.custom.toasts.validateFailed");
    } finally {
      if (seq === validateSeq) validating = false;
    }
  }

  /** Re-validate 500 ms after the last edit, once the JSON parses (doc 05, §2). */
  function scheduleAutoValidate() {
    if (validateTimer) clearTimeout(validateTimer);
    if (!customJsonParses) return;
    validateTimer = setTimeout(() => {
      void runValidate();
    }, 500);
  }

  /** Editing the manifest voids the prior validation (stay in the editor). */
  function onManifestInput() {
    validateSeq++; // drop any validation still in flight for the old text
    validating = false;
    validation = null;
    validatedConfig = null;
    customError = null;
    if (installedEngineKey) customDirty = true;
    scheduleAutoValidate();
  }

  /** The endpoint override and the two allow-toggles also feed validate. */
  function onConfigOptionChange() {
    validateSeq++;
    validating = false;
    validation = null;
    validatedConfig = null;
    customDiscovered = [];
    modelDiscoveryNote = "";
    if (installedEngineKey) customDirty = true;
    scheduleAutoValidate();
  }

  function toggleCustomModel(id: string) {
    const index = customWhitelist.indexOf(id);
    if (index > -1) {
      const next = customWhitelist.filter((m) => m !== id);
      customWhitelist = next;
      if (customDefaultModel === id) customDefaultModel = next[0] ?? null;
    } else {
      customWhitelist = [...customWhitelist, id];
      if (!customDefaultModel) customDefaultModel = id;
    }
  }

  function setCustomDefault(id: string) {
    customDefaultModel = id;
  }

  function addCustomModel() {
    if (!validatedConfig) return;
    const config = addManualChatModel(validatedConfig, customModelId);
    if (!config) {
      customError = $_("aiEngines.custom.errors.manualModel");
      return;
    }
    const id = customModelId.trim();
    if (!customWhitelistSet.has(id)) toggleCustomModel(id);
    customModelId = "";
    if (config !== validatedConfig) {
      customForm.plugin_json = JSON.stringify(config.manifest, null, 2);
      onManifestInput();
    }
  }

  function openInstalledCustom(engine: AIEngine) {
    if (!engine.plugin_config) return;
    store.rememberEngine(engine);
    const config = engine.plugin_config;
    resetCustomFlow();
    installedEngineKey = engine.engine_key;
    customConfigurationJson = JSON.stringify(config.configuration ?? {}, null, 2);
    customForm = {
      display_name: engine.display_name, base_url: config.baseUrlOverride ?? "",
      plugin_json: JSON.stringify(config.manifest, null, 2), api_key: "",
    };
    allowInsecureHttp = Boolean(config.allowInsecureHttp);
    allowPrivateNetwork = Boolean(config.allowPrivateNetwork);
    customWhitelist = [...(engine.whitelisted_models ?? [])];
    customSavedModels = [...customWhitelist];
    customDefaultModel = engine.default_model && customWhitelist.includes(engine.default_model)
      ? engine.default_model : (customWhitelist[0] ?? null);
    initialModelSelectionSet = true;
    store.openCustomModal();
    void runValidate();
  }

  async function resumeInstall() {
    if (!resumeKey || resuming) return;
    resuming = true;
    try {
      const engine = await getAIEngine(resumeKey);
      if (engine.plugin_config) openInstalledCustom(engine);
      else customError = $_("aiEngines.custom.errors.catalogConflict");
    } catch (err: unknown) {
      customError = err instanceof ApiError && err.status === 404
        ? $_("aiEngines.custom.errors.noSavedEngine")
        : $_("aiEngines.custom.errors.existingUnavailable");
    } finally {
      resuming = false;
    }
  }

  /** Step 3 "Install": save the engine disabled, with the validated config. */
  async function installEngine() {
    if (!validation?.valid || !validatedConfig) return;
    customError = null;
    resumeKey = null;
    const displayName = customForm.display_name.trim() || validation.name || "";
    if (!displayName) {
      customError = $_("aiEngines.custom.errors.nameRequired");
      return;
    }
    const apiKey = customForm.api_key.trim();
    if (validation.credential_required && !apiKey) {
      customError = $_("aiEngines.custom.errors.apiKeyRequired");
      return;
    }
    try {
      const engine = await store.createEngine({
        display_name: displayName,
        is_enabled: false,
        whitelisted_models: customWhitelist,
        default_model: customDefaultModel,
        // Send exactly the plugin_config that was validated (doc 05, §3).
        plugin_config: validatedConfig,
        ...(validation.credential_required && apiKey ? { api_key: apiKey } : {}),
      });
      installedEngineKey = engine.engine_key;
      customForm.api_key = "";
      testResult = null;
      customDirty = false;
      toast.success(
        $_("aiEngines.custom.toasts.installed", {
          values: { name: displayName },
        }),
      );
    } catch (err: any) {
      resumeKey = validation?.engine_key ?? null;
      customError =
        err instanceof ApiError
          ? err.status === 409
            ? $_("aiEngines.custom.errors.duplicateId", { values: { id: resumeKey ?? "" } })
            : getLocalizedError(err, "description", $_)
          : err?.message || $_("aiEngines.custom.toasts.failed");
    }
  }

  function applyModelDiscovery(result: AIEngineModels) {
    customDiscovered = result.models;
    customDiscoveryStatus = result.discovery?.status ?? null;
    modelDiscoveryNote = result.discovery?.status === "failed"
      ? $_(testSuggestionKey(result.discovery.error_class ?? null))
      : result.discovery?.status === "configured_only"
        ? $_("aiEngines.custom.configuredOnly") : "";
  }

  async function refreshCustomModels() {
    if (!installedEngineKey || refreshingModels) return;
    refreshingModels = true;
    modelDiscoveryNote = "";
    try {
      applyModelDiscovery(await getAIEngineModels(installedEngineKey));
    } catch {
      modelDiscoveryNote = $_("aiEngines.custom.errors.liveModels");
    } finally {
      refreshingModels = false;
    }
  }

  /** Step 4 "Test": call the provider with the saved key and endpoint. */
  async function runTest() {
    if (!installedEngineKey) return;
    customError = null;
    testing = true;
    try {
      const result = await store.testEngine(installedEngineKey);
      testResult = result;
      if (result.model_results) applyModelDiscovery(result.model_results);
      else if (result.valid && result.mode === "model_list") await refreshCustomModels();
    } catch (err: any) {
      testResult = null;
      customError =
        err instanceof ApiError
          ? getLocalizedError(err, "description", $_)
          : err?.message || $_("aiEngines.custom.toasts.testFailed");
    } finally {
      testing = false;
    }
  }

  /** Re-validate, persist the edited config/key, then re-test (doc 05 flow). */
  async function saveEditsAndRetest() {
    if (!installedEngineKey || customBusy) return;
    await runValidate();
    if (!validation?.valid || !validatedConfig) return;
    // The engine key is derived from the manifest id and can't change after
    // install — a changed id would no longer match the installed engine.
    if (validation.engine_key && validation.engine_key !== installedEngineKey) {
      customError = $_("aiEngines.custom.errors.idChanged");
      return;
    }
    const apiKey = customForm.api_key.trim();
    customError = null;
    enabling = true;
    try {
      await store.updateCustomEngine(installedEngineKey, {
        plugin_config: validatedConfig,
        whitelisted_models: customWhitelist,
        default_model: customDefaultModel ?? "",
        ...(validation.credential_required && apiKey ? { api_key: apiKey } : {}),
      });
      customForm.api_key = "";
      customDirty = false;
      customSavedModels = [...customWhitelist];
      await runTest();
    } catch (err: any) {
      // An enabled engine is only switched to a connection that passes its test.
      const field = err instanceof ApiError && err.isRichError() ? err.detail.params?.field : undefined;
      customError =
        field === "connection.api_key" || field === "connection"
          ? $_("aiEngines.custom.errors.replacementFailed", {
              values: {
                reason: $_(field === "connection.api_key"
                  ? "aiEngines.custom.test.suggest.unauthorized"
                  : "aiEngines.custom.test.suggest.generic"),
              },
            })
          : err instanceof ApiError
            ? getLocalizedError(err, "description", $_)
            : err?.message || $_("aiEngines.custom.toasts.failed");
    } finally {
      enabling = false;
    }
  }

  /** Step 5 "Enable": make the engine available to users. */
  async function enableNow() {
    if (!installedEngineKey || !customCanEnable || customBusy) return;
    customError = null;
    enabling = true;
    try {
      await store.updateCustomEngine(installedEngineKey, {
        is_enabled: true,
        whitelisted_models: selectedCustomModels,
        default_model: customDefaultModel && selectedCustomModels.includes(customDefaultModel)
          ? customDefaultModel : (selectedCustomModels[0] ?? ""),
      });
      toast.success(
        $_("aiEngines.custom.toasts.enabled", {
          values: {
            name:
              customForm.display_name.trim() ||
              validation?.name ||
              installedEngineKey,
          },
        }),
      );
      closeCustom();
    } catch (err: any) {
      customError =
        err instanceof ApiError
          ? getLocalizedError(err, "description", $_)
          : err?.message || $_("aiEngines.custom.toasts.enableFailed");
    } finally {
      enabling = false;
    }
  }

  /** Map a test `error_class` to a localized suggestion (doc 05, §4). */
  function testSuggestionKey(cls: string | null | undefined): string {
    switch (cls) {
      case "http_status":
        return "aiEngines.custom.test.suggest.httpStatus";
      case "unauthorized":
        return "aiEngines.custom.test.suggest.unauthorized";
      case "transport":
        return "aiEngines.custom.test.suggest.transport";
      case "url_not_allowed":
        return "aiEngines.custom.test.suggest.urlNotAllowed";
      case "response_mapping":
        return "aiEngines.custom.test.suggest.responseMapping";
      case "quota_exhausted":
      case "payment_required":
        return "aiEngines.custom.test.suggest.billing";
      default:
        return "aiEngines.custom.test.suggest.generic";
    }
  }

  // Helper to get engine status
  function getEngineStatus(engine: AIEngine): {
    text: string;
    type:
      | "connected"
      | "no-key"
      | "invalid"
      | "disabled"
      | "not-validated"
      | "not-configured";
  } {
    // Keylessness outranks the enabled flag: the design labels an engine with no
    // key "Not Connected", even though the backend also reports it as disabled.
    if (
      !engine.api_key_configured ||
      engine.api_key_status === "not_configured"
    ) {
      return { text: $_("aiEngines.card.notConnected"), type: "no-key" };
    }
    if (!engine.is_enabled) {
      return { text: $_("aiEngines.status.disabled"), type: "disabled" };
    }
    if (engine.api_key_status === "invalid") {
      return { text: $_("aiEngines.status.invalid"), type: "invalid" };
    }
    if (engine.api_key_status === "not_validated") {
      return {
        text: $_("aiEngines.status.notValidated"),
        type: "not-validated",
      };
    }
    if (engine.api_key_status === "valid") {
      return { text: $_("aiEngines.status.connected"), type: "connected" };
    }
    return {
      text: $_("aiEngines.status.notConfigured"),
      type: "not-configured",
    };
  }

  function modelTypeLabel(model: AIEngineModel): string {
    return isImageEngineModel(model)
      ? $_("aiEngines.modelWhitelist.imageModel")
      : $_("aiEngines.modelWhitelist.textModel");
  }

  onMount(() => {
    syncThemeState();
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    mediaQuery.addEventListener("change", syncThemeState);

    void fetchProviderIcons();

    store
      .fetch()
      .then(fetchWeeklyUsage)
      .catch((err: any) => {
        const errorMessage =
          err instanceof ApiError
            ? getLocalizedError(err, "description", $_)
            : err.message;
        toast.error(errorMessage || $_("aiEngines.toasts.failedToLoad"));
      });

    return () => mediaQuery.removeEventListener("change", syncThemeState);
  });
</script>

<!-- Image-generation models carry a picture glyph where text models keep the
     design's "T" letter — an "I" at 11px reads as a 1 or a pipe. -->
{#snippet imageGlyph(size: number)}
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
    <circle cx="8.5" cy="8.5" r="1.5" />
    <polyline points="21 15 16 10 5 21" />
  </svg>
{/snippet}

{#snippet checkIcon()}
  <svg
    width="12"
    height="12"
    viewBox="0 0 12 12"
    fill="none"
    aria-hidden="true"
  >
    <path
      d="m2 6 3 3 5-6"
      stroke="currentColor"
      stroke-width="1.6"
      fill="none"
    />
  </svg>
{/snippet}

<!-- ".new-stat-icon" glyphs. The design repeats one check mark across all
     three tiles; these are the distinct marks the page carried before —
     a check for the connected count, a stack for the whitelist, and a chip
     for the most-used model/engine. They paint their own near-white ink
     rather than currentColor, so each stays legible on its saturated tile in
     both schemes. -->
{#snippet statIconConnected()}
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="22"
    height="22"
    viewBox="0 0 22 22"
    fill="none"
    aria-hidden="true"
  >
    <path
      d="M19.9847 9.16684C20.4033 11.2214 20.105 13.3573 19.1394 15.2185C18.1738 17.0797 16.5994 18.5536 14.6786 19.3944C12.7578 20.2352 10.6069 20.3921 8.5844 19.839C6.56193 19.2859 4.79022 18.0561 3.56471 16.3548C2.3392 14.6535 1.73399 12.5835 1.84998 10.4899C1.96598 8.39641 2.79618 6.40592 4.20214 4.85041C5.60809 3.2949 7.50482 2.2684 9.57602 1.94209C11.6472 1.61578 13.7677 2.00938 15.5838 3.05726M8.25081 10.0831L11.0008 12.8331L20.1675 3.6664"
      stroke="#F1F8F4"
      stroke-width="2"
      stroke-linecap="round"
    />
  </svg>
{/snippet}

{#snippet statIconWhitelist()}
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="21"
    height="21"
    viewBox="0 0 21 21"
    fill="none"
    aria-hidden="true"
  >
    <path
      d="M1 10.1672C0.999569 10.3425 1.04943 10.5143 1.14367 10.6622C1.23791 10.81 1.37258 10.9277 1.53171 11.0014L9.41559 14.5858C9.65321 14.6934 9.91105 14.749 10.1719 14.749C10.4327 14.749 10.6906 14.6934 10.9282 14.5858L18.7937 11.0106C18.956 10.9376 19.0936 10.819 19.1896 10.6693C19.2856 10.5195 19.336 10.3451 19.3346 10.1672M1 14.7508C0.999569 14.9261 1.04943 15.0979 1.14367 15.2457C1.23791 15.3936 1.37258 15.5113 1.53171 15.585L9.41559 19.1693C9.65321 19.2769 9.91105 19.3326 10.1719 19.3326C10.4327 19.3326 10.6906 19.2769 10.9282 19.1693L18.7937 15.5941C18.956 15.5212 19.0936 15.4026 19.1896 15.2529C19.2856 15.1031 19.336 14.9287 19.3346 14.7508M10.9286 1.16534C10.6897 1.05638 10.4303 1 10.1677 1C9.90518 1 9.6457 1.05638 9.40684 1.16534L1.55045 4.74054C1.38778 4.81226 1.24947 4.92975 1.15237 5.07867C1.05528 5.2276 1.00358 5.40155 1.00358 5.57933C1.00358 5.75712 1.05528 5.93106 1.15237 6.07999C1.24947 6.22892 1.38778 6.3464 1.55045 6.41813L9.416 10.0025C9.65487 10.1114 9.91435 10.1678 10.1769 10.1678C10.4394 10.1678 10.6989 10.1114 10.9378 10.0025L18.8033 6.4273C18.966 6.35557 19.1043 6.23809 19.2014 6.08916C19.2985 5.94023 19.3502 5.76628 19.3502 5.5885C19.3502 5.41072 19.2985 5.23677 19.2014 5.08784C19.1043 4.93891 18.966 4.82143 18.8033 4.7497L10.9286 1.16534Z"
      stroke="#EFF4FC"
      stroke-width="2"
      stroke-linecap="round"
    />
  </svg>
{/snippet}

{#snippet statIconUsage()}
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="22"
    height="22"
    viewBox="0 0 24 24"
    fill="none"
    stroke="#EFF4FC"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <rect x="4" y="4" width="16" height="16" rx="2" />
    <rect x="9" y="9" width="6" height="6" />
    <path d="M15 2v2" />
    <path d="M15 20v2" />
    <path d="M2 15h2" />
    <path d="M2 9h2" />
    <path d="M20 15h2" />
    <path d="M20 9h2" />
    <path d="M9 2v2" />
    <path d="M9 20v2" />
  </svg>
{/snippet}

<!-- A brand mark's contents: the registry SVG, else its URL, else an initial.
     The tile itself is painted by each call site's own class. -->
{#snippet markContent(engine: AIEngine)}
  {@const iconValue = engineIcon(engine)}
  {@const svgMark = providerIconSvg(iconValue)}
  {@const urlMark = providerIconUrl(iconValue)}
  {#if svgMark}
    <!-- eslint-disable-next-line svelte/no-at-html-tags — sanitized by providerIconSvg -->
    {@html svgMark}
  {:else if urlMark}
    <img class="mark-img" src={urlMark} alt="" />
  {:else}
    {initialOf(engine.display_name)}
  {/if}
{/snippet}

<!-- ".eng-status": the dot and its label, shared by the table and the cards. -->
{#snippet statusCell(engine: AIEngine)}
  {@const status = getEngineStatus(engine)}
  <span
    class="eng-status-dot"
    class:eng-status-dot--muted={status.type === "no-key" ||
      status.type === "disabled" ||
      status.type === "not-configured"}
    class:eng-status-dot--danger={status.type === "invalid"}
    class:eng-status-dot--warn={status.type === "not-validated"}
    aria-hidden="true"
  ></span>
  <span
    class="eng-status-label"
    class:eng-status-label--muted={status.type === "no-key" ||
      status.type === "disabled" ||
      status.type === "not-configured"}
    class:eng-status-label--danger={status.type === "invalid"}
    class:eng-status-label--warn={status.type === "not-validated"}
  >
    {status.text}
  </span>
{/snippet}

<!-- ".eng-bal": inline balance value — the amount with a short status badge, or
     an "unavailable" note when the provider reports no figure. Shared by the
     grid cards and the list table. -->
{#snippet balanceValue(engine: AIEngine)}
  {@const view = balanceView(engine)}
  {#if view}
    <span class="eng-bal">
      <span class="eng-bal__amount">{view.amountText}</span>
      {#if view.tone === "warn" || view.tone === "danger"}
        <span class="eng-bal__badge" data-tone={view.tone}>
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <path
              d="M12 3.3 1.7 21.3h20.6L12 3.3Zm0 5.4c.6 0 1 .5 1 1.1l-.2 4.5a.8.8 0 0 1-1.6 0l-.2-4.5c0-.6.4-1.1 1-1.1Zm0 8a1.1 1.1 0 1 1 0 2.2 1.1 1.1 0 0 1 0-2.2Z"
            />
          </svg>
          {$_("aiEngines.balance.status." + view.statusKey, {
            default: view.statusKey,
          })}
        </span>
      {/if}
    </span>
  {:else}
    <span class="eng-bal eng-bal--na">
      {$_("aiEngines.balance.unavailable")}
      <svg
        class="eng-bal__info"
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v5" stroke-linecap="round" />
        <path d="M12 7.8h.01" stroke-linecap="round" />
      </svg>
    </span>
  {/if}
{/snippet}

<div class="ai-engines-container">
  <PageHeader title={$_("aiEngines.title")} subtitle={$_("aiEngines.subtitle")}>
    {#snippet children()}
      {#if canManageEngines}
        <!-- ".header-ctas" -->
        <button class="cta-btn" type="button" data-tour="browse-providers" onclick={openBrowse}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <circle
              cx="7"
              cy="7"
              r="4.5"
              stroke="currentColor"
              stroke-width="1.3"
            />
            <path d="m13 13-2.5-2.5" stroke="currentColor" stroke-width="1.3" />
          </svg>
          <span>{$_("aiEngines.browse.cta")}</span>
        </button>
      {/if}
    {/snippet}
  </PageHeader>

  {#if store.isLoading}
    <AdminPanelCard>
      <LoadingSpinner text={$_("aiEngines.loading")} />
    </AdminPanelCard>
  {:else if store.suggestedEngines.length === 0}
    <AdminPanelCard>
      <AdminEmptyState
        title={$_("aiEngines.emptyTitle")}
        message={$_("aiEngines.emptyMessage")}
      >
        {#snippet icon()}
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
        {/snippet}
      </AdminEmptyState>
    </AdminPanelCard>
  {:else if connectedCount === 0}
    <!-- Fresh workspace: no engine holds a key yet — Figma "Empty state card"
         (1611:20759). "Add API key" opens Browse Providers; the onboarding
         tour (ENGG-447) points at it. -->
    <section class="keys-empty" aria-labelledby="keys-empty-title">
      <span class="keys-empty__icon" aria-hidden="true">
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <circle cx="7.5" cy="15.5" r="4.5" />
          <path d="M10.7 12.3L20 3M16 7l3 3M14 9l2 2" />
        </svg>
      </span>
      <div class="keys-empty__copy">
        <h2 class="keys-empty__title" id="keys-empty-title">
          {$_("aiEngines.noKeys.title")}
        </h2>
        <p class="keys-empty__desc">{$_("aiEngines.noKeys.description")}</p>
      </div>
      {#if canManageEngines}
        <button
          class="keys-empty__add"
          type="button"
          data-tour="add-api-key"
          onclick={openBrowse}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.4"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M12 5v14M5 12h14" />
          </svg>
          {$_("aiEngines.noKeys.addKey")}
        </button>
      {/if}
      <div class="keys-empty__placeholders" aria-hidden="true">
        {#each [104, 124, 92] as width (width)}
          <div class="keys-empty__ph">
            <div class="keys-empty__ph-head">
              <span class="keys-empty__ph-mark"></span>
              <span class="keys-empty__ph-lines">
                <span class="keys-empty__ph-title" style:width="{width}px"
                ></span>
                <span class="keys-empty__ph-meta"></span>
              </span>
            </div>
            <span class="keys-empty__ph-status"></span>
          </div>
        {/each}
      </div>
    </section>
    <p class="keys-note">
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M12 3l8 3v6c0 4.5-3.2 7.7-8 9-4.8-1.3-8-4.5-8-9V6z" />
        <path d="M8.8 12.2l2.2 2.2 4.2-4.4" />
      </svg>
      {$_("aiEngines.noKeys.securityNote")}
    </p>
  {:else}
    <!-- ".toolbar-row" -->
    <div class="toolbar-row">
      <div class="search-row">
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="7"
            cy="7"
            r="4.5"
            stroke="currentColor"
            stroke-width="1.3"
          />
          <path d="m13 13-2.5-2.5" stroke="currentColor" stroke-width="1.3" />
        </svg>
        <input
          type="text"
          bind:value={query}
          placeholder={$_("aiEngines.searchPlaceholder")}
          aria-label={$_("aiEngines.searchPlaceholder")}
        />
      </div>
    </div>

    <!-- ".new-stat-row" -->
    <div class="new-stat-row">
      <div class="new-stat-card">
        <span class="new-stat-icon new-stat-icon--green" aria-hidden="true">
          {@render statIconConnected()}
        </span>
        <div class="new-stat-info">
          <span class="new-stat-value">
            {$_("aiEngines.stats.connectedValue", {
              values: {
                connected: connectedCount,
                total: store.engines.length,
              },
            })}
          </span>
          <span class="new-stat-label">
            {$_("aiEngines.stats.connectedLabel")}
          </span>
        </div>
      </div>
      <div class="new-stat-card">
        <span class="new-stat-icon" aria-hidden="true">
          {@render statIconWhitelist()}
        </span>
        <div class="new-stat-info">
          <span class="new-stat-value">{whitelistedTotal}</span>
          <span class="new-stat-label">
            {$_("aiEngines.stats.whitelistedLabel")}
          </span>
        </div>
      </div>
      <div class="new-stat-card">
        <span
          class="new-stat-icon"
          class:new-stat-icon--brand={mostUsed}
          aria-hidden="true"
        >
          <!-- The most-used tile carries that engine's own brand mark (e.g. the
               DeepSeek whale); fall back to the generic chip when nothing has
               been used yet. -->
          {#if mostUsed}
            {@render markContent(mostUsed.engine)}
          {:else}
            {@render statIconUsage()}
          {/if}
        </span>
        <div class="new-stat-info">
          <span class="new-stat-value">
            {mostUsed
              ? mostUsed.engine.display_name
              : $_("aiEngines.stats.noUsageValue")}
          </span>
          <span class="new-stat-label">
            {mostUsed
              ? $_("aiEngines.stats.mostUsedLabel", {
                  values: { count: mostUsed.requests },
                })
              : $_("aiEngines.stats.noUsageLabel")}
          </span>
        </div>
      </div>
    </div>

    <!-- ".section-heading" -->
    <div class="section-heading">
      <div class="section-title-group">
        <h2 class="section-title" id="ai-engines-section-title">
          {$_("aiEngines.sectionTitle")}
        </h2>
        <span class="section-count">{visibleEngines.length}</span>
      </div>
      <div
        class="view-switcher"
        role="group"
        aria-label={$_("aiEngines.view.label")}
      >
        <button
          class="view-opt"
          type="button"
          aria-pressed={view === "grid"}
          onclick={() => (view = "grid")}
        >
          <GridIcon />
          {$_("aiEngines.view.grid")}
        </button>
        <button
          class="view-opt"
          type="button"
          aria-pressed={view === "list"}
          onclick={() => (view = "list")}
        >
          <ListIcon />
          {$_("aiEngines.view.list")}
        </button>
      </div>
    </div>

    <!-- ".status-filters" — hidden for now: the page lists connected engines
         only. Restore this row (and `filter`'s "all" default) to bring back
         the All / Connected / Needs attention pills; their styles were removed
         with it — recover them from commit 2c179f2.
    <div
      class="status-filters"
      role="group"
      aria-label={$_("aiEngines.filters.label")}
    >
      <button
        class="status-pill"
        type="button"
        aria-pressed={filter === "all"}
        onclick={() => (filter = "all")}
      >
        {$_("aiEngines.filters.all")}
        {searchedEngines.length}
      </button>
      <button
        class="status-pill"
        type="button"
        aria-pressed={filter === "connected"}
        onclick={() => (filter = "connected")}
      >
        <span aria-hidden="true">●</span>
        {$_("aiEngines.filters.connected")}
        {healthyCount}
      </button>
      <button
        class="status-pill status-pill--warn"
        type="button"
        aria-pressed={filter === "attention"}
        onclick={() => (filter = "attention")}
      >
        <span aria-hidden="true">●</span>
        {$_("aiEngines.filters.attention")}
        {attentionCount}
      </button>
    </div>
    -->

    {#if visibleEngines.length === 0}
      <AdminPanelCard>
        <AdminEmptyState
          message={query.trim()
            ? $_("aiEngines.noResults", { values: { query: query.trim() } })
            : $_("aiEngines.noFilterResults")}
        />
      </AdminPanelCard>
    {:else if view === "list"}
      <!-- ".engines-table" -->
      <div class="engines-table" data-tour="engines-list">
        <div class="engines-table__scroll">
          <div class="table-head-row">
            <span class="col-label col-engine">
              {$_("aiEngines.table.engine")}
            </span>
            <span class="col-label col-status">
              {$_("aiEngines.table.status")}
            </span>
            <span class="col-label col-model">
              {$_("aiEngines.table.defaultModel")}
            </span>
            <span class="col-label col-balance">
              {$_("aiEngines.balance.title")}
            </span>
            <span class="col-label col-whitelist">
              {$_("aiEngines.table.whitelist")}
            </span>
            <span class="col-label col-enabled">
              {$_("aiEngines.table.enabled")}
            </span>
            <span class="col-label col-actions">
              {$_("aiEngines.table.actions")}
            </span>
          </div>

          {#each visibleEngines as engine (engine.engine_key)}
            {@const connected = isConnected(engine)}
            {@const rowLabelId = `engine-name-${engine.engine_key}`}
            <div class="eng-row">
              <div class="eng-engine">
                <span class="eng-mark" class:eng-mark--muted={!connected}>
                  {@render markContent(engine)}
                </span>
                <div class="eng-name-group">
                  <span class="eng-name" id={rowLabelId}>
                    {engine.display_name}
                  </span>
                  {#if mostUsed?.engine.engine_key === engine.engine_key}
                    <span class="usage-badge">
                      {$_("aiEngines.table.mostUsed")}
                    </span>
                  {/if}
                </div>
              </div>
              <div class="eng-status">
                {@render statusCell(engine)}
              </div>
              <span class="eng-model">{engine.default_model || "—"}</span>
              <div class="eng-balance-cell">
                {@render balanceValue(engine)}
              </div>
              <span class="eng-whitelist">
                {$_("aiEngines.card.whitelistCount", {
                  values: { count: engine.whitelisted_models?.length ?? 0 },
                })}
              </span>
              <div class="eng-enabled">
                {#if canManageEngines}
                  <button
                    class="eng-toggle"
                    class:eng-toggle--on={engine.is_enabled}
                    type="button"
                    role="switch"
                    aria-checked={engine.is_enabled}
                    aria-labelledby={rowLabelId}
                    disabled={!connected}
                    title={connected ? "" : $_("aiEngines.card.connectFirst")}
                    onclick={() => toggleEngineStatus(engine)}
                  >
                    <span class="eng-toggle-knob"></span>
                  </button>
                {:else}
                  <span
                    class="eng-toggle"
                    class:eng-toggle--on={engine.is_enabled}
                    role="switch"
                    aria-checked={engine.is_enabled}
                    aria-labelledby={rowLabelId}
                  >
                    <span class="eng-toggle-knob"></span>
                  </span>
                {/if}
              </div>
              {#if canManageEngines}
                <button
                  class="eng-configure"
                  type="button"
                  onclick={() =>
                    connected ? openConfig(engine) : openConnect(engine)}
                >
                  {connected
                    ? $_("aiEngines.table.configure")
                    : $_("aiEngines.table.connect")}
                </button>
              {:else}
                <span class="eng-actions-empty"></span>
              {/if}
            </div>
          {/each}
        </div>
      </div>
    {:else}
      <!-- ".engines-grid" -->
      <div
        class="engines-grid"
        data-tour="engines-list"
        role="list"
        aria-labelledby="ai-engines-section-title"
      >
        {#each visibleEngines as engine (engine.engine_key)}
          {@const connected = isConnected(engine)}
          {@const cardLabelId = `engine-card-name-${engine.engine_key}`}
          <div class="grid-card" role="listitem">
            <div class="grid-card-header">
              <div class="grid-card-brand">
                <span
                  class="grid-card-mark"
                  class:grid-card-mark--muted={!connected}
                  data-engine={engine.engine_key.toLowerCase()}
                >
                  {@render markContent(engine)}
                </span>
                <span class="grid-card-name" id={cardLabelId}>
                  {engine.display_name}
                </span>
              </div>
              {#if canManageEngines}
                <button
                  class="eng-toggle"
                  class:eng-toggle--on={engine.is_enabled}
                  type="button"
                  role="switch"
                  aria-checked={engine.is_enabled}
                  aria-labelledby={cardLabelId}
                  disabled={!connected}
                  title={connected ? "" : $_("aiEngines.card.connectFirst")}
                  onclick={() => toggleEngineStatus(engine)}
                >
                  <span class="eng-toggle-knob"></span>
                </button>
              {:else}
                <span
                  class="eng-toggle"
                  class:eng-toggle--on={engine.is_enabled}
                  role="switch"
                  aria-checked={engine.is_enabled}
                  aria-labelledby={cardLabelId}
                >
                  <span class="eng-toggle-knob"></span>
                </span>
              {/if}
            </div>
            <div class="grid-card-status">{@render statusCell(engine)}</div>
            <div class="grid-card-details">
              <div class="grid-detail-row">
                <span class="grid-detail-key">
                  {$_("aiEngines.card.apiKey", { default: "API Key" })}
                </span>
                <span class="grid-detail-val">
                  {engine.api_key_preview || ""}
                </span>
              </div>
              <div class="grid-detail-row">
                <span class="grid-detail-key">
                  {$_("aiEngines.card.defaultModel")}
                </span>
                <span class="grid-detail-val">
                  {engine.default_model || "—"}
                </span>
              </div>
              <div class="grid-detail-row">
                <span class="grid-detail-key">
                  {$_("aiEngines.card.whitelist")}
                </span>
                <span class="grid-detail-val grid-detail-val--accent">
                  {$_("aiEngines.card.whitelistCount", {
                    values: { count: engine.whitelisted_models?.length ?? 0 },
                  })}
                </span>
              </div>
              <div class="grid-detail-row">
                <span class="grid-detail-key">
                  {$_("aiEngines.balance.title")}
                </span>
                {@render balanceValue(engine)}
              </div>
            </div>
            {#if canManageEngines}
              <div class="grid-card-footer">
                <button
                  class="grid-configure-btn"
                  type="button"
                  onclick={() =>
                    connected ? openConfig(engine) : openConnect(engine)}
                >
                  {connected
                    ? $_("aiEngines.configureEngine")
                    : $_("aiEngines.connectEngine")}
                </button>
              </div>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<!-- ================= Configure engine (design: .cfg-modal) ================= -->
<Modal
  bind:isOpen={store.showConfigModal}
  variant="ai-engines"
  title={$_("aiEngines.configure.title", {
    values: { name: store.selectedEngine?.display_name ?? "" },
  })}
  subtitle={$_("aiEngines.configure.subtitle")}
  onclose={store.closeConfigModal}
>
  {#snippet headerIcon()}
    {@const cfgIcon = engineIcon(store.selectedEngine)}
    {@const cfgIconSvg = providerIconSvg(cfgIcon)}
    {@const cfgIconUrl = providerIconUrl(cfgIcon)}
    <span class="cfg-brand-icon">
      {#if cfgIconSvg}
        {@html cfgIconSvg}
      {:else if cfgIconUrl}
        <img class="cfg-brand-img" src={cfgIconUrl} alt="" />
      {:else}
        <svg
          width="20"
          height="19"
          viewBox="0 0 20 19"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M10 0c0 5.5 4.5 9.5 9.5 9.5-5 0-9.5 4-9.5 9.5 0-5.5-4.5-9.5-9.5-9.5C5.5 9.5 10 5.5 10 0z"
            fill="currentColor"
          />
        </svg>
      {/if}
    </span>
  {/snippet}

  {#snippet children()}
    {#if store.selectedEngine}
      <!-- API key -->
      <div class="cfg-section">
        <span class="cfg-label">{$_("aiEngines.apiKey.title")}</span>

        {#if store.apiKeyMode === "view" && !store.apiKeyDeleteConfirm}
          <div class="api-key-row">
            <div class="api-chip">
              <span>{store.selectedEngine.api_key_preview ?? "••••"}</span>
            </div>
            <div class="api-actions">
              <button
                class="validate-btn"
                type="button"
                onclick={handleValidateApiKey}
                disabled={store.apiKeyLoading}
              >
                {store.apiKeyLoading
                  ? $_("aiEngines.apiKey.validating")
                  : $_("aiEngines.apiKey.validate")}
              </button>
              <button
                class="validate-btn"
                type="button"
                disabled={store.apiKeyLoading}
                onclick={() => {
                  store.apiKeyMode = "update";
                  store.apiKeyInput = "";
                  store.apiKeyMessage = null;
                  store.apiKeyStatus = "not_validated";
                  focusApiKeyInput();
                }}
              >
                {$_("aiEngines.apiKey.update")}
              </button>
              <button
                class="validate-btn validate-btn--danger"
                type="button"
                disabled={store.apiKeyLoading}
                onclick={() => (store.apiKeyDeleteConfirm = true)}
              >
                {$_("aiEngines.apiKey.delete")}
              </button>
            </div>
          </div>
        {:else if store.apiKeyDeleteConfirm}
          <p class="cfg-confirm-text">{$_("aiEngines.apiKey.deleteConfirm")}</p>
          <div class="api-actions">
            <button
              class="validate-btn validate-btn--neutral"
              type="button"
              disabled={store.apiKeyLoading}
              onclick={() => (store.apiKeyDeleteConfirm = false)}
            >
              {$_("common.cancel")}
            </button>
            <button
              class="validate-btn validate-btn--danger"
              type="button"
              disabled={store.apiKeyLoading}
              onclick={handleDeleteApiKey}
            >
              {$_("aiEngines.apiKey.confirmDelete")}
            </button>
          </div>
        {:else}
          <div class="api-key-row">
            <div class="api-chip api-chip--input">
              <input
                bind:this={apiKeyInputEl}
                type={store.showApiKey ? "text" : "password"}
                placeholder={$_("aiEngines.apiKey.placeholder")}
                aria-label={$_("aiEngines.apiKey.title")}
                autocomplete="off"
                spellcheck="false"
                bind:value={store.apiKeyInput}
                onkeydown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddOrUpdateApiKey();
                  }
                }}
              />
              <button
                class="api-chip__eye"
                type="button"
                aria-label={$_("aiEngines.apiKey.toggleVisibility")}
                onclick={() => (store.showApiKey = !store.showApiKey)}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  {#if store.showApiKey}
                    <path
                      fill="currentColor"
                      d="M2 5.27L3.28 4L20 20.72L18.73 22l-3.08-3.08c-1.15.38-2.37.58-3.65.58c-5 0-9.27-3.11-11-7.5c.69-1.76 1.79-3.31 3.19-4.54zM12 9a3 3 0 0 1 3 3a3 3 0 0 1-.17 1L11 9.17A3 3 0 0 1 12 9m0-4.5c5 0 9.27 3.11 11 7.5a11.8 11.8 0 0 1-4 5.19l-1.42-1.43A9.86 9.86 0 0 0 20.82 12A9.82 9.82 0 0 0 12 6.5c-1.09 0-2.16.18-3.16.5L7.3 5.47c1.44-.62 3.03-.97 4.7-.97M3.18 12A9.82 9.82 0 0 0 12 17.5c.69 0 1.37-.07 2-.21L11.72 15A3.064 3.064 0 0 1 9 12.28L5.6 8.87c-.99.85-1.82 1.91-2.42 3.13"
                    />
                  {:else}
                    <path
                      fill="currentColor"
                      d="M12 9a3 3 0 0 1 3 3a3 3 0 0 1-3 3a3 3 0 0 1-3-3a3 3 0 0 1 3-3m0-4.5c5 0 9.27 3.11 11 7.5c-1.73 4.39-6 7.5-11 7.5S2.73 16.39 1 12c1.73-4.39 6-7.5 11-7.5M3.18 12a9.821 9.821 0 0 0 17.64 0a9.821 9.821 0 0 0-17.64 0"
                    />
                  {/if}
                </svg>
              </button>
            </div>
            <div class="api-actions">
              {#if store.apiKeyMode === "update"}
                <button
                  class="validate-btn validate-btn--neutral"
                  type="button"
                  disabled={store.apiKeyLoading}
                  onclick={() => {
                    store.apiKeyInput = "";
                    store.apiKeyMessage = null;
                    store.apiKeyMode = store.selectedEngine?.api_key_configured
                      ? "view"
                      : "cta";
                  }}
                >
                  {$_("common.cancel")}
                </button>
              {/if}
              <button
                class="validate-btn"
                type="button"
                disabled={store.apiKeyLoading}
                onclick={handleAddOrUpdateApiKey}
              >
                {store.apiKeyMode === "update"
                  ? $_("aiEngines.apiKey.update")
                  : $_("aiEngines.apiKey.add")}
              </button>
            </div>
          </div>
        {/if}

        {#if store.apiKeyMessage}
          <div
            class="key-status-row"
            id={apiKeyMessageId}
            role="status"
            aria-live="polite"
            aria-atomic="true"
            class:key-status-row--bad={store.apiKeyStatus === "invalid"}
          >
            <span class="status-dot" aria-hidden="true"></span>
            <span>{store.apiKeyMessage}</span>
          </div>
        {/if}
      </div>

      {#if store.selectedEngine.api_key_configured || store.selectedEngine.plugin_config}
        <div class="cfg-hr"></div>

        <!-- Model whitelist -->
        <div class="cfg-section">
          {#if store.selectedEngine.plugin_config}
            <div class="whitelist-actions">
              <button type="button" class="check-all-btn" disabled={store.loadingModels || store.saving} onclick={store.loadModelsForSelected}>
                {$_("aiEngines.custom.refreshModels")}
              </button>
              <button type="button" class="check-all-btn" disabled={store.saving} onclick={() => {
                const engine = store.selectedEngine;
                if (engine?.plugin_config) {
                  store.closeConfigModal();
                  openInstalledCustom(engine);
                }
              }}>{$_("aiEngines.custom.editManifest")}</button>
            </div>
            {#if store.availableModels?.discovery?.status === "failed"}
              <p class="helper-text" role="status">{$_(testSuggestionKey(store.availableModels.discovery.error_class))}</p>
            {:else if !store.loadingModels && store.modelsLoadFailed}
              <p class="helper-text" role="status">{$_("aiEngines.custom.errors.liveModels")}</p>
            {/if}
          {/if}
          {#if supportsManualChatModels(configPluginDraft ?? store.selectedEngine.plugin_config ?? null)}
            <label for="config-manual-model-id">{$_("aiEngines.custom.manualModelId")}</label>
            <div class="model-search">
              <input id="config-manual-model-id" type="text" bind:value={configModelId} maxlength="256" />
              <button type="button" class="check-all-btn" disabled={!configModelId.trim() || store.saving} onclick={addConfiguredModel}>
                {$_("aiEngines.custom.addModel")}
              </button>
            </div>
          {/if}
          <div class="whitelist-header">
            <div class="whitelist-header-left">
              <span class="cfg-label"
                >{$_("aiEngines.modelWhitelist.title")}</span
              >
              <span class="whitelist-count">
                {$_("aiEngines.modelWhitelist.countEnabled", {
                  values: {
                    count: store.formData.whitelisted_models.length,
                    total: allModels.length,
                  },
                })}
              </span>
            </div>
            <div class="whitelist-actions">
              <button
                class="check-all-btn"
                type="button"
                onclick={selectAllModels}
              >
                {@render checkIcon()}
                {$_("aiEngines.modelWhitelist.checkAll")}
              </button>
              <button
                class="uncheck-all-btn"
                type="button"
                onclick={deselectAllModels}
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M2 2l8 8M10 2 2 10"
                    stroke="currentColor"
                    stroke-width="1.4"
                  />
                </svg>
                {$_("aiEngines.modelWhitelist.uncheckAll")}
              </button>
            </div>
          </div>

          <div class="model-search">
            <svg
              width="14"
              height="14"
              viewBox="0 0 14 14"
              fill="none"
              aria-hidden="true"
            >
              <circle
                cx="6"
                cy="6"
                r="4"
                stroke="currentColor"
                stroke-width="1.2"
              />
              <path
                d="m11.5 11.5-2-2"
                stroke="currentColor"
                stroke-width="1.2"
              />
            </svg>
            <input
              type="text"
              bind:value={modelQuery}
              placeholder={$_("aiEngines.modelWhitelist.searchPlaceholder")}
              aria-label={$_("aiEngines.modelWhitelist.searchPlaceholder")}
            />
          </div>

          {#if store.loadingModels}
            <LoadingSpinner text={$_("aiEngines.modelWhitelist.loading")} />
          {:else if allModels.length === 0}
            <p class="helper-text">{$_("aiEngines.modelWhitelist.noModels")}</p>
          {:else if visibleModels.length === 0}
            <p class="helper-text">
              {$_("aiEngines.modelWhitelist.noSearchResults", {
                values: { query: modelQuery },
              })}
            </p>
          {:else}
            <div class="models-list">
              {#each visibleModels as model (model.model_id)}
                {@const checked = whitelistedSet.has(model.model_id)}
                {@const isDefaultModel =
                  model.model_id === store.formData.default_model}
                {@const modelLabelId = `model-name-${model.model_id}`}
                {@const catalogMeta = catalogMetaFor(
                  store.selectedEngine?.engine_key,
                  model.model_id,
                )}
                {@const specialtyDesc = specialtyDescription(catalogMeta?.specialty)}
                <div class="model-row" class:model-row--dim={!checked}>
                  <button
                    class="model-check"
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    aria-labelledby={modelLabelId}
                    data-checked={checked}
                    disabled={isDefaultModel}
                    title={isDefaultModel
                      ? $_("aiEngines.modelWhitelist.mustRemainWhitelisted")
                      : ""}
                    onclick={() => toggleModelSelection(model.model_id)}
                  >
                    <svg
                      width="10"
                      height="10"
                      viewBox="0 0 10 10"
                      aria-hidden="true"
                    >
                      <path
                        d="M1 5l3 3 5-6"
                        stroke="currentColor"
                        stroke-width="1.6"
                        fill="none"
                      />
                    </svg>
                  </button>
                  <span class="type-badge" title={modelTypeLabel(model)}>
                    {#if isImageEngineModel(model)}
                      {@render imageGlyph(12)}
                    {:else}
                      <span aria-hidden="true">T</span>
                    {/if}
                    <span class="sr-only">{modelTypeLabel(model)}</span>
                  </span>
                  <div class="model-details">
                    <span class="model-name-row">
                      <span class="model-name" id={modelLabelId}>
                        {model.display_name}
                      </span>
                      {#if isDefaultModel}
                        <span class="default-model-badge">
                          {$_("aiEngines.modelWhitelist.defaultBadge")}
                        </span>
                      {/if}
                      {#if catalogMeta}
                        {#if shouldShowSpecialtyBadge(catalogMeta.specialty)}
                          <span
                            class="catalog-badge catalog-badge--specialty"
                            style="--pill-h: {specialtyHue(catalogMeta.specialty)}"
                            title={specialtyDesc ?? undefined}
                          >
                            {specialtyLabel(catalogMeta.specialty, catalogSpecialties, $_)}
                          </span>
                        {/if}
                        {#if catalogMeta.price_tier}
                          <span
                            class="catalog-badge catalog-badge--price"
                            style="--pill-h: {priceHue(catalogMeta.price_tier)}"
                          >
                            {priceTierLabel(catalogMeta.price_tier, catalogPriceTiers, $_)}
                          </span>
                        {/if}
                      {/if}
                    </span>
                    <span class="model-id">{model.model_id}</span>
                  </div>
                </div>
              {/each}
            </div>
          {/if}
        </div>

        <div class="cfg-hr"></div>

        <!-- Default model for this engine -->
        <div class="cfg-section">
          <span class="cfg-label" id="ai-engine-default-model-label">
            {$_("aiEngines.modelWhitelist.defaultModel")}
          </span>
          {#if whitelistedModels.length > 0}
            <div class="dropdown">
              <div class="dropdown-value">
                <span class="mini-badge" aria-hidden="true">
                  {#if defaultModelIsImage}
                    {@render imageGlyph(11)}
                  {:else}
                    T
                  {/if}
                </span>
                <span>{store.formData.default_model}</span>
              </div>
              <svg
                width="14"
                height="14"
                viewBox="0 0 14 14"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="m4 5.5 3 3 3-3"
                  stroke="currentColor"
                  stroke-width="1.3"
                  fill="none"
                />
              </svg>
              <select
                class="dropdown-select"
                bind:value={store.formData.default_model}
                aria-labelledby="ai-engine-default-model-label"
                aria-describedby={defaultModelHintId}
              >
                {#each whitelistedModels as model (model.model_id)}
                  <option value={model.model_id}>{model.display_name}</option>
                {/each}
              </select>
            </div>
            <span class="helper-text" id={defaultModelHintId}>
              {$_("aiEngines.modelWhitelist.defaultModelHint")}
            </span>
          {:else}
            <p class="helper-text" role="status" aria-live="polite">
              {$_("aiEngines.modelWhitelist.defaultModelWarning")}
            </p>
          {/if}
        </div>

        <div class="cfg-hr"></div>

        <!-- System default engine -->
        {#if store.loadingOrganization}
          <div class="default-callout">
            <LoadingSpinner text={$_("aiEngines.systemDefault.loading")} />
          </div>
        {:else}
          <div class="default-callout">
            <div class="callout-row">
              <button
                class="callout-check"
                type="button"
                role="checkbox"
                aria-checked={store.formData.is_default}
                aria-labelledby="ai-engine-system-default-label"
                aria-describedby={systemDefaultHintId}
                data-checked={store.formData.is_default}
                onclick={toggleSystemDefault}
              >
                <svg
                  width="10"
                  height="10"
                  viewBox="0 0 10 10"
                  aria-hidden="true"
                >
                  <path
                    d="M1 5l3 3 5-6"
                    stroke="currentColor"
                    stroke-width="1.6"
                    fill="none"
                  />
                </svg>
              </button>
              <span class="callout-label" id="ai-engine-system-default-label">
                {$_("aiEngines.systemDefault.title")}
              </span>
            </div>
            <span class="callout-desc" id={systemDefaultHintId}>
              {$_("aiEngines.systemDefault.hint")}
            </span>
          </div>
        {/if}

        <div class="cfg-hr"></div>
      {/if}

      <!-- Engine status -->
      <div class="status-toggle-row">
        <div class="status-toggle-labels">
          <span class="cfg-label" id={modalEngineStatusLabelId}>
            {$_("aiEngines.engineStatus.label")}
          </span>
          <span>
            {store.formData.is_enabled
              ? $_("aiEngines.engineStatus.enabled")
              : $_("aiEngines.engineStatus.disabled")}
          </span>
        </div>
        <button
          class="status-toggle"
          class:status-toggle--on={store.formData.is_enabled}
          type="button"
          role="switch"
          aria-checked={store.formData.is_enabled}
          aria-labelledby={modalEngineStatusLabelId}
          onclick={() => {
            store.formData = {
              ...store.formData,
              is_enabled: !store.formData.is_enabled,
            };
          }}
        >
          <span class="status-toggle-handle"></span>
        </button>
      </div>
    {/if}
  {/snippet}

  {#snippet footer()}
    <div class="cfg-footer-actions">
      {#if canManageEngines && isCustomEngine(store.selectedEngine)}
        <button
          class="validate-btn validate-btn--danger cfg-delete-btn"
          type="button"
          onclick={requestDeleteEngine}
          disabled={store.saving}
        >
          {$_("aiEngines.deleteEngine.button")}
        </button>
      {/if}
      <button
        class="btn-cancel-sm"
        type="button"
        onclick={store.closeConfigModal}
        disabled={store.saving}
      >
        {$_("common.cancel")}
      </button>
      <button
        class="btn-save"
        type="button"
        onclick={handleConfigSubmit}
        disabled={store.saving}
      >
        {store.saving
          ? $_("aiEngines.actions.saving")
          : $_("aiEngines.actions.saveChanges")}
      </button>
    </div>
  {/snippet}
</Modal>

<!-- ================= Delete custom engine (destructive confirm) ================= -->
{#if engineToDelete}
  <DestructiveConfirmModal
    title={$_("aiEngines.deleteEngine.title", {
      values: { name: engineToDelete.display_name },
    })}
    subtitle={$_("aiEngines.deleteEngine.subtitle")}
    impactLabel={$_("aiEngines.deleteEngine.impactLabel")}
    impacts={deleteEngineImpacts}
    confirmWord={engineToDelete.display_name}
    confirmLabel={$_("aiEngines.deleteEngine.confirmLabel", {
      values: { name: engineToDelete.display_name },
    })}
    confirmHint={$_("aiEngines.deleteEngine.confirmHint")}
    confirmButtonLabel={$_("aiEngines.deleteEngine.confirmButton")}
    busyLabel={$_("aiEngines.deleteEngine.deleting")}
    isBusy={deletingEngine}
    onCancel={cancelDeleteEngine}
    onConfirm={confirmDeleteEngine}
  />
{/if}

<!-- ================= Connect engine (design: .cnx-modal) ================= -->
<Modal
  bind:isOpen={store.showConnectModal}
  variant="ai-connect"
  title={$_("aiEngines.connect.title", {
    values: { name: store.selectedEngine?.display_name ?? "" },
  })}
  onclose={store.closeConnectModal}
>
  {#snippet headerIcon()}
    {@const cnxIcon = engineIcon(store.selectedEngine)}
    {@const cnxIconSvg = providerIconSvg(cnxIcon)}
    {@const cnxIconUrl = providerIconUrl(cnxIcon)}
    <span class="cnx-brand-icon">
      {#if cnxIconSvg}
        {@html cnxIconSvg}
      {:else if cnxIconUrl}
        <img class="cnx-brand-img" src={cnxIconUrl} alt="" />
      {:else}
        {initialOf(store.selectedEngine?.display_name ?? "")}
      {/if}
    </span>
  {/snippet}

  {#snippet headerBadge()}
    <span class="cnx-badge">{$_("aiEngines.card.notConnected")}</span>
  {/snippet}

  {#snippet children()}
    {#if store.selectedEngine}
      <div class="cnx-empty">
        <span class="cnx-icon-glow" aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
            <circle
              cx="11"
              cy="11"
              r="5"
              stroke="currentColor"
              stroke-width="1.6"
            />
            <path
              d="M14.5 14.5 24 24M20 20l3-3"
              stroke="currentColor"
              stroke-width="1.6"
              fill="none"
            />
          </svg>
        </span>
        <div class="cnx-empty-title">
          {$_("aiEngines.connect.emptyTitle", {
            values: { name: store.selectedEngine.display_name },
          })}
        </div>
        <p class="cnx-empty-desc">
          {$_("aiEngines.connect.emptyDescription", {
            values: { name: store.selectedEngine.display_name },
          })}
        </p>
      </div>

      <div class="cnx-input-section">
        <label class="cnx-input-label" for="ai-engine-connect-key">
          {$_("aiEngines.apiKey.title")}
        </label>
        <div class="cnx-input-wrapper">
          <input
            id="ai-engine-connect-key"
            bind:this={connectInputEl}
            type={store.showApiKey ? "text" : "password"}
            autocomplete="off"
            spellcheck="false"
            placeholder={$_("aiEngines.connect.placeholder", {
              values: { name: store.selectedEngine.display_name },
            })}
            bind:value={store.apiKeyInput}
            onkeydown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleConnectSubmit();
              }
            }}
          />
          <button
            class="api-chip__eye"
            type="button"
            aria-label={$_("aiEngines.apiKey.toggleVisibility")}
            onclick={() => (store.showApiKey = !store.showApiKey)}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
              {#if store.showApiKey}
                <path
                  fill="currentColor"
                  d="M2 5.27L3.28 4L20 20.72L18.73 22l-3.08-3.08c-1.15.38-2.37.58-3.65.58c-5 0-9.27-3.11-11-7.5c.69-1.76 1.79-3.31 3.19-4.54zM12 9a3 3 0 0 1 3 3a3 3 0 0 1-.17 1L11 9.17A3 3 0 0 1 12 9m0-4.5c5 0 9.27 3.11 11 7.5a11.8 11.8 0 0 1-4 5.19l-1.42-1.43A9.86 9.86 0 0 0 20.82 12A9.82 9.82 0 0 0 12 6.5c-1.09 0-2.16.18-3.16.5L7.3 5.47c1.44-.62 3.03-.97 4.7-.97M3.18 12A9.82 9.82 0 0 0 12 17.5c.69 0 1.37-.07 2-.21L11.72 15A3.064 3.064 0 0 1 9 12.28L5.6 8.87c-.99.85-1.82 1.91-2.42 3.13"
                />
              {:else}
                <path
                  fill="currentColor"
                  d="M12 9a3 3 0 0 1 3 3a3 3 0 0 1-3 3a3 3 0 0 1-3-3a3 3 0 0 1 3-3m0-4.5c5 0 9.27 3.11 11 7.5c-1.73 4.39-6 7.5-11 7.5S2.73 16.39 1 12c1.73-4.39 6-7.5 11-7.5M3.18 12a9.821 9.821 0 0 0 17.64 0a9.821 9.821 0 0 0-17.64 0"
                />
              {/if}
            </svg>
          </button>
        </div>
        <div class="cnx-help-text">
          <svg
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            aria-hidden="true"
          >
            <circle
              cx="6"
              cy="6"
              r="5"
              stroke="currentColor"
              stroke-width="1"
            />
            <path
              d="M6 5.3v3.4M6 3.6v.1"
              stroke="currentColor"
              stroke-width="1"
            />
          </svg>
          <span>
            {$_("aiEngines.connect.help", {
              values: { name: store.selectedEngine.display_name },
            })}
          </span>
        </div>
      </div>
    {/if}
  {/snippet}

  {#snippet footer()}
    <div class="cnx-footer-actions">
      <button
        class="cnx-cancel"
        type="button"
        onclick={store.closeConnectModal}
        disabled={store.apiKeyLoading}
      >
        {$_("common.cancel")}
      </button>
      <button
        class="cnx-connect-btn"
        type="button"
        onclick={handleConnectSubmit}
        disabled={store.apiKeyLoading}
      >
        {store.apiKeyLoading
          ? $_("aiEngines.connect.connecting")
          : $_("aiEngines.connect.submit")}
      </button>
    </div>
  {/snippet}
</Modal>

<!-- ================= Browse providers (design: .bp-modal) ================= -->
<Modal
  bind:isOpen={store.showBrowseModal}
  variant="ai-browse"
  title={$_("aiEngines.browse.title")}
  subtitle={$_("aiEngines.browse.subtitle", {
    values: { count: availableProviders.length },
  })}
  onclose={store.closeBrowseModal}
>
  {#snippet headerIcon()}
    <span class="bp-icon">
      <svg
        width="20"
        height="20"
        viewBox="0 0 20 20"
        fill="none"
        aria-hidden="true"
      >
        <path d="M10 2v16M2 10h16" stroke="currentColor" stroke-width="1.8" />
      </svg>
    </span>
  {/snippet}

  {#snippet headerExtra()}
    <div class="bp-search">
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
      >
        <circle
          cx="7"
          cy="7"
          r="4.5"
          stroke="currentColor"
          stroke-width="1.3"
        />
        <path d="m13 13-2.5-2.5" stroke="currentColor" stroke-width="1.3" />
      </svg>
      <input
        type="text"
        bind:value={browseQuery}
        placeholder={$_("aiEngines.browse.searchPlaceholder")}
        aria-label={$_("aiEngines.browse.searchPlaceholder")}
      />
    </div>
  {/snippet}

  {#snippet children()}
    {#if store.catalogError}
      <p class="bp-empty" role="alert">{store.catalogError}</p>
    {/if}
    {#if availableProviders.length === 0}
      {#if !store.catalogError}
        <p class="bp-empty">{$_("aiEngines.browse.allConnected")}</p>
      {/if}
    {:else}
      <div
        class="bp-tabs"
        role="group"
        aria-label={$_("aiEngines.browse.categoryLabel")}
      >
        <button
          class="bp-tab"
          type="button"
          aria-pressed={browseCategory === "all"}
          onclick={() => (browseCategory = "all")}
        >
          {$_("aiEngines.filters.all")}
          {browseTabCounts.total}
        </button>
        {#each browseTabs as key (key)}
          <button
            class="bp-tab"
            type="button"
            aria-pressed={browseCategory === key}
            onclick={() => (browseCategory = key)}
          >
            {categoryLabel(key)}
            {browseTabCounts.counts[key]}
          </button>
        {/each}
      </div>

      <span class="bp-results-count">
        {$_("aiEngines.browse.showing", {
          values: {
            count: browseMatches.length,
            total: availableProviders.length,
          },
        })}
      </span>

      {#if browseMatches.length === 0}
        <div class="bp-noresults">
          <span class="bp-noresults-icon" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <circle cx="10" cy="10" r="6.5" stroke="currentColor" stroke-width="1.6" />
              <path d="m19 19-4-4M7 13l6-6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            </svg>
          </span>
          <p class="bp-noresults-title">
            {$_("aiEngines.browse.noResults", {
              values: { query: browseQuery.trim() },
            })}
          </p>
          <p class="bp-noresults-sub">{$_("aiEngines.browse.noResultsHint")}</p>
          <div class="bp-noresults-actions">
            {#if canManageEngines}
              <button class="bp-noresults-add" type="button" onclick={addCustomFromBrowse}>
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M8 3.5v9M3.5 8h9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
                </svg>
                {$_("aiEngines.browse.noResultsAddCustom", {
                  values: { query: browseQuery.trim() },
                })}
              </button>
            {/if}
            <button class="bp-noresults-clear" type="button" onclick={() => (browseQuery = "")}>
              {$_("aiEngines.browse.clearSearch")}
            </button>
          </div>
        </div>
      {:else}
        <div class="bp-groups">
          {#each browseGroups as group (group.key)}
            {@const expanded = !!expandedGroups[group.key]}
            {@const shown = expanded
              ? group.engines
              : group.engines.slice(0, BROWSE_GROUP_PREVIEW)}
            {@const hidden = group.engines.length - shown.length}
            <div class="bp-group">
              <div class="bp-group-heading">
                <span class="bp-category">{categoryLabel(group.key)}</span>
                <span class="bp-count">{group.engines.length}</span>
              </div>
              <div class="bp-cards">
                {#each shown as engine (engine.engine_key)}
                  <div class="bp-card">
                    <span class="bp-card-mark">
                      {@render markContent(engine)}
                    </span>
                    <div class="bp-card-text">
                      <div class="bp-card-name">{engine.display_name}</div>
                      <div class="bp-card-models">
                        {$_("aiEngines.browse.modelsAvailable", {
                          values: { count: providerModelCount(engine) },
                        })}
                      </div>
                    </div>
                    <button
                      class="bp-card-add"
                      type="button"
                      aria-label={$_("aiEngines.connect.title", {
                        values: { name: engine.display_name },
                      })}
                      onclick={() => connectFromBrowse(engine)}
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 14 14"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M7 1v12M1 7h12"
                          stroke="currentColor"
                          stroke-width="1.6"
                        />
                      </svg>
                    </button>
                  </div>
                {/each}
              </div>
              {#if hidden > 0 || expanded}
                <button
                  class="bp-show-more"
                  type="button"
                  onclick={() => toggleGroup(group.key)}
                >
                  {expanded
                    ? $_("aiEngines.browse.showLess")
                    : $_("aiEngines.browse.showMore", {
                        values: { count: hidden },
                      })}
                </button>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    {/if}

  {/snippet}

  {#snippet footer()}
    <!-- Slim pinned bar: "Can't find your provider? ⊕ Add Custom Engine" —
         mirrors the Browse connectors footer. Hands over to the Add Custom
         Engine flow. -->
    {#if canManageEngines}
      <div class="bp-footer">
        <span class="bp-footer-q">{$_("aiEngines.browse.elseTitle")}</span>
        <button class="bp-footer-add" type="button" onclick={addCustomFromBrowse}>
          <svg class="bp-footer-plus" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.6" />
            <path d="M12 8.5v7M8.5 12h7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
          </svg>
          {$_("aiEngines.custom.cta")}
        </button>
      </div>
    {/if}
  {/snippet}
</Modal>

<!-- ============== Add custom engine (design: .ace-modal) ============== -->
<Modal
  bind:isOpen={store.showCustomModal}
  variant="ai-custom"
  title={$_("aiEngines.custom.title")}
  subtitle={$_("aiEngines.custom.subtitle")}
  onclose={closeCustom}
>
  {#snippet headerIcon()}
    <span class="ace-icon">
      <svg
        width="20"
        height="20"
        viewBox="0 0 20 20"
        fill="none"
        aria-hidden="true"
      >
        <path d="M10 2v16M2 10h16" stroke="currentColor" stroke-width="1.8" />
      </svg>
    </span>
  {/snippet}

  {#snippet children()}
    <!-- Progress across the four flow actions (doc 05 suggested modal flow). -->
    <ol class="ace-stepper" aria-label={$_("aiEngines.custom.steps.label")}>
      {#each ["validate", "install", "test", "enable"] as stepKey, i (stepKey)}
        <li
          class="ace-step"
          class:ace-step--active={customStepIndex === i}
          class:ace-step--done={customStepIndex > i}
          aria-current={customStepIndex === i ? "step" : undefined}
        >
          <span class="ace-step-dot">{i + 1}</span>
          <span class="ace-step-label">
            {$_(`aiEngines.custom.steps.${stepKey}`)}
          </span>
        </li>
      {/each}
    </ol>

    <div class="ace-field">
      <div class="ace-label-row">
        <label class="ace-label" for="ai-engine-custom-name">
          {$_("aiEngines.custom.fields.name")}
        </label>
        <span class="ace-required" aria-hidden="true">*</span>
      </div>
      <span class="ace-helper" id="ai-engine-custom-name-hint">
        {$_("aiEngines.custom.fields.nameHelper")}
      </span>
      <div class="ace-input">
        <input
          id="ai-engine-custom-name"
          bind:this={customNameEl}
          type="text"
          required
          bind:value={customForm.display_name}
          aria-describedby="ai-engine-custom-name-hint"
          placeholder={$_("aiEngines.custom.fields.namePlaceholder")}
        />
      </div>
    </div>

    <!-- Manifest editor + Format (step 1) and Validate (step 2) controls. -->
    <div class="ace-field">
      <div class="ace-label-row">
        <label class="ace-label" for="ai-engine-custom-plugin">
          {$_("aiEngines.custom.fields.plugin")}
        </label>
        <span class="ace-required" aria-hidden="true">*</span>
        <div class="ace-toolbar">
          <button
            class="ace-tool-btn"
            type="button"
            onclick={formatManifest}
            disabled={customBusy}
          >
            {$_("aiEngines.custom.format")}
          </button>
          <button
            class="ace-tool-btn"
            type="button"
            onclick={runValidate}
            disabled={customBusy || !customJsonParses}
          >
            {validating
              ? $_("aiEngines.custom.validating")
              : $_("aiEngines.custom.validate")}
          </button>
        </div>
      </div>
      <span class="ace-helper" id="ai-engine-custom-plugin-hint">
        {$_("aiEngines.custom.fields.pluginHelper")}
      </span>
      {#if store.pluginSchema}
        <span class="ace-schema-hint">
          {$_("aiEngines.custom.schemaHint")}
        </span>
      {/if}
      <div class="ace-json">
        <textarea
          id="ai-engine-custom-plugin"
          spellcheck="false"
          bind:value={customForm.plugin_json}
          oninput={onManifestInput}
          aria-describedby="ai-engine-custom-plugin-hint"></textarea>
      </div>
    </div>

    <!-- Endpoint override + the two transport opt-ins (doc 05, §2). -->
    <div class="ace-advanced">
      <button
        class="ace-advanced-toggle"
        type="button"
        aria-expanded={showAdvanced}
        onclick={() => (showAdvanced = !showAdvanced)}
      >
        <svg
          class="ace-advanced-caret"
          class:ace-advanced-caret--open={showAdvanced}
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          aria-hidden="true"
        >
          <path d="m4 2 4 4-4 4" stroke="currentColor" stroke-width="1.5" />
        </svg>
        {$_("aiEngines.custom.advanced")}
      </button>
      {#if showAdvanced}
        <div class="ace-advanced-body">
          <div class="ace-field">
            <div class="ace-label-row">
              <label class="ace-label" for="ai-engine-custom-url">
                {$_("aiEngines.custom.fields.baseUrl")}
              </label>
              <span class="ace-optional">
                {$_("aiEngines.custom.fields.optional")}
              </span>
            </div>
            <span class="ace-helper" id="ai-engine-custom-url-hint">
              {$_("aiEngines.custom.fields.baseUrlHelper")}
            </span>
            <div class="ace-input">
              <input
                id="ai-engine-custom-url"
                type="url"
                spellcheck="false"
                bind:value={customForm.base_url}
                oninput={onConfigOptionChange}
                aria-describedby="ai-engine-custom-url-hint"
                placeholder="https://api.your-host.com/v1"
              />
            </div>
          </div>

          <div class="ace-field">
            <label class="ace-label" for="ai-engine-custom-configuration">{$_("aiEngines.custom.fields.configurationJson")}</label>
            <div class="ace-json">
              <textarea id="ai-engine-custom-configuration" rows="3" spellcheck="false"
                bind:value={customConfigurationJson} oninput={onConfigOptionChange}></textarea>
            </div>
          </div>

          <label class="ace-check">
            <input
              type="checkbox"
              bind:checked={allowInsecureHttp}
              onchange={onConfigOptionChange}
            />
            <span>{$_("aiEngines.custom.allowInsecureHttp")}</span>
          </label>
          <label class="ace-check">
            <input
              type="checkbox"
              bind:checked={allowPrivateNetwork}
              onchange={onConfigOptionChange}
            />
            <span>{$_("aiEngines.custom.allowPrivateNetwork")}</span>
          </label>
          {#if allowInsecureHttp || allowPrivateNetwork}
            <p class="ace-warn" role="note">
              {$_("aiEngines.custom.allowWarning")}
            </p>
          {/if}
        </div>
      {/if}
    </div>

    <!-- Step 2 result: the developer error, or the valid preview (doc 05, §2). -->
    {#if validation && !validation.valid && validation.error}
      <div class="ace-valbox ace-valbox--error" role="alert">
        <span class="ace-valbox-title">
          {$_("aiEngines.custom.invalidTitle")}
        </span>
        <code class="ace-valbox-msg">{validation.error}</code>
      </div>
    {/if}

    {#if validation?.valid}
      <div class="ace-preview">
        <div class="ace-preview-head">
          <span class="ace-preview-name">{validation.name}</span>
          <span class="ace-preview-meta">
            {validation.engine_key} · v{validation.version}
          </span>
        </div>
        <div class="ace-preview-row">
          <span class="ace-preview-k">
            {$_("aiEngines.custom.destination")}
          </span>
          <code class="ace-destination">{validation.destination}</code>
        </div>
        {#if customCapabilityChips.length}
          <div class="ace-chips">
            {#each customCapabilityChips as chip (chip)}
              <span class="ace-chip">{chip}</span>
            {/each}
          </div>
        {/if}
      </div>

      {#if showCustomKeyField}
        <div class="ace-field">
          <div class="ace-label-row">
            <label class="ace-label" for="ai-engine-custom-key">
              {$_("aiEngines.apiKey.title")}
            </label>
            <span class="ace-required" aria-hidden="true">*</span>
          </div>
          <span class="ace-helper" id="ai-engine-custom-key-hint">
            {$_("aiEngines.custom.fields.apiKeyRequiredHelper")}
          </span>
          <div class="ace-input">
            <input
              id="ai-engine-custom-key"
              type="password"
              autocomplete="off"
              spellcheck="false"
              bind:value={customForm.api_key}
              oninput={() => {
                if (installedEngineKey) customDirty = true;
              }}
              aria-describedby="ai-engine-custom-key-hint"
              placeholder="sk-••••••••••••••••"
            />
          </div>
        </div>
      {/if}

      {#if installedEngineKey}
        <button type="button" class="ace-tool-btn" disabled={customBusy || customDirty} onclick={refreshCustomModels}>
          {$_("aiEngines.custom.refreshModels")}
        </button>
        {#if modelDiscoveryNote}<p class="ace-helper" role="status">{modelDiscoveryNote}</p>{/if}
      {/if}
      {#if supportsManualChatModels(validatedConfig)}
        <div class="ace-field">
          <label class="ace-label" for="custom-manual-model-id">{$_("aiEngines.custom.manualModelId")}</label>
          <div class="ace-input">
            <input id="custom-manual-model-id" type="text" bind:value={customModelId} maxlength="256" />
            <button type="button" class="ace-tool-btn" disabled={customBusy || !customModelId.trim()} onclick={addCustomModel}>
              {$_("aiEngines.custom.addModel")}
            </button>
          </div>
        </div>
      {/if}
      {#if customModelOptions.length}
        <div class="ace-field">
          <div class="ace-label-row">
            <label class="ace-label" for="ai-engine-custom-models">
              {$_("aiEngines.custom.whitelistLabel")}
            </label>
          </div>
          <span class="ace-helper">
            {$_("aiEngines.custom.whitelistHelper")}
          </span>
          <ul class="ace-models" id="ai-engine-custom-models">
            {#each customModelOptions as model (model.id)}
              <li class="ace-model">
                <label class="ace-check">
                  <input
                    type="checkbox"
                    checked={customWhitelistSet.has(model.id)}
                    disabled={customBusy}
                    onchange={() => toggleCustomModel(model.id)}
                  />
                  <span class="ace-model-name">{model.name}</span>
                </label>
                <button
                  class="ace-default-btn"
                  class:ace-default-btn--on={customDefaultModel === model.id}
                  type="button"
                  disabled={customBusy || !customWhitelistSet.has(model.id)}
                  onclick={() => setCustomDefault(model.id)}
                >
                  {customDefaultModel === model.id
                    ? $_("aiEngines.custom.defaultModel")
                    : $_("aiEngines.custom.setDefault")}
                </button>
              </li>
            {/each}
          </ul>
        </div>
      {/if}
    {/if}

    <!-- Step 4 result (doc 05, §4). -->
    {#if installedEngineKey && testResult}
      <div
        class="ace-test"
        class:ace-test--ok={testResult.valid && !keyRejected}
        class:ace-test--fail={!testResult.valid || keyRejected}
        role="status"
      >
        {#if testResult.valid && testResult.mode === "model_list"}
          <span class="ace-test-title">
            {$_("aiEngines.custom.test.okModels", {
              values: { count: testResult.models_available ?? 0 },
            })}
          </span>
        {:else if testResult.valid && !keyRejected}
          <span class="ace-test-title">
            {$_("aiEngines.custom.test.okConfig")}
          </span>
          <span class="ace-test-sub">
            {$_("aiEngines.custom.test.okConfigHint")}
          </span>
        {:else}
          <span class="ace-test-title">
            {$_("aiEngines.custom.test.failed")}
          </span>
          <span class="ace-test-sub">
            {$_(testSuggestionKey(testResult.api_key_status === "invalid" ? "unauthorized" : testResult.error_class))}
          </span>
        {/if}
      </div>
    {/if}

    {#if customError}
      <p class="ace-error" role="alert">{customError}</p>
    {/if}
    {#if resumeKey && !installedEngineKey}
      <button type="button" class="ace-tool-btn" disabled={customBusy} onclick={resumeInstall}>
        {$_("aiEngines.custom.openExisting")}
      </button>
    {/if}
    {#if installedEngineKey && testResult?.valid && !customCanEnable}
      <p class="ace-helper" role="status">{$_("aiEngines.custom.selectModelsBeforeEnable")}</p>
    {/if}
  {/snippet}

  {#snippet footer()}
    <button
      class="ace-cancel-btn"
      type="button"
      onclick={closeCustom}
      disabled={customBusy}
    >
      {$_("common.cancel")}
    </button>
    {#if installedEngineKey}
      {#if customDirty}
        <button
          class="ace-submit-btn"
          type="button"
          onclick={saveEditsAndRetest}
          disabled={customBusy || !customJsonParses}
        >
          {validating || testing
            ? $_("aiEngines.custom.testing")
            : $_("aiEngines.custom.saveRetest")}
        </button>
      {:else if testResult?.valid || customCanEnable}
        <button
          class="ace-submit-btn"
          type="button"
          onclick={enableNow}
          disabled={customBusy || !customCanEnable}
        >
          {enabling
            ? $_("aiEngines.custom.enabling")
            : $_("aiEngines.custom." + (testResult?.valid ? "enableNow" : "enableConfigured"))}
        </button>
      {:else}
        <button
          class="ace-submit-btn"
          type="button"
          onclick={runTest}
          disabled={customBusy}
        >
          {testing
            ? $_("aiEngines.custom.testing")
            : testResult
              ? $_("aiEngines.custom.testAgain")
              : $_("aiEngines.custom.testConnection")}
        </button>
      {/if}
    {:else if validation?.valid}
      <button
        class="ace-submit-btn"
        type="button"
        onclick={installEngine}
        disabled={customBusy}
      >
        {store.creating
          ? $_("aiEngines.custom.installing")
          : $_("aiEngines.custom.installDisabled")}
      </button>
    {:else}
      <button
        class="ace-submit-btn"
        type="button"
        onclick={runValidate}
        disabled={customBusy || !customJsonParses}
      >
        {validating
          ? $_("aiEngines.custom.validating")
          : $_("aiEngines.custom.validate")}
      </button>
    {/if}
  {/snippet}
</Modal>

<style>
  /* ===== ai-engines.html, transcribed. Design values that no --gx-* token
     already carried live in app.css as --gx-ae-*. ===== */

  /* app.css paints every bare <button>/<input> as a glass pill — padding, a
     fill, a radius, an inset shadow, a lift on hover. Every control below is
     flat, so strip that once here and let each rule paint its own skin. */
  button {
    padding: 0;
    border: 0;
    border-radius: 0;
    background: none;
    box-shadow: none;
    color: inherit;
    font: inherit;
    line-height: normal;
    text-align: start;
    white-space: nowrap;
    cursor: pointer;
    transition: none;
  }

  button:hover {
    transform: none;
    box-shadow: none;
    background: none;
  }

  button:active {
    transform: none;
    box-shadow: none;
  }

  button:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  input {
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: 0;
    outline: none;
    background: transparent;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    font-family: var(--gx-font);
    line-height: 100%;
  }

  input:focus {
    background: transparent;
    box-shadow: none;
  }

  .ai-engines-container {
    display: flex;
    flex-direction: column;
    gap: 28px;
    height: 100%;
    width: 100%;
    background: var(--gx-page);
    padding: 32px;
    overflow-y: auto;
    font-family: var(--gx-font);
  }

  /* The design spaces the header from the toolbar with the column gap alone. */
  .ai-engines-container :global(.page-header) {
    padding-bottom: 0;
  }

  /* ---- No key connected yet — Figma "Empty state card" (1611:20759) ---- */
  .keys-empty {
    align-self: stretch;
    box-sizing: border-box;
    background: var(--gx-surface);
    border: 1px solid var(--gx-line);
    border-radius: 20px;
    box-shadow: 0 4px 18px 0 rgba(22, 36, 31, 0.04);
    padding: 44px 38px 36px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 18px;
  }

  .keys-empty__icon {
    width: 56px;
    height: 56px;
    border-radius: 16px;
    background: #e9f1fb;
    color: #427ac6;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .keys-empty__copy {
    max-width: 620px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    text-align: center;
  }

  /* Design specifies Sora, not loaded in the app; Montserrat is the existing
     display face. */
  .keys-empty__title {
    margin: 0;
    font-family: Sora, var(--gx-font-display);
    font-weight: 700;
    font-size: 22px;
    line-height: 29px;
    letter-spacing: -0.4px;
    color: var(--gx-ink);
  }

  .keys-empty__desc {
    margin: 0;
    font-size: 14px;
    line-height: 21px;
    color: var(--gx-muted);
  }

  .keys-empty__add {
    height: 44px;
    padding: 0 22px;
    border-radius: 8px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-weight: 600;
    font-size: 14px;
    color: #fff;
    background: var(--gx-org-primary-500);
  }

  .keys-empty__add:hover {
    background: var(--gx-org-primary-500-hover);
  }

  .keys-empty__add:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 3px;
  }

  .keys-empty__placeholders {
    align-self: stretch;
    display: flex;
    gap: 14px;
    padding-top: 26px;
  }

  .keys-empty__ph {
    flex: 1 1 0;
    min-width: 0;
    height: 120px;
    box-sizing: border-box;
    padding: 18px;
    border-radius: 12px;
    border: 1px solid var(--gx-line);
    opacity: 0.5;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .keys-empty__ph-head {
    display: flex;
    gap: 12px;
    align-items: center;
  }

  .keys-empty__ph-mark {
    width: 32px;
    height: 32px;
    border-radius: 9px;
    background: var(--gx-fill-soft);
    flex-shrink: 0;
  }

  .keys-empty__ph-lines {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  .keys-empty__ph-title {
    height: 8px;
    border-radius: 999px;
    background: var(--gx-line);
  }

  .keys-empty__ph-meta {
    height: 6px;
    width: 88px;
    border-radius: 999px;
    background: var(--gx-fill-soft);
  }

  .keys-empty__ph-status {
    height: 7px;
    border-radius: 999px;
    background: var(--gx-fill-soft);
  }

  .keys-note {
    align-self: stretch;
    margin: 0;
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    line-height: 18px;
    color: var(--gx-dim);
  }

  @media (prefers-color-scheme: dark) {
    .keys-empty {
      box-shadow: none;
    }

    .keys-empty__icon {
      background: rgba(66, 122, 198, 0.2);
      color: #7fb0f0;
    }
  }

  @media (max-width: 768px) {
    .keys-empty {
      padding: 32px 20px 24px;
    }

    .keys-empty__placeholders {
      display: none;
    }
  }

  /* ---- ".toolbar-row" ---- */
  .toolbar-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    align-self: stretch;
    gap: 16px;
    flex-shrink: 0;
  }

  .search-row {
    width: 431px;
    max-width: 100%;
    height: 37px;
    border-radius: 8px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    display: flex;
    gap: 10px;
    padding: 10px 14px;
    align-items: center;
    flex-shrink: 1;
    color: var(--gx-org-slate-350);
    box-sizing: border-box;
  }

  .search-row:focus-within {
    box-shadow: inset 0 0 0 1px var(--gx-org-primary-500);
  }

  .search-row svg {
    display: block;
    flex-shrink: 0;
  }

  .search-row input {
    flex-grow: 1;
    min-width: 0;
    font-weight: 400;
    font-size: 14px;
    color: var(--gx-slate-900);
  }

  .search-row input::placeholder {
    color: var(--gx-an-sub);
    opacity: 1;
  }

  .cfg-brand-icon :global(svg),
  .cnx-brand-icon :global(svg) {
    width: 22px;
    height: 22px;
    display: block;
  }

  .status-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--gx-org-slate-350);
    flex-shrink: 0;
  }

  /* ---- ".header-ctas" / ".cta-btn" — the 37px header actions ---- */
  .cta-btn {
    height: 37px;
    border-radius: 8px;
    background: var(--gx-org-primary-500);
    display: flex;
    gap: 8px;
    padding: 10px 16px;
    align-items: center;
    flex-shrink: 0;
    font-weight: 600;
    font-size: 14px;
    line-height: 100%;
    color: #fff;
    white-space: nowrap;
    transition: background-color 120ms ease;
  }

  .cta-btn:hover {
    background: var(--gx-ac-cta-hover);
  }

  .cta-btn:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  .cta-btn svg {
    display: block;
    flex-shrink: 0;
  }

  /* ---- ".new-stat-row" ---- */
  .new-stat-row {
    display: flex;
    gap: 16px;
    align-self: stretch;
    flex-shrink: 0;
  }

  .new-stat-card {
    min-height: 85px;
    border-radius: 12px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-ring-soft);
    display: flex;
    gap: 16px;
    padding: 20px;
    align-items: center;
    flex: 1 1 0;
    min-width: 0;
    box-sizing: border-box;
  }

  /* Tile fills carry over from the previous page: the "engines connected"
     count keeps its green, the other two the page blue. */
  .new-stat-icon {
    width: 44px;
    align-self: stretch;
    border-radius: 8px;
    background: var(--gx-org-primary-500);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    /* The tile stays saturated in both schemes, so its ink does not flip.
       The glyphs paint their own near-white stroke; this is the fallback for
       anything drawn with currentColor. */
    color: rgb(241, 248, 244);
  }

  .new-stat-icon--green {
    background: var(--gx-ae-green-soft);
  }

  .new-stat-icon svg {
    display: block;
  }

  /* The most-used tile shows the engine's own brand mark instead of a glyph.
     Brand marks are dark/full-colour (hardcoded fills or logo images), so on the
     saturated blue tile they rendered near-black. Flatten them to the same
     near-white ink as the other two glyphs with a filter — this works for both
     inline SVGs and <img> logos — so the blue tile stays. Sized to match. */
  .new-stat-icon--brand :global(svg),
  .new-stat-icon--brand :global(.mark-img) {
    width: 24px;
    height: 24px;
    filter: brightness(0) invert(1);
  }

  .new-stat-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .new-stat-value {
    font-weight: 700;
    font-size: 22px;
    line-height: 100%;
    color: var(--gx-org-ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .new-stat-label {
    font-weight: 500;
    font-size: 13px;
    line-height: 100%;
    color: var(--gx-an-sub);
  }

  /* ---- ".section-heading" + ".view-switcher" ---- */
  .section-heading {
    min-height: 37px;
    display: flex;
    gap: 16px;
    justify-content: space-between;
    align-items: center;
    align-self: stretch;
    flex-shrink: 0;
  }

  .section-title-group {
    display: flex;
    gap: 10px;
    align-items: center;
    min-width: 0;
  }

  .section-title {
    margin: 0;
    font-family: var(--gx-font-display);
    font-weight: 700;
    font-size: 16px;
    line-height: 100%;
    color: var(--gx-slate-900);
  }

  .section-count {
    border-radius: 999px;
    background: color-mix(
      in oklch,
      var(--gx-org-primary-500) 14%,
      var(--gx-card)
    );
    padding: 2px 9px;
    font-weight: 700;
    font-size: 11px;
    line-height: 16px;
    color: var(--gx-org-primary-500);
  }

  .view-switcher {
    height: 37px;
    border-radius: 12px;
    background: var(--gx-rule-cool);
    display: flex;
    gap: 2px;
    padding: 4px;
    flex-shrink: 0;
    box-sizing: border-box;
  }

  .view-opt {
    border-radius: 8px;
    padding: 7px 10px;
    display: flex;
    gap: 4px;
    align-items: center;
    justify-content: center;
    font-weight: 400;
    font-size: 12px;
    line-height: 100%;
    color: var(--gx-an-sub);
    transition:
      background-color 120ms ease,
      color 120ms ease,
      box-shadow 120ms ease;
  }

  .view-opt[aria-pressed="true"] {
    background: var(--gx-card);
    font-weight: 600;
    color: var(--gx-org-primary-500);
    box-shadow: 0 1px 2px 0 rgba(0, 0, 0, 0.06);
  }

  .view-opt:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 1px;
  }

  /* ---- brand marks (".eng-mark", ".grid-card-mark", ".bp-card-mark") ----
     Registry marks paint with `fill="currentColor"`, so each tile owns both
     its fill and its ink — the same rule the chat composer's badge follows. */
  .eng-mark,
  .grid-card-mark,
  .bp-card-mark {
    border-radius: 8px;
    background: var(--gx-ring-soft);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    overflow: hidden;
    color: var(--gx-ae-tile-fg);
    font-weight: 700;
  }

  .eng-mark--muted,
  .grid-card-mark--muted {
    background: var(--gx-ring-soft);
    color: var(--gx-org-slate-350);
  }

  .eng-mark :global(svg),
  .grid-card-mark :global(svg),
  .bp-card-mark :global(svg) {
    display: block;
  }

  .mark-img {
    object-fit: contain;
  }

  .eng-mark {
    width: 32px;
    height: 32px;
    font-size: 14px;
  }

  .eng-mark :global(svg),
  .eng-mark .mark-img {
    width: 20px;
    height: 20px;
  }

  .grid-card-mark {
    width: 44px;
    height: 44px;
    border-radius: 12px;
    font-size: 18px;
    font-weight: 700;
  }

  .grid-card-mark :global(svg),
  .grid-card-mark .mark-img {
    width: 24px;
    height: 24px;
  }

  .grid-card-mark[data-engine="anthropic"] {
    background: #c86245;
    color: #ffffff;
  }

  .bp-card-mark {
    width: 46px;
    height: 46px;
    font-size: 16px;
  }

  .bp-card-mark :global(svg),
  .bp-card-mark .mark-img {
    width: 26px;
    height: 26px;
  }

  /* ---- shared status dot/label and the row toggle ---- */
  .eng-status-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #2f855a;
    flex-shrink: 0;
  }

  .eng-status-dot--muted {
    background: var(--gx-org-slate-350, #94a3b8);
  }

  .eng-status-dot--danger {
    background: var(--gx-ae-bad, #ef4444);
  }

  .eng-status-dot--warn {
    background: var(--gx-org-warn, #f59e0b);
  }

  .eng-status-label {
    font-weight: 600;
    font-size: 14px;
    line-height: 100%;
    color: #2f855a;
    white-space: nowrap;
  }

  .eng-status-label--muted {
    color: var(--gx-org-slate-350, #64748b);
  }

  .eng-status-label--danger {
    color: var(--gx-ae-bad, #ef4444);
  }

  .eng-status-label--warn {
    color: var(--gx-org-warn, #d97706);
  }

  .eng-toggle {
    width: 44px;
    height: 24px;
    border-radius: 999px;
    background: var(--gx-ring-soft, #e2e8f0);
    display: flex;
    padding: 2px;
    justify-content: flex-start;
    align-items: center;
    flex-shrink: 0;
    box-sizing: border-box;
    border: none;
    cursor: pointer;
    transition: background-color 160ms ease;
  }

  .eng-toggle:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .eng-toggle--on {
    background: #36845b;
    justify-content: flex-end;
  }

  .eng-toggle:focus-visible {
    outline: 2px solid #36845b;
    outline-offset: 2px;
  }

  .eng-toggle-knob {
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.16);
    flex-shrink: 0;
  }

  /* ---- ".engines-table" ---- */
  .engines-table {
    border-radius: 12px;
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    align-self: stretch;
    overflow: hidden;
  }

  /* The design's table is a fixed six-column desktop layout; below its natural
     width it scrolls sideways inside the card rather than crushing the columns. */
  .engines-table__scroll {
    display: flex;
    flex-direction: column;
    overflow-x: auto;
  }

  .table-head-row,
  .eng-row {
    /* Wide enough that the design's 1:1 engine/model split still fits a full
       engine name beside its "most used" badge, plus the balance column; below
       it the row scrolls rather than truncating. */
    min-width: 1150px;
    display: flex;
    padding: 0 18px;
    align-items: center;
    flex-shrink: 0;
    gap: 12px;
  }

  .table-head-row {
    min-height: 30px;
    background: color-mix(
      in oklch,
      var(--gx-org-primary-500) 8%,
      var(--gx-card)
    );
  }

  .eng-row {
    min-height: 60px;
    background: var(--gx-card);
    border-top: 1px solid var(--gx-hair);
  }

  .col-label {
    font-weight: 700;
    font-size: 10px;
    line-height: 14px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--gx-an-sub);
    white-space: nowrap;
  }

  .col-engine,
  .eng-engine {
    flex-grow: 1;
    flex-basis: 0;
    min-width: 0;
  }

  .col-status,
  .eng-status {
    width: 170px;
    flex-shrink: 0;
  }

  .col-model,
  .eng-model {
    flex-grow: 1;
    flex-basis: 0;
    min-width: 0;
  }

  .col-whitelist,
  .eng-whitelist {
    width: 120px;
    flex-shrink: 0;
  }

  .col-enabled,
  .eng-enabled {
    width: 90px;
    flex-shrink: 0;
  }

  .col-actions,
  .eng-configure,
  .eng-actions-empty {
    width: 100px;
    flex-shrink: 0;
  }

  .eng-engine {
    display: flex;
    gap: 12px;
    align-items: center;
  }

  .eng-name-group {
    display: flex;
    gap: 8px;
    align-items: center;
    min-width: 0;
  }

  .eng-name {
    font-weight: 600;
    font-size: 14px;
    line-height: 100%;
    color: var(--gx-org-ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .usage-badge {
    border-radius: 999px;
    background: color-mix(
      in oklch,
      var(--gx-org-primary-500) 12%,
      var(--gx-card)
    );
    padding: 3px 7px;
    font-weight: 700;
    font-size: 10px;
    line-height: 100%;
    color: var(--gx-org-primary-500);
    white-space: nowrap;
    flex-shrink: 0;
  }

  .eng-status {
    display: flex;
    gap: 7px;
    align-items: center;
  }

  .eng-model {
    font-weight: 400;
    font-size: 13px;
    line-height: 100%;
    color: var(--gx-an-sub);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .eng-whitelist {
    font-weight: 600;
    font-size: 13px;
    line-height: 100%;
    color: var(--gx-org-primary-500);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .eng-configure {
    height: 33px;
    border-radius: 6px;
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 600;
    font-size: 12px;
    color: var(--gx-an-sub);
    transition: background-color 120ms ease;
  }

  .eng-configure:hover:not(:disabled) {
    background: var(--gx-page);
  }

  .eng-configure:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  /* ---- ".engines-grid" / ".grid-card" ---- */
  .engines-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 20px;
    align-self: stretch;
  }

  .grid-card {
    border-radius: 18px;
    background: var(--gx-card);
    border: 1px solid var(--gx-hair, #e2e8f0);
    box-shadow:
      0 1px 3px rgba(0, 0, 0, 0.04),
      0 1px 2px rgba(0, 0, 0, 0.02);
    display: flex;
    flex-direction: column;
    padding: 24px 24px 22px 24px;
    min-width: 0;
    transition:
      box-shadow 160ms ease,
      border-color 160ms ease;
  }

  .grid-card:hover {
    box-shadow:
      0 4px 12px rgba(0, 0, 0, 0.06),
      0 1px 3px rgba(0, 0, 0, 0.03);
  }

  .grid-card-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .grid-card-brand {
    display: flex;
    gap: 14px;
    align-items: center;
    min-width: 0;
  }

  .grid-card-name {
    font-weight: 700;
    font-size: 18px;
    line-height: 1.2;
    color: var(--gx-org-ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .grid-card-status {
    display: flex;
    gap: 8px;
    align-items: center;
    margin-top: 14px;
  }

  .grid-card-details {
    display: flex;
    flex-direction: column;
    margin-top: 12px;
  }

  .grid-detail-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 12px 0;
    border-bottom: 1px solid var(--gx-hair, #f1f5f9);
    gap: 12px;
  }

  .grid-detail-row:last-child {
    border-bottom: none;
    padding-bottom: 2px;
  }

  .grid-detail-key {
    font-weight: 400;
    font-size: 14px;
    line-height: 100%;
    color: var(--gx-org-slate-350, #64748b);
    flex-shrink: 0;
  }

  .grid-detail-val {
    font-weight: 500;
    font-size: 14px;
    line-height: 100%;
    color: var(--gx-org-ink, #1e293b);
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .grid-detail-val--accent {
    font-weight: 500;
    color: #2563eb;
  }

  .grid-card-footer {
    margin-top: 22px;
    display: flex;
    justify-content: center;
    align-items: center;
  }

  .grid-configure-btn {
    width: 100%;
    background: transparent;
    border: none;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 700;
    font-size: 16px;
    color: var(--gx-org-ink, #0f172a);
    cursor: pointer;
    padding: 8px 16px;
    border-radius: 8px;
    transition:
      opacity 120ms ease,
      background-color 120ms ease;
  }

  .grid-configure-btn:hover {
    opacity: 0.8;
    background: rgba(0, 0, 0, 0.03);
  }

  .grid-configure-btn:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 2px;
  }

  /* ---- ".eng-bal": inline balance value (amount + status badge) ---- */
  .eng-bal {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .eng-bal__amount {
    font-weight: 600;
    font-size: 14px;
    line-height: 1;
    color: var(--gx-org-ink, #1e293b);
    white-space: nowrap;
  }
  .eng-bal__badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    border-radius: 999px;
    font-weight: 600;
    font-size: 11px;
    line-height: 1;
    white-space: nowrap;
    color: var(--gx-ae-warn, #b45309);
    background: rgba(217, 119, 6, 0.12);
  }
  .eng-bal__badge[data-tone="danger"] {
    color: var(--gx-ae-bad, #b91c1c);
    background: var(--gx-ae-bad-bg, rgba(185, 28, 28, 0.1));
  }
  .eng-bal__badge svg {
    flex-shrink: 0;
  }
  .eng-bal--na {
    gap: 5px;
    font-weight: 400;
    font-size: 14px;
    color: var(--gx-ae-dim, #94a3b8);
  }
  .eng-bal__info {
    color: var(--gx-ae-dim, #94a3b8);
    flex-shrink: 0;
  }

  /* Balance column in the list table. */
  .col-balance,
  .eng-balance-cell {
    width: 150px;
    flex-shrink: 0;
  }
  .eng-balance-cell {
    display: flex;
    align-items: center;
  }
  /* ===== Configure dialog (".cfg-modal" body) ===== */
  .cfg-brand-icon {
    width: 36px;
    height: 36px;
    border-radius: 8px;
    background: linear-gradient(
      135deg,
      rgb(76, 169, 122) 0%,
      rgb(51, 73, 155) 100%
    );
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    flex-shrink: 0;
    overflow: hidden;
  }

  .cfg-brand-img {
    width: 22px;
    height: 22px;
    object-fit: contain;
  }

  .cfg-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
    align-items: flex-start;
    align-self: stretch;
  }

  .cfg-hr {
    height: 1px;
    background: var(--gx-ae-hair);
    align-self: stretch;
    flex-shrink: 0;
  }

  .cfg-label {
    font-weight: 700;
    font-size: 11px;
    line-height: 100%;
    letter-spacing: 0.5px;
    color: var(--gx-ae-dim);
    text-transform: uppercase;
  }

  .cfg-confirm-text {
    margin: 0;
    font-weight: 400;
    font-size: 13px;
    line-height: 1.5;
    color: var(--gx-ae-ink);
  }

  .api-key-row {
    display: flex;
    gap: 12px;
    align-items: center;
    align-self: stretch;
    flex-wrap: wrap;
  }

  .api-chip {
    border-radius: 6px;
    background: var(--gx-ae-chip);
    box-shadow: inset 0 0 0 1px var(--gx-ae-hair);
    padding: 8px 12px;
    flex-grow: 1;
    min-width: 0;
  }

  .api-chip > span {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-weight: 400;
    font-size: 13px;
    color: var(--gx-ae-ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    display: block;
  }

  .api-chip--input {
    display: flex;
    gap: 8px;
    align-items: center;
    padding: 6px 8px 6px 12px;
  }

  .api-chip--input:focus-within {
    box-shadow: inset 0 0 0 1px var(--gx-ae-blue);
  }

  .api-chip--input input {
    flex-grow: 1;
    min-width: 0;
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 13px;
    color: var(--gx-ae-ink);
  }

  .api-chip--input input::placeholder {
    color: var(--gx-ae-dim);
    opacity: 1;
  }

  /* Keys are secrets, so both entry fields mask by default — this reveals. */
  .api-chip__eye {
    width: 24px;
    height: 24px;
    border-radius: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--gx-ae-dim);
    flex-shrink: 0;
    transition: background-color 120ms ease;
  }

  .api-chip__eye:hover {
    background: var(--gx-ae-chip);
  }

  .api-actions {
    display: flex;
    gap: 8px;
    flex-shrink: 0;
  }

  .validate-btn {
    height: 33px;
    border-radius: 6px;
    box-shadow: inset 0 0 0 1px var(--gx-ae-ok);
    padding: 8px 12px;
    display: flex;
    align-items: center;
    font-weight: 600;
    font-size: 13px;
    color: var(--gx-ae-ok);
    transition: background-color 120ms ease;
  }

  .validate-btn:hover:not(:disabled) {
    background: var(--gx-ae-ok-bg);
  }

  .validate-btn--danger {
    box-shadow: inset 0 0 0 1px var(--gx-ae-bad);
    color: var(--gx-ae-bad);
  }

  .validate-btn--danger:hover:not(:disabled) {
    background: var(--gx-ae-bad-bg);
  }

  .validate-btn--neutral {
    box-shadow: inset 0 0 0 1px var(--gx-ae-hair);
    color: var(--gx-ae-muted);
  }

  .validate-btn--neutral:hover:not(:disabled) {
    background: var(--gx-ae-chip);
  }

  .key-status-row {
    display: flex;
    gap: 6px;
    align-items: center;
  }

  .key-status-row span:last-child {
    font-weight: 500;
    font-size: 13px;
    color: var(--gx-ae-ok);
  }

  .key-status-row .status-dot {
    background: var(--gx-ae-ok);
  }

  .key-status-row--bad span:last-child {
    color: var(--gx-ae-bad);
  }

  .key-status-row--bad .status-dot {
    background: var(--gx-ae-bad);
  }

  .whitelist-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    align-self: stretch;
    gap: 12px;
    flex-wrap: wrap;
  }

  .whitelist-header-left {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .whitelist-count {
    border-radius: 4px;
    background: var(--gx-ae-chip);
    padding: 2px 6px;
    font-weight: 600;
    font-size: 11px;
    color: var(--gx-ae-muted);
  }

  .whitelist-actions {
    display: flex;
    gap: 8px;
  }

  .check-all-btn,
  .uncheck-all-btn {
    height: 26px;
    border-radius: 4px;
    display: flex;
    gap: 4px;
    padding: 5px 10px;
    align-items: center;
    font-weight: 600;
    font-size: 12px;
    transition: filter 120ms ease;
  }

  .check-all-btn {
    background: var(--gx-ae-ok-bg);
    color: var(--gx-ae-ok);
  }

  .uncheck-all-btn {
    background: var(--gx-ae-bad-bg);
    color: var(--gx-ae-bad);
  }

  .check-all-btn:hover,
  .uncheck-all-btn:hover {
    filter: brightness(0.97);
  }

  .check-all-btn svg,
  .uncheck-all-btn svg {
    display: block;
    flex-shrink: 0;
  }

  .model-search {
    height: 37px;
    border-radius: 6px;
    background: var(--gx-ae-chip);
    box-shadow: inset 0 0 0 1px var(--gx-ae-hair);
    display: flex;
    gap: 8px;
    padding: 10px 12px;
    align-items: center;
    align-self: stretch;
    color: var(--gx-ae-dim);
    box-sizing: border-box;
  }

  .model-search:focus-within {
    box-shadow: inset 0 0 0 1px var(--gx-ae-blue);
  }

  .model-search svg {
    display: block;
    flex-shrink: 0;
  }

  .model-search input {
    flex-grow: 1;
    min-width: 0;
    font-weight: 400;
    font-size: 13px;
    color: var(--gx-ae-ink);
  }

  .model-search input::placeholder {
    color: var(--gx-ae-dim);
    opacity: 1;
  }

  .models-list {
    max-height: 280px;
    overflow-y: auto;
    border-radius: 8px;
    box-shadow: inset 0 0 0 1px var(--gx-ae-hair);
    display: flex;
    flex-direction: column;
    align-self: stretch;
  }

  .model-row {
    min-height: 53px;
    /* Never let the flex column (with its max-height) squeeze a row below its
       content — that compression is what made the catalog badges overlap the
       next row. Rows keep their natural height; the list scrolls instead. */
    flex-shrink: 0;
    background: var(--gx-card);
    border-top: 1px solid var(--gx-ae-chip);
    display: flex;
    gap: 12px;
    padding: 10px 12px;
    align-items: flex-start;
  }

  /* Keep the checkbox and type glyph lined up with the model name (first line)
     rather than floating to the vertical centre of a taller, badged row. */
  .model-row > .model-check,
  .model-row > .type-badge {
    margin-top: 1px;
  }

  .model-row:first-child {
    border-top: 0;
  }

  .model-row--dim {
    background: var(--gx-ae-row-dim);
  }

  .model-check {
    width: 18px;
    height: 18px;
    border-radius: 4px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1.5px var(--gx-ae-hair);
    color: #fff;
    transition:
      background-color 120ms ease,
      box-shadow 120ms ease;
  }

  .model-check[data-checked="true"] {
    background: var(--gx-ae-blue);
    box-shadow: inset 0 0 0 1.5px var(--gx-ae-blue);
  }

  .model-check svg {
    display: none;
  }

  .model-check[data-checked="true"] svg {
    display: block;
  }

  .model-check:focus-visible {
    outline: 2px solid var(--gx-ae-blue);
    outline-offset: 2px;
  }

  .type-badge {
    width: 20px;
    height: 20px;
    border-radius: 4px;
    background: var(--gx-ae-chip);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    font-weight: 700;
    font-size: 11px;
    color: var(--gx-ae-muted);
  }

  .type-badge svg,
  .mini-badge svg {
    display: block;
    flex-shrink: 0;
  }

  .model-details {
    display: flex;
    flex-direction: column;
    gap: 3px;
    flex-grow: 1;
    min-width: 0;
  }

  /* Name + inline tags (default, specialty, price) on one wrapping line, so a
     model's identity and its capability signals read together at a glance. */
  .model-name-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .model-name {
    font-weight: 600;
    font-size: 13px;
    line-height: 1.25;
    color: var(--gx-ae-ink);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .default-model-badge {
    border-radius: 4px;
    background: var(--gx-ae-callout-bg);
    padding: 2px 6px;
    font-weight: 700;
    font-size: 10px;
    color: var(--gx-ae-blue);
    flex-shrink: 0;
  }

  .model-id {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-weight: 400;
    font-size: 11px;
    line-height: 100%;
    color: var(--gx-ae-dim);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* Catalog tags (specialty + price tier) joined from GET /models, so admins see
     the same "fast / cheap" signals end users get. The specialty's full
     description is on the tag's tooltip. Sit inline after the model name. */
  .catalog-badge {
    display: inline-flex;
    align-items: center;
    border-radius: 999px;
    padding: 1px 8px;
    font-weight: 600;
    font-size: 10.5px;
    line-height: 1.6;
    letter-spacing: 0.1px;
    white-space: nowrap;
    flex-shrink: 0;
  }

  /* Each tag is tinted by its own hue (--pill-h, set per model). Specialty is a
     soft-filled pill (a category); price is an outlined pill (metadata) — so the
     two kinds still read differently while every value gets its own colour. */
  .catalog-badge--specialty {
    background: hsl(var(--pill-h) 72% 93%);
    color: hsl(var(--pill-h) 46% 32%);
    box-shadow: inset 0 0 0 1px hsl(var(--pill-h) 55% 85%);
  }

  .catalog-badge--price {
    background: hsl(var(--pill-h) 60% 96%);
    color: hsl(var(--pill-h) 42% 36%);
    box-shadow: inset 0 0 0 1px hsl(var(--pill-h) 48% 80%);
  }

  @media (prefers-color-scheme: dark) {
    .catalog-badge--specialty {
      background: hsl(var(--pill-h) 42% 22%);
      color: hsl(var(--pill-h) 72% 80%);
      box-shadow: inset 0 0 0 1px hsl(var(--pill-h) 40% 34%);
    }

    .catalog-badge--price {
      background: hsl(var(--pill-h) 30% 20% / 0.6);
      color: hsl(var(--pill-h) 60% 76%);
      box-shadow: inset 0 0 0 1px hsl(var(--pill-h) 34% 38%);
    }
  }

  .dropdown {
    position: relative;
    height: 42px;
    border-radius: 6px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-ae-hair);
    display: flex;
    padding: 12px;
    justify-content: space-between;
    align-items: center;
    align-self: stretch;
    color: var(--gx-ae-dim);
    box-sizing: border-box;
  }

  .dropdown:focus-within {
    box-shadow: inset 0 0 0 1px var(--gx-ae-blue);
  }

  .dropdown svg {
    display: block;
    flex-shrink: 0;
  }

  .dropdown-value {
    display: flex;
    gap: 8px;
    align-items: center;
    min-width: 0;
  }

  .dropdown-value span:last-child {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-weight: 500;
    font-size: 13px;
    color: var(--gx-ae-ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* The design draws its own value + chevron, so the real <select> sits on top,
     invisible but focusable — it stays the thing keyboards and AT operate. */
  .dropdown-select {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    padding: 0;
    border: 0;
    border-radius: 6px;
    opacity: 0;
    background: transparent;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    cursor: pointer;
    /* Native option popup renders light (dark-on-white) regardless of theme,
       matching the global `option` rule in app.css. */
    color-scheme: light;
  }

  .mini-badge {
    width: 18px;
    height: 18px;
    border-radius: 4px;
    background: var(--gx-ae-chip);
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 700;
    font-size: 10px;
    color: var(--gx-ae-muted);
    flex-shrink: 0;
  }

  .helper-text {
    margin: 0;
    font-weight: 400;
    font-size: 12px;
    line-height: 1.4;
    color: var(--gx-ae-dim);
    align-self: stretch;
  }

  .default-callout {
    border-radius: 8px;
    background: var(--gx-ae-callout-bg);
    box-shadow: inset 0 0 0 1px var(--gx-ae-callout-ring);
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 16px;
    align-self: stretch;
    box-sizing: border-box;
  }

  .callout-row {
    display: flex;
    gap: 10px;
    align-items: center;
  }

  .callout-check {
    width: 18px;
    height: 18px;
    border-radius: 4px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1.5px var(--gx-ae-callout-ring);
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    flex-shrink: 0;
    transition:
      background-color 120ms ease,
      box-shadow 120ms ease;
  }

  .callout-check[data-checked="true"] {
    background: var(--gx-ae-blue);
    box-shadow: inset 0 0 0 1.5px var(--gx-ae-blue);
  }

  .callout-check svg {
    display: none;
  }

  .callout-check[data-checked="true"] svg {
    display: block;
  }

  .callout-check:focus-visible {
    outline: 2px solid var(--gx-ae-blue);
    outline-offset: 2px;
  }

  .callout-label {
    font-weight: 700;
    font-size: 13px;
    color: var(--gx-ae-blue);
  }

  .callout-desc {
    font-weight: 400;
    font-size: 12px;
    line-height: 1.4;
    color: var(--gx-ae-muted);
  }

  .status-toggle-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    align-self: stretch;
    gap: 16px;
  }

  .status-toggle-labels {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .status-toggle-labels span:last-child {
    font-weight: 500;
    font-size: 13px;
    color: var(--gx-ae-ink);
  }

  .status-toggle {
    width: 40px;
    height: 22px;
    border-radius: 11px;
    background: var(--gx-org-hair-soft);
    display: flex;
    padding: 2px;
    justify-content: flex-start;
    align-items: center;
    flex-shrink: 0;
    box-sizing: border-box;
    transition: background-color 160ms ease;
  }

  .status-toggle--on {
    background: var(--gx-ae-ok);
    justify-content: flex-end;
  }

  .status-toggle:focus-visible {
    outline: 2px solid var(--gx-ae-blue);
    outline-offset: 2px;
  }

  .status-toggle-handle {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: #fff;
  }

  .cfg-footer-actions {
    display: flex;
    gap: 12px;
    flex: 1;
    justify-content: flex-end;
    align-items: center;
  }

  /* Delete sits apart from Cancel/Save, on the footer's far side. */
  .cfg-delete-btn {
    height: 37px;
    margin-inline-end: auto;
  }

  .btn-cancel-sm {
    height: 37px;
    border-radius: 6px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-ae-hair);
    padding: 10px 16px;
    display: flex;
    align-items: center;
    font-weight: 600;
    font-size: 13px;
    color: var(--gx-ae-muted);
    transition: background-color 120ms ease;
  }

  .btn-cancel-sm:hover:not(:disabled) {
    background: var(--gx-ae-chip);
  }

  .btn-save {
    height: 37px;
    border-radius: 6px;
    background: var(--gx-ae-blue);
    padding: 10px 16px;
    display: flex;
    align-items: center;
    font-weight: 600;
    font-size: 13px;
    color: #fff;
    transition: background-color 120ms ease;
  }

  .btn-save:hover:not(:disabled) {
    background: var(--gx-ae-blue-hover);
  }

  .btn-cancel-sm:focus-visible,
  .btn-save:focus-visible {
    outline: 2px solid var(--gx-ae-blue);
    outline-offset: 2px;
  }

  /* ===== Connect dialog (".cnx-modal" body) ===== */
  .cnx-brand-icon {
    width: 36px;
    height: 36px;
    border-radius: 8px;
    background: linear-gradient(
      135deg,
      rgb(79, 114, 210) 0%,
      rgb(59, 92, 184) 100%
    );
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    font-weight: 700;
    font-size: 18px;
    flex-shrink: 0;
    overflow: hidden;
  }

  .cnx-brand-img {
    width: 22px;
    height: 22px;
    object-fit: contain;
  }

  .cnx-badge {
    border-radius: 100px;
    background: var(--gx-fill-soft);
    padding: 4px 10px;
    font-weight: 700;
    font-size: 12px;
    color: var(--gx-muted);
    white-space: nowrap;
  }

  .cnx-empty {
    width: 480px;
    max-width: 100%;
    display: flex;
    flex-direction: column;
    gap: 16px;
    align-items: center;
  }

  .cnx-icon-glow {
    width: 64px;
    height: 64px;
    border-radius: 32px;
    background: var(--gx-ae-teal-bg);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--gx-ae-teal);
    flex-shrink: 0;
  }

  .cnx-empty-title {
    font-weight: 700;
    font-size: 18px;
    text-align: center;
    color: var(--gx-ink);
  }

  .cnx-empty-desc {
    margin: 0;
    font-weight: 400;
    font-size: 14px;
    line-height: 1.5;
    text-align: center;
    color: var(--gx-muted);
    align-self: stretch;
  }

  .cnx-input-section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: flex-start;
    align-self: stretch;
  }

  .cnx-input-label {
    font-weight: 600;
    font-size: 13px;
    color: var(--gx-ink);
  }

  .cnx-input-wrapper {
    height: 41px;
    border-radius: 8px;
    box-shadow: inset 0 0 0 1px var(--gx-line);
    display: flex;
    gap: 8px;
    padding: 0 8px 0 14px;
    align-items: center;
    align-self: stretch;
    box-sizing: border-box;
  }

  .cnx-input-wrapper:focus-within {
    box-shadow: inset 0 0 0 1px var(--gx-ae-teal);
  }

  .cnx-input-wrapper input {
    flex-grow: 1;
    min-width: 0;
    font-weight: 400;
    font-size: 13px;
    color: var(--gx-slate-900);
  }

  .cnx-input-wrapper input::placeholder {
    color: var(--gx-dim);
    opacity: 1;
  }

  .cnx-help-text {
    display: flex;
    gap: 4px;
    align-items: center;
    align-self: stretch;
    color: var(--gx-dim);
  }

  .cnx-help-text svg {
    display: block;
    flex-shrink: 0;
  }

  .cnx-help-text span {
    font-weight: 400;
    font-size: 12px;
    color: var(--gx-dim);
  }

  .cnx-footer-actions {
    display: flex;
    gap: 16px;
    align-items: center;
  }

  .cnx-cancel {
    font-weight: 600;
    font-size: 13px;
    color: var(--gx-muted);
  }

  .cnx-connect-btn {
    height: 37px;
    border-radius: 8px;
    background: var(--gx-ae-teal);
    padding: 10px 20px;
    display: flex;
    align-items: center;
    font-weight: 600;
    font-size: 13px;
    color: #fff;
    transition: background-color 120ms ease;
  }

  .cnx-connect-btn:hover:not(:disabled) {
    background: var(--gx-ae-teal-hover);
  }

  .cnx-cancel:focus-visible,
  .cnx-connect-btn:focus-visible {
    outline: 2px solid var(--gx-ae-teal);
    outline-offset: 2px;
  }

  /* ===== Browse providers dialog (".bp-modal" body) ===== */
  .bp-icon {
    width: 40px;
    height: 40px;
    border-radius: 10px;
    background: var(--gx-org-primary-500);
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    flex-shrink: 0;
  }

  .bp-icon svg {
    display: block;
  }

  .bp-search {
    height: 42px;
    border-radius: 8px;
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    display: flex;
    gap: 10px;
    padding: 0 14px;
    align-items: center;
    color: var(--gx-an-sub);
    box-sizing: border-box;
  }

  .bp-search:focus-within {
    box-shadow: inset 0 0 0 1px var(--gx-org-primary-500);
  }

  .bp-search svg {
    display: block;
    flex-shrink: 0;
  }

  .bp-search input {
    flex-grow: 1;
    min-width: 0;
    font-size: 14px;
    color: var(--gx-slate-900);
  }

  .bp-search input::placeholder {
    color: var(--gx-an-sub);
    opacity: 1;
  }

  .bp-tabs {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }

  .bp-tab {
    border-radius: 999px;
    background: color-mix(
      in oklch,
      var(--gx-org-primary-500) 10%,
      var(--gx-card)
    );
    box-shadow: inset 0 0 0 1px var(--gx-org-primary-500);
    padding: 7px 13px;
    font-weight: 600;
    font-size: 12px;
    line-height: 100%;
    color: var(--gx-org-primary-500);
    white-space: nowrap;
    transition:
      background-color 120ms ease,
      color 120ms ease;
  }

  .bp-tab:hover {
    background: color-mix(
      in oklch,
      var(--gx-org-primary-500) 18%,
      var(--gx-card)
    );
  }

  .bp-tab[aria-pressed="true"] {
    background: var(--gx-org-primary-500);
    color: #fff;
  }

  .bp-tab:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  .bp-results-count {
    font-weight: 400;
    font-size: 12px;
    line-height: 100%;
    color: var(--gx-an-sub);
  }

  .bp-empty {
    margin: 0;
    font-size: 13px;
    line-height: 1.5;
    color: var(--gx-an-sub);
  }

  .bp-groups {
    display: flex;
    flex-direction: column;
    gap: 22px;
  }

  .bp-group-heading {
    display: flex;
    gap: 7px;
    align-items: center;
  }

  .bp-category {
    font-weight: 700;
    font-size: 12px;
    line-height: 100%;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: var(--gx-an-sub);
  }

  .bp-count {
    font-weight: 400;
    font-size: 12px;
    line-height: 100%;
    color: var(--gx-an-sub);
  }

  .bp-cards {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 14px;
    margin-top: 10px;
  }

  .bp-card {
    border-radius: 12px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    display: flex;
    gap: 12px;
    padding: 14px 16px;
    align-items: center;
    min-width: 0;
  }

  .bp-card-text {
    flex-grow: 1;
    min-width: 0;
  }

  .bp-card-name {
    font-weight: 600;
    font-size: 14px;
    line-height: 130%;
    color: var(--gx-slate-900);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .bp-card-models {
    font-weight: 400;
    font-size: 11px;
    line-height: 130%;
    color: var(--gx-an-sub);
  }

  .bp-card-add {
    width: 38px;
    height: 38px;
    border-radius: 8px;
    background: color-mix(
      in oklch,
      var(--gx-org-primary-500) 10%,
      var(--gx-card)
    );
    box-shadow: inset 0 0 0 1px var(--gx-org-primary-500);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--gx-org-primary-500);
    flex-shrink: 0;
    transition: background-color 120ms ease;
  }

  .bp-card-add:hover {
    background: color-mix(
      in oklch,
      var(--gx-org-primary-500) 20%,
      var(--gx-card)
    );
  }

  .bp-card-add:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  .bp-card-add svg {
    display: block;
  }

  .bp-show-more {
    display: block;
    margin-top: 10px;
    font-weight: 600;
    font-size: 13px;
    line-height: 100%;
    color: var(--gx-org-primary-500);
  }

  .bp-show-more:hover {
    text-decoration: underline;
  }

  .bp-show-more:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  /* Pinned footer bar — "Can't find your provider? ⊕ Add Custom Engine".
     Matches the Browse connectors footer. */
  .bp-footer {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .bp-footer-q {
    font-weight: 400;
    font-size: 14px;
    line-height: 20px;
    color: var(--gx-slate-500);
  }
  .bp-footer-add {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-weight: 600;
    font-size: 14px;
    line-height: 20px;
    color: var(--gx-org-primary-500);
    background: none;
    border: 0;
    padding: 0;
    cursor: pointer;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
  .bp-footer-add:hover,
  .bp-footer-add:focus,
  .bp-footer-add:focus-visible,
  .bp-footer-add:active {
    background: none;
    box-shadow: none;
    transform: none;
  }
  .bp-footer-add:hover {
    text-decoration: underline;
  }
  .bp-footer-add:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
    border-radius: 4px;
  }
  .bp-footer-plus {
    display: block;
    flex-shrink: 0;
  }

  /* No search results — empty state (matches Browse connectors). */
  .bp-noresults {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    padding: 40px 24px 44px;
  }
  .bp-noresults-icon {
    width: 52px;
    height: 52px;
    border-radius: 13px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--gx-an-sub);
    background: var(--gx-fill-soft);
    margin-bottom: 16px;
  }
  .bp-noresults-icon svg {
    display: block;
  }
  .bp-noresults-title {
    margin: 0 0 6px;
    font-weight: 700;
    font-size: 15px;
    line-height: 1.4;
    color: var(--gx-slate-900);
  }
  .bp-noresults-sub {
    margin: 0 0 20px;
    max-width: 340px;
    font-weight: 400;
    font-size: 13px;
    line-height: 1.55;
    color: var(--gx-an-sub);
  }
  .bp-noresults-actions {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }
  .bp-noresults-add {
    height: 40px;
    border-radius: 10px;
    padding: 0 18px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    font-weight: 600;
    font-size: 13.5px;
    line-height: 100%;
    white-space: nowrap;
    cursor: pointer;
    background: var(--gx-org-primary-500);
    border: 1px solid var(--gx-org-primary-500);
    color: #fff;
    transition: background-color 120ms ease;
  }
  .bp-noresults-add:hover {
    background: var(--gx-org-primary-500-hover);
    border-color: var(--gx-org-primary-500-hover);
  }
  .bp-noresults-add svg {
    display: block;
  }
  .bp-noresults-add:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }
  .bp-noresults-clear {
    font-weight: 600;
    font-size: 13px;
    line-height: 100%;
    color: var(--gx-an-sub);
    background: none;
    border: 0;
    padding: 4px 8px;
    cursor: pointer;
    box-shadow: none;
  }
  .bp-noresults-clear:hover {
    color: var(--gx-slate-900);
    background: none;
    text-decoration: underline;
  }
  .bp-noresults-clear:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  /* ===== Add custom engine dialog (".ace-modal" body) ===== */
  .ace-icon {
    width: 40px;
    height: 40px;
    border-radius: 10px;
    background: var(--gx-org-primary-500);
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    flex-shrink: 0;
  }

  .ace-icon svg {
    display: block;
  }

  .ace-field {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .ace-label-row {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }

  .ace-label {
    font-weight: 600;
    font-size: 13px;
    line-height: 100%;
    color: var(--gx-slate-900);
  }

  .ace-required {
    font-weight: 600;
    font-size: 13px;
    line-height: 100%;
    color: var(--gx-ae-bad);
  }

  .ace-optional {
    font-weight: 400;
    font-size: 11px;
    line-height: 100%;
    color: var(--gx-an-sub);
  }

  .ace-helper {
    font-size: 12px;
    line-height: 1.4;
    color: var(--gx-an-sub);
  }

  .ace-input {
    height: 42px;
    border-radius: 8px;
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    padding: 0 14px;
    display: flex;
    align-items: center;
    box-sizing: border-box;
  }

  .ace-input:focus-within {
    box-shadow: inset 0 0 0 1px var(--gx-org-primary-500);
  }

  .ace-input input {
    flex-grow: 1;
    min-width: 0;
    font-size: 13px;
    color: var(--gx-slate-900);
  }

  .ace-input input::placeholder {
    color: var(--gx-an-sub);
    opacity: 1;
  }

  .ace-json {
    height: 204px;
    border-radius: 8px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    padding: 16px;
    box-sizing: border-box;
  }

  .ace-json:focus-within {
    box-shadow: inset 0 0 0 1px var(--gx-org-primary-500);
  }

  .ace-json textarea {
    width: 100%;
    height: 100%;
    padding: 0;
    border: 0;
    outline: none;
    background: transparent;
    box-shadow: none;
    resize: none;
    font-family: var(--gx-font-mono, "IBM Plex Mono", ui-monospace, monospace);
    font-size: 12px;
    line-height: 1.55;
    color: var(--gx-slate-900);
  }

  .ace-error {
    margin: 0;
    font-size: 13px;
    line-height: 1.45;
    color: var(--gx-ae-bad);
  }

  .ace-cancel-btn {
    height: 37px;
    border-radius: 9px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    padding: 10px 18px;
    display: flex;
    align-items: center;
    font-weight: 600;
    font-size: 14px;
    color: var(--gx-an-sub);
    transition: background-color 120ms ease;
  }

  .ace-cancel-btn:hover:not(:disabled) {
    background: var(--gx-page);
  }

  .ace-submit-btn {
    height: 37px;
    border-radius: 9px;
    background: var(--gx-org-primary-500);
    padding: 10px 18px;
    display: flex;
    align-items: center;
    font-weight: 600;
    font-size: 14px;
    color: #fff;
    transition: background-color 120ms ease;
  }

  .ace-submit-btn:hover:not(:disabled) {
    background: var(--gx-ac-cta-hover);
  }

  .ace-cancel-btn:focus-visible,
  .ace-submit-btn:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  .ace-cancel-btn:disabled,
  .ace-submit-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  /* ===== Custom-engine five-step flow (doc 05) ===== */

  /* Stepper across Validate → Install → Test → Enable. */
  .ace-stepper {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }

  .ace-step {
    display: flex;
    align-items: center;
    gap: 7px;
    flex: 1 1 0;
    min-width: 0;
  }

  .ace-step-dot {
    width: 20px;
    height: 20px;
    flex-shrink: 0;
    border-radius: 999px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--gx-page);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    font-weight: 600;
    font-size: 11px;
    color: var(--gx-an-sub);
  }

  .ace-step-label {
    font-size: 12px;
    font-weight: 500;
    color: var(--gx-an-sub);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .ace-step--active .ace-step-dot {
    background: var(--gx-org-primary-500);
    box-shadow: none;
    color: #fff;
  }

  .ace-step--active .ace-step-label {
    color: var(--gx-slate-900);
    font-weight: 600;
  }

  .ace-step--done .ace-step-dot {
    background: color-mix(in oklch, var(--gx-org-primary-500) 16%, var(--gx-card));
    box-shadow: none;
    color: var(--gx-org-primary-500);
  }

  /* Editor toolbar: Format + Validate sit at the end of the label row. */
  .ace-toolbar {
    margin-inline-start: auto;
    display: flex;
    gap: 8px;
  }

  .ace-tool-btn {
    height: 26px;
    border-radius: 7px;
    padding: 0 10px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    font-weight: 600;
    font-size: 12px;
    color: var(--gx-an-sub);
    transition: background-color 120ms ease;
  }

  .ace-tool-btn:hover:not(:disabled) {
    background: var(--gx-page);
    color: var(--gx-slate-900);
  }

  .ace-tool-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .ace-tool-btn:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  .ace-schema-hint {
    font-size: 11.5px;
    color: var(--gx-an-sub);
  }

  /* Advanced disclosure (endpoint override + transport opt-ins). */
  .ace-advanced {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .ace-advanced-toggle {
    display: flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    font-size: 13px;
    color: var(--gx-an-sub);
  }

  .ace-advanced-toggle:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
    border-radius: 4px;
  }

  .ace-advanced-caret {
    transition: transform 120ms ease;
  }

  .ace-advanced-caret--open {
    transform: rotate(90deg);
  }

  .ace-advanced-body {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  /* A labelled checkbox row, reused by the opt-ins and the model whitelist. */
  .ace-check {
    display: flex;
    align-items: center;
    gap: 9px;
    font-size: 13px;
    color: var(--gx-slate-900);
    cursor: pointer;
  }

  .ace-check input {
    width: 16px;
    height: 16px;
    flex-shrink: 0;
    margin: 0;
    accent-color: var(--gx-org-primary-500);
  }

  .ace-warn {
    margin: 0;
    font-size: 12.5px;
    line-height: 1.45;
    color: var(--gx-ae-warn, #b76e00);
  }

  /* Step 2 result: invalid error box (monospace), then the valid preview. */
  .ace-valbox {
    display: flex;
    flex-direction: column;
    gap: 6px;
    border-radius: 10px;
    padding: 12px 14px;
  }

  .ace-valbox--error {
    background: color-mix(in oklch, var(--gx-ae-bad) 8%, var(--gx-card));
    box-shadow: inset 0 0 0 1px
      color-mix(in oklch, var(--gx-ae-bad) 32%, transparent);
  }

  .ace-valbox-title {
    font-weight: 600;
    font-size: 13px;
    color: var(--gx-ae-bad);
  }

  .ace-valbox-msg {
    font-family: var(--gx-font-mono, "IBM Plex Mono", ui-monospace, monospace);
    font-size: 12px;
    line-height: 1.5;
    color: var(--gx-slate-900);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .ace-preview {
    display: flex;
    flex-direction: column;
    gap: 12px;
    border-radius: 12px;
    padding: 16px;
    background: color-mix(in oklch, var(--gx-org-primary-500) 5%, var(--gx-card));
    box-shadow: inset 0 0 0 1px var(--gx-hair);
  }

  .ace-preview-head {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .ace-preview-name {
    font-weight: 700;
    font-size: 15px;
    color: var(--gx-slate-900);
  }

  .ace-preview-meta {
    font-size: 12px;
    color: var(--gx-an-sub);
    font-family: var(--gx-font-mono, "IBM Plex Mono", ui-monospace, monospace);
  }

  .ace-preview-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .ace-preview-k {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--gx-an-sub);
  }

  .ace-destination {
    font-family: var(--gx-font-mono, "IBM Plex Mono", ui-monospace, monospace);
    font-size: 12.5px;
    color: var(--gx-slate-900);
    word-break: break-all;
  }

  .ace-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .ace-chip {
    border-radius: 999px;
    padding: 3px 10px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    font-size: 11.5px;
    font-weight: 600;
    color: var(--gx-an-sub);
  }

  /* Model whitelist. */
  .ace-models {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    border-radius: 10px;
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    overflow: hidden;
  }

  .ace-model {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 9px 12px;
    background: var(--gx-card);
  }

  .ace-model + .ace-model {
    box-shadow: inset 0 1px 0 var(--gx-hair);
  }

  .ace-model-name {
    font-size: 13px;
    color: var(--gx-slate-900);
  }

  .ace-default-btn {
    height: 24px;
    border-radius: 999px;
    padding: 0 10px;
    background: var(--gx-page);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    font-size: 11px;
    font-weight: 600;
    color: var(--gx-an-sub);
    white-space: nowrap;
    flex-shrink: 0;
    transition: background-color 120ms ease;
  }

  .ace-default-btn--on {
    background: var(--gx-org-primary-500);
    box-shadow: none;
    color: #fff;
  }

  .ace-default-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .ace-default-btn:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  /* Step 4 result banner. */
  .ace-test {
    display: flex;
    flex-direction: column;
    gap: 4px;
    border-radius: 10px;
    padding: 12px 14px;
  }

  .ace-test--ok {
    background: color-mix(in oklch, var(--gx-ae-good, #1a8f5a) 9%, var(--gx-card));
    box-shadow: inset 0 0 0 1px
      color-mix(in oklch, var(--gx-ae-good, #1a8f5a) 30%, transparent);
  }

  .ace-test--fail {
    background: color-mix(in oklch, var(--gx-ae-bad) 8%, var(--gx-card));
    box-shadow: inset 0 0 0 1px
      color-mix(in oklch, var(--gx-ae-bad) 30%, transparent);
  }

  .ace-test-title {
    font-weight: 600;
    font-size: 13px;
    color: var(--gx-slate-900);
  }

  .ace-test-sub {
    font-size: 12.5px;
    line-height: 1.45;
    color: var(--gx-an-sub);
  }

  /* ---------------- responsive ---------------- */
  /* The grid is three cards wide by design; step down rather than squeeze. */
  @media (max-width: 1200px) {
    .engines-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (max-width: 1000px) {
    .bp-cards {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (max-width: 900px) {
    .new-stat-row {
      flex-wrap: wrap;
    }

    .new-stat-card {
      flex-basis: calc(50% - 8px);
    }
  }

  @media (max-width: 768px) {
    .ai-engines-container {
      padding: 20px;
    }

    .engines-grid {
      grid-template-columns: minmax(0, 1fr);
    }

    .bp-cards {
      grid-template-columns: minmax(0, 1fr);
    }

    .toolbar-row {
      flex-direction: column;
      align-items: stretch;
      gap: 12px;
    }

    .search-row {
      width: 100%;
    }

    .new-stat-card {
      flex-basis: 100%;
    }

    .section-heading {
      flex-wrap: wrap;
    }

    /* PageHeader stacks its actions under the title here; two 37px CTAs do
       not fit a phone side by side, so let them wrap. */
    .ai-engines-container :global(.page-header-actions) {
      flex-wrap: wrap;
    }
  }

  /* Card detail rows are key-left / value-right. On a narrow phone the value
     (a model id like "claude-sonnet-4-20250514") is squeezed to ~140px and
     truncates; stack the pair so it gets the card's full width. */
  @media (max-width: 420px) {
    .grid-detail-row {
      flex-direction: column;
      align-items: flex-start;
      gap: 4px;
    }

    .grid-detail-val {
      max-width: 100%;
      text-align: start;
    }
  }
</style>
