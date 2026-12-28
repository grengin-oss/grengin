<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import { onMount, tick } from "svelte";
  import type {
    ProviderInfo,
    ModelInfo,
    SpecialtyInfo,
    PriceTierInfo,
    GlobalAttachments,
    SpeechRecognition,
    SpeechRecognitionEvent,
    SpeechRecognitionErrorEvent,
  } from "../../../api/models";
  import {
    findModel,
    isImageModel,
    isSelectableChatModel,
    validateAttachment,
    modelAcceptAttribute,
    isImageAttachment,
    isPdfAttachment,
    isVideoAttachment,
    modelAttachmentBlock,
    modelAllowsMultipleImages,
    DEFAULT_GLOBAL_ATTACHMENTS,
  } from "../../../api/models";
  import { specialtyLabel, priceTierLabel, shouldShowSpecialtyBadge } from "../modelCatalog";
  import { uploadDocument, type UploadedFile } from "../../../api/chatApi";
  import { ApiError } from "../../../api/client.js";
  import { loadDraft, saveDraft, clearDraft } from "../../../utils/drafts";
  import type { ComposerConnector } from "../../../types/integrations.js";
  import { _ } from "svelte-i18n";
  import { navigate } from "svelte-routing";
  import { startMcpAuthorization, ConnectedElsewhere } from "../../../api/mcpAuthorize.js";
  import { saveMcpCredentials } from "../../../api/integrations.js";
  import { toast } from "../../../components/Toaster.svelte";
  import { permissionsStore } from "../../auth/index.js";
  import { onboarding } from "../../onboarding/onboardingState.svelte.js";
  import SkillPicker from "./SkillPicker.svelte";
  import ComposerSuggestions from "./ComposerSuggestions.svelte";
  import {
    detectTrigger,
    type TriggerKind,
    type ComposerSuggestion,
  } from "../composerTriggers";
  import {
    hasMoreRows,
    initialToolRowLimits,
    loadMoreRows,
    visibleRows,
    type ToolSection,
  } from "../toolRows";
  import type { PendingSkillLinks, SkillCatalogEntry } from "../../../types/skill.js";
  import {
    providerIconSvg,
    providerIconUrl,
  } from "../../../utils/providerIcon";

  interface MessageInputProps {
    onSend: (
      message: string,
      uploadedFiles?: UploadedFile[],
      webSearch?: boolean,
    ) => void;
    disabled?: boolean;
    placeholder?: string;
    selectedModel?: string;
    selectedProvider?: string;
    onModelSelect?: (provider: ProviderInfo, model: ModelInfo) => void;
    onRemoveModel?: () => void;
    providers?: ProviderInfo[];
    /** Specialty catalog from GET /models (0.9.14): codes + English labels. */
    specialties?: SpecialtyInfo[];
    /** Price-tier catalog from GET /models (0.9.14): codes + English labels. */
    priceTiers?: PriceTierInfo[];
    /** Attachment limits from GET /models → global_attachments (0.9.14). */
    globalAttachments?: GlobalAttachments;
    loadingModels?: boolean;
    /** True once the registry has loaded and a valid model is confirmed; gates send. */
    modelReady?: boolean;
    modelsError?: string | null;
    /** Retry loading the model registry after a failure (e.g. GET /models 503). */
    onReloadModels?: () => void;
    /** The composer's Tools feed. The main chat passes the backend-filtered
        GET /mcp-servers?chat_tools=true rows (with `enabled_in_chat` and
        `connection_state`); the project workspace passes the older unfiltered
        /mcp-servers rows. */
    mcpServers?: ComposerConnector[];
    selectedMcpServers?: string[];
    loadingMcpServers?: boolean;
    mcpServersError?: string | null;
    onMcpToggle?: (serverId: string) => void;
    /** Reload the Tools feed after a reconnect or key save changes a connector. */
    onReloadConnectors?: () => void;
    webSearchEnabled?: boolean;
    onWebSearchToggle?: () => void;
    conversationId?: string | null;
    pendingSkillIds?: string[];
    /** Skill links being created for a just-started conversation. */
    pendingSkillLinks?: PendingSkillLinks | null;
    /** True when the selected model generates images (drives the composer hint & badge). */
    imageModelSelected?: boolean;
    /** A response is generating and can be stopped: the send button becomes Stop. */
    canStop?: boolean;
    /** Stop was pressed and the stream is winding down. */
    stopping?: boolean;
    onStop?: () => void;
  }

  let {
    onSend,
    disabled = false,
    placeholder,
    selectedModel,
    selectedProvider,
    onModelSelect,
    onRemoveModel,
    providers = [],
    specialties = [],
    priceTiers = [],
    globalAttachments,
    loadingModels = false,
    modelReady = true,
    modelsError = null,
    onReloadModels,
    mcpServers = [],
    selectedMcpServers = [],
    loadingMcpServers = false,
    mcpServersError = null,
    onMcpToggle,
    onReloadConnectors,
    webSearchEnabled = false,
    onWebSearchToggle,
    conversationId = null,
    pendingSkillIds = $bindable([]),
    pendingSkillLinks = null,
    imageModelSelected = false,
    canStop = false,
    stopping = false,
    onStop,
  }: MessageInputProps = $props();

  // The model that is actually selected, resolved from the registry. Drives the
  // per-model attachment rules (ENGG-534): which files can be attached, and
  // whether a single message may carry more than one image.
  const activeModel = $derived(
    findModel(providers, selectedModel, selectedProvider)?.model,
  );

  const webSearchSupported = $derived(activeModel?.supports_web_search !== false);
  const effectiveWebSearch = $derived(webSearchEnabled && webSearchSupported);

  // Attachment limits from GET /models → global_attachments (0.9.14), with safe
  // defaults until the registry loads. Drives the file input's `accept` and the
  // pre-send size/type/count checks the chat stream also enforces.
  const attachLimits = $derived(globalAttachments ?? DEFAULT_GLOBAL_ATTACHMENTS);
  // Narrow the file picker to what the selected model can read (ENGG-534): a
  // vision-less model drops image types, a model without native PDF drops PDFs.
  const attachAccept = $derived(modelAcceptAttribute(attachLimits, activeModel));

  // Split a provider's models into selectable text and image groups (embedding
  // models are never selectable in chat). Loaded from the registry — not hardcoded.
  function splitModels(models: ModelInfo[]) {
    const selectable = models.filter(isSelectableChatModel);
    return {
      text: selectable.filter((m) => !isImageModel(m)),
      image: selectable.filter(isImageModel),
    };
  }
  let isDarkMode = $state(false);

  function syncThemeState() {
    isDarkMode =
      document.documentElement.classList.contains("dark") ||
      window.matchMedia("(prefers-color-scheme: dark)").matches;
  }

  function getIconForTheme(provider?: ProviderInfo): string | undefined {
    if (!provider) return undefined;
    return isDarkMode ? provider.icon_dark || provider.icon : provider.icon;
  }

  let textarea: HTMLTextAreaElement;
  let fileInput: HTMLInputElement;
  let message = $state("");

  // Per-conversation draft persistence. One effect handles both directions:
  // when the conversation changes it loads that conversation's draft (without
  // first saving the old text under the new key); otherwise it saves keystrokes.
  let lastDraftKey: string | undefined;
  $effect(() => {
    const key = conversationId ?? "new";
    // Read `message` unconditionally so the effect re-runs on every keystroke,
    // not only when the conversation changes.
    const text = message;
    if (key !== lastDraftKey) {
      // Conversation switched: load its draft without saving the old text here.
      lastDraftKey = key;
      message = loadDraft(conversationId);
      return;
    }
    saveDraft(conversationId, text);
  });
  let attachedFiles = $state<File[]>([]);
  let uploadingFiles = $state<Set<string>>(new Set());
  let uploadedFileResults = $state<Map<string, UploadedFile>>(new Map());
  let failedUploads = $state<Set<string>>(new Set());
  let filePreviews = $state<Record<string, string>>({});
  let imageThumbnails = $state<Record<string, string>>({});
  // Video posters are object URLs (a data URL would inline the whole file), so
  // every one added here must be revoked when the file goes away.
  let videoPosters = $state<Record<string, string>>({});
  let videoDurations = $state<Record<string, string>>({});
  let showFilePreview = $state(false);
  let showImagePreview = $state(false);
  let currentPreviewFile = $state<File | null>(null);
  let currentPreviewImage = $state<{ file: File; url: string } | null>(null);

  // ===== Composer menus (design: chat-empty-state.html, .dropdown-anchor) =====
  // One menu at a time, exactly like the design: opening a chip closes the rest.
  type ComposerMenu = "attach" | "model" | "tools" | "image";
  let openMenu = $state<ComposerMenu | null>(null);
  let menuOpensDown = $state(false);

  let composerRoot = $state<HTMLDivElement | null>(null);

  /**
   * The panels open upward (`bottom: 100% + 8px`), so their height has to be
   * capped by the space ABOVE the trigger. Capping by viewport height instead
   * clipped them off the top whenever the composer sat high in the window — in
   * the empty state it is vertically centred, so a 700px window left only ~390px
   * above the chip while the panel still asked for 440px, putting the search
   * field out of reach.
   */
  const PANEL_GUTTER = 24;
  const PANEL_MIN_H = 180;
  const PANEL_PREFERRED_H = 400;

  function syncPanelMaxHeight() {
    composerRoot?.querySelectorAll(".dropdown-anchor.opens-down").forEach((el) => {
      el.classList.remove("opens-down");
    });
    const anchor = composerRoot?.querySelector<HTMLElement>(
      ".dropdown-anchor.is-open",
    );
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    // On mobile the top bar overlays the page, so the space starts below it.
    const topBarBottom =
      document.querySelector(".mobile-header")?.getBoundingClientRect().bottom ?? 0;
    const availableAbove = rect.top - Math.max(0, topBarBottom) - PANEL_GUTTER;
    const availableBelow = window.innerHeight - rect.bottom - PANEL_GUTTER;

    // When space above is tight and there is more room below (e.g. empty chat state),
    // flip to open downwards so the menu never clips or compresses.
    const openDown =
      availableAbove < PANEL_PREFERRED_H && availableBelow > availableAbove;
    menuOpensDown = openDown;
    anchor.classList.toggle("opens-down", openDown);

    const available = openDown ? availableBelow : availableAbove;
    const maxH = `${Math.max(PANEL_MIN_H, Math.floor(available))}px`;
    anchor.style.setProperty("--dropdown-max-h", maxH);
    composerRoot?.style.setProperty("--dropdown-max-h", maxH);

    // Keep the wider panels inside the viewport, including when their trigger
    // is inset by the buttons before it on narrow screens.
    const picker = anchor.querySelector<HTMLElement>(".model-picker, .tools-menu");
    if (picker) {
      picker.style.left = "0px";
      const panelRect = picker.getBoundingClientRect();
      const gutter = 12;
      const shift = Math.max(
        gutter - panelRect.left,
        Math.min(0, window.innerWidth - gutter - panelRect.right),
      );
      picker.style.left = `${shift}px`;
    }
  }

  $effect(() => {
    if (!openMenu) return;
    tick().then(syncPanelMaxHeight);

    const onReposition = () => syncPanelMaxHeight();
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);

    return () => {
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  });

  // The Tools menu lists a few connectors and skills at a time; each section has
  // its own "Load more", and both start over when the menu closes.
  let toolRowLimits = $state(initialToolRowLimits());

  $effect(() => {
    if (openMenu !== "tools") toolRowLimits = initialToolRowLimits();
  });

  async function loadMoreTools(section: ToolSection, button: HTMLElement) {
    const list = button.parentElement;
    const firstNew = toolRowLimits[section];
    toolRowLimits = loadMoreRows(toolRowLimits, section);
    await tick();
    // The button leaves with the last page, so hand focus to the first new row.
    list
      ?.querySelectorAll(".connector-row, .tools-skill-row")
      [firstNew]?.querySelector<HTMLElement>("button")
      ?.focus();
  }

  function toggleMenu(menu: ComposerMenu) {
    openMenu = openMenu === menu ? null : menu;
  }

  function closeMenus() {
    openMenu = null;
    menuOpensDown = false;
    composerRoot?.querySelectorAll(".dropdown-anchor.opens-down").forEach((el) => {
      el.classList.remove("opens-down");
    });
  }

  // ===== Registry-derived model groupings =====
  // Keep the registry's newest-first order (same convention as
  // modelPreferences.ts); models past VISIBLE_MODELS_PER_BRAND are folded
  // behind the "Show N more models" link.
  const VISIBLE_MODELS_PER_BRAND = 2;

  interface BrandGroup {
    provider: ProviderInfo;
    models: ModelInfo[];
  }

  interface ModelEntry {
    provider: ProviderInfo;
    model: ModelInfo;
  }

  /**
   * Group the registry into one row per BRAND, keyed by provider key rather
   * than by array position. The registry can return the same provider key more
   * than once (an org with two engines configured against one brand), and the
   * picker must still draw a single "Anthropic" row — a keyed `{#each}` over
   * raw positions throws `each_key_duplicate` on the repeat. Models are deduped
   * by key for the same reason, and the first occurrence wins to preserve the
   * registry's newest-first order.
   */
  function groupByBrand(
    list: ProviderInfo[],
    pick: (models: ModelInfo[]) => ModelInfo[],
  ): BrandGroup[] {
    const groups = new Map<string, BrandGroup>();
    for (const provider of list) {
      const picked = pick(provider.models ?? []);
      if (picked.length === 0) continue;

      let group = groups.get(provider.key);
      if (!group) {
        group = { provider, models: [] };
        groups.set(provider.key, group);
      }
      const seen = new Set(group.models.map((m) => m.key));
      for (const model of picked) {
        if (seen.has(model.key)) continue;
        seen.add(model.key);
        group.models.push(model);
      }
    }
    return [...groups.values()];
  }

  /** Brands offering at least one selectable text model, in registry order. */
  const textBrands = $derived<BrandGroup[]>(
    groupByBrand(providers, (models) => splitModels(models).text),
  );

  /** Every image-generation model across brands — the Image picker's list. */
  const imageEntries = $derived<ModelEntry[]>(
    groupByBrand(providers, (models) => splitModels(models).image).flatMap(
      (brand) =>
        brand.models.map((model) => ({ provider: brand.provider, model })),
    ),
  );

  /**
   * RECOMMENDED. With grengin-api 0.9.14 the catalog marks models
   * (`recommended: true`): show exactly those. When the catalog publishes the
   * field but recommends nothing (test-devel today), the section is empty and
   * hidden. Only when the backend predates the field entirely (every value
   * `undefined`) do we fall back to the old heuristic: the model in use, then
   * each brand's newest, capped at 3.
   */
  const recommendedModels = $derived.by<ModelEntry[]>(() => {
    const out: ModelEntry[] = [];
    const seen = new Set<string>();
    const push = (provider: ProviderInfo, model: ModelInfo) => {
      if (seen.has(model.key)) return;
      seen.add(model.key);
      out.push({ provider, model });
    };

    const fieldPublished = providers.some((p) =>
      p.models.some((m) => m.recommended !== undefined),
    );
    if (fieldPublished) {
      for (const brand of textBrands) {
        for (const model of brand.models) {
          if (model.recommended === true) push(brand.provider, model);
        }
      }
      return out;
    }

    // Pre-0.9.14 fallback heuristic.
    const current = findModel(providers, selectedModel, selectedProvider);
    if (current && !isImageModel(current.model)) {
      push(current.provider, current.model);
    }
    for (const brand of textBrands) push(brand.provider, brand.models[0]);
    return out.slice(0, 3);
  });

  /**
   * The picker's "Manage Providers" footer links into the admin AI-engines
   * page, so it is only offered to users who can actually open it.
   */
  const canManageProviders = $derived(permissionsStore.canViewAiEngines());

  /**
   * No AI engine is connected yet: the registry loaded with no text model.
   * Send stays clickable so it can explain instead of sitting disabled — it
   * takes users who can open AI Engines there to connect one, and tells
   * everyone else to ask their workspace admin.
   */
  const noEngineYet = $derived(
    !loadingModels && !modelsError && textBrands.length === 0,
  );

  let modelQuery = $state("");
  const modelQueryTerm = $derived(modelQuery.trim().toLowerCase());

  /** Flat search across model name, key and provider name. */
  const modelSearchResults = $derived.by<ModelEntry[]>(() => {
    const term = modelQueryTerm;
    if (!term) return [];
    const out: ModelEntry[] = [];
    for (const brand of textBrands) {
      for (const model of brand.models) {
        if (
          model.name.toLowerCase().includes(term) ||
          model.key.toLowerCase().includes(term) ||
          brand.provider.name.toLowerCase().includes(term)
        ) {
          out.push({ provider: brand.provider, model });
        }
      }
    }
    return out;
  });

  function isModelSelected(model: ModelInfo, provider: ProviderInfo): boolean {
    return selectedProvider === provider.key && (selectedModel === model.key || selectedModel === model.name);
  }

  // ---- brand folds ----
  let expandedBrands = $state<Set<string>>(new Set());
  let brandsInitialised = $state(false);

  // Open the brand that owns the current model the first time the registry lands.
  $effect(() => {
    if (brandsInitialised || textBrands.length === 0) return;
    const current = findModel(providers, selectedModel, selectedProvider);
    const key =
      current && !isImageModel(current.model)
        ? current.provider.key
        : textBrands[0].provider.key;
    expandedBrands = new Set([key]);
    brandsInitialised = true;
  });

  function toggleBrand(key: string) {
    const next = new Set(expandedBrands);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    expandedBrands = next;
  }

  let expandedLegacy = $state<Set<string>>(new Set());

  function revealLegacy(key: string) {
    expandedLegacy = new Set([...expandedLegacy, key]);
  }

  function visibleBrandModels(brand: BrandGroup): ModelInfo[] {
    return expandedLegacy.has(brand.provider.key)
      ? brand.models
      : brand.models.slice(0, VISIBLE_MODELS_PER_BRAND);
  }

  function hiddenBrandCount(brand: BrandGroup): number {
    return expandedLegacy.has(brand.provider.key)
      ? 0
      : Math.max(0, brand.models.length - VISIBLE_MODELS_PER_BRAND);
  }

  // ---- image mode ----
  // The banner/lock state is driven by the model that is actually selected
  // (`imageModelSelected` from the parent), never by a separate mode flag — so
  // the composer can never claim a mode the request will not use.
  let lastTextSelection = $state<{ provider: string; model: string } | null>(
    null,
  );

  $effect(() => {
    if (!imageModelSelected && selectedModel) {
      lastTextSelection = {
        provider: selectedProvider ?? "",
        model: selectedModel,
      };
    }
  });

  /** Leave image mode by restoring the previous text model. */
  function exitImageMode() {
    const previous = lastTextSelection;
    if (previous) {
      const found = findModel(providers, previous.model);
      if (found && !isImageModel(found.model)) {
        onModelSelect?.(found.provider, found.model);
        closeMenus();
        return;
      }
    }
    const firstBrand = textBrands[0];
    if (firstBrand) onModelSelect?.(firstBrand.provider, firstBrand.models[0]);
    else onRemoveModel?.();
    closeMenus();
  }

  // ---- connectors ----
  /** The connector's per-user connection currently works. Uses the chat_tools
      `connection_state` when present, else the legacy `connected`/`status`. */
  function isConnectorConnected(server: ComposerConnector): boolean {
    if (server.connection_state !== undefined)
      return server.connection_state === "connected";
    if (typeof server.connected === "boolean") return server.connected;
    return server.status === "connected";
  }

  /** The connector's sign-in or key stopped working; the user must reconnect. In
      the chat_tools feed this is an explicit state; in the legacy feed it's any
      connector that isn't connected. */
  function needsReconnect(server: ComposerConnector): boolean {
    if (server.connection_state !== undefined)
      return server.connection_state === "needs_reconnect";
    return !isConnectorConnected(server);
  }

  /** Whether this row comes from the chat_tools feed (has a chat on/off switch). */
  function hasChatSwitch(server: ComposerConnector): boolean {
    return server.connection_state !== undefined;
  }

  /** Which connector is mid-OAuth, so its Reconnect button shows a pending state. */
  let reconnectingId = $state<string | null>(null);

  // Backing out of the provider's sign-in restores this page from the
  // back/forward cache with the pending state still set; clear it.
  onMount(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) reconnectingId = null;
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  });

  // An API-key connector whose key expired, awaiting a new key in the inline
  // modal. OAuth connectors never set this (they reconnect via the broker).
  let keyEntryServer = $state<ComposerConnector | null>(null);
  let keyEntryValue = $state("");
  let keyEntrySaving = $state(false);

  /**
   * Reconnect a connector whose sign-in or key stopped working, from the
   * composer's Tools menu. OAuth connectors resume the existing installation via
   * the broker (full-page redirect, as Settings does); API-key connectors — for
   * which the authorize call 404s — collect a new key inline and POST it.
   */
  async function handleReconnect(server: ComposerConnector) {
    if (reconnectingId) return;
    reconnectingId = server.id;
    try {
      const authorization = await startMcpAuthorization(server.id, {
        reconnect: true,
        connectorKey: server.integration?.plugin_id,
      });
      if (authorization?.connected) {
        toast.success(
          $_("chat.messageInput.connectorReconnected", {
            values: { name: server.name },
          }),
        );
        reconnectingId = null;
        onReloadConnectors?.();
      } else if (authorization) {
        sessionStorage.setItem("mcp_oauth_origin", "user");
        sessionStorage.setItem(
          "mcp_oauth_redirect_url",
          window.location.pathname + window.location.search,
        );
        window.location.href = authorization.authorizationUrl;
      } else {
        toast.error($_("chat.messageInput.connectorReconnectNoUrl"));
        reconnectingId = null;
      }
    } catch (error) {
      reconnectingId = null;
      // Already connected through another installation of the same connector.
      if (error instanceof ConnectedElsewhere) {
        toast.error(error.message);
        return;
      }
      if (error instanceof ApiError) {
        // 404 — not an OAuth connector. Collect a new API key inline instead.
        if (error.status === 404) {
          openKeyEntry(server);
          return;
        }
        // 409 — the old connection's revocation is still finishing, or the
        // connector was updated since the user connected. It stays listed as
        // needs_reconnect; the user can retry shortly.
        if (error.status === 409) {
          toast.error($_("chat.messageInput.connectorReconnectConflict"));
          return;
        }
        toast.error(
          error.description ||
            $_("chat.messageInput.connectorReconnectFailed", {
              values: { name: server.name },
            }),
        );
        return;
      }
      toast.error(
        error instanceof Error
          ? error.message
          : $_("chat.messageInput.connectorReconnectFailed", {
              values: { name: server.name },
            }),
      );
    }
  }

  function openKeyEntry(server: ComposerConnector) {
    keyEntryServer = server;
    keyEntryValue = "";
  }

  function closeKeyEntry() {
    keyEntryServer = null;
    keyEntryValue = "";
    keyEntrySaving = false;
  }

  async function submitKeyEntry() {
    const server = keyEntryServer;
    const key = keyEntryValue.trim();
    if (!server || !key || keyEntrySaving) return;
    keyEntrySaving = true;
    try {
      await saveMcpCredentials(server.id, key);
      toast.success(
        $_("chat.messageInput.connectorReconnected", {
          values: { name: server.name },
        }),
      );
      closeKeyEntry();
      onReloadConnectors?.();
    } catch (error) {
      keyEntrySaving = false;
      toast.error(
        error instanceof ApiError
          ? error.description ||
            $_("chat.messageInput.connectorReconnectFailed", {
              values: { name: server.name },
            })
          : $_("chat.messageInput.connectorReconnectFailed", {
              values: { name: server.name },
            }),
      );
    }
  }

  /** Skills currently on — reported upward by SkillPicker for the Tools badge. */
  let activeSkillCount = $state(0);
  const toolsBadgeCount = $derived(
    selectedMcpServers.length + activeSkillCount,
  );

  /** How many connectors the user has actually connected (per-user OAuth). */
  const connectedConnectorCount = $derived(
    (mcpServers ?? []).filter(isConnectorConnected).length,
  );
  /** Connectors exist but none is connected — the Tools chip flags this so the
      user knows to connect one before relying on tools this session. */
  const noConnectorsConnected = $derived(
    (mcpServers ?? []).length > 0 && connectedConnectorCount === 0,
  );

  // Voice input state
  let isRecording = $state(false);
  let recognition: SpeechRecognition | null = null;
  let microphoneError = $state<string | null>(null);

  // Dynamic placeholder based on recording state
  let currentPlaceholder = $derived(
    isRecording
      ? $_("chat.messageInput.recordingPlaceholder")
      : placeholder || $_("chat.messageInput.placeholder"),
  );

  const connectorsLabel = $derived($_("chat.messageInput.tools"));

  function autoResize() {
    if (!textarea) return;
    textarea.style.height = "auto";
    const maxHeight = window.innerHeight * 0.4;
    const scrollHeight = textarea.scrollHeight;
    const newHeight = Math.max(20, Math.min(scrollHeight, maxHeight));
    textarea.style.height = newHeight + "px";
    textarea.style.overflowY = scrollHeight > maxHeight ? "auto" : "hidden";
  }

  function handleInput() {
    autoResize();
    updateTriggerState();
  }

  // ===== Inline "/" command & "@" mention menu =====
  // SkillPicker (always mounted) owns the skill catalog and link/unlink side
  // effects; the inline menu reads its published `skillCatalog` and calls its
  // `toggleById`, so there is one source of truth for skills.
  let skillPicker = $state<{ toggleById: (id: string) => void } | undefined>(
    undefined,
  );
  let skillCatalog = $state<SkillCatalogEntry[]>([]);

  let suggestOpen = $state(false);
  let suggestKind = $state<TriggerKind | null>(null);
  let suggestQuery = $state("");
  let suggestStart = $state(0); // index of the trigger char in `message`
  let suggestActive = $state(0);

  function closeSuggest() {
    suggestOpen = false;
    suggestKind = null;
    suggestQuery = "";
    suggestActive = 0;
  }

  // Re-evaluate the trigger token under the caret after each input event.
  function updateTriggerState() {
    if (!textarea) {
      closeSuggest();
      return;
    }
    const caret = textarea.selectionStart ?? message.length;
    const match = detectTrigger(message, caret);
    if (!match) {
      closeSuggest();
      return;
    }
    suggestKind = match.kind;
    suggestQuery = match.query;
    suggestStart = match.start;
    suggestActive = 0;
    suggestOpen = true;
  }

  const suggestLabel = $derived(
    suggestKind === "mention"
      ? $_("chat.messageInput.mentionsLabel")
      : $_("chat.messageInput.commandsLabel"),
  );

  // Composer actions offered by the "/" menu, alongside skills.
  const slashActions = $derived<ComposerSuggestion[]>([
    ...(webSearchSupported
      ? [
          {
            id: "action:web-search",
            title: $_("chat.messageInput.webSearch"),
            icon: "🌐",
            selected: effectiveWebSearch,
          },
        ]
      : []),
    {
      id: "action:attach",
      title: $_("chat.messageInput.addPhotosAndFiles"),
      icon: "📎",
    },
  ]);

  const suggestItems = $derived.by<ComposerSuggestion[]>(() => {
    if (!suggestOpen || !suggestKind) return [];
    const q = suggestQuery.toLowerCase();

    const skillRows: ComposerSuggestion[] = skillCatalog
      .filter((s) => `${s.name} ${s.description ?? ""}`.toLowerCase().includes(q))
      .map((s) => ({
        id: `skill:${s.id}`,
        title: s.name,
        subtitle: s.description,
        icon: s.avatar,
        selected: s.selected,
      }));

    if (suggestKind === "slash") {
      const actionRows = slashActions.filter((a) =>
        a.title.toLowerCase().includes(q),
      );
      return [...actionRows, ...skillRows];
    }

    // "@" mention: MCP servers first, then skills.
    const mcpRows: ComposerSuggestion[] = (mcpServers ?? [])
      .filter((srv) => (srv.name ?? "").toLowerCase().includes(q))
      .map((srv) => ({
        id: `mcp:${srv.id}`,
        title: srv.name ?? srv.id,
        icon: "🔌",
        selected: selectedMcpServers.includes(srv.id),
      }));
    return [...mcpRows, ...skillRows];
  });

  // Strip the "/query" or "@query" token from the composer — a command is an
  // instruction, not literal text to send.
  function removeTriggerText() {
    const caret = textarea?.selectionStart ?? message.length;
    const before = message.slice(0, suggestStart);
    const after = message.slice(caret);
    message = before + after;
    tick().then(() => {
      textarea?.focus();
      textarea?.setSelectionRange(before.length, before.length);
      autoResize();
    });
  }

  function applySuggestion(item: ComposerSuggestion) {
    removeTriggerText();
    if (item.id.startsWith("skill:")) {
      skillPicker?.toggleById(item.id.slice("skill:".length));
    } else if (item.id.startsWith("mcp:")) {
      onMcpToggle?.(item.id.slice("mcp:".length));
    } else if (item.id === "action:web-search") {
      if (webSearchSupported) onWebSearchToggle?.();
    } else if (item.id === "action:attach") {
      fileInput?.click();
    }
    closeSuggest();
  }

  function handleKeyDown(event: KeyboardEvent) {
    // The inline "/" / "@" menu claims navigation keys while it's open.
    if (suggestOpen) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeSuggest();
        return;
      }
      if (suggestItems.length > 0) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          suggestActive = (suggestActive + 1) % suggestItems.length;
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          suggestActive =
            (suggestActive - 1 + suggestItems.length) % suggestItems.length;
          return;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          event.preventDefault();
          applySuggestion(suggestItems[suggestActive]);
          return;
        }
      }
    }

    // Esc stops an in-flight generation (only while one can be stopped). Handled
    // here, where the composer has focus during a stream, so it never clashes
    // with the app-wide Escape that closes menus and drawers.
    if (event.key === "Escape" && canStop && onStop && !stopping) {
      event.preventDefault();
      onStop();
      return;
    }

    // Enter and Cmd/Ctrl+Enter both send; Shift+Enter inserts a newline.
    const isSend =
      (event.key === "Enter" && !event.shiftKey) ||
      ((event.metaKey || event.ctrlKey) && event.key === "Enter");
    if (isSend) {
      event.preventDefault();
      handleSend();
    }
  }

  // Pasting files (screenshots, copied images, PDFs) attaches them via addFiles
  // so model capability and attachment limits apply uniformly across picker,
  // drop, and paste. Plain text falls through to the browser's default paste.
  function handlePaste(event: ClipboardEvent) {
    if (disabled) return;
    const items = event.clipboardData?.items;
    const files: File[] = [];
    if (items) {
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === "file") {
          const file = item.getAsFile();
          if (file) files.push(file);
        }
      }
    } else if (event.clipboardData?.files) {
      files.push(...Array.from(event.clipboardData.files));
    }
    if (files.length === 0) return;
    event.preventDefault();
    addFiles(files);
  }

  let isUploading = $derived(uploadingFiles.size > 0);

  // ===== File validation & drag-and-drop =====
  let isDraggingFiles = $state(false);
  // dragenter/dragleave also fire when moving between child elements, so we count
  // enters vs leaves to know when the pointer has truly left the drop zone.
  let dragDepth = 0;
  let fileError = $state<string | null>(null);
  let fileErrorIsCapability = $state(false);

  // Validate a file against the global attachment limits (0.9.14): size first,
  // then type against `accepted_types`. Returns a localized error, or null when
  // the file is acceptable. These mirror the checks the chat stream enforces.
  function validateFile(file: File): string | null {
    const reason = validateAttachment(file, attachLimits);
    if (reason === "too_big") {
      return $_("chat.messageInput.fileTooLarge", {
        values: { name: file.name, max: formatFileSize(attachLimits.max_file_size_bytes) },
      });
    }
    if (reason === "unsupported_type") {
      return $_("chat.messageInput.fileTypeNotAllowed", { values: { name: file.name } });
    }
    return null;
  }

  // Shared entry point for adding files from either the picker or a drop: it
  // validates, reports rejected files, and uploads/previews the accepted ones.
  function addFiles(files: File[]) {
    if (files.length === 0) return;
    if (loadingModels || !selectedProvider || !findModel(providers, selectedModel, selectedProvider)) {
      fileError = $_("chat.errors.failedToLoadModels");
      return;
    }

    const accepted: File[] = [];
    const rejected: string[] = [];
    // Per-model attachment gates (ENGG-534). Only an explicit `false` on the
    // model blocks a file; models that don't send these fields keep today's
    // behaviour. Images that the model can see still count toward the one-image
    // cap below.
    const model = activeModel;
    const singleImageOnly = !modelAllowsMultipleImages(model);
    let imageCount = attachedFiles.filter(isImageFile).length;
    let blockedImages = false;
    let blockedPdfs = false;
    let blockedVideos = false;
    let blockedExtraImage = false;

    // Enforce the per-message file count (0.9.14): once the cap is reached, any
    // further files are rejected before upload instead of 400-ing on send.
    const remainingSlots = Math.max(0, attachLimits.max_files_per_message - attachedFiles.length);
    for (const file of files) {
      const block = modelAttachmentBlock(model, file);
      if (block === "no_images") {
        blockedImages = true;
        continue;
      }
      if (block === "no_pdf") {
        blockedPdfs = true;
        continue;
      }
      if (block === "no_video") {
        blockedVideos = true;
        continue;
      }
      // Vision is supported but the model takes only one image per message.
      if (singleImageOnly && isImageFile(file) && imageCount >= 1) {
        blockedExtraImage = true;
        continue;
      }
      if (validateFile(file) || accepted.length >= remainingSlots) {
        rejected.push(file.name);
        continue;
      }
      accepted.push(file);
      if (isImageFile(file)) imageCount++;
    }

    // Capability blocks take priority over the generic rejection notice: they
    // tell the user exactly what this model can't take.
    const capabilityError = attachmentCapabilityError(
      blockedImages,
      blockedPdfs,
      blockedVideos,
      blockedExtraImage,
    );
    if (capabilityError) {
      fileError = capabilityError;
      fileErrorIsCapability = true;
    } else if (
      accepted.length === 0 &&
      attachedFiles.length >= attachLimits.max_files_per_message
    ) {
      fileError = $_("chat.messageInput.tooManyFiles", {
        values: { max: attachLimits.max_files_per_message },
      });
      fileErrorIsCapability = false;
      return;
    } else {
      fileError =
        rejected.length > 0
          ? $_("chat.messageInput.filesRejected", {
              values: { names: rejected.join(", ") },
            })
          : null;
      fileErrorIsCapability = false;
    }

    if (accepted.length === 0) return;

    attachedFiles = [...attachedFiles, ...accepted];

    // Generate previews and start uploading immediately (same flow as the picker).
    for (const file of accepted) {
      uploadFileImmediately(file);

      if (isTextFile(file)) {
        readFileContent(file).then((content) => {
          filePreviews[file.name] = content;
        });
      } else if (isVideoFile(file)) {
        videoPosters = {
          ...videoPosters,
          [file.name]: URL.createObjectURL(file),
        };
      } else if (isImageFile(file)) {
        const reader = new FileReader();
        reader.onload = (e) => {
          const result = e.target?.result as string;
          if (result) {
            imageThumbnails[file.name] = result;
            imageThumbnails = { ...imageThumbnails };
            attachedFiles = [...attachedFiles];
          }
        };
        reader.readAsDataURL(file);
      }
    }
  }

  // The short, specific notice for an attachment the model can't take
  // (ENGG-534). When more than one kind is blocked at once we fall back to the
  // generic "those files" line rather than stacking messages.
  function attachmentCapabilityError(
    blockedImages: boolean,
    blockedPdfs: boolean,
    blockedVideos: boolean,
    blockedExtraImage: boolean,
  ): string | null {
    const blockedKinds =
      (blockedImages ? 1 : 0) + (blockedPdfs ? 1 : 0) + (blockedVideos ? 1 : 0);
    if (blockedKinds > 1) return $_("chat.messageInput.filesNotSupported");
    if (blockedPdfs) return $_("chat.messageInput.pdfNotSupported");
    if (blockedImages) return $_("chat.messageInput.imageNotSupported");
    if (blockedVideos) return $_("chat.messageInput.videoNotSupported");
    if (blockedExtraImage) return $_("chat.messageInput.singleImageOnly");
    return null;
  }

  // When the user switches to a model that can't take files they've attached but
  // not yet sent, drop the unsupported ones and say why (ENGG-534). Images and
  // PDFs the new model can't read go entirely; when the model only caps images
  // at one per message, every image past the first is trimmed.
  function pruneAttachmentsForModel(model: typeof activeModel): boolean {
    const noImages = model?.supports_vision === false;
    const noPdf = model?.supports_pdf_native === false;
    const noVideo = model?.supports_video === false;
    const singleImageOnly = !modelAllowsMultipleImages(model);
    if (!noImages && !noPdf && !noVideo && !singleImageOnly) return false;

    let removedImages = false;
    let removedPdfs = false;
    let removedVideos = false;
    let trimmedExtraImages = false;
    let keptImage = false;

    const kept: File[] = [];
    for (const file of attachedFiles) {
      if (noImages && isImageFile(file)) {
        removedImages = true;
        continue;
      }
      if (noPdf && isPdfFile(file)) {
        removedPdfs = true;
        continue;
      }
      if (noVideo && isVideoFile(file)) {
        removedVideos = true;
        continue;
      }
      if (!noImages && singleImageOnly && isImageFile(file)) {
        if (keptImage) {
          trimmedExtraImages = true;
          continue;
        }
        keptImage = true;
      }
      kept.push(file);
    }

    if (kept.length === attachedFiles.length) return false;

    for (const file of attachedFiles) {
      if (!kept.includes(file)) forgetFileState(file);
    }
    attachedFiles = kept;

    const removedKinds =
      (removedImages ? 1 : 0) +
      (removedPdfs ? 1 : 0) +
      (removedVideos ? 1 : 0) +
      (trimmedExtraImages ? 1 : 0);
    if (removedKinds > 1) {
      fileError = $_("chat.messageInput.removedUnsupportedFiles");
    } else if (removedPdfs) {
      fileError = $_("chat.messageInput.removedUnsupportedPdfs");
    } else if (removedImages) {
      fileError = $_("chat.messageInput.removedUnsupportedImages");
    } else if (removedVideos) {
      fileError = $_("chat.messageInput.removedUnsupportedVideos");
    } else if (trimmedExtraImages) {
      fileError = $_("chat.messageInput.removedExtraImages");
    }
    fileErrorIsCapability = true;
    return true;
  }

  // Run the prune once the selected model actually changes — never on the first
  // resolve (there are no pending attachments yet), so a fresh chat is untouched.
  let lastCapabilityModelKey: string | undefined;
  $effect(() => {
    const model = activeModel;
    const key = model ? `${selectedProvider ?? ""}:${model.key}` : "";
    // Read length so the effect stays subscribed, but the early return on an
    // unchanged key keeps adding files from re-triggering a prune.
    void attachedFiles.length;
    if (key === lastCapabilityModelKey) return;
    const isFirstResolve = lastCapabilityModelKey === undefined;
    lastCapabilityModelKey = key;
    if (isFirstResolve || !model) return;
    const pruned = attachedFiles.length > 0 && pruneAttachmentsForModel(model);
    // Switching the model is a fresh start: clear any stale attachment error
    // (capability or size/type/count) unless the prune just set a new one
    // explaining what it dropped (ENGG-534).
    if (!pruned) {
      fileError = null;
      fileErrorIsCapability = false;
    }
  });

  // True when the drag payload contains OS files (vs. text/element drags).
  function dragHasFiles(e: DragEvent): boolean {
    const types = e.dataTransfer?.types;
    return !!types && Array.from(types).includes("Files");
  }

  function handleDragEnter(e: DragEvent) {
    if (disabled || !dragHasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    isDraggingFiles = true;
  }

  function handleDragOver(e: DragEvent) {
    if (disabled || !dragHasFiles(e)) return;
    // Must preventDefault on dragover for the element to be a valid drop target.
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    isDraggingFiles = true;
  }

  function handleDragLeave(_e: DragEvent) {
    if (!isDraggingFiles) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) isDraggingFiles = false;
  }

  function handleDrop(e: DragEvent) {
    dragDepth = 0;
    isDraggingFiles = false;
    if (disabled || !dragHasFiles(e)) return;
    e.preventDefault();
    const dropped = e.dataTransfer?.files
      ? Array.from(e.dataTransfer.files)
      : [];
    addFiles(dropped);
  }

  async function uploadFileImmediately(file: File) {
    uploadingFiles.add(file.name);
    uploadingFiles = new Set(uploadingFiles);
    try {
      const uploaded = await uploadDocument({
        file,
        provider: selectedProvider ?? "",
      });
      if (!attachedFiles.includes(file)) return;
      uploadedFileResults.set(file.name, uploaded);
      uploadedFileResults = new Map(uploadedFileResults);
      failedUploads.delete(file.name);
      failedUploads = new Set(failedUploads);
    } catch (error) {
      console.error(`Failed to upload file: ${file.name}`, error);
      if (!attachedFiles.includes(file)) return;
      failedUploads.add(file.name);
      failedUploads = new Set(failedUploads);
    } finally {
      uploadingFiles.delete(file.name);
      uploadingFiles = new Set(uploadingFiles);
    }
  }

  async function handleSend() {
    const trimmed = message.trim();
    if (noEngineYet && (trimmed || attachedFiles.length > 0)) {
      // Keep the message and its draft: it is still here once a key is added.
      if (!canManageProviders) {
        toast($_("chat.messageInput.askAdminForEngine"));
        return;
      }
      toast($_("chat.messageInput.addEngineFirst"));
      if (onboarding.currentStep === "prompt") onboarding.goToStep("apiKey");
      else navigate("/admin/ai-engines");
      return;
    }
    if ((trimmed || attachedFiles.length > 0) && !disabled && !isUploading) {
      // Collect already-uploaded file results
      const uploadedFiles: UploadedFile[] = [];
      for (const file of attachedFiles) {
        const result = uploadedFileResults.get(file.name);
        if (result) {
          uploadedFiles.push(result);
        }
      }

      // Send message with successfully uploaded file metadata
      onSend(
        trimmed,
        uploadedFiles.length > 0 ? uploadedFiles : undefined,
        effectiveWebSearch,
      );
      message = "";
      clearDraft(conversationId);
      Object.keys(videoPosters).forEach(releaseVideoPoster);
      videoPosters = {};
      videoDurations = {};
      attachedFiles = [];
      uploadedFileResults = new Map();
      failedUploads = new Set();
      fileError = null;
      fileErrorIsCapability = false;

      if (textarea) {
        textarea.style.height = "auto";
      }
    }
  }

  function selectModel(provider: ProviderInfo, model: ModelInfo) {
    onModelSelect?.(provider, model);
    modelQuery = "";
    closeMenus();
    modelChipEl?.focus();
  }

  // ---- model picker keyboard support ----
  let modelChipEl = $state<HTMLButtonElement | null>(null);
  let modelPickerEl = $state<HTMLDivElement | null>(null);
  let modelSearchEl = $state<HTMLInputElement | null>(null);

  // Opening the picker puts the caret in its search box, so a keyboard user
  // can type to filter or arrow straight into the list. Skipped on touch
  // screens, where focusing would pop the on-screen keyboard over the list.
  $effect(() => {
    if (openMenu !== "model") return;
    if (window.matchMedia("(pointer: coarse)").matches) return;
    tick().then(() => modelSearchEl?.focus());
  });

  /** Every row the arrow keys can land on, in on-screen order. */
  function modelPickerItems(): HTMLElement[] {
    if (!modelPickerEl) return [];
    return Array.from(
      modelPickerEl.querySelectorAll<HTMLElement>(
        ".model-picker__list button:not(:disabled), .model-picker__footer",
      ),
    );
  }

  function handleModelPickerKeydown(event: KeyboardEvent) {
    const items = modelPickerItems();
    const active = document.activeElement as HTMLElement | null;
    const inSearch = active === modelSearchEl;
    const index = active ? items.indexOf(active) : -1;

    const focusItem = (i: number) => {
      const target = items[i];
      if (!target) return;
      target.focus();
      target.scrollIntoView({ block: "nearest" });
    };

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (inSearch || index === -1) focusItem(0);
        else if (index < items.length - 1) focusItem(index + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        if (index > 0) focusItem(index - 1);
        else modelSearchEl?.focus();
        break;
      case "Home":
      case "End":
        // In the search box these move the caret, as usual.
        if (inSearch) return;
        event.preventDefault();
        focusItem(event.key === "Home" ? 0 : items.length - 1);
        break;
      case "Enter":
        // Enter on a focused row is a native button click; in the search box
        // it picks the top match.
        if (inSearch && modelQueryTerm && modelSearchResults.length > 0) {
          event.preventDefault();
          const top = modelSearchResults[0];
          selectModel(top.provider, top.model);
        }
        break;
    }
  }

  // Expose focus method for external callers
  export function focus() {
    textarea?.focus();
  }

  // Lets the empty-state suggestion cards drop a prompt into the composer.
  export function setMessage(text: string) {
    message = text;
    tick().then(() => {
      autoResize();
      textarea?.focus();
      const end = textarea?.value.length ?? 0;
      textarea?.setSelectionRange(end, end);
    });
  }

  onMount(() => {
    syncThemeState();
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    mediaQuery.addEventListener("change", syncThemeState);
    autoResize();

    // Cleanup speech recognition on unmount
    return () => {
      mediaQuery.removeEventListener("change", syncThemeState);
      if (recognition) {
        try {
          recognition.stop();
        } catch (error) {
          // Ignore errors during cleanup
        }
      }
    };
  });

  // Sync model selection with props from parent component
  $effect(() => {
    if (selectedModel && selectedProvider && providers.length > 0) {
      // Find the provider and model in the loaded providers
      const provider = providers.find((p) => p.key === selectedProvider);
      if (provider) {
        const model = provider.models.find(
          (m) => m.key === selectedModel || m.name === selectedModel,
        );
        if (model) {
          // The props are already being used in the template, so no need to update internal state
        }
      }
    }
  });

  function handleFileSelect() {
    fileInput?.click();
    closeMenus();
  }

  function handleFileChange(event: Event) {
    const target = event.target as HTMLInputElement;
    if (target.files) {
      addFiles(Array.from(target.files));
    }
    closeMenus();
    target.value = "";
  }

  // Drop every trace of a file: its upload result/status and any preview, poster
  // or open preview panel. Shared by the remove button and the model-switch
  // prune so both clean up the same way.
  function forgetFileState(file: File) {
    uploadedFileResults.delete(file.name);
    uploadedFileResults = new Map(uploadedFileResults);
    failedUploads.delete(file.name);
    failedUploads = new Set(failedUploads);
    uploadingFiles.delete(file.name);
    uploadingFiles = new Set(uploadingFiles);

    if (filePreviews[file.name]) {
      delete filePreviews[file.name];
      filePreviews = { ...filePreviews };
      if (currentPreviewFile?.name === file.name) {
        showFilePreview = false;
        currentPreviewFile = null;
      }
    }
    if (imageThumbnails[file.name]) {
      delete imageThumbnails[file.name];
      imageThumbnails = { ...imageThumbnails };
      if (currentPreviewImage?.file.name === file.name) {
        showImagePreview = false;
        currentPreviewImage = null;
      }
    }
    releaseVideoPoster(file.name);
  }

  function removeFile(index: number) {
    const file = attachedFiles[index];
    attachedFiles = attachedFiles.filter((_, i) => i !== index);
    if (file) forgetFileState(file);
  }

  /** Does the file look like a PDF? Gates PDF attachments per model (ENGG-534). */
  function isPdfFile(file: File): boolean {
    return isPdfAttachment(file);
  }

  function isTextFile(file: File): boolean {
    const textTypes = [
      "text/",
      "application/json",
      "application/xml",
      "application/javascript",
      "application/typescript",
      "application/x-yaml",
      "application/yaml",
    ];
    const textExtensions = [
      ".txt",
      ".md",
      ".json",
      ".xml",
      ".js",
      ".ts",
      ".yaml",
      ".yml",
      ".csv",
      ".log",
      ".html",
      ".css",
      ".py",
      ".java",
      ".cpp",
      ".c",
      ".h",
      ".rs",
      ".go",
      ".php",
      ".rb",
      ".swift",
      ".kt",
      ".scala",
      ".r",
      ".sql",
      ".sh",
      ".bash",
      ".zsh",
      ".fish",
      ".ps1",
      ".bat",
      ".cmd",
    ];
    return (
      textTypes.some((type) => file.type.startsWith(type)) ||
      textExtensions.some((ext) => file.name.toLowerCase().endsWith(ext))
    );
  }

  // Shares one definition with the attachment-capability checks (models.ts) so
  // the composer's preview and the per-model gating never disagree on what's a
  // video (some containers, e.g. `.mkv`, carry a blank MIME type).
  function isVideoFile(file: File): boolean {
    return isVideoAttachment(file);
  }

  function formatDuration(seconds: number): string {
    if (!Number.isFinite(seconds)) return "";
    const total = Math.round(seconds);
    return `${Math.floor(total / 60)}:${(total % 60).toString().padStart(2, "0")}`;
  }

  // ".att-video__time" shows a real duration, read off the loaded metadata —
  // never a guess.
  function handleVideoMetadata(name: string, event: Event) {
    const label = formatDuration(
      (event.currentTarget as HTMLVideoElement).duration,
    );
    if (!label) return;
    videoDurations = { ...videoDurations, [name]: label };
  }

  function releaseVideoPoster(name: string) {
    const url = videoPosters[name];
    if (!url) return;
    URL.revokeObjectURL(url);
    delete videoPosters[name];
    delete videoDurations[name];
  }

  // Shares one definition with the attachment-capability checks (models.ts) so
  // the composer's preview and the per-model gating never disagree on what's an
  // image.
  function isImageFile(file: File): boolean {
    return isImageAttachment(file);
  }

  function readFileContent(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target?.result as string);
      reader.onerror = (e) => reject(e);
      reader.readAsText(file);
    });
  }

  function openFilePreview(file: File) {
    if (filePreviews[file.name]) {
      currentPreviewFile = file;
      showFilePreview = true;
    }
  }

  function openImagePreview(file: File) {
    if (imageThumbnails[file.name]) {
      currentPreviewImage = { file, url: imageThumbnails[file.name] };
      showImagePreview = true;
    }
  }

  function closeFilePreview() {
    showFilePreview = false;
    currentPreviewFile = null;
  }

  function closeImagePreview() {
    showImagePreview = false;
    currentPreviewImage = null;
  }

  function formatFileSize(bytes: number): string {
    if (bytes === 0) return "0 Bytes";
    const k = 1024;
    const sizes = ["Bytes", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
  }

  // ===== Speech Recognition =====
  function initializeSpeechRecognition(): SpeechRecognition | null {
    const SpeechRecognitionAPI =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;

    if (!SpeechRecognitionAPI) {
      microphoneError = $_("chat.messageInput.speechRecognitionNotSupported");
      return null;
    }

    const recognitionInstance = new SpeechRecognitionAPI();
    recognitionInstance.continuous = true;
    recognitionInstance.interimResults = true;
    recognitionInstance.lang = "en-US";

    return recognitionInstance;
  }

  function toggleVoiceInput() {
    if (disabled) return;

    if (isRecording && recognition) {
      // Stop recording
      recognition.stop();
      isRecording = false;
      return;
    }

    // Start recording
    if (!recognition) {
      recognition = initializeSpeechRecognition();
      if (!recognition) return;
    }

    microphoneError = null;

    // Store the text that existed before we started recording
    const textBeforeRecording = message.trim();

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      // Build the full transcript from all results
      let fullTranscript = "";

      for (let i = 0; i < event.results.length; i++) {
        fullTranscript += event.results[i][0].transcript;
      }

      // Combine pre-existing text with new transcription
      message = textBeforeRecording
        ? textBeforeRecording + " " + fullTranscript
        : fullTranscript;

      // Trigger auto-resize for growing textarea
      requestAnimationFrame(autoResize);
    };

    recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      if (event.error === "not-allowed") {
        microphoneError = $_("chat.messageInput.microphoneAccessDenied");
      } else if (event.error === "no-speech") {
        // User didn't speak - silently stop
      } else if (event.error !== "aborted") {
        microphoneError = $_("chat.messageInput.voiceInputError", {
          values: { error: event.error },
        });
      }
      isRecording = false;
    };

    recognition.onend = () => {
      isRecording = false;
    };

    try {
      recognition.start();
      isRecording = true;
    } catch (error) {
      console.error("Failed to start speech recognition:", error);
      microphoneError = $_("chat.messageInput.failedToStartVoiceInput");
      isRecording = false;
    }
  }

  // Close whichever menu is open when the click lands outside every anchor.
  function handleClickOutside(event: MouseEvent) {
    const target = event.target as HTMLElement;
    if (!target.closest(".dropdown-anchor")) closeMenus();
  }

  function handleMenuKeydown(event: KeyboardEvent) {
    if (event.key === "Escape" && openMenu) {
      event.stopPropagation();
      // Return focus to the chip that opened the menu, not to the page.
      const chip =
        openMenu === "model"
          ? modelChipEl
          : (event.target as HTMLElement | null)
              ?.closest(".dropdown-anchor")
              ?.querySelector<HTMLElement>(":scope > button");
      closeMenus();
      chip?.focus();
    }
  }

  onMount(() => {
    document.addEventListener("click", handleClickOutside);
    document.addEventListener("keydown", handleMenuKeydown);
    window.addEventListener("resize", syncPanelMaxHeight);
    return () => {
      document.removeEventListener("click", handleClickOutside);
      document.removeEventListener("keydown", handleMenuKeydown);
      window.removeEventListener("resize", syncPanelMaxHeight);
      Object.keys(videoPosters).forEach(releaseVideoPoster);
    };
  });
</script>

{#snippet loadMoreButton(section: ToolSection, total: number)}
  {#if hasMoreRows(total, toolRowLimits[section])}
    <!-- stopPropagation: the last page removes this button, and the outside-click
         handler would take a click on a removed element as one outside the menu. -->
    <button
      type="button"
      class="tools-load-more"
      aria-describedby={`tools-${section}-label`}
      onclick={(e) => {
        e.stopPropagation();
        void loadMoreTools(section, e.currentTarget);
      }}
    >
      {$_("alerts.loadMore")}
    </button>
  {/if}
{/snippet}

{#snippet chevron(open: boolean)}
  <svg
    class="cx-chev"
    class:cx-chev--open={open}
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    aria-hidden="true"
  >
    <polyline points="6 9 12 15 18 9"></polyline>
  </svg>
{/snippet}

{#snippet checkMark(cls: string)}
  <svg
    class={cls}
    xmlns="http://www.w3.org/2000/svg"
    width="14"
    height="14"
    viewBox="0 0 14 14"
    fill="none"
  >
    <g clip-path="url(#clip0_855_1889)">
      <path
        d="M12.7167 5.83345C12.9831 7.14087 12.7932 8.50011 12.1788 9.6845C11.5643 10.8689 10.5624 11.8068 9.34008 12.3419C8.11778 12.877 6.74898 12.9768 5.46196 12.6248C4.17493 12.2728 3.04748 11.4903 2.26761 10.4076C1.48774 9.32496 1.1026 8.00767 1.17642 6.67542C1.25023 5.34318 1.77854 4.0765 2.67324 3.08663C3.56794 2.09676 4.77495 1.44353 6.09299 1.23588C7.41102 1.02823 8.7604 1.2787 9.91611 1.94553M5.24967 6.4165L6.99967 8.1665L12.833 2.33317"
        stroke="#4A7DD4"
        stroke-width="2"
        stroke-linecap="round"
      />
    </g>
    <defs>
      <clipPath id="clip0_855_1889">
        <rect width="14" height="14" fill="white" />
      </clipPath>
    </defs>
  </svg>
{/snippet}

{#snippet brandBadge(provider: ProviderInfo)}
  {@const providerIcon = getIconForTheme(provider)}
  {@const iconSvg = providerIconSvg(providerIcon)}
  {@const iconUrl = providerIconUrl(providerIcon)}
  {#if iconSvg}
    <span class="brand-badge brand-badge--icon" aria-hidden="true"
      >{@html iconSvg}</span
    >
  {:else if iconUrl}
    <img src={iconUrl} alt="" class="brand-badge brand-badge--icon" />
  {:else}
    <span class="brand-badge" data-provider={provider.key.toLowerCase()} aria-hidden="true"
      >{provider.name.charAt(0).toUpperCase()}</span
    >
  {/if}
{/snippet}

<!-- Keep catalog labels and unknown-code fallbacks while separating the two badges. -->
{#snippet modelSpecialty(model: ModelInfo)}
  {#if shouldShowSpecialtyBadge(model.specialty)}
    <span class="model-badge model-badge--specialty" data-specialty={model.specialty}>
      {#if model.specialty === "multimodal"}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6ZM14 2v6h6M7 18l3-3 2 2 3-4 2 5H7Z" />
          <circle cx="8.5" cy="11.5" r="1" />
        </svg>
      {:else if model.specialty === "frontier"}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m10 3 2.5 6.5L19 12l-6.5 2.5L10 21l-2.5-6.5L1 12l6.5-2.5L10 3ZM19 2v6m-3-3h6m-2 12v4m-2-2h4" />
        </svg>
      {:else if model.specialty === "agentic"}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="4" y="7" width="16" height="14" rx="3" />
          <path d="M12 7V3H9M1 12v4m22-4v4M9 12v1m6-1v1m-6 4h6" />
        </svg>
      {:else if model.specialty === "fast-cheap"}
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.08" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M6.5999 1.2002L2.3999 6.6002H5.3999L4.7999 10.8002L8.9999 5.4002H5.9999L6.5999 1.2002Z" />
        </svg>
      {:else if model.specialty === "reasoning"}
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.08" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M6.00015 1.79981C5.52276 1.79981 5.06493 1.98945 4.72736 2.32702C4.3898 2.66458 4.20015 3.12242 4.20015 3.59981C3.86471 3.62541 3.54316 3.7445 3.27196 3.94357C3.00077 4.14265 2.79079 4.41374 2.66585 4.72609C2.54091 5.03845 2.506 5.37956 2.56509 5.71075C2.62418 6.04194 2.7749 6.34994 3.00015 6.59981C2.90065 6.87968 2.87195 7.17983 2.91661 7.47349C2.96128 7.76715 3.07792 8.04519 3.25614 8.28282C3.43437 8.52045 3.66862 8.71028 3.93803 8.83538C4.20744 8.96049 4.50361 9.01697 4.80015 8.99981C4.96435 9.24734 5.18725 9.45039 5.44897 9.59085C5.7107 9.73131 6.00312 9.80482 6.30015 9.80482C6.59719 9.80482 6.88961 9.73131 7.15134 9.59085C7.41306 9.45039 7.63596 9.24734 7.80015 8.99981C8.09669 9.01697 8.39287 8.96049 8.66228 8.83538C8.93168 8.71028 9.16594 8.52045 9.34416 8.28282C9.52239 8.04519 9.63903 7.76715 9.6837 7.47349C9.72836 7.17983 9.69966 6.87968 9.60015 6.59981C9.82541 6.34994 9.97613 6.04194 10.0352 5.71075C10.0943 5.37956 10.0594 5.03845 9.93446 4.72609C9.80952 4.41374 9.59954 4.14265 9.32834 3.94357C9.05715 3.7445 8.7356 3.62541 8.40015 3.59981C8.41732 3.30327 8.36083 3.00709 8.23573 2.73769C8.11062 2.46828 7.92079 2.23402 7.68316 2.0558C7.44553 1.87758 7.16749 1.76093 6.87383 1.71627C6.58018 1.6716 6.28003 1.7003 6.00015 1.79981ZM6.00015 1.79981V9.59981" />
        </svg>
      {/if}
      {specialtyLabel(model.specialty, specialties, $_)}
    </span>
  {/if}
{/snippet}

{#snippet modelPrice(model: ModelInfo)}
  {#if model.price_tier}
    <span class="model-badge model-badge--price" data-tier={model.price_tier}>
      <span class="model-badge__dot" aria-hidden="true"></span>
      {priceTierLabel(model.price_tier, priceTiers, $_)}
    </span>
  {/if}
{/snippet}

<!-- Recommendations are compact; search results retain summaries and specialties. -->
{#snippet modelRow(provider: ProviderInfo, model: ModelInfo, compact = false)}
  {@const selected = isModelSelected(model, provider)}
  <button
    class="model-row"
    class:model-row--compact={compact}
    class:model-row--selected={selected}
    type="button"
    aria-pressed={selected}
    onclick={() => selectModel(provider, model)}
    title={model.summary || model.comment || `${provider.name} · ${model.name}`}
  >
    <span class="model-row__text">
      <span class="model-row__name-line">
        <span class="model-row__name">{model.name}</span>
        {#if !compact}{@render modelSpecialty(model)}{/if}
      </span>
      {#if !compact && model.summary}
        <span class="model-row__summary">{model.summary}</span>
      {/if}
    </span>
    {@render modelPrice(model)}
  </button>
{/snippet}

{#snippet modelChildRow(provider: ProviderInfo, model: ModelInfo)}
  {@const selected = isModelSelected(model, provider)}
  <button
    class="model-row model-row--child"
    class:model-row--selected={selected}
    type="button"
    aria-pressed={selected}
    onclick={() => selectModel(provider, model)}
    title={model.summary || model.comment || model.name}
  >
    <span class="model-row__text">
      <span class="model-row__name-line">
        <span class="model-row__name">{model.name}</span>
        {@render modelSpecialty(model)}
      </span>
      {#if model.summary}
        <span class="model-row__summary">{model.summary}</span>
      {/if}
    </span>
    {@render modelPrice(model)}
  </button>
{/snippet}

<!-- Hidden file input. `accept` comes from global_attachments (0.9.14); when the
     list is ["*/*"] it is left unset so mobile can still reach Photo Library and Browse. -->
<input
  type="file"
  bind:this={fileInput}
  onchange={handleFileChange}
  accept={attachAccept}
  multiple
  style="display: none"
/>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={composerRoot}
  class="input-area-wrapper"
  class:dragging={isDraggingFiles}
  ondragenter={handleDragEnter}
  ondragover={handleDragOver}
  ondragleave={handleDragLeave}
  ondrop={handleDrop}
>
  <!-- Drag & drop overlay: shown while files are dragged over the composer -->
  {#if isDraggingFiles}
    <div class="drop-overlay" aria-hidden="true">
      <div class="drop-overlay-inner">
        <svg
          width="32"
          height="32"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          aria-hidden="true"
        >
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
          <polyline points="7 10 12 5 17 10"></polyline>
          <line x1="12" y1="5" x2="12" y2="15"></line>
        </svg>
        <span class="drop-overlay-title"
          >{$_("chat.messageInput.dropFilesHere")}</span
        >
      </div>
    </div>
  {/if}

  <!-- Invalid-file error (size/type validation) -->
  {#if fileError}
    <div class="file-error" role="alert">
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="10"></circle>
        <line x1="12" y1="8" x2="12" y2="12"></line>
        <line x1="12" y1="16" x2="12.01" y2="16"></line>
      </svg>
      <span class="file-error-text">{fileError}</span>
      <button
        class="file-error-dismiss"
        onclick={() => {
          fileError = null;
          fileErrorIsCapability = false;
        }}
        aria-label={$_("chat.errors.dismissError")}
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          aria-hidden="true"
        >
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      </button>
    </div>
  {/if}

  <!-- Composer stack: in image mode a banner sits flush on top of the card and
       the two share one rounded outline (design: .composer-wrap /
       .image-mode-banner). Banner visibility is derived from the model that is
       really selected, so the composer can never advertise a mode the request
       will not use. -->
  <div class="composer-wrap" data-tour="composer">
    {#if imageModelSelected}
      <div class="image-mode-banner">
        <span class="image-mode-banner__left">
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <path
              d="M12 2l1.9 5.6L19.5 9.5 13.9 11.4 12 17l-1.9-5.6L4.5 9.5l5.6-1.9L12 2z"
            ></path>
          </svg>
          {$_("chat.messageInput.imageModeBanner")}
        </span>
        <button
          class="image-mode-banner__close"
          type="button"
          onclick={exitImageMode}
          aria-label={$_("chat.messageInput.exitImageMode")}
          title={$_("chat.messageInput.exitImageMode")}
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            aria-hidden="true"
          >
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
      </div>
    {/if}

    <!-- Main Input Container -->
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="input-container-main"
      class:input-container-main--image-mode={imageModelSelected}
      onclick={(e) => {
        if (
          e.target === e.currentTarget ||
          ((e.target as HTMLElement).closest(".input-container-main") &&
            !(e.target as HTMLElement).closest("button") &&
            !(e.target as HTMLElement).closest(".dropdown-panel"))
        )
          textarea?.focus();
      }}
    >
      <!--
        Pending attachments live INSIDE the composer card, above the textarea,
        so the preview sits within the card's rounded outline (design: the
        ".composer" column) instead of floating above it. The card's own 32px
        column gap is meant for card-to-toolbar, so the attachments and the
        textarea share a tighter sub-stack.
      -->
      <div class="composer__stack">
        <!--
        Pending attachments, drawn with the same cards the transcript uses
        (chat-empty-state.html ".attachment-grid": a 130x100 tile for an image,
        a 220x60 card for anything else) so the preview before sending matches
        the turn after it. The composer adds what a transcript has no need for:
        a remove control and per-file upload status.
      -->
        {#if attachedFiles.length > 0}
          <div class="pending-attachments">
            {#each attachedFiles as file, index}
              {@const isUploadingFile = uploadingFiles.has(file.name)}
              {@const hasFailed = failedUploads.has(file.name)}
              {@const hasUploaded = uploadedFileResults.has(file.name)}
              {#if isImageFile(file)}
                <div
                  class="pending-attachment pending-attachment--image"
                  class:pending-attachment--uploading={isUploadingFile}
                  class:pending-attachment--failed={hasFailed}
                >
                  <button
                    class="pending-attachment__thumb"
                    onclick={() => openImagePreview(file)}
                    aria-label={$_("chat.messageInput.previewImage", {
                      values: { name: file.name },
                    })}
                    title={file.name}
                  >
                    {#if imageThumbnails[file.name]}
                      <img
                        src={imageThumbnails[file.name]}
                        alt={file.name}
                        class="pending-attachment__image"
                      />
                    {:else}
                      <span class="pending-attachment__placeholder">
                        <svg
                          width="20"
                          height="20"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="1.5"
                          aria-hidden="true"
                        >
                          <rect x="3" y="3" width="18" height="18" rx="2" ry="2"
                          ></rect>
                          <circle cx="8.5" cy="8.5" r="1.5"></circle>
                          <polyline points="21 15 16 10 5 21"></polyline>
                        </svg>
                      </span>
                    {/if}
                  </button>

                  {#if isUploadingFile}
                    <span class="pending-attachment__badge">
                      <span class="pending-attachment__spinner"></span>
                    </span>
                  {:else if hasFailed}
                    <span
                      class="pending-attachment__badge pending-attachment__badge--failed"
                      title={$_("chat.messageInput.uploadFailed")}>✕</span
                    >
                  {:else if hasUploaded}
                    <span
                      class="pending-attachment__badge pending-attachment__badge--done"
                      >✓</span
                    >
                  {/if}

                  <button
                    class="pending-attachment__remove"
                    onclick={() => removeFile(index)}
                    aria-label={$_("chat.messageInput.removeFile")}
                    title={$_("chat.messageInput.removeFile")}
                  >
                    <svg
                      width="10"
                      height="10"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2.5"
                      aria-hidden="true"
                    >
                      <line x1="18" y1="6" x2="6" y2="18"></line>
                      <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                  </button>
                </div>
              {:else if isVideoFile(file)}
                <div
                  class="pending-attachment pending-attachment--video"
                  class:pending-attachment--uploading={isUploadingFile}
                  class:pending-attachment--failed={hasFailed}
                >
                  {#if videoPosters[file.name]}
                    <!-- Poster frame only: muted, metadata-only, never played
                       inline. Loading the metadata is also what gives us the
                       real duration below. -->
                    <!-- svelte-ignore a11y_media_has_caption -->
                    <video
                      class="pending-attachment__poster"
                      src={videoPosters[file.name]}
                      preload="metadata"
                      muted
                      onloadedmetadata={(event) =>
                        handleVideoMetadata(file.name, event)}
                    ></video>
                  {/if}

                  <span class="pending-attachment__play" aria-hidden="true">
                    <svg
                      width="10"
                      height="12"
                      viewBox="0 0 10 12"
                      fill="currentColor"
                    >
                      <path d="M0 0l10 6-10 6z" />
                    </svg>
                  </span>

                  {#if videoDurations[file.name]}
                    <span class="pending-attachment__duration"
                      >{videoDurations[file.name]}</span
                    >
                  {/if}

                  {#if isUploadingFile}
                    <span class="pending-attachment__badge">
                      <span class="pending-attachment__spinner"></span>
                    </span>
                  {:else if hasFailed}
                    <span
                      class="pending-attachment__badge pending-attachment__badge--failed"
                      title={$_("chat.messageInput.uploadFailed")}>✕</span
                    >
                  {:else if hasUploaded}
                    <span
                      class="pending-attachment__badge pending-attachment__badge--done"
                      >✓</span
                    >
                  {/if}

                  <button
                    class="pending-attachment__remove"
                    onclick={() => removeFile(index)}
                    aria-label={$_("chat.messageInput.removeFile")}
                    title={file.name}
                  >
                    <svg
                      width="10"
                      height="10"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2.5"
                      aria-hidden="true"
                    >
                      <line x1="18" y1="6" x2="6" y2="18"></line>
                      <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                  </button>
                </div>
              {:else}
                <div
                  class="pending-attachment pending-attachment--file"
                  class:pending-attachment--uploading={isUploadingFile}
                  class:pending-attachment--failed={hasFailed}
                >
                  <button
                    class="pending-attachment__open"
                    onclick={() =>
                      isTextFile(file) ? openFilePreview(file) : null}
                    aria-label={isTextFile(file)
                      ? $_("chat.messageInput.previewFile", {
                          values: { name: file.name },
                        })
                      : $_("chat.messageInput.fileLabel", {
                          values: { name: file.name },
                        })}
                  >
                    <span class="pending-attachment__icon" aria-hidden="true">
                      <svg
                        width="14"
                        height="17"
                        viewBox="0 0 14 17"
                        fill="none"
                      >
                        <path
                          d="M2 1h7l4 4v10a1 1 0 01-1 1H2a1 1 0 01-1-1V2a1 1 0 011-1z"
                          stroke="currentColor"
                          stroke-width="1.3"
                          stroke-linejoin="round"
                        />
                      </svg>
                    </span>
                    <span class="pending-attachment__text">
                      <span class="pending-attachment__name" title={file.name}
                        >{file.name}</span
                      >
                      <span class="pending-attachment__size">
                        {#if isUploadingFile}
                          {$_("chat.messageInput.uploading")}
                        {:else if hasFailed}
                          {$_("chat.messageInput.uploadFailed")}
                        {:else}
                          {formatFileSize(file.size)}
                        {/if}
                      </span>
                    </span>
                  </button>

                  {#if isUploadingFile}
                    <span class="pending-attachment__spinner"></span>
                  {:else if hasUploaded}
                    <span class="pending-attachment__check" aria-hidden="true"
                      >✓</span
                    >
                  {/if}

                  <button
                    class="pending-attachment__remove pending-attachment__remove--inline"
                    onclick={() => removeFile(index)}
                    aria-label={$_("chat.messageInput.removeFile")}
                    title={$_("chat.messageInput.removeFile")}
                  >
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2.5"
                      aria-hidden="true"
                    >
                      <line x1="18" y1="6" x2="6" y2="18"></line>
                      <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                  </button>
                </div>
              {/if}
            {/each}
          </div>
        {/if}

        <!-- Full-area Textarea -->
        <textarea
          bind:this={textarea}
          bind:value={message}
          oninput={handleInput}
          onkeydown={handleKeyDown}
          onpaste={handlePaste}
          onblur={() => closeSuggest()}
          placeholder={currentPlaceholder}
          {disabled}
          rows="1"
          class="chat-input-textarea"
          class:recording={isRecording}
          aria-label={$_("chat.messageInput.messageInput")}
        ></textarea>

        <!-- Inline "/" command & "@" mention menu, anchored above the stack -->
        <ComposerSuggestions
          open={suggestOpen}
          items={suggestItems}
          activeIndex={suggestActive}
          label={suggestLabel}
          emptyLabel={$_("chat.messageInput.noMatches")}
          onhover={(i) => (suggestActive = i)}
          onselect={applySuggestion}
        />
      </div>

      <!-- Floating Bottom Bar -->
      <div class="input-bottom-bar">
        <!-- Left: attach, model, tools, image generation, web search -->
        <div class="bottom-bar-left">
          <!-- ===== Attach ===== -->
          <div class="dropdown-anchor" class:is-open={openMenu === "attach"} class:opens-down={openMenu === "attach" && menuOpensDown}>
            <button
              class="attach-btn"
              type="button"
              onclick={(e) => {
                e.stopPropagation();
                toggleMenu("attach");
              }}
              aria-label={$_("chat.messageInput.addContent")}
              title={$_("chat.messageInput.addContent")}
              aria-expanded={openMenu === "attach"}
              {disabled}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path
                  d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"
                ></path>
              </svg>
            </button>

            {#if openMenu === "attach"}
              <div class="dropdown-panel attach-menu">
                <button
                  class="menu-row"
                  type="button"
                  onclick={handleFileSelect}
                >
                  <span class="menu-row__icon">
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.8"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <path
                        d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"
                      ></path>
                    </svg>
                  </span>
                  <span class="menu-row__text">
                    <span class="menu-row__title"
                      >{$_("chat.messageInput.addPhotosAndFiles")}</span
                    >
                    <span class="menu-row__sub"
                      >{$_("chat.messageInput.attachHint")}</span
                    >
                  </span>
                </button>
              </div>
            {/if}
          </div>

          <!-- ===== Model ===== -->
          <div class="dropdown-anchor dropdown-anchor--model" class:is-open={openMenu === "model"} class:opens-down={openMenu === "model" && menuOpensDown}>
            <button
              class="chip chip--model"
              type="button"
              onclick={(e) => {
                e.stopPropagation();
                toggleMenu("model");
              }}
              bind:this={modelChipEl}
              title={$_("chat.messageInput.selectModel")}
              aria-label={$_("chat.messageInput.selectModel")}
              aria-expanded={openMenu === "model"}
              aria-busy={loadingModels && !selectedModel}
            >
              <span class="chip__icon">
                {#if loadingModels && !selectedModel}
                  <span class="chip__spinner" aria-hidden="true"></span>
                {:else if selectedProvider}
                  {@const providerIcon = getIconForTheme(
                    providers.find((p) => p.key === selectedProvider),
                  )}
                  {@const iconSvg = providerIconSvg(providerIcon)}
                  {@const iconUrl = providerIconUrl(providerIcon)}
                  {#if iconSvg}
                    <span class="provider-icon-img" aria-hidden="true"
                      >{@html iconSvg}</span
                    >
                  {:else if iconUrl}
                    <img src={iconUrl} alt="" class="provider-icon-img" />
                  {:else}
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      aria-hidden="true"
                    >
                      <circle cx="12" cy="12" r="10" />
                    </svg>
                  {/if}
                {:else}
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="10" />
                    <path d="M12 16v-4" />
                    <path d="M12 8h.01" />
                  </svg>
                {/if}
              </span>
              <span class="chip__label">
                {#if selectedModel}
                  {selectedModel}
                {:else if loadingModels}
                  {$_("chat.messageInput.loadingModels")}
                {:else}
                  {$_("chat.messageInput.selectModelFallback")}
                {/if}
              </span>
              {@render chevron(openMenu === "model")}
            </button>

            {#if openMenu === "model"}
              <div
                class="dropdown-panel model-picker"
                role="dialog"
                tabindex="-1"
                aria-label={$_("chat.messageInput.selectModel")}
                bind:this={modelPickerEl}
                onkeydown={handleModelPickerKeydown}
              >
                <div class="model-search">
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    aria-hidden="true"
                  >
                    <circle cx="11" cy="11" r="7" />
                    <path d="M21 21l-4.3-4.3" />
                  </svg>
                  <input
                    class="model-search__input"
                    type="text"
                    bind:value={modelQuery}
                    bind:this={modelSearchEl}
                    placeholder={$_("chat.messageInput.searchModels")}
                    aria-label={$_("chat.messageInput.searchModels")}
                    autocomplete="off"
                    onclick={(e) => e.stopPropagation()}
                  />
                </div>

                <!-- The search field and the footer stay put; only the
                     registry list scrolls (see .model-picker__list). -->
                <div class="model-picker__list">
                  {#if loadingModels}
                    <div class="dropdown-loading">
                      <div class="loading-spinner"></div>
                      <span>{$_("chat.messageInput.loadingModels")}</span>
                    </div>
                  {:else if modelsError}
                    <div class="dropdown-error">
                      <span>{modelsError}</span>
                      {#if onReloadModels}
                        <button
                          class="dropdown-retry"
                          type="button"
                          onclick={(e) => {
                            e.stopPropagation();
                            onReloadModels?.();
                          }}
                        >
                          {$_("chat.messageInput.retryModels")}
                        </button>
                      {/if}
                    </div>
                  {:else if textBrands.length === 0}
                    <div class="dropdown-empty">
                      {$_("chat.messageInput.noModels")}
                    </div>
                  {:else if modelQueryTerm}
                    <div class="model-group">
                      <span class="model-group__label"
                        >{$_("chat.messageInput.resultsGroup")}</span
                      >
                      {#if modelSearchResults.length === 0}
                        <span class="cx-state"
                          >{$_("chat.messageInput.noModelMatches")}</span
                        >
                      {:else}
                        {#each modelSearchResults as entry (entry.provider.key + "/" + entry.model.key)}
                          {@render modelRow(entry.provider, entry.model)}
                        {/each}
                      {/if}
                    </div>
                  {:else}
                    {#if recommendedModels.length > 0}
                      <div class="model-group">
                        <span class="model-group__label"
                          >{$_("chat.messageInput.recommendedGroup")}</span
                        >
                        {#each recommendedModels as entry (entry.provider.key + "/" + entry.model.key)}
                          {@render modelRow(entry.provider, entry.model, true)}
                        {/each}
                      </div>
                    {/if}

                    <div class="model-group">
                      {#each textBrands as brand (brand.provider.key)}
                        {@const brandOpen = expandedBrands.has(
                          brand.provider.key,
                        )}
                        <button
                          class="model-brand-row"
                          class:model-brand-row--open={brandOpen}
                          type="button"
                          onclick={(e) => {
                            e.stopPropagation();
                            toggleBrand(brand.provider.key);
                          }}
                          aria-expanded={brandOpen}
                        >
                          {#if brandOpen}
                            <svg
                              class="chev-toggle"
                              xmlns="http://www.w3.org/2000/svg"
                              width="8"
                              height="6"
                              viewBox="0 0 8 6"
                              fill="none"
                              aria-hidden="true"
                            >
                              <path d="M1 1L4 4L7 1" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
                            </svg>
                          {:else}
                            <svg
                              class="chev-toggle"
                              xmlns="http://www.w3.org/2000/svg"
                              width="6"
                              height="8"
                              viewBox="0 0 6 8"
                              fill="none"
                              aria-hidden="true"
                            >
                              <path d="M1 7L4 4L1 1" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
                            </svg>
                          {/if}
                          {@render brandBadge(brand.provider)}
                          <span class="model-brand-row__name"
                            >{brand.provider.name}</span
                          >
                          <span class="model-brand-row__count"
                            >{$_("chat.messageInput.modelCount", {
                              values: { count: brand.models.length },
                            })}</span
                          >
                        </button>

                        {#if brandOpen}
                          <div class="model-brand-children">
                            {#each visibleBrandModels(brand) as model (model.key)}
                              {@render modelChildRow(
                                brand.provider,
                                model,
                              )}
                            {/each}
                            {#if hiddenBrandCount(brand) > 0}
                              <button
                                class="model-legacy-link"
                                type="button"
                                onclick={(e) => {
                                  e.stopPropagation();
                                  revealLegacy(brand.provider.key);
                                }}
                              >
                                {$_("chat.messageInput.showLegacyModels", {
                                  values: { count: hiddenBrandCount(brand) },
                                })}
                              </button>
                            {/if}
                          </div>
                        {/if}
                      {/each}
                    </div>
                  {/if}
                </div>

                {#if canManageProviders}
                  <button
                    class="model-picker__footer"
                    type="button"
                    onclick={(e) => {
                      e.stopPropagation();
                      closeMenus();
                      navigate("/admin/ai-engines");
                    }}
                  >
                    {$_("chat.messageInput.manageProviders")}
                  </button>
                {/if}
              </div>
            {/if}
          </div>

          <!-- ===== Tools: skills + connectors ===== -->
          <div class="dropdown-anchor" class:is-open={openMenu === "tools"} class:opens-down={openMenu === "tools" && menuOpensDown}>
            <button
              class="chip"
              type="button"
              onclick={(e) => {
                e.stopPropagation();
                toggleMenu("tools");
              }}
              title={noConnectorsConnected
                ? $_("chat.messageInput.noToolsConnected")
                : toolsBadgeCount > 0
                  ? $_("chat.messageInput.toolsActiveCount", {
                      values: { count: toolsBadgeCount },
                    })
                  : $_("chat.messageInput.selectConnectors")}
              aria-label={noConnectorsConnected
                ? $_("chat.messageInput.noToolsConnected")
                : toolsBadgeCount > 0
                  ? $_("chat.messageInput.toolsActiveCount", {
                      values: { count: toolsBadgeCount },
                    })
                  : $_("chat.messageInput.selectConnectors")}
              aria-expanded={openMenu === "tools"}
            >
              <span class="chip__icon">
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M4.07475 1.72803C3.62687 2.03832 3.26098 2.45266 3.00847 2.93547C2.75595 3.41829 2.62437 3.95517 2.625 4.50003C2.625 5.69853 3.249 6.75153 4.1925 7.35153C4.581 7.59753 4.88925 8.04378 4.869 8.58153V8.58753L4.746 11.0903C4.74365 11.1649 4.72646 11.2384 4.69543 11.3063C4.6644 11.3742 4.62015 11.4353 4.56527 11.4859C4.51038 11.5366 4.44596 11.5758 4.37577 11.6013C4.30557 11.6268 4.23099 11.638 4.1564 11.6344C4.0818 11.6308 4.00868 11.6123 3.94129 11.5801C3.8739 11.5479 3.8136 11.5026 3.7639 11.4469C3.71421 11.3911 3.67611 11.3261 3.65183 11.2554C3.62755 11.1848 3.61758 11.1101 3.6225 11.0355L3.74475 8.53803C3.74625 8.47428 3.70725 8.37603 3.5895 8.30103C2.94917 7.89483 2.42187 7.33341 2.05657 6.66889C1.69127 6.00438 1.49982 5.25833 1.5 4.50003C1.5001 3.7754 1.67519 3.06151 2.01038 2.41907C2.34558 1.77663 2.83096 1.22464 3.42525 0.81003C3.60694 0.679001 3.82403 0.606013 4.04798 0.600659C4.27192 0.595305 4.49225 0.657834 4.68 0.78003C5.0265 1.00203 5.25 1.40028 5.25 1.84728V3.96228C5.25 4.02378 5.28075 4.08228 5.3325 4.11678L5.895 4.49928C5.92601 4.52024 5.96257 4.53144 6 4.53144C6.03743 4.53144 6.07399 4.52024 6.105 4.49928L6.6675 4.11678C6.69289 4.09962 6.71369 4.07649 6.72807 4.04942C6.74246 4.02236 6.74998 3.99218 6.75 3.96153V1.84728C6.75 1.40028 6.9735 1.00203 7.32 0.78003C7.50775 0.657834 7.72808 0.595305 7.95202 0.600659C8.17597 0.606013 8.39306 0.679001 8.57475 0.81003C9.16904 1.22464 9.65442 1.77663 9.98962 2.41907C10.3248 3.06151 10.4999 3.7754 10.5 4.50003C10.5002 5.25833 10.3087 6.00438 9.94343 6.66889C9.57813 7.33341 9.05083 7.89483 8.4105 8.30103C8.29275 8.37603 8.25375 8.47353 8.25525 8.53728L8.3775 11.0348C8.38345 11.1341 8.36302 11.2332 8.31828 11.3221C8.27354 11.411 8.20608 11.4864 8.12276 11.5408C8.03944 11.5952 7.94321 11.6266 7.84385 11.6317C7.74449 11.6369 7.64552 11.6157 7.557 11.5703C7.46847 11.5243 7.39376 11.4556 7.34051 11.3713C7.28727 11.287 7.25741 11.19 7.254 11.0903L7.131 8.58153C7.11075 8.04378 7.419 7.59753 7.8075 7.35153C8.28793 7.04686 8.68354 6.62569 8.95759 6.12716C9.23164 5.62863 9.37522 5.06892 9.375 4.50003C9.37563 3.95517 9.24405 3.41829 8.99154 2.93547C8.73902 2.45266 8.37313 2.03832 7.92525 1.72803C7.90725 1.74078 7.875 1.77828 7.875 1.84803V3.96153C7.87502 4.17575 7.82261 4.38672 7.72233 4.57602C7.62206 4.76532 7.47698 4.9272 7.29975 5.04753L6.73725 5.43003C6.51974 5.5777 6.2629 5.65666 6 5.65666C5.7371 5.65666 5.48026 5.5777 5.26275 5.43003L4.70025 5.04753C4.52302 4.9272 4.37794 4.76532 4.27767 4.57602C4.17739 4.38672 4.12498 4.17575 4.125 3.96153V1.84728C4.125 1.77828 4.09275 1.74078 4.07475 1.72803Z"
                    fill="currentColor"
                  ></path>
                </svg>
              </span>
              <span class="chip__label">{connectorsLabel}</span>
              {@render chevron(openMenu === "tools")}
              {#if toolsBadgeCount > 0}
                <!-- Active-tools count: a numeric pill (design: "Tools [2]")
                     showing how many skills/connectors are on this session. -->
                <span class="chip__count" aria-hidden="true">{toolsBadgeCount}</span
                >
              {/if}
              {#if noConnectorsConnected}
                <!-- Warning indicator: connectors exist but none is connected.
                     Sits at the chip's top-right corner, over the count pill. -->
                <span class="chip__dot chip__dot--warning" aria-hidden="true"
                ></span>
              {/if}
            </button>

            <!-- Always mounted, hidden with display (the design's own mechanism):
               SkillPicker owns the skill catalog and the linked-skill count that
               badges this chip, so unmounting it on close would blank the badge. -->
            <div
              class="dropdown-panel tools-menu"
              class:dropdown-panel--hidden={openMenu !== "tools"}
            >
              <!-- Connectors first, then Skills, each a flat list divided by a
                   hairline, closing with one "+ Manage Skills & Connectors"
                   link (design: grengin-tools-picker, "Default" variant).
                   Both lists share one scroll area; the link sits outside it. -->
              <div class="tools-menu__list">
                <div class="tools-connectors">
                  <span class="tools-section-label" id="tools-connectors-label"
                    >{$_("chat.messageInput.connectorsSection")}</span
                  >
                  {#if loadingMcpServers}
                    <span class="cx-state"
                      >{$_("chat.messageInput.loadingConnectors")}</span
                    >
                  {:else if mcpServersError}
                    <span class="cx-state cx-state--error">{mcpServersError}</span
                    >
                  {:else if mcpServers.length === 0}
                    <span class="cx-state cx-state--empty">
                      {$_("chat.messageInput.noConnectors")}
                      <button
                        class="cx-link"
                        type="button"
                        onclick={(e) => {
                          e.stopPropagation();
                          closeMenus();
                          navigate("/settings?tab=integrations");
                        }}
                      >
                        {$_("chat.messageInput.connectApps")}
                      </button>
                    </span>
                  {:else}
                    {#each visibleRows(mcpServers, toolRowLimits.connectors) as server (server.id)}
                      {@const chatSwitch = hasChatSwitch(server)}
                      {@const on = chatSwitch
                        ? !!server.enabled_in_chat
                        : selectedMcpServers.includes(server.id)}
                      {@const connected = isConnectorConnected(server)}
                      {@const needs = needsReconnect(server)}
                      <div class="connector-row">
                        <span class="connector-tile">
                          {#if server.icon}
                            <img
                              class="connector-tile__img"
                              src={server.icon}
                              alt=""
                              aria-hidden="true"
                            />
                          {:else}
                            <svg
                              width="18"
                              height="18"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="1.8"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                              aria-hidden="true"
                            >
                              <path d="M9 2v6" />
                              <path d="M15 2v6" />
                              <path d="M6 8h12v3a6 6 0 0 1-12 0V8z" />
                              <path d="M12 17v5" />
                            </svg>
                          {/if}
                        </span>
                        <span class="connector-text">
                          <span class="connector-name" title={server.name}
                            >{server.name}</span
                          >
                          {#if needs}
                            <span class="connector-status connector-status--off">
                              <span
                                class="connector-dot"
                                aria-hidden="true"
                              ></span>
                              {reconnectingId === server.id
                                ? $_("chat.messageInput.connectorReconnecting")
                                : chatSwitch
                                  ? $_("chat.messageInput.connectorNeedsReconnect")
                                  : $_("chat.messageInput.connectorDisconnected")}
                            </span>
                          {/if}
                        </span>
                        {#if needs}
                          <button
                            type="button"
                            class="connector-reconnect"
                            disabled={reconnectingId === server.id}
                            onclick={(e) => {
                              e.stopPropagation();
                              void handleReconnect(server);
                            }}
                          >
                            {#if reconnectingId === server.id}
                              <span
                                class="connector-reconnect__spinner"
                                aria-hidden="true"
                              ></span>
                            {/if}
                            {$_("chat.messageInput.connectorReconnect")}
                          </button>
                        {/if}
                        <!-- The switch shows the user's chat preference. In the
                             chat_tools feed it stays visible for needs-reconnect
                             connectors too; in the legacy project feed it shows
                             only for connected connectors (reconnect replaces it). -->
                        {#if chatSwitch || connected}
                          <button
                            type="button"
                            class="toggle"
                            class:toggle--on={on}
                            aria-pressed={on}
                            aria-label={server.name}
                            onclick={(e) => {
                              e.stopPropagation();
                              onMcpToggle?.(server.id);
                            }}
                          ></button>
                        {/if}
                      </div>
                    {/each}
                    {@render loadMoreButton("connectors", mcpServers.length)}
                  {/if}
                </div>

                <div class="tp-divider" aria-hidden="true"></div>

                <!-- Skills own their rows + inline empty state via SkillPicker,
                     which keeps the Tools-chip badge count in sync. -->
                <div class="tools-skills">
                  <span class="tools-section-label" id="tools-skills-label"
                    >{$_("chat.skills.label")}</span
                  >
                  <SkillPicker
                    bind:this={skillPicker}
                    {conversationId}
                    bind:pendingSkillIds
                    {pendingSkillLinks}
                    bind:selectedCount={activeSkillCount}
                    bind:catalog={skillCatalog}
                    limit={toolRowLimits.skills}
                  />
                  {@render loadMoreButton("skills", skillCatalog.length)}
                </div>
              </div>

              <div class="tp-divider" aria-hidden="true"></div>

              <button
                class="tools-menu__footer"
                type="button"
                onclick={(e) => {
                  e.stopPropagation();
                  closeMenus();
                  navigate("/settings?tab=integrations");
                }}
              >
                {$_("chat.messageInput.manageSkillsConnectors")}
              </button>
            </div>
          </div>

          <!-- ===== Image generation ===== -->
          {#if imageEntries.length > 0}
            <div class="dropdown-anchor" class:is-open={openMenu === "image"} class:opens-down={openMenu === "image" && menuOpensDown}>
              <button
                class="image-pill"
                class:image-pill--locked={imageModelSelected}
                type="button"
                onclick={(e) => {
                  e.stopPropagation();
                  toggleMenu("image");
                }}
                title={$_("chat.messageInput.imageModel")}
                aria-label={$_("chat.messageInput.imageModel")}
                aria-expanded={openMenu === "image"}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                >
                  <path
                    d="M18.3336 1.8348V5.50132M20.1671 3.66806H16.5002M10.0985 2.58134C10.1378 2.37107 10.2494 2.18115 10.414 2.04449C10.5785 1.90782 10.7857 1.83301 10.9997 1.83301C11.2136 1.83301 11.4208 1.90782 11.5854 2.04449C11.75 2.18115 11.8616 2.37107 11.9008 2.58134L12.8643 7.67597C12.9328 8.03818 13.1088 8.37134 13.3695 8.63199C13.6302 8.89264 13.9634 9.06866 14.3256 9.13708L19.4209 10.1005C19.6312 10.1397 19.8211 10.2513 19.9578 10.4159C20.0945 10.5804 20.1693 10.7876 20.1693 11.0015C20.1693 11.2154 20.0945 11.4226 19.9578 11.5871C19.8211 11.7517 19.6312 11.8633 19.4209 11.9026L14.3256 12.8659C13.9634 12.9344 13.6302 13.1104 13.3695 13.371C13.1088 13.6317 12.9328 13.9648 12.8643 14.327L11.9008 19.4217C11.8616 19.6319 11.75 19.8219 11.5854 19.9585C11.4208 20.0952 11.2136 20.17 10.9997 20.17C10.7857 20.17 10.5785 20.0952 10.414 19.9585C10.2494 19.8219 10.1378 19.6319 10.0985 19.4217L9.13503 14.327C9.0666 13.9648 8.89056 13.6317 8.62988 13.371C8.3692 13.1104 8.03599 12.9344 7.67374 12.8659L2.5785 11.9026C2.3682 11.8633 2.17827 11.7517 2.04158 11.5871C1.9049 11.4226 1.83008 11.2154 1.83008 11.0015C1.83008 10.7876 1.9049 10.5804 2.04158 10.4159C2.17827 10.2513 2.3682 10.1397 2.5785 10.1005L7.67374 9.13708C8.03599 9.06866 8.3692 8.89264 8.62988 8.63199C8.89056 8.37134 9.0666 8.03818 9.13503 7.67597L10.0985 2.58134ZM5.49928 18.3341C5.49928 19.3466 4.6784 20.1674 3.6658 20.1674C2.65319 20.1674 1.83232 19.3466 1.83232 18.3341C1.83232 17.3217 2.65319 16.5009 3.6658 16.5009C4.6784 16.5009 5.49928 17.3217 5.49928 18.3341Z"
                    stroke="#427AC6"
                    stroke-width="2"
                    stroke-linecap="round"
                  />
                </svg>
                <span class="image-pill__label"
                  >{$_("chat.messageInput.imageChip")}</span
                >
                {@render chevron(openMenu === "image")}
              </button>

              {#if openMenu === "image"}
                <div class="dropdown-panel image-model-picker">
                  <div class="image-model-head">
                    <span class="image-model-head__icon">
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="22"
                        height="22"
                        viewBox="0 0 22 22"
                        fill="none"
                      >
                        <path
                          d="M18.3336 1.8348V5.50132M20.1671 3.66806H16.5002M10.0985 2.58134C10.1378 2.37107 10.2494 2.18115 10.414 2.04449C10.5785 1.90782 10.7857 1.83301 10.9997 1.83301C11.2136 1.83301 11.4208 1.90782 11.5854 2.04449C11.75 2.18115 11.8616 2.37107 11.9008 2.58134L12.8643 7.67597C12.9328 8.03818 13.1088 8.37134 13.3695 8.63199C13.6302 8.89264 13.9634 9.06866 14.3256 9.13708L19.4209 10.1005C19.6312 10.1397 19.8211 10.2513 19.9578 10.4159C20.0945 10.5804 20.1693 10.7876 20.1693 11.0015C20.1693 11.2154 20.0945 11.4226 19.9578 11.5871C19.8211 11.7517 19.6312 11.8633 19.4209 11.9026L14.3256 12.8659C13.9634 12.9344 13.6302 13.1104 13.3695 13.371C13.1088 13.6317 12.9328 13.9648 12.8643 14.327L11.9008 19.4217C11.8616 19.6319 11.75 19.8219 11.5854 19.9585C11.4208 20.0952 11.2136 20.17 10.9997 20.17C10.7857 20.17 10.5785 20.0952 10.414 19.9585C10.2494 19.8219 10.1378 19.6319 10.0985 19.4217L9.13503 14.327C9.0666 13.9648 8.89056 13.6317 8.62988 13.371C8.3692 13.1104 8.03599 12.9344 7.67374 12.8659L2.5785 11.9026C2.3682 11.8633 2.17827 11.7517 2.04158 11.5871C1.9049 11.4226 1.83008 11.2154 1.83008 11.0015C1.83008 10.7876 1.9049 10.5804 2.04158 10.4159C2.17827 10.2513 2.3682 10.1397 2.5785 10.1005L7.67374 9.13708C8.03599 9.06866 8.3692 8.89264 8.62988 8.63199C8.89056 8.37134 9.0666 8.03818 9.13503 7.67597L10.0985 2.58134ZM5.49928 18.3341C5.49928 19.3466 4.6784 20.1674 3.6658 20.1674C2.65319 20.1674 1.83232 19.3466 1.83232 18.3341C1.83232 17.3217 2.65319 16.5009 3.6658 16.5009C4.6784 16.5009 5.49928 17.3217 5.49928 18.3341Z"
                          stroke="#427AC6"
                          stroke-width="2"
                          stroke-linecap="round"
                        />
                      </svg>
                    </span>
                    <span class="image-model-head__text">
                      <span class="image-model-head__title"
                        >{$_("chat.messageInput.imageGenTitle")}</span
                      >
                      <span class="image-model-head__sub"
                        >{$_("chat.messageInput.imageGenSubtitle")}</span
                      >
                    </span>
                  </div>

                  {#each imageEntries as entry (entry.provider.key + "/" + entry.model.key)}
                    {@const selected = isModelSelected(entry.model, entry.provider)}
                    <button
                      class="image-model-row"
                      class:image-model-row--selected={selected}
                      type="button"
                      onclick={() => selectModel(entry.provider, entry.model)}
                    >
                      <span class="image-model-row__text">
                        <span class="image-model-row__name"
                          >{entry.model.name}</span
                        >
                      </span>
                      {#if selected}
                        {@render checkMark("image-model-row__check")}
                      {/if}
                    </button>
                  {/each}
                </div>
              {/if}
            </div>
          {/if}

          <!-- ===== Web search ===== -->
          <span
            class="circle-btn-wrap"
            class:circle-btn-wrap--unsupported={!webSearchSupported}
            title={!webSearchSupported ? $_("chat.messageInput.webSearchUnsupported") : undefined}
          >
            <button
              class="circle-btn"
              class:circle-btn--active={effectiveWebSearch}
              class:circle-btn--unsupported={!webSearchSupported}
              type="button"
              onclick={onWebSearchToggle}
              disabled={!webSearchSupported}
              title={webSearchSupported
                ? effectiveWebSearch
                  ? $_("chat.messageInput.disableWebSearch")
                  : $_("chat.messageInput.enableWebSearch")
                : undefined}
              aria-label={!webSearchSupported ? $_("chat.messageInput.webSearchUnsupported") : effectiveWebSearch
                ? $_("chat.messageInput.disableWebSearch")
                : $_("chat.messageInput.enableWebSearch")}
              aria-pressed={effectiveWebSearch}
            >
              <span class="circle-btn__icon">
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="10" />
                  <path d="M2 12h20" />
                  <path
                    d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"
                  />
                </svg>
                {#if !webSearchSupported}
                  <!-- Disabled badge (ENGG-543): a cross in the bottom-right
                       corner makes "this model can't search the web" obvious. -->
                  <span class="circle-btn__badge" aria-hidden="true">
                    <svg
                      width="8"
                      height="8"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="4"
                      stroke-linecap="round"
                    >
                      <line x1="6" y1="6" x2="18" y2="18" />
                      <line x1="18" y1="6" x2="6" y2="18" />
                    </svg>
                  </span>
                {/if}
              </span>
            </button>
          </span>
        </div>

        <!-- Center: Spacer -->
        <div class="bottom-bar-center"></div>

        <!-- Right: Mic and Send -->
        <div class="bottom-bar-right">
          <button
            class="input-btn mic-btn"
            class:recording={isRecording}
            onclick={toggleVoiceInput}
            aria-label={isRecording
              ? $_("chat.messageInput.stopRecording")
              : $_("chat.messageInput.voiceInput")}
            title={isRecording
              ? $_("chat.messageInput.stopRecording")
              : $_("chat.messageInput.voiceInput")}
            {disabled}
          >
            {#if isRecording}
              <!-- Filled circle during recording -->
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="currentColor"
                stroke="none"
              >
                <circle cx="12" cy="12" r="8" />
              </svg>
            {:else}
              <!-- Microphone icon when idle -->
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
              >
                <path
                  d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"
                />
                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                <path d="M12 19v4" />
                <path d="M8 23h8" />
              </svg>
            {/if}
          </button>

          {#if canStop && onStop}
          <button
            class="input-btn send-btn stop-btn"
            onclick={onStop}
            disabled={stopping}
            aria-label={$_("chat.messageInput.stopGenerating")}
            title={$_("chat.messageInput.stopGenerating")}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              <rect width="12" height="12" rx="2" fill="currentColor" />
            </svg>
          </button>
          {:else}
          <button
            class="input-btn send-btn"
            onclick={handleSend}
            disabled={disabled ||
              isUploading ||
              (!modelReady && !noEngineYet) ||
              (!message.trim() && attachedFiles.length === 0)}
            aria-label={isUploading
              ? $_("chat.messageInput.uploading")
              : $_("chat.messageInput.sendMessage")}
            title={isUploading
              ? $_("chat.messageInput.uploading")
              : $_("chat.messageInput.sendMessageTitle")}
          >
            {#if disabled || isUploading}
              <svg
                class="spinner"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
              >
                <circle cx="12" cy="12" r="10" opacity="0.25"></circle>
                <path d="M12 2a10 10 0 0 1 10 10" opacity="0.75"></path>
              </svg>
            {:else}
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="14"
                height="14"
                viewBox="0 0 14 14"
                fill="none"
              >
                <path
                  d="M11.0836 7L6.99982 2.9162L2.91602 7M6.99982 2.9162V11.0838"
                  stroke="white"
                  stroke-width="2"
                  stroke-linecap="round"
                />
              </svg>
            {/if}
          </button>
          {/if}
        </div>
      </div>
    </div>
  </div>
</div>

<!-- API-key reconnect: collect a new key for a connector whose key expired. -->
{#if keyEntryServer}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="key-entry-overlay"
    role="dialog"
    aria-modal="true"
    aria-label={$_("chat.messageInput.connectorKeyTitle", {
      values: { name: keyEntryServer.name },
    })}
    onclick={closeKeyEntry}
    onkeydown={(e) => e.key === "Escape" && closeKeyEntry()}
    tabindex="-1"
  >
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="key-entry-dialog"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <h2 class="key-entry-title">
        {$_("chat.messageInput.connectorKeyTitle", {
          values: { name: keyEntryServer.name },
        })}
      </h2>
      <p class="key-entry-desc">
        {$_("chat.messageInput.connectorKeyDescription")}
      </p>
      <!-- svelte-ignore a11y_autofocus -->
      <input
        class="key-entry-input"
        type="password"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        autofocus
        placeholder={$_("chat.messageInput.connectorKeyPlaceholder")}
        bind:value={keyEntryValue}
        onkeydown={(e) => e.key === "Enter" && submitKeyEntry()}
      />
      <div class="key-entry-actions">
        <button
          type="button"
          class="key-entry-cancel"
          onclick={closeKeyEntry}
          disabled={keyEntrySaving}
        >
          {$_("common.cancel")}
        </button>
        <button
          type="button"
          class="key-entry-save"
          onclick={submitKeyEntry}
          disabled={keyEntrySaving || keyEntryValue.trim().length === 0}
        >
          {keyEntrySaving
            ? $_("chat.messageInput.connectorKeySaving")
            : $_("chat.messageInput.connectorKeySave")}
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- File Preview Modal -->
{#if showFilePreview && currentPreviewFile}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="preview-overlay"
    role="dialog"
    aria-modal="true"
    onclick={closeFilePreview}
    onkeydown={(e) => e.key === "Escape" && closeFilePreview()}
    tabindex="-1"
  >
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="preview-modal"
      role="document"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <div class="preview-header">
        <div class="preview-info">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <path
              d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"
            ></path>
            <polyline points="14,2 14,8 20,8"></polyline>
          </svg>
          <span class="preview-name">{currentPreviewFile.name}</span>
          <span class="preview-size"
            >{formatFileSize(currentPreviewFile.size)}</span
          >
        </div>
        <button
          class="preview-close"
          onclick={closeFilePreview}
          aria-label={$_("chat.messageInput.closePreview")}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
      </div>
      <div class="preview-content">
        <textarea
          class="preview-textarea"
          readonly
          value={filePreviews[currentPreviewFile.name] || ""}
        ></textarea>
      </div>
    </div>
  </div>
{/if}

<!-- Image Preview Modal -->
{#if showImagePreview && currentPreviewImage}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="preview-overlay"
    role="dialog"
    aria-modal="true"
    onclick={closeImagePreview}
    onkeydown={(e) => e.key === "Escape" && closeImagePreview()}
    tabindex="-1"
  >
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="preview-modal image-preview-modal"
      role="document"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <div class="preview-header">
        <div class="preview-info">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
            <circle cx="8.5" cy="8.5" r="1.5"></circle>
            <polyline points="21 15 16 10 5 21"></polyline>
          </svg>
          <span class="preview-name">{currentPreviewImage.file.name}</span>
          <span class="preview-size"
            >{formatFileSize(currentPreviewImage.file.size)}</span
          >
        </div>
        <button
          class="preview-close"
          onclick={closeImagePreview}
          aria-label={$_("chat.messageInput.closePreview")}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
      </div>
      <div class="preview-content image-content">
        <img
          src={currentPreviewImage.url}
          alt={currentPreviewImage.file.name}
          class="preview-image"
        />
      </div>
    </div>
  </div>
{/if}

<style>
  /* ===== Input Area Wrapper ===== */
  .input-area-wrapper {
    display: flex;
    flex-direction: column;
    gap: var(--space-md);
    width: 100%;
    margin: 0 auto;
    position: relative;
  }

  /* Drag & drop overlay */
  .drop-overlay {
    position: absolute;
    inset: 0;
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--glass-radius, 16px);
    border: 2px dashed var(--brand);
    background: color-mix(in oklab, var(--brand) 12%, var(--bg-primary));
    /* Let drag events pass through to the wrapper so enter/leave don't flicker. */
    pointer-events: none;
    animation: dropFadeIn 0.12s ease-out;
  }

  @keyframes dropFadeIn {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  .drop-overlay-inner {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-sm);
    color: var(--brand);
    font-weight: 600;
    text-align: center;
    padding: var(--space-lg);
  }

  .drop-overlay-title {
    font-size: 0.95rem;
  }

  /* Invalid-file error banner */
  .file-error {
    display: flex;
    align-items: center;
    gap: var(--space-sm);
    padding: var(--space-sm) var(--space-md);
    border-radius: var(--radius-md, 10px);
    background: color-mix(
      in oklab,
      var(--error, #dc2626) 12%,
      var(--bg-primary)
    );
    border: 1px solid
      color-mix(in oklab, var(--error, #dc2626) 40%, transparent);
    color: var(--error, #dc2626);
    font-size: 0.85rem;
  }

  .file-error-text {
    flex: 1;
    min-width: 0;
    word-break: break-word;
  }

  .file-error-dismiss {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border: none;
    color: inherit;
    cursor: pointer;
    padding: 2px;
    border-radius: var(--radius-sm, 6px);
    opacity: 0.8;
  }

  .file-error-dismiss:hover {
    opacity: 1;
    background: color-mix(in oklab, var(--error, #dc2626) 18%, transparent);
  }

  /* ===== Main Input Container - Liquid Glass ===== */
  .input-container-main {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 32px;
    position: relative;
    min-height: 112px;
    padding: 16px 20px 12px;
    border: none;
    border-radius: 16px;
    background: var(--gx-card);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    box-shadow:
      inset 0 0 0 1px var(--gx-hair),
      0 4px 20px 0 rgba(15, 23, 42, 0.0392);
    transition: box-shadow 160ms ease;
    cursor: text;
  }

  /* Attachments + textarea share a tighter column; the card's own 32px gap
     stays where the design puts it, between this stack and the toolbar. */
  .composer__stack {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
    /* Anchor for the inline "/" and "@" suggestion popover. */
    position: relative;
  }

  .input-container-main:focus-within {
    box-shadow:
      inset 0 0 0 1px var(--gx-hair-strong),
      0 6px 24px 0 rgba(15, 23, 42, 0.06);
  }

  /* ===== Textarea ===== */
  .chat-input-textarea {
    width: 100%;
    min-height: 20px;
    max-height: 30vh;
    padding: 0;
    border: none !important;
    outline: none !important;
    background: transparent !important;
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    box-shadow: none !important;
    color: var(--gx-slate-900);
    font-family: var(--gx-font-display);
    font-size: 15px;
    line-height: 20px;
    font-weight: 400;
    resize: none;
    overflow-y: hidden;
    transition: color 0.2s ease;
    border-radius: 0;
    position: relative;
    z-index: 1;
  }

  .chat-input-textarea:focus {
    outline: none !important;
    border: none !important;
    box-shadow: none !important;
    background: transparent !important;
  }

  .chat-input-textarea::placeholder {
    color: var(--gx-slate-500);
    opacity: 1;
  }

  .chat-input-textarea:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  /* ===== Floating Bottom Bar ===== */
  .input-bottom-bar {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 32px;
    padding: 0;
    background: transparent;
    gap: var(--space-sm);
    z-index: 2;
    pointer-events: none;
  }

  .bottom-bar-left,
  .bottom-bar-right {
    display: flex;
    align-items: center;
    gap: 6px;
    pointer-events: auto;
  }

  /* The left group may shrink so a long model name can't push the controls
     outside the composer when the artifact panel narrows it (ENGG-543); the
     right group (mic + send) stays fixed. */
  .bottom-bar-left {
    min-width: 0;
    flex-shrink: 1;
  }

  .bottom-bar-right {
    flex-shrink: 0;
  }

  .bottom-bar-center {
    flex: 1;
    min-width: 0;
  }

  /* ===== Input Buttons ===== */
  .input-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: none;
    border-radius: 14px;
    background: transparent;
    color: var(--gx-slate-500);
    cursor: pointer;
    transition: background-color 120ms ease;
    flex-shrink: 0;
    box-shadow: none;
  }

  .input-btn svg {
    width: 15px;
    height: 15px;
  }

  /* the attach button is the only filled circle in the design: 34px,
     rgb(249,250,251) fill, a hairline ring and a darker icon than the rest
     of the toolbar (--gx-slate-600, not --gx-slate-500). */
  .input-btn.plus-btn {
    width: 34px;
    height: 34px;
    border-radius: 17px;
    background: var(--gx-an-field-bg);
    box-shadow: inset 0 0 0 1px var(--gx-hair-strong);
    color: var(--gx-slate-600);
  }

  .input-btn:hover:not(:disabled) {
    background: var(--gx-hover-soft);
    color: var(--gx-slate-500);
    transform: none;
    box-shadow: none;
  }

  .input-btn.plus-btn:hover:not(:disabled) {
    background: var(--gx-hover-soft);
    color: var(--gx-slate-600);
    box-shadow: inset 0 0 0 1px var(--gx-hair-strong);
  }

  .input-btn:active:not(:disabled) {
    transform: scale(0.95);
  }

  .input-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  /* Send Button */
  .input-btn.send-btn {
    width: 32px;
    height: 32px;
    border-radius: 16px;
    background: var(--gx-send);
    color: #fff;
    box-shadow: none;
  }

  .input-btn.send-btn svg {
    width: 16px;
    height: 16px;
  }

  .input-btn.send-btn:hover:not(:disabled) {
    background: var(--gx-send-hover);
    color: #fff;
    transform: none;
    box-shadow: none;
  }

  .input-btn.send-btn:active:not(:disabled) {
    transform: scale(0.96);
  }

  .input-btn.send-btn.stop-btn svg {
    width: 12px;
    height: 12px;
  }

  .input-btn.send-btn:disabled {
    background: var(--gx-hair-strong);
    color: #fff;
    opacity: 0.6;
    box-shadow: none;
  }

  /* Microphone Recording State */
  .input-btn.mic-btn.recording {
    background: linear-gradient(
      135deg,
      rgba(220, 38, 38, 0.15) 0%,
      rgba(185, 28, 28, 0.15) 100%
    );
    color: rgb(220, 38, 38);
    animation: pulse 1.5s ease-in-out infinite;
    box-shadow:
      0 0 0 0 rgba(220, 38, 38, 0.4),
      0 2px 8px rgba(220, 38, 38, 0.25),
      inset 0 1px 0 rgba(255, 255, 255, 0.15);
  }

  .input-btn.mic-btn.recording:hover {
    background: linear-gradient(
      135deg,
      rgba(220, 38, 38, 0.25) 0%,
      rgba(185, 28, 28, 0.25) 100%
    );
    color: rgb(185, 28, 28);
  }

  @keyframes pulse {
    0% {
      box-shadow:
        0 0 0 0 rgba(220, 38, 38, 0.4),
        0 2px 8px rgba(220, 38, 38, 0.25),
        inset 0 1px 0 rgba(255, 255, 255, 0.15);
    }
    50% {
      box-shadow:
        0 0 0 8px rgba(220, 38, 38, 0),
        0 2px 8px rgba(220, 38, 38, 0.35),
        inset 0 1px 0 rgba(255, 255, 255, 0.15);
    }
    100% {
      box-shadow:
        0 0 0 0 rgba(220, 38, 38, 0),
        0 2px 8px rgba(220, 38, 38, 0.25),
        inset 0 1px 0 rgba(255, 255, 255, 0.15);
    }
  }

  /* Recording placeholder style */
  .chat-input-textarea.recording::placeholder {
    color: rgb(220, 38, 38);
    opacity: 0.8;
  }

  /* =====================================================================
     Composer chips + dropdown pickers
     Transcribed from chat-empty-state.html (figma chat/empty-state 159:15193):
     .attach-btn / .chip / .image-pill / .circle-btn and the four
     .dropdown-panel pickers. Values live on the --gx-cx-* token layer in
     app.css so the dark theme remaps in one place.

     Two global rules from app.css fight this design and are reset per element:
       - `button, .btn` sets padding + justify-content: center
       - `button, .btn` sets backdrop-filter: blur(.625rem), which repaints the
         area behind the button and erases hairlines underneath it
     ===================================================================== */

  .dropdown-anchor {
    position: relative;
    display: flex;
    align-items: center;
  }

  /* Only the model picker shrinks (long model names); the other controls keep
     their intrinsic width (ENGG-543). */
  .dropdown-anchor--model {
    min-width: 0;
    flex-shrink: 1;
  }

  /* `.chip.chip--model` (not `.chip--model`) so this beats the later
     `.chip { flex-shrink: 0 }` rule on specificity, letting the model chip
     actually shrink instead of overflowing its collapsed anchor. */
  .chip.chip--model {
    min-width: 0;
    flex-shrink: 1;
  }

  .chip.chip--model .chip__label {
    min-width: 0;
  }

  .dropdown-anchor button {
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }

  /* ---- attach: the only filled circle in the design (34px) ---- */
  .attach-btn {
    width: 34px;
    height: 34px;
    padding: 0;
    border: none;
    border-radius: 17px;
    background: var(--gx-cx-row-hover);
    box-shadow: inset 0 0 0 1px var(--gx-cx-pill-ring);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--gx-slate-600);
    flex-shrink: 0;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .attach-btn:hover:not(:disabled) {
    background: var(--gx-hover-soft);
  }

  .attach-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  /* ---- chip: 26px pill, hairline ring, 5/8/5/10 padding ---- */
  .chip {
    position: relative;
    height: 26px;
    padding: 5px 8px 5px 10px;
    border: none;
    border-radius: 100px;
    background: transparent;
    box-shadow: inset 0 0 0 1px var(--gx-hair-strong);
    display: flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
    color: var(--gx-slate-500);
    cursor: pointer;
    transition:
      background-color 120ms ease,
      box-shadow 120ms ease;
  }

  /* Active-tools dot riding on the top-right of the Tools chip (frame
     2139:21082, "default closed"). The ring matches the composer surface so the
     dot reads as a cut-out badge rather than sitting flat on the border. */
  .chip__dot {
    position: absolute;
    top: -1px;
    right: -1px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--gx-tools-badge);
    box-shadow: 0 0 0 2px var(--gx-card);
    pointer-events: none;
  }

  /* No connector connected — amber, matching the connector "Disconnected" dot. */
  .chip__dot--warning {
    background: var(--gx-cx-warn-dot);
  }

  /* Active-tools count pill (design: "Tools [2]") — a slim 14px pill. */
  .chip__count {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 19px;
    height: 14px;
    padding: 0 5px;
    margin-left: 2px;
    border-radius: 100px;
    background: var(--gx-tools-badge);
    color: #fff;
    font-family: var(--gx-font-display);
    font-weight: 600;
    font-size: 10px;
    line-height: 14px;
  }

  .chip:hover {
    background: var(--gx-hover-soft);
  }

  .chip__label {
    font-family: var(--gx-font-display);
    font-weight: 500;
    font-size: 12px;
    line-height: 16px;
    color: var(--gx-slate-700);
    white-space: nowrap;
    max-width: 160px;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .chip__icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 14px;
    height: 14px;
    flex-shrink: 0;
  }

  .chip__icon :global(svg) {
    width: 14px;
    height: 14px;
    display: block;
  }

  .provider-icon-img {
    width: 14px;
    height: 14px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    object-fit: contain;
  }

  .provider-icon-img :global(svg) {
    width: 14px;
    height: 14px;
    display: block;
  }

  /* ---- image pill: 28px, squarer ring, its own locked state ---- */
  .image-pill {
    height: 28px;
    padding: 6px 12px;
    border: none;
    border-radius: 18px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-cx-pill-ring);
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    color: var(--gx-slate-600);
    cursor: pointer;
    transition:
      background-color 120ms ease,
      box-shadow 120ms ease;
  }

  .image-pill:hover {
    background: var(--gx-hover-soft);
  }

  .image-pill__label {
    font-family: var(--gx-font);
    font-weight: 500;
    font-size: 13px;
    line-height: 100%;
    color: var(--gx-slate-600);
    white-space: nowrap;
  }

  /* Image mode is live: the pill stays lit even with the picker closed. */
  .image-pill--locked,
  .image-pill--locked:hover {
    background: var(--gx-ring-soft);
    box-shadow: inset 0 0 0 1px var(--gx-org-primary-500);
    color: var(--gx-org-primary-500);
  }

  .image-pill--locked .image-pill__label {
    color: var(--gx-org-primary-500);
  }

  /* ---- 28px bare circle: web search ---- */
  .circle-btn {
    width: 28px;
    height: 28px;
    padding: 0;
    border: none;
    border-radius: 14px;
    background: transparent;
    box-shadow: none;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--gx-slate-500);
    flex-shrink: 0;
    cursor: pointer;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    transition:
      background-color 120ms ease,
      color 120ms ease;
  }

  .circle-btn:hover {
    background: var(--gx-hover-soft);
  }

  /* The design draws no on-state for web search, but the toggle needs one. */
  .circle-btn--active,
  .circle-btn--active:hover {
    background: var(--gx-ring-soft);
    color: var(--gx-org-primary-500);
    box-shadow: inset 0 0 0 1px var(--gx-org-primary-500);
  }

  .circle-btn-wrap {
    display: inline-flex;
    flex-shrink: 0;
  }

  .circle-btn-wrap--unsupported {
    cursor: not-allowed;
  }

  .circle-btn-wrap--unsupported > .circle-btn:disabled {
    pointer-events: none;
    background: transparent;
    opacity: 1;
  }

  .circle-btn:disabled {
    cursor: not-allowed;
    background: transparent;
  }

  .circle-btn__icon {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  /* Web search unsupported (ENGG-543): dim the globe and stamp a cross badge in
     its bottom-right corner so the "can't search the web" state reads at a
     glance. The badge sits in a field-coloured disc so it reads over the globe. */
  .circle-btn--unsupported {
    color: var(--gx-slate-400);
  }

  .circle-btn--unsupported:hover {
    background: transparent;
  }

  .circle-btn__badge {
    position: absolute;
    right: -3px;
    bottom: -3px;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 11px;
    height: 11px;
    border-radius: 50%;
    background: var(--gx-an-field-bg, var(--gx-card));
    color: var(--gx-danger);
  }

  .cx-chev {
    flex-shrink: 0;
    transition: transform 150ms ease;
  }

  .cx-chev--open {
    transform: rotate(180deg);
  }

  /* ---- the open trigger, for every anchor ---- */
  .dropdown-anchor.is-open > .chip,
  .dropdown-anchor.is-open > .attach-btn,
  .dropdown-anchor.is-open > .image-pill {
    background: var(--gx-ring-soft);
    box-shadow: inset 0 0 0 1px var(--gx-org-primary-500);
    color: var(--gx-org-primary-500);
  }

  .dropdown-anchor.is-open > .chip .chip__label,
  .dropdown-anchor.is-open > .image-pill .image-pill__label {
    color: var(--gx-org-primary-500);
  }

  .dropdown-anchor.is-open > .chip .chip__dot {
    box-shadow: 0 0 0 2px var(--gx-ring-soft);
  }

  /* =================== panels =================== */
  /* The composer sits at the bottom of the viewport, so every panel opens
     upward. Unlike the static mock these hold real registries, so they get a
     height cap and their own scroll. */
  .dropdown-panel {
    position: absolute;
    bottom: calc(100% + 8px);
    left: 0;
    z-index: 40;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    border-radius: 12px;
    background: var(--gx-card);
    box-shadow:
      inset 0 0 0 1px var(--gx-cx-panel-ring),
      var(--gx-cx-panel-shadow);
    box-sizing: border-box;
    /* --dropdown-max-h is the measured space above the trigger (see
       syncPanelMaxHeight); the calc() is only the pre-measurement fallback. */
    max-height: min(440px, var(--dropdown-max-h, calc(100vh - 160px)));
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  /* One slim scrollbar for every composer menu. Tools and the model picker scroll
     a list inside the panel; the other menus scroll the panel itself. */
  .dropdown-panel::-webkit-scrollbar,
  .model-picker__list::-webkit-scrollbar,
  .tools-menu__list::-webkit-scrollbar {
    width: 4px;
  }

  .dropdown-panel::-webkit-scrollbar-track,
  .model-picker__list::-webkit-scrollbar-track,
  .tools-menu__list::-webkit-scrollbar-track {
    background: transparent;
  }

  .dropdown-panel::-webkit-scrollbar-thumb,
  .model-picker__list::-webkit-scrollbar-thumb,
  .tools-menu__list::-webkit-scrollbar-thumb {
    border-radius: 2px;
    background: var(--gx-scroll-thumb);
  }

  /* Firefox has no ::-webkit-scrollbar. Chrome must not see these: they would
     switch off the rules above. */
  @supports not selector(::-webkit-scrollbar) {
    .dropdown-panel,
    .model-picker__list,
    .tools-menu__list {
      scrollbar-width: thin;
      scrollbar-color: var(--gx-scroll-thumb) transparent;
    }
  }

  .dropdown-anchor.opens-down .dropdown-panel {
    bottom: auto;
    top: calc(100% + 8px);
  }

  .cx-state {
    font-family: var(--gx-font);
    font-size: 12px;
    color: var(--gx-cx-sub);
    padding: 2px 0;
  }

  .cx-state--error {
    color: var(--gx-danger);
  }

  /* Inline empty state: "No connectors yet. Connect apps" — the action reads
     as an inline link (design: grengin-tools-picker, ".tp-empty"), matching
     the skills empty state. */
  .cx-state--empty {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px;
  }
  .cx-link {
    padding: 0;
    border: none;
    background: none;
    font: inherit;
    font-weight: 600;
    color: var(--gx-cx-footer-link);
    cursor: pointer;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    text-decoration: none;
  }
  .cx-link:hover {
    text-decoration: underline;
  }
  .cx-link:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
    border-radius: 3px;
  }

  /* ---- attach menu ---- */
  .attach-menu {
    width: 254px;
  }

  .menu-row {
    display: flex;
    gap: 10px;
    align-items: center;
    padding: 8px 6px;
    border: none;
    border-radius: 6px;
    background: transparent;
    box-shadow: none;
    width: 100%;
    box-sizing: border-box;
    text-align: left;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .menu-row:hover {
    background: var(--gx-cx-row-hover);
  }

  .menu-row__icon {
    display: inline-flex;
    color: var(--gx-slate-600);
    flex-shrink: 0;
  }

  .menu-row__text {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .menu-row__title {
    font-family: var(--gx-font);
    font-weight: 600;
    font-size: 13px;
    color: var(--gx-cx-ink);
  }

  .menu-row__sub {
    font-family: var(--gx-font);
    font-size: 11px;
    color: var(--gx-cx-sub);
  }

  /* ---- model picker ---- */
  /* Like .tools-menu, the scroll lives INSIDE the panel rather than on it, so
     the search field and the "Manage Providers" footer stay put while a long
     registry scrolls between them. */
  .model-picker {
    width: min(460px, calc(100vw - 48px));
    max-height: min(560px, var(--dropdown-max-h, calc(100vh - 160px)));
    gap: 12px;
    overflow: hidden;
  }

  .model-picker__list {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    overflow-y: auto;
    overscroll-behavior: contain;
    /* The slim scrollbar runs in the panel's own padding; its reserved gutter
       keeps the rows lined up with the search field, scrolling or not. */
    scrollbar-gutter: stable;
    margin-inline-end: -8px;
    padding-inline-end: 4px;
  }

  .model-search {
    height: 36px;
    border-radius: 6px;
    background: var(--gx-cx-row-hover);
    box-shadow: inset 0 0 0 1px var(--gx-cx-panel-ring);
    display: flex;
    gap: 8px;
    padding: 0 10px;
    align-items: center;
    color: var(--gx-cx-sub);
    box-sizing: border-box;
    flex-shrink: 0;
  }

  /* app.css gives every input a glass fill, an inner shadow, a blur and a 2px
     focus ring — inside this field wrapper that reads as a doubled ring. */
  .model-search__input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: none;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    padding: 0;
    font-family: var(--gx-font);
    font-size: 13px;
    color: var(--gx-cx-ink);
  }

  .model-search__input:focus {
    background: none;
    box-shadow: none;
    outline: none;
    border: none;
  }

  .model-search__input::placeholder {
    color: var(--gx-cx-sub);
    opacity: 1;
  }

  .model-group {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 0;
  }

  .model-group__label {
    font-family: var(--gx-font);
    font-weight: 700;
    font-size: 11px;
    line-height: 16px;
    color: var(--gx-cx-sub);
    text-transform: uppercase;
    padding: 0;
  }

  .model-row {
    min-height: 32px;
    border: none;
    border-radius: 6px;
    background: transparent;
    box-shadow: none;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 8px 8px 8px 16px;
    box-sizing: border-box;
    text-align: left;
    width: 100%;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .model-row:hover,
  .model-row:focus-visible {
    background: var(--gx-cx-row-hover);
  }

  /* Keyboard focus in the model picker (arrow keys move it row to row). */
  .model-row:focus-visible,
  .model-brand-row:focus-visible,
  .model-legacy-link:focus-visible,
  .model-picker__footer:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: -2px;
  }

  .model-row--selected {
    background: var(--gx-org-primary-tint);
  }

  /* The model text flexes while the price stays aligned at the right edge. */
  .model-row__text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .model-row__name-line {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .model-row__name {
    min-width: 0;
    flex: 0 1 auto;
    font-family: var(--gx-font);
    font-weight: 400;
    font-size: 13px;
    color: var(--gx-cx-ink);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .model-row--selected .model-row__name {
    font-weight: 600;
  }

  /* One-line, already-localized model summary (hidden when the catalog omits it). */
  .model-row__summary {
    max-width: min(100%, 240px);
    color: var(--Blue-Bayoux, var(--color-azure-42-2, #566380));
    font-family: var(--font-family-Font-5, Inter);
    font-size: var(--font-size-12_5, 12.5px);
    font-style: normal;
    font-weight: var(--font-weight-400, 400);
    line-height: var(--line-height-18_75, 18.75px);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .model-row--compact {
    min-height: 32px;
    padding: 7px 8px 7px 16px;
  }

  .model-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: 0 0 auto;
    max-width: 100%;
    font-family: var(--gx-font);
    font-weight: 600;
    font-size: 11px;
    line-height: 14px;
    padding: 2px 6px;
    border-radius: 5px;
    white-space: nowrap;
  }

  .model-badge--specialty {
    color: var(--gx-org-primary-600, var(--gx-org-primary-500));
    background: var(--gx-org-primary-tint);
  }

  .model-badge--specialty[data-specialty="agentic"] {
    background: #FFF0DF;
    color: #7C3E12;
  }

  .model-badge--specialty[data-specialty="reasoning"],
  .model-badge--specialty[data-specialty="fast-cheap"] {
    display: flex;
    width: max-content;
    min-width: 89.25px;
    padding: 3px 8px;
    justify-content: center;
    align-items: center;
    gap: 4px;
    border-radius: var(--corner-radius-7, 7px);
    background: var(--color-grey-95, #EAF0FB);
    color: #3D66AD;
  }

  .model-badge--specialty svg {
    flex-shrink: 0;
  }

  .model-badge--price {
    color: var(--gx-cx-sub);
    background: color-mix(in srgb, currentColor 12%, transparent);
    font-size: 10px;
    line-height: 12px;
    border-radius: 4px;
    text-transform: capitalize;
  }

  .model-badge--price[data-tier="free"] {
    background: #E3F3EB;
    color: #216745;
  }

  .model-badge--price[data-tier="cheap"] {
    background: #DDF5F9;
    color: #0A6576;
  }

  .model-badge--price[data-tier="moderate"] {
    background: #E4EBFB;
    color: #2F539D;
  }

  .model-badge--price[data-tier="expensive"] {
    background: #FDE6D6;
    color: #9A3D0A;
  }

  .model-badge--price[data-tier="premium"] {
    background: #EDE5FA;
    color: #5B39A6;
  }

  .model-badge__dot {
    width: 7px;
    height: 7px;
    flex: 0 0 7px;
    border-radius: 50%;
    background: currentColor;
  }

  .model-brand-row {
    min-height: 36px;
    display: flex;
    gap: 8px;
    padding: 6px 4px;
    align-items: center;
    width: 100%;
    box-sizing: border-box;
    border: none;
    border-radius: 6px;
    background: transparent;
    box-shadow: none;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .model-brand-row:hover,
  .model-brand-row:focus-visible {
    background: var(--gx-cx-row-hover);
  }

  .chev-toggle {
    color: var(--gx-cx-sub);
    flex-shrink: 0;
  }

  /* Real provider icons stand in for the design's letter tiles; the letter
     tile is the fallback when the registry ships no icon. */
  .brand-badge {
    width: 18px;
    height: 18px;
    border-radius: 3px;
    background: var(--gx-cx-ink);
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    font-family: var(--gx-font);
    font-weight: 800;
    font-size: 10px;
    flex-shrink: 0;
  }

  /* Registry icons paint with `fill="currentColor"`, so the icon variant has to
     drop the letter tile's white ink or the logo disappears on the white tile. */
  .brand-badge--icon {
    background: transparent;
    color: var(--gx-cx-ink);
    object-fit: contain;
  }

  .brand-badge--icon :global(svg) {
    width: 18px;
    height: 18px;
    display: block;
  }

  .model-brand-row__name {
    flex-grow: 1;
    font-family: var(--gx-font);
    font-weight: 400;
    font-size: 13px;
    color: var(--gx-cx-ink);
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .model-brand-row__count {
    font-family: var(--gx-font);
    font-size: 12px;
    color: var(--gx-cx-sub);
    flex-shrink: 0;
  }

  .model-brand-row--open .model-brand-row__name {
    font-weight: 600;
  }

  .brand-badge[data-provider="anthropic"] { background: #e85c3a; }
  .brand-badge[data-provider="mistral"] { background: #ff8205; }
  .brand-badge[data-provider="openrouter"] { background: #8338ec; }

  .model-brand-children {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .model-row--child {
    min-height: 54px;
    padding: 7px 8px 7px 16px;
    gap: 8px;
  }

  .model-row--child .model-row__name {
    font-weight: 600;
    font-size: 14px;
  }

  .model-row--child .model-row__name-line {
    flex-wrap: wrap;
    column-gap: 6px;
    row-gap: 3px;
  }

  .model-legacy-link {
    align-self: flex-start;
    margin-left: 16px;
    border: none;
    background: none;
    box-shadow: none;
    padding: 4px 0;
    font-family: var(--gx-font);
    font-size: 12px;
    color: var(--gx-tools-badge);
    text-decoration: underline;
    cursor: pointer;
  }

  /* ---- tools menu ---- */
  /* Slim, flat layout (design: grengin-tools-picker): CONNECTORS and SKILLS
     sit directly in the panel, parted by hairlines, with a single centred
     "+ Manage Skills & Connectors" link. No header, no filled box. Connectors
     and skills scroll together in .tools-menu__list; the footer stays outside
     it, so the link is reachable however long the lists get. */
  .tools-menu {
    width: 340px;
    max-height: min(560px, var(--dropdown-max-h, calc(100vh - 140px)));
    gap: 0;
    overflow: hidden;
  }

  .tools-menu__list {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    /* The slim scrollbar runs in the panel's own padding, clear of the switches. */
    margin-inline-end: -8px;
    padding-inline-end: 12px;
  }

  /* A single hairline divides the two sections and fences off the footer. */
  .tp-divider {
    height: 1px;
    background: var(--gx-cx-panel-ring);
    margin: 12px 0;
    flex-shrink: 0;
  }

  .tools-section-label {
    font-family: var(--gx-font);
    font-weight: 600;
    font-size: 11px;
    letter-spacing: 1px;
    line-height: 14px;
    color: var(--gx-cx-sub);
    text-transform: uppercase;
    flex-shrink: 0;
  }

  .tools-skills,
  .tools-connectors {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .connector-row {
    display: flex;
    gap: 12px;
    align-items: center;
  }

  /* Rounded 34x34 app tile (frame 2139:21082); holds the connector's published
     icon, or a generic plug glyph for custom servers. */
  .connector-tile {
    width: 34px;
    height: 34px;
    border-radius: 8px;
    background: var(--gx-cx-tile-bg);
    color: var(--gx-cx-tile-icon);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    overflow: hidden;
  }

  .connector-tile__img {
    width: 20px;
    height: 20px;
    object-fit: contain;
  }

  .connector-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex-grow: 1;
    min-width: 0;
  }

  .connector-name {
    font-family: var(--gx-font);
    font-weight: 600;
    font-size: 13px;
    color: var(--gx-cx-ink);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .connector-status {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-family: var(--gx-font);
    font-weight: 500;
    font-size: 12px;
  }

  .connector-status--off {
    color: var(--gx-cx-warn-text);
  }

  .connector-dot {
    width: 7px;
    height: 7px;
    border-radius: 4px;
    background: var(--gx-cx-warn-dot);
    flex-shrink: 0;
  }

  /* "Reconnect" pill shown for a disconnected connector in place of the toggle;
     clicking it resumes the OAuth handshake (handleReconnect). */
  .connector-reconnect {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 28px;
    border: 1px solid var(--gx-cx-reconnect-border);
    border-radius: 8px;
    background: var(--gx-cx-reconnect-bg);
    padding: 0 10px;
    font-family: var(--gx-font);
    font-weight: 600;
    font-size: 12px;
    line-height: 1;
    white-space: nowrap;
    color: var(--gx-cx-warn-text);
    cursor: pointer;
    box-shadow: none;
    transition: opacity 120ms ease;
  }

  .connector-reconnect:disabled {
    opacity: 0.6;
    cursor: wait;
  }

  /* Spinner shown inside the Reconnect button while the handshake is in flight. */
  .connector-reconnect__spinner {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    border: 1.5px solid var(--gx-cx-warn-text);
    border-top-color: transparent;
    animation: spin 0.7s linear infinite;
    flex-shrink: 0;
  }

  /* 36x20 track / 16px thumb — same compact switch the skills rows use. */
  .toggle {
    width: 36px;
    height: 20px;
    min-width: 36px;
    border-radius: 10px;
    border: none;
    background: var(--gx-cx-toggle-off);
    display: flex;
    align-items: center;
    justify-content: flex-start;
    padding: 2px;
    box-sizing: border-box;
    flex-shrink: 0;
    cursor: pointer;
    box-shadow: none;
    transition: background-color 120ms ease;
  }

  .toggle::after {
    content: "";
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: #fff;
  }

  .toggle--on {
    background: var(--gx-cx-toggle-on);
    justify-content: flex-end;
  }

  .tools-load-more {
    align-self: center;
    flex-shrink: 0;
    padding: 4px 10px;
    border: none;
    border-radius: 8px;
    background: none;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    font-family: var(--gx-font);
    font-weight: 600;
    font-size: 12px;
    line-height: 16px;
    color: var(--gx-cx-footer-link);
    cursor: pointer;
  }

  .tools-load-more:hover {
    background: var(--gx-cx-tile-bg);
  }

  .tools-load-more:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 1px;
  }

  /* One footer link, shared by the tools menu and the model picker, so
     "Manage connectors" and "Manage Providers" read identically. */
  .tools-menu__footer,
  .model-picker__footer {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    text-align: center;
    padding: 6px 0;
    border: none;
    background: none;
    box-shadow: none;
    font-family: var(--gx-font);
    font-weight: 600;
    font-size: 14px;
    color: var(--gx-cx-footer-link);
    cursor: pointer;
  }

  /* ---- image model picker ---- */
  .image-model-picker {
    width: 290px;
  }

  .image-model-head {
    display: flex;
    gap: 10px;
    align-items: center;
    padding: 8px 8px 6px;
    border-radius: 8px;
    box-shadow: inset 0 0 0 1px var(--gx-cx-panel-ring);
  }

  .image-model-head__icon {
    width: 24px;
    height: 24px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--gx-cx-img-accent);
    flex-shrink: 0;
  }

  .image-model-head__text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .image-model-head__title {
    font-family: var(--gx-font);
    font-weight: 700;
    font-size: 14px;
    color: var(--gx-cx-ink);
  }

  .image-model-head__sub {
    font-family: var(--gx-font);
    font-size: 12px;
    color: var(--gx-cx-sub);
  }

  .image-model-row {
    border: none;
    border-radius: 6px;
    background: transparent;
    box-shadow: none;
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px;
    gap: 10px;
    box-sizing: border-box;
    text-align: left;
    width: 100%;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .image-model-row:hover {
    background: var(--gx-cx-row-hover);
  }

  .image-model-row--selected {
    background: var(--gx-cx-img-tint);
  }

  .image-model-row__text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }

  .image-model-row__name {
    font-family: var(--gx-font);
    font-weight: 400;
    font-size: 13px;
    color: var(--gx-cx-ink);
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .image-model-row--selected .image-model-row__name {
    font-weight: 600;
  }

  .image-model-row__check {
    color: var(--gx-cx-img-accent);
    flex-shrink: 0;
  }

  /* =================== image mode =================== */
  /* The design writes `align-items: flex-start` here and then puts
     `align-self: stretch` on the composer itself; stretching from the parent is
     the same result and stops the card shrink-wrapping to its toolbar when the
     text is short (which clipped it on narrow viewports). */
  .composer-wrap {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    align-self: stretch;
    width: 100%;
    min-width: 0;
  }

  .image-mode-banner {
    height: 32px;
    border-radius: 16px 16px 0 0;
    background: var(--gx-an-blue-label);
    padding: 8px 16px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    align-self: stretch;
    box-sizing: border-box;
  }

  .image-mode-banner__left {
    display: flex;
    gap: 8px;
    align-items: center;
    color: #fff;
    font-family: var(--gx-font);
    font-weight: 600;
    font-size: 12px;
  }

  .image-mode-banner__close {
    display: flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: 0;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    color: #fff;
    cursor: pointer;
    line-height: 1;
    padding: 0;
    width: 16px;
    height: 16px;
    flex-shrink: 0;
  }

  /* The banner owns the top corners while it is up. */
  .input-container-main--image-mode {
    border-radius: 0 0 16px 16px;
  }

  .dropdown-panel--hidden {
    display: none;
  }

  .dropdown-empty {
    padding: 8px 4px;
    font-family: var(--gx-font);
    font-size: 12px;
    color: var(--gx-cx-sub);
    text-align: center;
  }

  .dropdown-loading,
  .dropdown-error {
    padding: var(--space-lg);
    text-align: center;
    color: var(--text-secondary);
    font-size: 0.875rem;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-sm);
  }

  .dropdown-error {
    color: var(--brand-red);
    flex-direction: column;
  }

  .dropdown-retry {
    appearance: none;
    border: 1px solid var(--glass-stroke-dark);
    background: transparent;
    color: var(--text-primary);
    font-family: var(--gx-font);
    font-size: 0.8125rem;
    padding: 0.25rem 0.75rem;
    border-radius: 999px;
    cursor: pointer;
  }

  .dropdown-retry:hover {
    background: var(--glass-stroke-dark);
  }

  .loading-spinner {
    width: 1rem;
    height: 1rem;
    border: 2px solid var(--glass-stroke-dark);
    border-top-color: var(--brand);
    border-radius: 50%;
    animation: spin 1s linear infinite;
  }

  /* Loading indicator inside the model chip while the registry resolves. */
  .chip__spinner {
    display: inline-block;
    width: 14px;
    height: 14px;
    border: 2px solid var(--glass-stroke-dark);
    border-top-color: var(--brand);
    border-radius: 50%;
    animation: spin 1s linear infinite;
  }

  /* ===== File Attachments ===== */
  /* ===== Pending attachments =====
     The design draws one attachment vocabulary (chat-empty-state.html
     ".attachment-grid"): a 130x100 tile at 12px radius for an image, a 220x60
     card for anything else. The composer reuses those exact metrics so the
     preview and the sent turn are the same object. */
  .pending-attachments {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    width: 100%;
    min-width: 0;
  }

  .pending-attachment {
    position: relative;
    flex-shrink: 0;
    transition:
      opacity 160ms ease,
      box-shadow 160ms ease;
  }

  .pending-attachment--uploading {
    opacity: 0.7;
  }

  /* ---- image: the design's ".att-image" tile ---- */
  .pending-attachment--image {
    width: 130px;
    height: 100px;
    border-radius: 12px;
    overflow: hidden;
    background: linear-gradient(
      127.6deg,
      var(--gx-tx-att-img-from) 0%,
      var(--gx-tx-att-img-to) 100%
    );
  }

  .pending-attachment__thumb {
    display: block;
    width: 100%;
    height: 100%;
    padding: 0;
    border: none;
    background: transparent;
    cursor: pointer;
  }

  .pending-attachment__thumb:focus-visible {
    outline: 2px solid var(--gx-nav-accent);
    outline-offset: -2px;
  }

  .pending-attachment__image {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .pending-attachment__placeholder {
    display: flex;
    width: 100%;
    height: 100%;
    align-items: center;
    justify-content: center;
    color: rgba(255, 255, 255, 0.85);
  }

  /* ---- video: the design's ".att-video" tile ---- */
  .pending-attachment--video {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 130px;
    height: 100px;
    border-radius: 12px;
    overflow: hidden;
    background: linear-gradient(
      127.6deg,
      var(--gx-tx-att-vid-from) 0%,
      var(--gx-tx-att-vid-to) 100%
    );
  }

  .pending-attachment__poster {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .pending-attachment__play {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    border-radius: 17px;
    background: #fff;
    box-shadow: 0 2px 6px 0 rgba(0, 0, 0, 0.149);
    color: rgb(28, 41, 56);
    flex-shrink: 0;
  }

  .pending-attachment__duration {
    position: absolute;
    z-index: 1;
    inset-inline-end: 6px;
    bottom: 6px;
    border-radius: 4px;
    background: rgba(0, 0, 0, 0.702);
    padding: 2px 4px;
    font-family: var(--gx-font);
    font-weight: 700;
    font-size: 10px;
    line-height: 12px;
    color: #fff;
  }

  /* ---- file: the design's ".att-file" card ---- */
  .pending-attachment--file {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 220px;
    height: 60px;
    box-sizing: border-box;
    padding: 12px 12px 12px 12px;
    border-radius: 12px;
    background: var(--gx-card);
    box-shadow:
      inset 0 0 0 1px var(--gx-tx-chip-ring),
      0 2px 8px 0 rgba(0, 0, 0, 0.0392);
  }

  .pending-attachment--file.pending-attachment--failed {
    box-shadow: inset 0 0 0 1px var(--gx-danger);
  }

  .pending-attachment__open {
    display: flex;
    align-items: center;
    gap: 12px;
    flex: 1;
    min-width: 0;
    padding: 0;
    border: none;
    background: transparent;
    cursor: pointer;
    text-align: start;
  }

  .pending-attachment__open:focus-visible {
    outline: 2px solid var(--gx-nav-accent);
    outline-offset: 2px;
    border-radius: 8px;
  }

  .pending-attachment__icon {
    display: flex;
    width: 36px;
    height: 36px;
    align-items: center;
    justify-content: center;
    border-radius: 8px;
    background: var(--gx-tx-file-icon-bg);
    color: var(--gx-danger);
    flex-shrink: 0;
  }

  .pending-attachment__text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .pending-attachment__name {
    font-family: var(--gx-font);
    font-weight: 700;
    font-size: 12px;
    line-height: 15px;
    color: var(--gx-tx-ink);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Doubles as the status line: size normally, "Uploading…"/"Failed" while the
     upload is in flight, so a file card never needs a second row. */
  .pending-attachment__size {
    font-family: var(--gx-font);
    font-size: 11px;
    line-height: 14px;
    color: var(--gx-org-slate-350);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .pending-attachment--failed .pending-attachment__size {
    color: var(--gx-danger);
  }

  /* ---- remove: the design's ".att-file__dl" slot on a card, a floating
     control over a tile ---- */
  .pending-attachment__remove {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: none;
    cursor: pointer;
    flex-shrink: 0;
    transition:
      background-color 120ms ease,
      color 120ms ease,
      opacity 120ms ease;
  }

  .pending-attachment__remove--inline {
    margin-inline-start: auto;
    width: 20px;
    height: 20px;
    border-radius: 10px;
    background: transparent;
    color: var(--gx-org-slate-350);
  }

  .pending-attachment__remove--inline:hover {
    background: var(--gx-danger-soft);
    color: var(--gx-danger);
  }

  /* Over an image there is no card edge to sit on, so the control carries its
     own scrim. Always visible on touch, where there is no hover. */
  .pending-attachment--image .pending-attachment__remove,
  .pending-attachment--video .pending-attachment__remove {
    position: absolute;
    top: 6px;
    inset-inline-end: 6px;
    width: 20px;
    height: 20px;
    border-radius: 10px;
    background: rgba(14, 24, 40, 0.72);
    color: #fff;
    opacity: 0;
  }

  .pending-attachment--image:hover .pending-attachment__remove,
  .pending-attachment--image .pending-attachment__remove:focus-visible,
  .pending-attachment--video:hover .pending-attachment__remove,
  .pending-attachment--video .pending-attachment__remove:focus-visible {
    opacity: 1;
  }

  @media (hover: none) {
    .pending-attachment--image .pending-attachment__remove,
    .pending-attachment--video .pending-attachment__remove {
      opacity: 1;
    }
  }

  .pending-attachment__remove:focus-visible {
    outline: 2px solid var(--gx-nav-accent);
    outline-offset: 2px;
  }

  /* ---- upload status ---- */
  .pending-attachment__badge {
    position: absolute;
    left: 6px;
    bottom: 6px;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border-radius: 10px;
    background: rgba(14, 24, 40, 0.72);
    font-size: 11px;
    line-height: 1;
    color: #fff;
  }

  .pending-attachment__badge--done {
    background: var(--gx-send);
  }

  .pending-attachment__badge--failed {
    background: var(--gx-danger);
  }

  .pending-attachment__check {
    flex-shrink: 0;
    font-size: 12px;
    line-height: 1;
    color: var(--gx-send);
  }

  .pending-attachment__spinner {
    flex-shrink: 0;
    width: 12px;
    height: 12px;
    border: 1.5px solid rgba(var(--brand-rgb), 0.15);
    border-top-color: var(--brand);
    border-radius: 50%;
    animation: pill-spin 0.7s linear infinite;
  }

  .pending-attachment__badge .pending-attachment__spinner {
    border-color: rgba(255, 255, 255, 0.3);
    border-top-color: #fff;
  }

  @keyframes pill-spin {
    to {
      transform: rotate(360deg);
    }
  }

  /* ===== Preview Modal ===== */
  .preview-overlay {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background: rgba(0, 0, 0, 0.6);
    backdrop-filter: blur(4px);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1000;
  }

  .key-entry-overlay {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.6);
    backdrop-filter: blur(4px);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1100;
  }

  .key-entry-dialog {
    background: var(--bg-primary, var(--surface-elevated));
    border: 1px solid var(--glass-stroke-dark, var(--glass-stroke-light));
    border-radius: var(--radius-lg, 0.75rem);
    box-shadow: var(--glass-shadow-emphasis);
    width: min(90vw, 26rem);
    padding: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .key-entry-title {
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--text-primary);
    margin: 0;
  }

  .key-entry-desc {
    font-size: 0.8125rem;
    color: var(--text-secondary);
    line-height: 1.5;
    margin: 0;
  }

  .key-entry-input {
    width: 100%;
    box-sizing: border-box;
    padding: 0.5rem 0.75rem;
    border: 1px solid var(--glass-stroke-light);
    border-radius: 0.5rem;
    background: var(--surface-subtle, transparent);
    color: var(--text-primary);
    font-size: 0.875rem;
  }

  .key-entry-input:focus-visible {
    outline: 2px solid var(--brand);
    outline-offset: 1px;
  }

  .key-entry-actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-top: 0.25rem;
  }

  .key-entry-cancel,
  .key-entry-save {
    padding: 0.5rem 1rem;
    border-radius: 0.5rem;
    font-size: 0.8125rem;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid transparent;
  }

  .key-entry-cancel {
    background: transparent;
    border-color: var(--glass-stroke-light);
    color: var(--text-secondary);
  }

  .key-entry-cancel:hover:not(:disabled) {
    background: var(--surface-subtle);
    color: var(--text-primary);
  }

  .key-entry-save {
    background: var(--brand);
    color: white;
  }

  .key-entry-save:hover:not(:disabled) {
    background: var(--brand-hover);
  }

  .key-entry-cancel:disabled,
  .key-entry-save:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .preview-modal {
    background: var(--bg-primary);
    border: 1px solid var(--glass-stroke-dark);
    border-radius: var(--radius-lg);
    box-shadow: var(--glass-shadow-emphasis);
    width: 90vw;
    max-width: 800px;
    max-height: 80vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .image-preview-modal {
    max-width: 900px;
    max-height: 90vh;
  }

  .preview-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--space-md) var(--space-xl);
    border-bottom: 1px solid var(--glass-stroke-dark);
    background: var(--btn-secondary);
  }

  .preview-info {
    display: flex;
    align-items: center;
    gap: var(--space-md);
    flex: 1;
    color: var(--text-secondary);
    min-width: 0;
  }

  .preview-name {
    font-weight: 600;
    color: var(--text-primary);
    font-size: 0.875rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .preview-size {
    font-size: 0.75rem;
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  .preview-close {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    border-radius: var(--radius-sm);
    transition: all 0.15s ease;
  }

  .preview-close:hover {
    background: var(--btn-tertiary);
    color: var(--text-primary);
  }

  .preview-content {
    flex: 1;
    padding: var(--space-lg);
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }

  .preview-textarea {
    flex: 1;
    width: 100%;
    min-height: 300px;
    padding: var(--space-lg);
    border: 1px solid var(--glass-stroke-dark);
    border-radius: var(--radius-sm);
    background: var(--btn-secondary);
    font-family: "SF Mono", Monaco, Menlo, monospace;
    font-size: 0.8125rem;
    line-height: 1.6;
    resize: none;
    outline: none;
    color: var(--text-primary);
    overflow-y: auto;
  }

  .image-content {
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--btn-secondary);
  }

  .preview-image {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    border-radius: var(--radius-sm);
  }

  /* ===== Animations ===== */
  @keyframes spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }

  .spinner {
    animation: spin 1s linear infinite;
  }

  /* ===== Responsive ===== */
  @media (max-width: 768px) {
    .input-area-wrapper {
      max-width: 100%;
    }

    .chat-input-textarea {
      font-size: 1rem; /* Prevent iOS zoom */
    }

    /* Below the design width the toolbar runs out of room, so the chips shed
       their labels and the panels stop being 360px wide. */
    .chip__label,
    .image-pill__label {
      display: none;
    }

    .chip {
      padding: 5px 8px;
      gap: 4px;
    }

    .image-pill {
      padding: 6px 8px;
      gap: 4px;
    }

    .cx-chev {
      display: none;
    }

    .dropdown-panel,
    .tools-menu {
      max-height: min(360px, var(--dropdown-max-h, calc(100vh - 200px)));
    }

    .model-picker,
    .tools-menu,
    .image-model-picker,
    .attach-menu {
      width: min(320px, calc(100vw - 48px));
    }

    .attach-btn {
      width: 30px;
      height: 30px;
      border-radius: 15px;
    }

    .input-btn {
      width: 1.625rem;
      height: 1.625rem;
    }

    .input-btn svg {
      width: 12px;
      height: 12px;
    }
  }

  @media (max-width: 480px) {
    .input-btn {
      width: 1.5rem;
      height: 1.5rem;
    }

    .input-btn svg {
      width: 11px;
      height: 11px;
    }

    /* Narrow viewports: shrink the tile and let a file card take the row. */
    .pending-attachment--image,
    .pending-attachment--video {
      width: 104px;
      height: 80px;
    }

    .pending-attachment--file {
      width: 100%;
      max-width: 220px;
    }
  }
</style>
