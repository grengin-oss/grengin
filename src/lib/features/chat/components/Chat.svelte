<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import { onMount, tick } from "svelte";
  import { pollConversation } from "../conversationPolling";
  import ChatMessage from "./ChatMessage.svelte";
  import MessageInput from "./MessageInput.svelte";
  import TypingIndicator from "./TypingIndicator.svelte";
  import ArtifactPanel from "./ArtifactPanel.svelte";
  import MessageScrollNavigator from "./MessageScrollNavigator.svelte";
  import UsageMeter from "./UsageMeter.svelte";
  import BudgetBanner from "./BudgetBanner.svelte";
  import {
    getMyBudget,
    requestBudgetRaise,
    type MyBudgetStatus,
  } from "../../../api/budget";
  import { streamedToItems, type ArtifactItem, type StreamedArtifact } from "../artifacts";
  import { resolveToolPrompt } from "../toolPromptState";
  import type {
    MergedToolResult,
    ToolCall,
    ToolResult,
    WebSearchResult,
  } from "../../../types/toolCall";
  import type {
    BudgetWarningMessage,
    ChatMessage as ChatMessageType,
    McpAuthRequest,
  } from "../../../types/chat";
  import {
    sendMessage,
    editMessageStream,
    regenerateMessageStream,
    switchBranch,
    cancelMessageStream,
    respondToolDecision,
    respondElicitation,
    getConversation,
    getChatToolsServers,
    setChatToolPreference,
    reconnectReplyStream,
    ReplayUnavailableError,
    type UploadedFile,
    type ChatStreamCallbacks,
    type ToolDecision,
    type ElicitationDecision,
  } from "../../../api/chatApi";
  import type {
    ProviderInfo,
    ModelInfo,
    SpecialtyInfo,
    PriceTierInfo,
    GlobalAttachments,
  } from "../../../api/models";
  import { getModels, isImageModel, isSelectableChatModel, findModel, modelMissesEarlierFiles } from "../../../api/models";
  import {
    APP_EVENTS,
    type SelectModelDetail,
  } from "../../shortcuts/shortcuts.svelte.js";
  import {
    persistLastUsedModel,
    readLastUsedModel,
    resolveDefaultModel,
    type StoredModelPreference,
  } from "../modelPreferences";
  import { toast } from "../../../components/Toaster.svelte";
  import {
    ChatGeneration,
    chatGenerations,
    createGeneration,
    removeGeneration,
    findGeneration,
    makeDraftKey,
  } from "../chatStreams.svelte";
  import type { MCPServer } from "../../../admin/types.js";
  import type { ChatToolEntry } from "../../../types/integrations.js";
  import { getMcpServers } from "../../../api/admin/mcpServers.js";
  import { setPageTitle } from "../../../utils/pageTitle";
  import {
    linkProjectToConversation,
    getProjectDetail,
  } from "../../../api/projectsApi";
  import { linkSkill } from "../../../api/skills.js";
  import { navigate } from "svelte-routing";
  import { _, locale } from "svelte-i18n";
  import { get } from "svelte/store";
  import { ApiError } from "../../../api/client";
  import { getUser } from "../../auth/state.svelte.js";
  import { getLocalizedError } from "../../../utils/errorLocalization";
  import {
    setChatTopBar,
    clearChatTopBar,
  } from "../../../components/layout/index.js";

  // The top bar renders the conversation title and a status badge; both are
  // facts this page already holds, so they are published rather than refetched.
  let chatVisibility = $state<"team" | "private" | null>(null);

  $effect(() => {
    setChatTopBar({
      title: conversationTitle,
      // A model is "approved" when it resolves in the permitted model list the
      // org exposes; while that list is still loading we assert nothing.
      approvedModel: loadingModels
        ? null
        : providers.length > 0
          ? !!findModel(providers, selectedModel, selectedProvider)
          : null,
      visibility: chatVisibility,
    });
  });

  // Leave the bar with nothing to show once the chat page goes away.
  $effect(() => {
    return () => clearChatTopBar();
  });

  // Suggestion cards from the empty-state design. Clicking one drops its prompt
  // into the composer instead of sending, so the user can edit before sending.
  // Empty-state card glyphs: bar chart, spark, verified check. All three are
  // 18x18 with a 1.5 round stroke, so only the path data differs — the shared
  // svg/stroke attributes live in the markup and the tile supplies the colour
  // through `currentColor` (".sug-card__icon" sets --gx-org-brand-alt).
  const SUGGESTION_ICONS = {
    synthesize: "M3.74951 15.75V11.25M9.00011 15.75V2.25M14.2507 15.75V6.75",
    brainstorm:
      "M2.59928 10.3853C2.71948 10.4607 2.85861 10.5005 3.00052 10.5H8.24993C8.37123 10.4997 8.49082 10.5287 8.59844 10.5847C8.70605 10.6407 8.79848 10.7219 8.86779 10.8215C8.93711 10.9211 8.98124 11.036 8.9964 11.1563C9.01157 11.2767 8.99731 11.399 8.95485 11.5126L7.51501 16.0279C7.49246 16.1099 7.49845 16.1971 7.53201 16.2753C7.56557 16.3535 7.6247 16.4179 7.6997 16.458C7.77469 16.4981 7.8611 16.5116 7.94473 16.4961C8.02836 16.4806 8.10425 16.4372 8.15994 16.3729L15.5841 8.72244C15.6735 8.61222 15.7298 8.47888 15.7465 8.33793C15.7631 8.19697 15.7394 8.05418 15.6782 7.92615C15.6169 7.79812 15.5206 7.6901 15.4004 7.61464C15.2802 7.53918 15.1411 7.49939 14.9992 7.49987H9.74976C9.62846 7.50026 9.50887 7.47122 9.40126 7.41523C9.29364 7.35925 9.20122 7.27799 9.1319 7.17842C9.06259 7.07885 9.01845 6.96396 9.00329 6.84359C8.98813 6.72321 9.00239 6.60096 9.04484 6.48731L10.4847 1.97204C10.5072 1.89002 10.5012 1.80277 10.4677 1.72461C10.4341 1.64644 10.375 1.58201 10.3 1.54189C10.225 1.50177 10.1386 1.48834 10.055 1.50381C9.97133 1.51928 9.89544 1.56273 9.83975 1.62702L2.41559 9.27747C2.32618 9.3877 2.26988 9.52104 2.25323 9.66199C2.23658 9.80295 2.26025 9.94573 2.32151 10.0738C2.38276 10.2018 2.47909 10.3098 2.59928 10.3853Z",
    facts:
      "M16.35 7.50011C16.6925 9.18109 16.4484 10.9287 15.6584 12.4515C14.8683 13.9742 13.5801 15.1802 12.0086 15.8681C10.4371 16.5561 8.67719 16.6845 7.02244 16.2319C5.3677 15.7793 3.91811 14.7732 2.91543 13.3812C1.91274 11.9892 1.41756 10.2955 1.51247 8.58265C1.60737 6.86977 2.28663 5.24118 3.43696 3.96849C4.58729 2.6958 6.13916 1.85594 7.83377 1.58895C9.52838 1.32197 11.2633 1.64401 12.7492 2.50136M6.74951 8.24976L8.99951 10.4998L16.4995 2.99976",
  } as const;

  let suggestionCards = $derived(
    (["synthesize", "brainstorm", "facts"] as const).map((id) => ({
      id,
      icon: SUGGESTION_ICONS[id],
      title: $_(`chat.emptyState.suggestions.${id}.title`),
      body: $_(`chat.emptyState.suggestions.${id}.body`),
      prompt: $_(`chat.emptyState.suggestions.${id}.prompt`),
    })),
  );

  // The transcript of the conversation ON SCREEN (history loaded from the
  // server). A still-streaming turn is NOT kept here — it lives in its
  // per-conversation generation entry and is overlaid via `visibleMessages`, so
  // a reply streaming in a background chat can never paint into this one.
  let messages = $state<ChatMessageType[]>([]);
  // A failure from LOADING a conversation (not from a stream). Stream failures
  // live on the generation entry; `error` below merges the two for the view.
  let loadError = $state<ApiError | null>(null);
  // Identifies the brand-new chat currently on screen before it has a server id,
  // so a reply that finishes after the user starts another new chat is matched
  // to the chat it was sent from — not whatever new chat is now on screen.
  let currentDraftKey = $state<string>(makeDraftKey());
  // Mid-stream connection drops auto-reconnect once before falling back to a
  // manual Retry. The per-turn budget and the "this turn died from a transport
  // interruption" flag live on each generation entry (see chatStreams), so a
  // background chat reconnects its OWN turn, not whatever chat is on screen.
  const MAX_STREAM_AUTO_RETRIES = 1;
  let conversationId = $state<string | null>(null);
  // Title of the open conversation — mirrored into the browser tab title.
  let conversationTitle = $state<string | null>(null);

  // The streaming turn (if any) for the conversation on screen. Everything the
  // view shows about "is a reply happening here" is derived from this one entry,
  // so other chats' replies — which have their own entries — never leak in.
  let activeEntry = $derived(findGeneration(conversationId, currentDraftKey));
  // Composer/Stop/typing/error for the CURRENT chat only. A reply streaming in a
  // different chat leaves these false/null here, so its composer stays usable.
  const serverAssistant = $derived([...messages].reverse().find((message) => message.role === "assistant"));
  const pollingMessageId = $derived(!activeEntry?.isLoading && serverAssistant?.generating ? serverAssistant.id : null);
  let pollingStopId = $state<string | null>(null);
  let conversationLoadVersion = 0;
  let disposed = false;
  $effect(() => {
    const id = conversationId;
    const messageId = pollingMessageId;
    if (!id || !messageId) return;
    return pollConversation({
      fetch: (signal) => getConversation(id, signal),
      apply: (conversation) => {
        if (disposed || conversationId !== id || activeEntry?.isLoading) return false;
        messages = mapServerMessages(conversation);
        applyConversationTotals(conversation);
        if (autoScrollEnabled) void scrollToBottom(false);
        const latest = [...messages].reverse().find((message) => message.role === "assistant");
        if (!latest?.generating) {
          pollingStopId = null;
          restoreArtifactStream(id);
        }
        return !!latest?.generating;
      },
    });
  });

  // Reconnect to a reply that was still generating when the conversation loaded
  // (ENGG-544 §1): replay it live via GET /chat/stream/{id}/events through the
  // shared streaming machinery, rather than only polling. Runs once per
  // assistant message id; a 404 ends it cleanly and the polling effect above
  // takes over. Skipped while a live turn (a send) already owns this chat.
  const reconnectedReplies = new Set<string>();
  $effect(() => {
    const id = conversationId;
    const assistant = serverAssistant;
    if (!id || !assistant?.generating || activeEntry) return;
    if (reconnectedReplies.has(assistant.id)) return;
    reconnectedReplies.add(assistant.id);
    void reconnectToGeneratingReply(id, assistant.id);
  });

  let isLoading = $derived((activeEntry?.isLoading ?? false) || !!pollingMessageId);
  let isTyping = $derived((activeEntry?.isTyping ?? false) || (!!pollingMessageId && !serverAssistant?.content && !serverAssistant?.artifacts?.length && !serverAssistant?.toolCalls?.length));
  let autoReconnecting = $derived(activeEntry?.autoReconnecting ?? false);
  let isStopping = $derived((activeEntry?.isStopping ?? false) || (!!pollingMessageId && pollingStopId === pollingMessageId));
  let currentStreamingMessage = $derived(activeEntry?.streamingMessage ?? null);
  // A load failure wins (it tore the view down); otherwise show this chat's own
  // stream error. A stream error on a background chat never surfaces here.
  let error = $derived(loadError ?? activeEntry?.error ?? null);
  // The Stop button belongs to the chat whose reply is streaming, so it is
  // offered whenever this chat has a live generation.
  let canStopGeneration = $derived(
    (!!activeEntry && activeEntry.isLoading && !activeEntry.stopRequested) || (!!pollingMessageId && pollingStopId !== pollingMessageId),
  );

  // What the transcript renders: this chat's loaded history with its live
  // streaming turn (user + assistant bubbles) overlaid. For a background chat
  // `activeEntry` is undefined here, so nothing is overlaid.
  let visibleMessages = $derived.by<ChatMessageType[]>(() => {
    const entry = activeEntry;
    if (!entry?.isLoading && pollingMessageId) return messages.filter((m) => m.id !== pollingMessageId || m.content || m.artifacts?.length || m.toolCalls?.length || m.toolsResults?.length);
    if (!entry) return messages;
    let list = messages;
    // The user's message shows as soon as the turn starts; the assistant bubble
    // appears once it has something to show (`visible`).
    const user = entry.userMessage;
    if (user && !list.some((m) => m.id === user.id)) list = [...list, user];
    if (entry.visible && entry.streamingMessage) {
      const assistant = entry.streamingMessage;
      const idx = list.findIndex((m) => m.id === assistant.id);
      list =
        idx >= 0
          ? list.map((m) => (m.id === assistant.id ? assistant : m))
          : [...list, assistant];
    }
    return list;
  });

  // Dismiss the error banner for the chat on screen (a load failure or this
  // chat's own stream error).
  function dismissError() {
    loadError = null;
    if (activeEntry) {
      activeEntry.error = null;
      // Drop a finished/errored entry so it stops driving this chat's view.
      if (!activeEntry.isLoading) removeGeneration(activeEntry);
    }
  }

  // True when `generation` is the turn for the conversation on screen — the only
  // case in which a stream may touch the visible transcript, scroll or totals.
  function isCurrentGeneration(generation: ChatGeneration): boolean {
    return generation.conversationId
      ? generation.conversationId === conversationId
      : generation.key === currentDraftKey && conversationId === null;
  }

  // Fold a finished turn into the visible transcript, but only for the chat on
  // screen — a background chat isn't loaded here, and the server already has the
  // persisted turn for when the user navigates back to it.
  function commitGeneration(generation: ChatGeneration): void {
    if (!isCurrentGeneration(generation)) return;
    const assistant = generation.streamingMessage;
    if (!assistant) return;
    let list = messages;
    const user = generation.userMessage;
    if (user && !list.some((m) => m.id === user.id)) list = [...list, user];
    const idx = list.findIndex((m) => m.id === assistant.id);
    messages =
      idx >= 0
        ? list.map((m) => (m.id === assistant.id ? assistant : m))
        : [...list, assistant];
  }

  // Live usage meter: this conversation's running cost/tokens, refreshed after
  // each turn, shown alongside context-window usage.
  let conversationCost = $state(0);
  let conversationTokens = $state(0);

  // The signed-in user's department budget (GET /me/budget), when one is configured. Drives the
  // meter's budget section/pill and the banner above the composer. Refreshed on open and after each
  // turn finishes, since spend only changes at turn end (or when an admin edits the budget).
  let budget = $state<MyBudgetStatus | null>(null);
  let budgetRequesting = $state(false);

  async function refreshBudget() {
    try {
      budget = await getMyBudget();
    } catch {
      // Non-fatal: the meter simply falls back to spend + context usage.
    }
  }

  async function handleRequestBudgetRaise() {
    if (budgetRequesting) return;
    budgetRequesting = true;
    try {
      const result = await requestBudgetRaise();
      if (!result.already_requested && result.notified === 0) {
        toast.error($_("chat.usage.raiseNobody"));
        return;
      }
      toast.success(
        $_(
          result.already_requested
            ? "chat.usage.raiseAlready"
            : "chat.usage.raiseSent",
        ),
      );
    } catch {
      toast.error($_("chat.usage.raiseFailed"));
    } finally {
      budgetRequesting = false;
    }
  }

  // Seed the running per-conversation totals from a freshly fetched conversation.
  function applyConversationTotals(conv: { total_cost?: number; total_tokens?: number } | null) {
    conversationCost = conv?.total_cost ?? 0;
    conversationTokens = conv?.total_tokens ?? 0;
  }
  // Track if we're still loading the initial conversation
  let isLoadingConversation = $state(
    typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).has("chatId"),
  );
  // A version switch is in flight. Unlike `isLoadingConversation`, this does NOT
  // tear the view down — it only disables the switchers to block double-clicks
  // while the branch call resolves (ENGG-459).
  let isSwitchingVersion = $state(false);
  let messagesContainer = $state<HTMLDivElement | undefined>(undefined);
  let messageInput = $state<MessageInput | undefined>(undefined);
  let autoScrollEnabled = true;

  // The most recent assistant turn in the transcript (ENGG-510). Its action row
  // is pinned open on every screen size, and when a new answer finishes the open
  // row moves to it. Streaming turns still count — the row stays hidden while
  // streaming, so pinning the id early costs nothing.
  const lastAssistantId = $derived(
    visibleMessages.reduce<string | null>(
      (last, m) => (m.role === "assistant" ? m.id : last),
      null,
    ),
  );
  // Controls the floating "jump to latest" button — shown when the reader has
  // scrolled meaningfully up from the bottom of the transcript.
  let showScrollToBottom = $state(false);
  // While a click-to-bottom smooth scroll is animating, keep the button hidden
  // so it doesn't flicker back on as the scroll passes through the "scrolled up"
  // zone. Holds a timestamp (ms) until which the button stays suppressed.
  let suppressScrollBtnUntil = 0;
  // Tears down the in-flight "pin to bottom while a conversation settles" run.
  let stopPinToBottom: (() => void) | null = null;

  /*
   * The Stop button acts on the current chat's generation entry. The server
   * cancels by assistant message id, which only exists once `message_start`
   * arrives, so a stop pressed earlier is remembered and sent from there. The
   * server then emits `cancelled` + `done` and closes the stream; if it has not
   * closed within STOP_ABORT_FALLBACK_MS the request is aborted locally. Each
   * chat has its own entry, so every streaming chat keeps a working Stop button.
   */
  const STOP_ABORT_FALLBACK_MS = 5000;

  // Register a generation under `key`, bound to the conversation it belongs to
  // (null for a brand-new chat until the `conversation` event names it). Any
  // prior finished/errored entry for the same key or conversation is dropped
  // first, so there is only ever one generation per chat.
  function beginGeneration(
    key: string,
    conversationIdForGeneration: string | null,
  ): ChatGeneration {
    if (conversationIdForGeneration) {
      for (const existing of chatGenerations.values()) {
        if (existing.conversationId === conversationIdForGeneration) {
          removeGeneration(existing);
        }
      }
    }
    const existingForKey = chatGenerations.get(key);
    if (existingForKey) removeGeneration(existingForKey);
    return createGeneration(key, conversationIdForGeneration);
  }

  function endGeneration(generation: ChatGeneration) {
    clearTimeout(generation.abortTimer);
    removeGeneration(generation);
  }

  function requestServerCancel(generation: ChatGeneration) {
    if (!generation.messageId) return;
    cancelMessageStream(generation.messageId).catch(() =>
      generation.controller.abort(),
    );
  }

  async function handleStopGeneration() {
    if (pollingMessageId) {
      const id = pollingMessageId;
      if (pollingStopId === id) return;
      pollingStopId = id;
      try {
        await cancelMessageStream(id);
      } catch (err) {
        if (pollingMessageId === id) {
          pollingStopId = null;
          toast(err instanceof Error ? err.message : $_("chat.errors.failedToLoadConversation"));
        }
      }
      return;
    }
    // Stop the reply of the chat on screen; other chats keep streaming.
    const generation = activeEntry;
    if (!generation || generation.stopRequested) return;
    generation.stopRequested = true;
    generation.isStopping = true;
    requestServerCancel(generation);
    generation.abortTimer = setTimeout(
      () => generation.controller.abort(),
      STOP_ABORT_FALLBACK_MS,
    );
  }

  function markGenerationStarted(
    generation: ChatGeneration,
    messageId: string,
  ) {
    generation.messageId = messageId;
    if (generation.stopRequested) requestServerCancel(generation);
  }
  // The model to open a brand-new chat on, read synchronously from this device's
  // localStorage so the composer can show it before the /models registry loads.
  // Only a new chat with no explicit `?model=` uses it; an existing chat (chatId)
  // or a `?model=` param sets the model from the conversation / URL instead.
  function optimisticInitialModel(): StoredModelPreference | null {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("chatId") || params.get("model")) return null;
      return readLastUsedModel();
    } catch {
      return null;
    }
  }
  // A brand-new chat opens optimistically on the last-used model so the composer
  // shows it immediately — no placeholder flash and no hard-coded default. Once
  // the registry loads, reconcileModelAfterLoad() keeps this choice if it is
  // still offered, otherwise switches to the default and tells the user. Never
  // hard-code a model key here: a literal could be shown in the composer and,
  // worse, sent as the model for a `/?message=` prompt that auto-sends before the
  // registry arrives.
  const initialModel = optimisticInitialModel();
  let selectedModel = $state(initialModel?.model ?? "");
  let selectedProvider = $state(initialModel?.provider ?? "");
  let selectedModelInfo = $state<ProviderInfo | undefined>(undefined);
  // A `/?message=` prompt that arrives before the model registry is held here
  // and flushed once a real model is selected (see flushPendingInitialMessage).
  let pendingInitialMessage = $state<string | null>(null);
  let providers = $state<ProviderInfo[]>([]);
  // Catalog metadata + attachment limits from GET /models (0.9.14).
  let specialties = $state<SpecialtyInfo[]>([]);
  let priceTiers = $state<PriceTierInfo[]>([]);
  let globalAttachments = $state<GlobalAttachments | undefined>(undefined);
  let webSearchEnabled = $state(false);
  const webSearchSupported = $derived(findModel(providers, selectedModel, selectedProvider)?.model.supports_web_search !== false);
  $effect(() => {
    if (!webSearchSupported) webSearchEnabled = false;
  });

  // Re-fetch model metadata when the UI language changes so summaries come back
  // in the new language (0.9.14). The initial value is covered by onMount's
  // loadModels(), so only a genuine change triggers a re-fetch.
  let loadedModelsLocale: string | undefined;
  $effect(() => {
    const current = $locale ?? undefined;
    if (loadedModelsLocale === undefined) {
      loadedModelsLocale = current;
      return;
    }
    if (current !== loadedModelsLocale) {
      loadedModelsLocale = current;
      loadModels();
    }
  });
  let pendingConversationModel: { model: string; provider?: string | null } | null = null;
  let modelsLoaded = false;
  function selectConversationModel(model: string | null | undefined, provider?: string | null) {
    if (!modelsLoaded) { pendingConversationModel = { model: model ?? "", provider }; return; }
    pendingConversationModel = null;
    // Older conversation responses store only the model. Preserve the saved
    // provider for that model when it is still offered by the registry.
    const saved = readLastUsedModel();
    const savedMatch = saved && saved.model === model
      ? findModel(providers, model, saved.provider)
      : undefined;
    const found = provider
      ? findModel(providers, model, provider)
      : savedMatch ?? findModel(providers, model);
    if (found && isSelectableChatModel(found.model)) {
      selectedModel = found.model.key;
      selectedProvider = found.provider.key;
      selectedModelInfo = found.provider;
    } else {
      selectedModel = "";
      selectedProvider = "";
      selectedModelInfo = undefined;
      applyDefaultModel();
      if (model && selectedModel) toast($_("chat.messageInput.retiredModel", { values: { old: model, model: selectedModel } }));
    }
  }
  let mcpServers = $state<ChatToolEntry[]>([]);

  // Legacy per-browser Tools selection. The backend now stores the on/off choice
  // per user (PUT /mcp-servers/{id}/chat-preference), so these keys are migrated
  // once on first load (see migrateLegacyMcpDismissals) and then removed.
  function legacyMcpSelectionKey(): string {
    return `grengin_selected_mcp_servers:${getUser()?.id ?? "anon"}`;
  }
  function legacyMcpDismissedKey(): string {
    return `grengin_dismissed_mcp_servers:${getUser()?.id ?? "anon"}`;
  }

  /** A connector whose per-user connection currently works. */
  function isServerConnected(server: ChatToolEntry): boolean {
    return server.connection_state === "connected";
  }

  // The ids sent in `selected_mcp_servers` with each message: the user's own
  // switched-on, working connectors (from the backend-stamped feed) plus any
  // project connectors merged in. Never includes needs-reconnect connectors —
  // they would only end the reply with a reconnect prompt.
  let selectedMcpServers = $state<string[]>([]);
  let loadingMcpServers = $state(false);
  let mcpServersError = $state<string | null>(null);
  // Project to link once a new conversation is created (chat started from a project workspace).
  let pendingProjectId = $state<string | null>(null);
  // Skills selected in the composer before the conversation exists; linked on first send.
  let pendingSkillIds = $state<string[]>([]);

  // Link a freshly-created conversation to the originating project (many-to-many). Runs once.
  async function linkPendingProject(newConversationId: string) {
    if (!pendingProjectId) return;
    const projectId = pendingProjectId;
    pendingProjectId = null;
    try {
      await linkProjectToConversation(newConversationId, projectId);
    } catch (err) {
      // API 1.0.3+ links the project from the stream request's project_id, so this answers 409.
      if (!(err instanceof ApiError && err.status === 409)) {
        console.error("Failed to link conversation to project:", err);
        return;
      }
    }
    window.dispatchEvent(new CustomEvent("refreshChatHistory"));
  }

  // Link skills chosen before the conversation existed. Runs once per new conversation.
  async function linkPendingSkills(newConversationId: string) {
    if (pendingSkillIds.length === 0) return;
    const ids = pendingSkillIds;
    pendingSkillIds = [];
    await Promise.all(
      ids.map((skillId) =>
        linkSkill(newConversationId, skillId).catch((err) =>
          console.error("Failed to link skill to conversation:", err),
        ),
      ),
    );
  }

  // Artifact panel state. Several artifacts can exist at once (a response may
  // produce more than one), reachable via tabs — but only ONE is ever shown
  // automatically; the rest are opened by clicking their card/tab (ENGG-387).
  let panelArtifacts = $state<ArtifactItem[]>([]);
  let panelActiveIndex = $state(0);
  let showArtifactPanel = $state(false);
  // Ids of artifacts the user has closed ("viewed"). A viewed artifact never
  // auto-reopens — only an explicit click brings it back (ENGG-387 Bug 1).
  let viewedArtifactIds = new Set<string>();
  // Whether we've already auto-opened the panel this generation. Enforces
  // "auto-show only one artifact in automatic loading".
  let autoShownArtifact = false;

  // Artifacts streaming in via artifact_* SSE events for ONE generation, keyed
  // by id in arrival order so the panel can offer tabs across them. Each
  // generation owns its own stream, tagged with the conversation it belongs to:
  // this component outlives conversation switches, so a generation keeps
  // streaming after the user opens another chat and must only ever paint the
  // panel of its own conversation (ENGG-445).
  interface ArtifactStream {
    conversationId: string | null;
    artifacts: Map<string, StreamedArtifact>;
  }
  // Generations still streaming, so returning to their conversation can show
  // live progress again.
  const liveArtifactStreams = new Set<ArtifactStream>();

  // The conversation on screen. Read from the URL rather than conversationId,
  // which loadConversationFromUrl() only updates after the fetch resolves.
  function isViewingStream(stream: ArtifactStream): boolean {
    const chatId = new URLSearchParams(window.location.search).get("chatId");
    return stream.conversationId === chatId;
  }

  // Start a generation's artifact stream. The panel is reset only when the
  // stream belongs to the chat on screen, so a reply streaming in a background
  // chat never clears the panel of the chat the user is looking at.
  function startArtifactStream(
    streamConversationId: string | null = conversationId,
  ): ArtifactStream {
    const stream: ArtifactStream = {
      conversationId: streamConversationId,
      artifacts: new Map(),
    };
    const viewing =
      streamConversationId ===
      new URLSearchParams(window.location.search).get("chatId");
    if (viewing) {
      panelArtifacts = [];
      panelActiveIndex = 0;
      viewedArtifactIds = new Set();
      autoShownArtifact = false;
    }
    liveArtifactStreams.add(stream);
    return stream;
  }

  // Feed a streamed artifact into its stream, and into the side panel live —
  // only while its own conversation is the one on screen.
  function applyStreamingArtifact(
    stream: ArtifactStream,
    artifact: {
      id?: string;
      title: string;
      contentType: string;
      content: string;
      streaming?: boolean;
    },
  ) {
    const key = artifact.id ?? `__artifact_${stream.artifacts.size}`;
    const isNew = !stream.artifacts.has(key);
    stream.artifacts.set(key, {
      id: artifact.id ?? key,
      title: artifact.title,
      contentType: artifact.contentType,
      content: artifact.content,
      streaming: artifact.streaming ?? false,
    });

    if (!isViewingStream(stream)) return;

    panelArtifacts = streamedToItems([...stream.artifacts.values()]);

    // Auto-open the panel for the FIRST artifact only, once per generation, and
    // never for one the user already closed. Subsequent artifacts stay in the
    // tab list but do not steal focus or force the panel back open.
    if (isNew && !autoShownArtifact && !viewedArtifactIds.has(key)) {
      autoShownArtifact = true;
      panelActiveIndex = panelArtifacts.length - 1;
      showArtifactPanel = true;
    }
  }

  // The generation ended. If its conversation is on screen, clear the
  // per-artifact streaming flag so the panel enables download/save.
  function finishArtifactStream(stream: ArtifactStream) {
    if (!liveArtifactStreams.delete(stream)) return;
    if (isViewingStream(stream) && stream.artifacts.size > 0) {
      panelArtifacts = panelArtifacts.map((a) => ({ ...a, streaming: false }));
    }
  }

  // Returning to a conversation that is still generating: bring its live
  // artifacts back into the panel (unless the user had closed it).
  function restoreArtifactStream(chatId: string) {
    const stream = [...liveArtifactStreams].find(
      (s) => s.conversationId === chatId && s.artifacts.size > 0,
    );
    if (!stream) return;
    panelArtifacts = streamedToItems([...stream.artifacts.values()]);
    panelActiveIndex = panelArtifacts.length - 1;
    const active = panelArtifacts[panelActiveIndex];
    showArtifactPanel = !(active?.id && viewedArtifactIds.has(active.id));
  }

  function activePanelArtifact(): ArtifactItem | undefined {
    if (panelArtifacts.length === 0) return undefined;
    const i = Math.min(
      Math.max(panelActiveIndex, 0),
      panelArtifacts.length - 1,
    );
    return panelArtifacts[i];
  }

  function handleShowArtifact(artifacts: ArtifactItem[], index: number) {
    panelArtifacts = artifacts;
    panelActiveIndex = index;
    // Explicit open clears any "viewed" mark for that artifact.
    const opened = artifacts[index];
    if (opened?.id) viewedArtifactIds.delete(opened.id);
    showArtifactPanel = true;
  }

  function handleSelectArtifact(index: number) {
    panelActiveIndex = index;
  }

  function handleCloseArtifact() {
    showArtifactPanel = false;
    // Mark the shown artifact as viewed so it won't auto-reopen (Bug 1).
    const current = activePanelArtifact();
    if (current?.id) viewedArtifactIds.add(current.id);
  }

  // Models state
  let loadingModels = $state(true);
  let modelsError = $state<string | null>(null);
  // A valid model is confirmed once the registry has finished loading and a
  // model is selected. Until then — while a new chat is still optimistically
  // showing the last-used model, or showing a loading chip — sending is blocked
  // so a prompt is never sent under an unconfirmed or empty model.
  let modelReady = $derived(
    !loadingModels && !isLoadingConversation && !!selectedProvider &&
    isSelectableChatModel(findModel(providers, selectedModel, selectedProvider)?.model),
  );

  // Whether the currently selected model generates images (vs. text). Drives the
  // "generating image" progress state and the composer hint. Loaded from the
  // registry — never hardcoded.
  let selectedIsImageModel = $derived(
    isImageModel(findModel(providers, selectedModel, selectedProvider)?.model),
  );

  // Context window of the selected model, from the registry — the ceiling the
  // usage meter draws this chat's context fill against. grengin-api reports this
  // as `max_input_tokens`; other registries use `context_window`, so accept both.
  let contextWindow = $derived.by(() => {
    const m = findModel(providers, selectedModel, selectedProvider)?.model;
    return m?.context_window ?? m?.max_input_tokens ?? 0;
  });

  // How full the context window is *right now*: the latest message's input +
  // output tokens (the prompt the next turn carries plus its reply). This is the
  // live occupancy the meter grades, distinct from `conversationTokens`, which is
  // the session's cumulative spend. Falls back to the newest message that reports
  // usage, and to 0 on a fresh chat.
  let contextTokens = $derived.by(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const u = messages[i]?.usage;
      if (u) {
        const total = (u.input_tokens ?? 0) + (u.output_tokens ?? 0);
        if (total > 0) return total;
      }
    }
    return 0;
  });

  // "Start a new chat" from the usage meter's context guidance — mirrors the
  // sidebar's New-chat action (drop ?chatId, then focus the composer).
  function startNewChat() {
    navigate("/");
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent("focusChatInput"));
    }, 50);
  }

  // Browser-tab title. Reflects the open conversation's title, falling back to
  // the app name when no conversation is selected. Updates reactively on rename.
  $effect(() => {
    setPageTitle(conversationTitle);
    return () => setPageTitle(null);
  });

  // Build a meaningful, accessible name/alt for a generated image from the prompt.
  function generatedImageName(prompt: string, index: number): string {
    const base = prompt.trim();
    const label =
      base.length > 0
        ? base.length > 120
          ? base.slice(0, 117) + "…"
          : base
        : $_("chat.message.generatedImageAlt");
    return index > 0 ? `${label} (${index + 1})` : label;
  }

  async function loadModels() {
    loadingModels = true;
    modelsError = null;
    try {
      // Pass the UI locale so model summaries come back already localized
      // (0.9.14). The backend handles fr-CA → fr → en fallback itself.
      const response = await getModels(get(locale) ?? undefined);
      providers = response.providers;
      specialties = response.specialties ?? [];
      priceTiers = response.price_tiers ?? [];
      globalAttachments = response.global_attachments;
      modelsLoaded = true;
      const hadPendingModel = pendingConversationModel !== null;
      if (pendingConversationModel !== null) selectConversationModel(pendingConversationModel.model, pendingConversationModel.provider);

      // A brand-new chat may have mounted before the registry finished loading,
      // showing the optimistic last-used model (or a loading chip, if none was
      // saved). Now that the real models are known, reconcile that choice: keep
      // it if still offered, otherwise switch to the default and tell the user.
      // Keyed off the URL (race-free) rather than conversationId, which is set
      // asynchronously by loadConversationFromUrl().
      const params = new URLSearchParams(window.location.search);
      if (!hadPendingModel && !params.get("chatId") && !params.get("model")) {
        reconcileModelAfterLoad();
      }
    } catch (error) {
      console.error("Failed to load models:", error);
      modelsError = $_("chat.errors.failedToLoadModels");
    } finally {
      loadingModels = false;
      // Release queued URL prompts only after the model/provider pair is ready.
      flushPendingInitialMessage();
    }
  }

  // Set the composer to the default model for a new chat: the last-used model
  // if it is still offered, otherwise the latest available model. No-op until
  // the registry has loaded (loadModels re-runs this once providers arrive).
  function applyDefaultModel() {
    const resolved = resolveDefaultModel(providers);
    if (resolved) {
      selectedProvider = resolved.provider.key;
      selectedModel = resolved.model.key;
      selectedModelInfo = resolved.provider;
    } else if (modelsLoaded) {
      selectedProvider = "";
      selectedModel = "";
      selectedModelInfo = undefined;
    }
  }

  // Reconcile the optimistic model a new chat opened on against the freshly
  // loaded registry. resolveDefaultModel() keeps the last-used model when it is
  // still offered, else falls back to the latest available model. If that
  // fallback changed the model out from under the user, tell them so the switch
  // never happens silently.
  function reconcileModelAfterLoad() {
    const previousModel = selectedModel;
    applyDefaultModel();
    if (previousModel && previousModel !== selectedModel && selectedModel) {
      // The saved model vanished from the registry. Persist the fallback as the
      // new last-used so this is a one-time notice, not a toast on every new
      // chat, and so future chats open straight on the fallback.
      persistLastUsedModel(selectedModel, selectedProvider);
      toast(
        $_("chat.messageInput.modelUnavailable", {
          values: { model: selectedModel },
        }),
      );
    }
  }

  // Send a queued `/?message=` prompt, but only once a real model is selected,
  // so the prompt is never sent under a placeholder/empty model. Safe to call
  // repeatedly — it is a no-op until both a pending message and a model exist.
  function flushPendingInitialMessage() {
    if (pendingInitialMessage && modelReady) {
      const message = pendingInitialMessage;
      pendingInitialMessage = null;
      tick().then(() => handleSendMessage(message));
    }
  }

  // One-time migration of the old per-browser "dismissed" (switched-off) choices
  // to the server. For each still-listed connector the user had turned off,
  // persist enabled_in_chat:false once; then delete both legacy keys so this
  // never runs again. Best-effort — failures are ignored (the only cost is a
  // connector starting switched on once). Returns the ids being turned off so
  // the just-loaded list can reflect them immediately.
  async function migrateLegacyMcpDismissals(available: Set<string>): Promise<Set<string>> {
    const turnedOff = new Set<string>();
    let hadLegacyKeys = false;
    try {
      hadLegacyKeys =
        localStorage.getItem(legacyMcpSelectionKey()) !== null ||
        localStorage.getItem(legacyMcpDismissedKey()) !== null;
      const raw = JSON.parse(localStorage.getItem(legacyMcpDismissedKey()) ?? "[]");
      const dismissed: string[] = Array.isArray(raw)
        ? raw.filter((id) => typeof id === "string" && available.has(id))
        : [];
      await Promise.all(
        dismissed.map((id) =>
          setChatToolPreference(id, false)
            .then(() => turnedOff.add(id))
            .catch(() => {
              /* a connector just starts switched on — acceptable */
            }),
        ),
      );
    } catch {
      /* storage/parse unavailable — nothing to migrate */
    }
    if (hadLegacyKeys) {
      try {
        localStorage.removeItem(legacyMcpSelectionKey());
        localStorage.removeItem(legacyMcpDismissedKey());
      } catch {
        /* ignore */
      }
    }
    return turnedOff;
  }

  async function loadMcpServers() {
    loadingMcpServers = true;
    mcpServersError = null;
    try {
      const response = await getChatToolsServers();
      const available = new Set(response.servers.map((s) => s.id));
      // Migrate any legacy switched-off choices to the server before deriving
      // the on/off state, so a migrated connector reads as off on this load too.
      const migratedOff = await migrateLegacyMcpDismissals(available);
      mcpServers = response.servers.map((s) =>
        migratedOff.has(s.id) ? { ...s, enabled_in_chat: false } : s,
      );
      // The sent list: the user's own switched-on, working connectors. Preserve
      // any ids that aren't in the user's feed (project / deep-link connectors);
      // for ids that ARE in the feed, the backend's enabled_in_chat is the truth,
      // so cross-device toggles stay consistent.
      const enabledConnected = mcpServers
        .filter((s) => s.enabled_in_chat && isServerConnected(s))
        .map((s) => s.id);
      const externals = selectedMcpServers.filter((id) => !available.has(id));
      selectedMcpServers = Array.from(new Set([...enabledConnected, ...externals]));
    } catch (error) {
      console.error("Failed to load connectors:", error);
      mcpServersError = $_("chat.errors.failedToLoadConnectors");
    } finally {
      loadingMcpServers = false;
    }
  }

  async function loadProjectMcpServers(projectId: string) {
    try {
      const detail = await getProjectDetail(projectId);
      if (detail.visibility === "team" || detail.visibility === "private") {
        chatVisibility = detail.visibility;
      }
      if (detail.mcpServers && detail.mcpServers.length > 0) {
        const projectServerIds = detail.mcpServers.map((s) => s.serverId);
        const merged = new Set([...selectedMcpServers, ...projectServerIds]);
        selectedMcpServers = Array.from(merged);
      }
    } catch (err) {
      console.error("Failed to load project MCP servers:", err);
    }
  }

  // Listen for URL changes
  function handleUrlChange() {
    const urlParams = new URLSearchParams(window.location.search);
    const chatId = urlParams.get("chatId");

    if (chatId !== conversationId) {
      loadConversationFromUrl();
    }
  }

  // Update URL with conversation ID
  function updateUrlWithConversationId(id: string) {
    const url = new URL(window.location.href);
    url.searchParams.set("chatId", id);
    window.history.pushState({}, "", url.toString());
  }

  // Handle model selection
  function selectModel(provider: ProviderInfo, model: ModelInfo) {
    const changed = selectedModel !== model.key || selectedProvider !== provider.key;
    selectedProvider = provider.key;
    selectedModel = model.key;
    selectedModelInfo = provider;
    // Remember the choice so future new chats default to it.
    persistLastUsedModel(model.key, provider.key);

    // If earlier messages in this conversation already carry files the new model
    // can't read, warn softly (ENGG-534). The composer handles unsent
    // attachments itself; this covers files that are already in the thread.
    if (changed) {
      const earlierFiles = visibleMessages.flatMap((m) => m.files ?? []);
      if (modelMissesEarlierFiles(model, earlierFiles)) {
        toast($_("chat.messageInput.earlierFilesUnsupported"));
      }
    }
  }

  // Handle model removal
  function handleRemoveModel() {
    selectedModel = "";
    selectedProvider = "";
  }

  // Flip one connector's chat switch. The choice is stored per user on the
  // server, so it is the same on every device and in every new chat. Update
  // optimistically and roll back if the PUT fails. A needs-reconnect connector
  // keeps its switch, but is never added to the sent list (it would only end the
  // reply with a reconnect prompt).
  async function toggleMcpServer(serverId: string) {
    const server = mcpServers.find((s) => s.id === serverId);
    if (!server) return;
    const next = !server.enabled_in_chat;

    const applyEnabled = (value: boolean) => {
      mcpServers = mcpServers.map((s) =>
        s.id === serverId ? { ...s, enabled_in_chat: value } : s,
      );
      const connected = isServerConnected(server);
      if (value && connected) {
        if (!selectedMcpServers.includes(serverId)) {
          selectedMcpServers = [...selectedMcpServers, serverId];
        }
      } else {
        selectedMcpServers = selectedMcpServers.filter((id) => id !== serverId);
      }
    };

    applyEnabled(next);
    try {
      await setChatToolPreference(serverId, next);
    } catch (error) {
      applyEnabled(!next); // roll back
      console.error("Failed to update connector preference:", error);
      toast($_("chat.messageInput.connectorPreferenceFailed"));
    }
  }

  function handleBudgetWarning(
    data: BudgetWarningMessage,
    generation: ChatGeneration,
  ) {
    let budgetAvailable = parseInt(data.budget_available, 10);
    let description_key = "";
    let solution_key = "";

    if (budgetAvailable > 0) {
      description_key = "chat.errors.budgetAboutToExhaust";
    } else if (data.action === "block") {
      description_key = "chat.errors.budgetExhaustedBlock";
      solution_key = "chat.errors.budgetExhaustedBlockSolution";
    } else {
      description_key = "chat.errors.budgetExhaustedWarn";
    }

    generation.error = new ApiError(200, {
      type: "rich",
      code: 200,
      description: data.message,
      solution: "",
      description_key: description_key,
      solution_key: solution_key,
      params: {},
      external_code: "budget_warning",
    });
  }

  // Auto-scroll to bottom when new messages arrive
  async function scrollToBottom(smooth = true) {
    await tick();
    if (messagesContainer) {
      messagesContainer.scrollTo({
        top: messagesContainer.scrollHeight,
        behavior: smooth ? "smooth" : "auto",
      });
    }
  }

  /**
   * Land a freshly opened conversation at the bottom and keep it there while it
   * settles. A long chat keeps growing after first paint — markdown renders
   * async, code highlights, images and artifact cards arrive late — so a single
   * scroll lands partway up. This re-pins to the bottom on every size change for
   * a short window, then stops so it never fights the reader's own scrolling.
   */
  function scrollToBottomReliably(maxMs = 4000) {
    if (!messagesContainer) return;
    const container = messagesContainer;
    const inner = container.querySelector(".messages-inner") as HTMLElement | null;

    // Cancel any pin still running from a previous conversation load.
    stopPinToBottom?.();

    const prevBehavior = container.style.scrollBehavior;
    container.style.scrollBehavior = "auto";

    let stableTimer: ReturnType<typeof setTimeout> | null = null;
    let hardTimer: ReturnType<typeof setTimeout> | null = null;
    // Instant re-pin on each size change — the opening jump should land at the
    // bottom immediately, not animate, as late content grows the transcript.
    const jump = () => {
      container.scrollTop = container.scrollHeight;
    };

    // Release only after the height has been STABLE for a beat. With virtualized
    // message bodies, the bottom renders progressively, so a fixed timer races
    // the content; instead keep re-pinning until growth stops (or a hard cap).
    const armStable = () => {
      if (stableTimer) clearTimeout(stableTimer);
      stableTimer = setTimeout(stop, 500);
    };

    const observer = new ResizeObserver(() => {
      jump();
      armStable();
    });

    function stop() {
      observer.disconnect();
      container.removeEventListener("wheel", stop);
      container.removeEventListener("touchmove", stop);
      if (stableTimer) clearTimeout(stableTimer);
      if (hardTimer) clearTimeout(hardTimer);
      container.style.scrollBehavior = prevBehavior;
      if (stopPinToBottom === stop) stopPinToBottom = null;
    }

    jump();
    requestAnimationFrame(() => {
      void container.offsetHeight;
      jump();
    });
    if (inner) observer.observe(inner);
    // The reader taking over (wheel/touch) cancels the auto-pin immediately.
    container.addEventListener("wheel", stop, { passive: true });
    container.addEventListener("touchmove", stop, { passive: true });
    armStable();
    hardTimer = setTimeout(stop, maxMs);
    stopPinToBottom = stop;
    showScrollToBottom = false;
  }

  function handleScrollToBottomClick() {
    const container = messagesContainer;
    if (!container) return;
    autoScrollEnabled = true;
    showScrollToBottom = false;
    suppressScrollBtnUntil = Date.now() + 1400;
    stopPinToBottom?.();
    const toBottom = () =>
      container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
    toBottom();
    // Follow-up passes catch late-growing content (lazy images, async rendering)
    // so the smooth jump still finishes at the true bottom. Each is a no-op once
    // we're already there, so settled content just scrolls once.
    [300, 650, 1100].forEach((delay) =>
      setTimeout(() => {
        const dist =
          container.scrollHeight - container.scrollTop - container.clientHeight;
        if (dist > 4 && dist < 2000) toBottom();
      }, delay),
    );
  }

  // Handle manual scrolling to detect if user wants to stop auto-scroll
  function handleScroll() {
    if (!messagesContainer) return;

    const distanceFromBottom =
      messagesContainer.scrollHeight -
      messagesContainer.scrollTop -
      messagesContainer.clientHeight;

    // Reveal the jump-to-latest button once the reader is well above the bottom,
    // but stay hidden while a click-to-bottom scroll is still animating.
    showScrollToBottom =
      Date.now() >= suppressScrollBtnUntil && distanceFromBottom > 240;

    if (isTyping) return;

    // Near the bottom: resume following new content. Away from it: stop, so the
    // transcript doesn't yank the reader down while they're reading history.
    autoScrollEnabled = distanceFromBottom < 80;
  }

  // Scroll to show the top of the streaming message
  async function scrollToStreamingMessageTop(streamingMessageId: string) {
    await tick();

    if (!messagesContainer || !autoScrollEnabled) return;

    const messageIndex = visibleMessages.findIndex(
      (m) => m.id === streamingMessageId,
    );
    const messageElement =
      messagesContainer.querySelectorAll(".message")[messageIndex];

    requestAnimationFrame(async () => {
      await tick();
      if (messageElement && messagesContainer) {
        // Check if the current message height is smaller than visible container height
        const messageHeight = (messageElement as HTMLElement).offsetHeight;
        const containerHeight = messagesContainer.clientHeight;

        if (messageHeight < containerHeight) {
          // Small message: scroll to bottom to show entire message
          messagesContainer.scrollTop = messagesContainer.scrollHeight;
        } else {
          // Large message: use current implementation to keep at top
          const offset = 8;
          const scrollTop =
            messagesContainer.scrollTop +
            (messageElement.getBoundingClientRect().top -
              messagesContainer.getBoundingClientRect().top) -
            offset;
          messagesContainer.scrollTop = Math.max(0, scrollTop);
        }
      }
    });
  }

  async function handleSendMessage(
    content: string,
    uploadedFiles?: UploadedFile[],
    webSearch?: boolean,
  ) {
    // Already streaming IN THIS CHAT — ignore. Another chat streaming leaves
    // `isLoading` false here, so its reply never blocks this composer.
    if (isLoading) return;

    // Never send an empty turn (0.9.14 rejects `messages: []` with a 400). A
    // message carrying only an attachment is fine; text-and-files both empty is not.
    if (!content.trim() && (!uploadedFiles || uploadedFiles.length === 0)) return;

    // A saved model label is optimistic until the registry resolves its provider.
    // URL prompts are queued separately by flushPendingInitialMessage().
    if (!modelReady) return;

    autoScrollEnabled = true; // Reset auto-scroll when starting new message

    // The optimistic user bubble. It is overlaid onto the transcript by the
    // generation entry (see `visibleMessages`) rather than pushed into `messages`,
    // so it only ever shows in the chat it was sent from.
    const userMessage: ChatMessageType = {
      id: crypto.randomUUID(),
      role: "user",
      content,
      timestamp: new Date().toISOString(),
      files:
        uploadedFiles?.map((file) => ({
          id: file.id,
          name: file.name,
          size: file.size,
          type: file.type,
        })) || [],
    };

    // Disables switching conversation while initializing new conversation
    window.dispatchEvent(new CustomEvent("initializingConversation"));

    await sendTurn(conversationId, content, uploadedFiles, webSearchSupported && (webSearch ?? webSearchEnabled), userMessage);
  }

  /**
   * Stream one send against a specific conversation (null for a brand-new chat).
   * Factored out of `handleSendMessage` so auto-reconnect can re-send to the SAME
   * conversation — even one the user is no longer looking at — instead of the
   * chat currently on screen (ENGG-530).
   */
  async function sendTurn(
    targetConversationId: string | null,
    content: string,
    uploadedFiles: UploadedFile[] | undefined,
    webSearch: boolean | undefined,
    userMessage: ChatMessageType,
    retryBudget = 0,
  ) {
    const key = targetConversationId ?? currentDraftKey;
    await runAssistantStream({
      key,
      conversationIdForGeneration: targetConversationId,
      promptText: content,
      userMessage,
      retryBudget,
      // A dropped connection re-runs this turn on its own conversation (which by
      // now has an id), carrying the spent budget forward. Once the user message
      // was persisted (its server id is known) we regenerate that turn rather
      // than send a duplicate; if it dropped before then, we re-send it.
      resend: ({ conversationId, userMessageId, retryBudget }) => {
        if (userMessageId) {
          void regenerateTurn(
            conversationId,
            userMessageId,
            content,
            uploadedFiles,
            webSearch,
            retryBudget,
          );
        } else {
          void sendTurn(
            conversationId,
            content,
            uploadedFiles,
            webSearch,
            {
              ...userMessage,
              id: crypto.randomUUID(),
              timestamp: new Date().toISOString(),
            },
            retryBudget,
          );
        }
      },
      invoke: (callbacks) =>
        sendMessage({
          message: content,
          conversationId: targetConversationId || undefined,
          provider: selectedProvider,
          modelName: selectedModel,
          uploadedFiles,
          webSearch,
          selectedMcpServers,
          projectId: pendingProjectId,
          ...callbacks,
        }),
    });
  }

  /**
   * Drive one streaming assistant turn end to end: create the pending assistant
   * bubble, wire every SSE callback into the message list, run `params.invoke`
   * (a send, edit or regenerate) and tidy up. Shared by send, edit and
   * regenerate so they behave identically (ENGG-459). When `reloadOnDone` is
   * set, the conversation is re-fetched after the stream so new version metadata
   * and any downstream changes are reflected.
   */
  async function runAssistantStream(params: {
    key: string;
    conversationIdForGeneration: string | null;
    promptText: string;
    userMessage?: ChatMessageType | null;
    invoke: (callbacks: ChatStreamCallbacks) => Promise<void>;
    reloadOnDone?: boolean;
    retryBudget?: number;
    // Re-run this turn against its own conversation after a transport drop. The
    // context is taken from the generation at reconnect time (its id is known by
    // then), so the retry lands in the right chat — never the one on screen.
    resend?: (ctx: {
      conversationId: string;
      userMessageId: string | null;
      retryBudget: number;
    }) => void;
  }) {
    const gen = beginGeneration(params.key, params.conversationIdForGeneration);
    gen.userMessage = params.userMessage ?? null;
    gen.retryCount = params.retryBudget ?? 0;

    // The live assistant bubble for THIS turn. It is held on the generation
    // entry and overlaid onto its own chat's transcript, so it can never paint
    // into another chat the user may switch to while it streams.
    let pending: ChatMessageType = {
      id: crypto.randomUUID(),
      role: "assistant",
      content: "",
      timestamp: new Date().toISOString(),
      isStreaming: true,
      model: selectedModel,
      toolCalls: [] as ToolCall[],
      toolsResults: [] as ToolResult[],
      mergedWebSearch: null as MergedToolResult | null,
    };

    // How many generated images have arrived for this assistant message (an
    // image model may return more than one — cap is a model property).
    let generatedImageIndex = 0;
    const artifactStream = startArtifactStream(params.conversationIdForGeneration);
    gen.isTyping = true;
    if (isCurrentGeneration(gen)) {
      autoScrollEnabled = true;
      scrollToBottom();
    }

    // Push `pending` to the entry and, when this is the chat on screen, keep its
    // scroll pinned to the streaming bubble. A background turn only updates the
    // entry — it touches neither the transcript nor the scroll of the open chat.
    const paint = () => {
      gen.streamingMessage = pending;
      if (isCurrentGeneration(gen)) scrollToStreamingMessageTop(pending.id);
    };

    gen.updateStreamingMessage = (update) => {
      pending = update(pending);
      paint();
    };

    let didReload = false;
    // A reconnect whose `/events` returned 404 (nothing to replay) ends cleanly
    // and hands the turn back to the polling fallback — no error banner, and the
    // saved message in `messages` is left untouched (ENGG-544 §1).
    let streamUnavailable = false;
    try {
      await params.invoke({
        signal: gen.controller.signal,

        onConversationInitialized: ({ newConversationId }) => {
          if (!newConversationId) return;
          gen.conversationId = newConversationId;
          artifactStream.conversationId = newConversationId;
          void linkPendingProject(newConversationId);
          void linkPendingSkills(newConversationId);

          // Navigate to the new conversation ONLY if the user is still on the
          // new chat that started it. If they've since opened another chat or
          // started a fresh one, leave them there — this reply keeps streaming
          // in the background (ENGG-530, row 5).
          if (conversationId === null && currentDraftKey === gen.key) {
            conversationId = newConversationId;
            updateUrlWithConversationId(newConversationId);
          }

          // Refresh the sidebar AFTER the URL carries the new id: the sidebar
          // derives its highlighted chat from the URL, so refreshing first left
          // the freshly created chat listed in Recent but not selected.
          window.dispatchEvent(new CustomEvent("refreshChatHistory"));
        },
        onStreamingStart: (messageId, userMessageId) => {
          markGenerationStarted(gen, messageId);
          // Swap the temporary user id for the server's id so the message can be
          // edited right away (ENGG-459), in the overlay and in the transcript.
          if (
            userMessageId &&
            gen.userMessage &&
            gen.userMessage.id !== userMessageId
          ) {
            const tempId = gen.userMessage.id;
            gen.userMessage = { ...gen.userMessage, id: userMessageId };
            if (isCurrentGeneration(gen)) {
              messages = messages.map((m) =>
                m.id === tempId ? { ...m, id: userMessageId } : m,
              );
            }
          }
          pending = { ...pending, id: messageId };
          gen.visible = true;
          /*
           * The assistant bubble is empty at `message_start`, but it carries its
           * own progress row (ChatMessage's .thinking-row, which runs off
           * `isStreaming`), so the standalone dots hand over here. Image models
           * keep them: that turn produces no text and no reasoning, so its bubble
           * has nothing to show until image_generated lands.
           */
          gen.isTyping = selectedIsImageModel;
          paint();
        },
        /*
         * Reasoning text arrives before the answer does. Showing it as soon as
         * it lands is the point — it is the only sign of life on a model that
         * thinks for a while — so the bubble is revealed here too, exactly as a
         * first visible token would do below.
         */
        onThinkingDelta: (token) => {
          gen.visible = true;
          gen.isTyping = false;
          pending = {
            ...pending,
            thinking: (pending.thinking ?? "") + token,
          };
          paint();
        },
        onResponseDelta: (token) => {
          if (token.trim()) {
            gen.visible = true;
            gen.isTyping = false;
          }
          pending = { ...pending, content: pending.content + token };
          paint();
        },
        onBudgetWarning: (data) => {
          handleBudgetWarning(data, gen);
        },
        onToolCall: (toolCall) => {
          // Some providers (e.g. Gemini) skip message_start and emit tool_call
          // directly; reveal the bubble so the tool-call UI (and any OAuth
          // prompt) shows.
          gen.visible = true;
          const existingCalls = pending.toolCalls || [];
          const existingIndex = existingCalls.findIndex(
            (tc) => tc.tool_id === toolCall.tool_id,
          );
          let updatedToolCalls;
          if (existingIndex >= 0) {
            updatedToolCalls = [...existingCalls];
            updatedToolCalls[existingIndex] = toolCall;
          } else {
            updatedToolCalls = [...existingCalls, toolCall];
          }
          const mergedWebSearch = mergeWebSearchResults(
            updatedToolCalls,
            pending.toolsResults || [],
            "running",
          );

          pending = {
            ...pending,
            toolCalls: updatedToolCalls,
            mergedWebSearch: mergedWebSearch,
          };
          paint();
        },
        onToolStatus: (toolId, state) => {
          pending = {
            ...pending,
            toolCalls: pending.toolCalls?.map((call) =>
              call.tool_id === toolId ? { ...call, state } : call),
          };
          paint();
        },
        onToolResult: (toolResult) => {
          const updatedToolResults = [
            ...(pending.toolsResults || []),
            toolResult,
          ];

          // Mark corresponding tool call as completed/error
          const updatedToolCalls = (pending.toolCalls || []).map((tc) =>
            tc.tool_id === toolResult.tool_id
              ? {
                  ...tc,
                  status: (toolResult.status === "error"
                    ? "error"
                    : "completed") as import("../../../types/toolCall").ToolCallStatus,
                }
              : tc,
          );

          const mergedWebSearch = mergeWebSearchResults(
            updatedToolCalls,
            updatedToolResults || [],
            "running",
          );

          pending = {
            ...pending,
            toolCalls: updatedToolCalls,
            toolsResults: updatedToolResults,
            mcpApprovalRequests: closeToolPrompts(pending.mcpApprovalRequests, toolResult.tool_id),
            mcpElicitationRequests: closeToolPrompts(pending.mcpElicitationRequests, toolResult.tool_id),
            mergedWebSearch,
          };
          paint();
        },
        onArtifact: (artifact) => {
          applyStreamingArtifact(artifactStream, artifact);
        },
        onImageGenerated: (image) => {
          gen.visible = true;
          // Append the generated image as a regular file so it renders inline
          // via the existing file rendering. A new image never replaces a
          // previous one — each result is appended.
          const generatedFile = {
            id: image.file_id,
            name: generatedImageName(params.promptText, generatedImageIndex),
            type: image.content_type || "image/png",
            size: 0,
          };
          generatedImageIndex += 1;

          pending = {
            ...pending,
            files: [...(pending.files || []), generatedFile],
          };
          // Image has arrived — stop the "generating" typing indicator.
          gen.isTyping = false;
          paint();
        },
        onMcpAuthRequired: (authRequest: McpAuthRequest) => {
          gen.visible = true;
          // A reconnect signal means the connector's sign-in stopped working:
          // mark it needs-reconnect in the popup straight away, without waiting
          // for a reload.
          if (authRequest.reconnect) {
            mcpServers = mcpServers.map((s) =>
              s.id === authRequest.server_id
                ? { ...s, connection_state: "needs_reconnect" as const, connected: false }
                : s,
            );
            selectedMcpServers = selectedMcpServers.filter(
              (id) => id !== authRequest.server_id,
            );
          }
          const existingRequests = pending.mcpAuthRequests || [];
          const alreadyExists = existingRequests.some(
            (r) => r.server_id === authRequest.server_id,
          );
          if (!alreadyExists) {
            pending = {
              ...pending,
              mcpAuthRequests: [...existingRequests, authRequest],
            };
            paint();
          }
        },
        onToolApprovalRequired: (approval) => {
          gen.visible = true;
          const existing = pending.mcpApprovalRequests || [];
          if (!existing.some((r) => r.prompt_id === approval.prompt_id)) {
            pending = {
              ...pending,
              mcpApprovalRequests: [...existing, approval],
            };
            paint();
          }
        },
        onToolElicitationRequired: (elicitation) => {
          gen.visible = true;
          const existing = pending.mcpElicitationRequests || [];
          if (!existing.some((r) => r.prompt_id === elicitation.prompt_id)) {
            pending = {
              ...pending,
              mcpElicitationRequests: [...existing, elicitation],
            };
            paint();
          }
        },
        onToolPromptResolved: (resolution) => {
          pending = resolveToolPrompt(pending, resolution);
          paint();
        },
        onToolProgress: (toolId, progress) => {
          pending = {
            ...pending,
            toolProgress: { ...(pending.toolProgress || {}), [toolId]: progress },
          };
          paint();
        },
        onCancelled: () => {
          pending = { ...pending, cancelled: true };
          paint();
        },
        onResponseStopped: (stopReason) => {
          pending = {
            ...pending,
            stopReason,
            cancelled: stopReason === "user_cancelled" || pending.cancelled,
          };
          paint();
        },
        onDone: async (data) => {
          // Live usage meter: fold this turn's spend into the running total so
          // the meter updates without waiting for a reload — but only for the
          // chat on screen, so a background turn can't move this meter.
          if (isCurrentGeneration(gen)) {
            const u = data as
              | {
                  cost?: number;
                  total_tokens?: number;
                  usage?: { total_tokens?: number };
                }
              | undefined;
            const turnCost = u?.cost;
            const turnTokens = u?.usage?.total_tokens ?? u?.total_tokens;
            if (typeof turnCost === "number") conversationCost += turnCost;
            if (typeof turnTokens === "number") conversationTokens += turnTokens;
            // This turn's spend changed the department budget; pull the fresh status so the meter
            // and any banner reflect it (fire-and-forget — the running totals above already moved).
            refreshBudget();
          }

          let updatedMergedWebSearch = null;
          if (pending.mergedWebSearch) {
            updatedMergedWebSearch = {
              ...pending.mergedWebSearch,
              status: "completed",
            };
          }

          // Finalize any tool call that never received a tool_result so the
          // in-progress loader stops spinning after the stream ends.
          const resultIds = new Set(
            (pending.toolsResults || []).map((tr) => tr.tool_id),
          );
          const finalizedToolCalls = (pending.toolCalls || []).map((tc) =>
            tc.status === "completed" ||
            tc.status === "error" ||
            resultIds.has(tc.tool_id)
              ? tc
              : {
                  ...tc,
                  status:
                    "error" as import("../../../types/toolCall").ToolCallStatus,
                },
          );

          // Mark all tool calls as completed when the stream ends. Artifacts are
          // NOT inlined/parsed into the message text (ENGG-387). We attach the
          // streamed artifacts as structured metadata so the message renders a
          // card afterwards, mirroring how the backend returns parts.artifacts
          // on reload; the content is fetched by id when opened.
          pending = {
            ...pending,
            isStreaming: false,
            toolCalls: finalizedToolCalls,
            mergedWebSearch: updatedMergedWebSearch as MergedToolResult,
            artifacts: [...artifactStream.artifacts.values()].map((a) => ({
              id: a.id,
              title: a.title,
              content_type: a.contentType,
            })),
          };
          gen.streamingMessage = pending;
          finishArtifactStream(artifactStream);
        },
        onError: (errorMessage) => {
          // Store the error - it should be an ApiError instance
          const apiError =
            errorMessage instanceof ApiError
              ? errorMessage
              : new ApiError(
                  500,
                  errorMessage instanceof Error
                    ? errorMessage.message
                    : String(errorMessage),
                );

          // A transport interruption (tagged in chatApi) is recoverable — mark
          // it so the finally block can auto-reconnect this chat's turn once.
          if (apiError.externalCode === "stream_interrupted") {
            gen.turnInterrupted = true;
          }

          gen.error = apiError;
          gen.visible = true;
          // An attachment rejected by the chat stream (0.9.14: 400, code 2003,
          // field "files") gets a clear "attachment rejected" message instead of
          // the generic validation text.
          const isAttachmentRejected =
            apiError.code === 2003 && apiError.params?.field === "files";
          pending = {
            ...pending,
            error: isAttachmentRejected
              ? $_("chat.messageInput.attachmentRejected")
              : getLocalizedError(apiError, "description", $_) ||
                apiError.description,
            isStreaming: false,
          };
          paint();
        },
      });

      // After an edit or regenerate, re-fetch the conversation so the new
      // version metadata (and anything downstream) is reflected (ENGG-459).
      // Skipped when the turn errored or was stopped — the server adds no new
      // version in those cases — and when this chat is no longer on screen, so a
      // background turn never overwrites the transcript the user is reading.
      if (
        params.reloadOnDone &&
        !gen.error &&
        !gen.controller.signal.aborted &&
        gen.conversationId &&
        isCurrentGeneration(gen)
      ) {
        await reloadConversation(gen.conversationId);
        didReload = true;
      }
    } catch (err) {
      if (err instanceof ReplayUnavailableError) {
        // Not a failure — the reply simply can't be replayed. Fall back to polling.
        streamUnavailable = true;
      } else {
        // Convert all errors to ApiError for consistent handling
        gen.error =
          err instanceof ApiError
            ? err
            : new ApiError(
                500,
                err instanceof Error
                  ? err.message
                  : $_("chat.errors.failedToSendMessage"),
              );
      }
    } finally {
      pending = {
        ...pending,
        mcpApprovalRequests: closeToolPrompts(pending.mcpApprovalRequests),
        mcpElicitationRequests: closeToolPrompts(pending.mcpElicitationRequests),
      };
      if (gen.streamingMessage) gen.streamingMessage = pending;
      gen.updateStreamingMessage = undefined;
      finishArtifactStream(artifactStream);
      gen.isLoading = false;
      gen.isTyping = false;

      // A dropped connection auto-reconnects once; after that the error banner's
      // Retry is the manual fallback. It re-runs THIS chat's turn against its own
      // conversation, so it never re-sends into whatever chat is now on screen
      // (ENGG-530, row 3). The spent budget is carried on the next generation.
      const canAutoReconnect =
        gen.turnInterrupted &&
        gen.retryCount < MAX_STREAM_AUTO_RETRIES &&
        !gen.controller.signal.aborted &&
        !!gen.conversationId &&
        !!params.resend;

      if (canAutoReconnect) {
        // Keep this entry alive (showing "reconnecting…") until the retry starts,
        // but drop its failed partial so the retry streams a clean answer.
        gen.autoReconnecting = true;
        const reconnectId = gen.conversationId!;
        const userMessageId = gen.userMessage?.id ?? null;
        const nextBudget = gen.retryCount + 1;
        setTimeout(() => {
          removeGeneration(gen);
          params.resend!({
            conversationId: reconnectId,
            userMessageId,
            retryBudget: nextBudget,
          });
        }, 800);
      } else {
        // Commit the finished turn into the visible transcript (current chat
        // only); a reload already refreshed it when `didReload` is set. A 404
        // reconnect commits nothing — the saved reply stays and polling resumes.
        if (!didReload && !streamUnavailable) commitGeneration(gen);
        if (gen.error && !gen.controller.signal.aborted) {
          // A failed turn keeps its entry so this chat still shows the error
          // banner and its manual Retry. The errored bubble is already committed
          // (with its inline error), so drop the live one and let the banner
          // show. Cleared on retry, dismiss, a new send, or leaving the chat.
          gen.streamingMessage = null;
          gen.isLoading = false;
          gen.autoReconnecting = false;
        } else {
          endGeneration(gen);
        }
      }

      // Refocus the composer of the chat on screen.
      await tick();
      if (isCurrentGeneration(gen)) messageInput?.focus();
    }
  }

  /**
   * Reconnect to a reply that is still generating (ENGG-544 §1). Drives the
   * replay stream through {@link runAssistantStream} so it renders live, adopts
   * the saved message id, and finalizes with a reload (picking up `versions` for
   * a reply to an edited message). A 404 ends cleanly and the polling fallback
   * resumes. No `resend` — `reconnectReplyStream` handles its own reconnects.
   */
  async function reconnectToGeneratingReply(convId: string, messageId: string) {
    await runAssistantStream({
      key: convId,
      conversationIdForGeneration: convId,
      promptText: "",
      userMessage: null,
      reloadOnDone: true,
      invoke: (callbacks) => reconnectReplyStream(messageId, callbacks),
    });
  }

  /**
   * Regenerate the answer to a user turn, streaming through the regenerate
   * endpoint against a specific conversation. Factored out so auto-reconnect can
   * re-run a dropped turn on its OWN conversation — never the chat on screen
   * (ENGG-530).
   */
  async function regenerateTurn(
    targetConversationId: string,
    userMessageId: string,
    content: string,
    uploadedFiles: UploadedFile[] | undefined,
    webSearch: boolean | undefined,
    retryBudget = 0,
  ) {
    await runAssistantStream({
      key: targetConversationId,
      conversationIdForGeneration: targetConversationId,
      promptText: content,
      reloadOnDone: true,
      retryBudget,
      resend: ({ conversationId, retryBudget }) =>
        regenerateTurn(
          conversationId,
          userMessageId,
          content,
          uploadedFiles,
          webSearch,
          retryBudget,
        ),
      invoke: (callbacks) =>
        regenerateMessageStream(targetConversationId, userMessageId, {
          message: content,
          provider: selectedProvider,
          modelName: selectedModel,
          uploadedFiles,
          webSearch,
          selectedMcpServers,
          ...callbacks,
        }),
    });
  }

  /**
   * Edit a user message (ENGG-459): show the new text at once, drop the turns
   * below it, and stream a fresh answer through the edit endpoint. The backend
   * keeps the old text as an earlier version; `reloadOnDone` pulls the new
   * version metadata back in once the answer finishes.
   */
  async function handleEditMessage(id: string, newContent: string) {
    if (isLoading || !conversationId || !modelReady) return;
    const index = messages.findIndex((m) => m.id === id);
    if (index < 0 || messages[index].role !== "user") return;

    loadError = null;
    autoScrollEnabled = true;
    const editConversationId = conversationId;

    // Optimistically apply the edit and truncate everything after it; the new
    // answer streams into a fresh assistant bubble below.
    const edited = { ...messages[index], content: newContent };
    messages = [...messages.slice(0, index), edited];

    await runAssistantStream({
      key: editConversationId,
      conversationIdForGeneration: editConversationId,
      promptText: newContent,
      reloadOnDone: true,
      invoke: (callbacks) =>
        editMessageStream(editConversationId, id, {
          message: newContent,
          provider: selectedProvider,
          modelName: selectedModel,
          // Keep the message's attachments on the edited version.
          uploadedFiles: (edited.files as UploadedFile[] | undefined) ?? [],
          webSearch: webSearchSupported && webSearchEnabled,
          selectedMcpServers,
          ...callbacks,
        }),
    });
  }

  /**
   * Regenerate an assistant answer (ENGG-459): re-send the user message that
   * produced it through the edit endpoint, which branches a new answer version
   * using the currently selected model.
   */
  async function handleRegenerate(assistantId: string) {
    if (isLoading || !conversationId || !modelReady) return;
    const index = messages.findIndex((m) => m.id === assistantId);
    if (index < 0) return;

    // Walk back to the user message this answer replied to (not necessarily the
    // immediately preceding one).
    let userIndex = index - 1;
    while (userIndex >= 0 && messages[userIndex].role !== "user") userIndex--;
    if (userIndex < 0) return;

    await regenerateUserTurn(userIndex);
  }

  /**
   * Regenerate the answer to a user message directly from its own action row
   * (ENGG-510, "Regenerate" button under a user bubble). Resolves the user turn
   * by id, then shares the same branch-and-restream path as the assistant-side
   * Regenerate.
   */
  async function handleRegenerateFromUser(userId: string) {
    if (isLoading || !conversationId || !modelReady) return;
    const index = messages.findIndex((m) => m.id === userId);
    if (index < 0 || messages[index].role !== "user") return;
    await regenerateUserTurn(index);
  }

  /**
   * Shared core for both regenerate entry points: branch a fresh answer off the
   * user turn at `userIndex` using the currently selected model, dropping the
   * existing answer (and anything after the user turn) before the new one
   * streams in.
   */
  async function regenerateUserTurn(userIndex: number) {
    const userMessage = messages[userIndex];
    if (!userMessage || !conversationId) return;

    loadError = null;
    autoScrollEnabled = true;

    messages = messages.slice(0, userIndex + 1);

    await regenerateTurn(
      conversationId,
      userMessage.id,
      userMessage.content,
      (userMessage.files as UploadedFile[] | undefined) ?? [],
      webSearchEnabled,
    );
  }

  /**
   * Re-run the last turn after a failure or a dropped connection — the Retry
   * affordance and the auto-reconnect both land here. With a live conversation
   * it regenerates the last answer; a turn that died before the conversation was
   * created is re-sent from scratch.
   */
  async function handleRetryLastTurn() {
    if (isLoading || !modelReady) return;
    let i = messages.length - 1;
    while (i >= 0 && messages[i].role !== "user") i--;
    if (i < 0) return;
    const userMessage = messages[i];

    loadError = null;
    if (conversationId) {
      autoScrollEnabled = true;
      // Drop the failed answer (and anything after the user turn) before retrying.
      messages = messages.slice(0, i + 1);
      await regenerateTurn(
        conversationId,
        userMessage.id,
        userMessage.content,
        (userMessage.files as UploadedFile[] | undefined) ?? [],
        webSearchEnabled,
      );
    } else {
      // The turn never reached conversation creation — re-send it.
      messages = messages.slice(0, i);
      await handleSendMessage(
        userMessage.content,
        userMessage.files as UploadedFile[] | undefined,
        webSearchEnabled,
      );
    }
  }

  /**
   * Switch a message to another of its versions (ENGG-459). The server records
   * the choice and returns the conversation with that version shown; we render
   * exactly what it returns, so everything below the switcher follows.
   */
  async function handleSwitchVersion(messageId: string) {
    if (isLoading || isSwitchingVersion || !conversationId) return;
    try {
      // NOTE: deliberately NOT `isLoadingConversation` — that flag swaps the
      // whole view out for the loading container, which unmounts and rebuilds
      // every message (re-rendering markdown, re-fetching images) and reads as a
      // full-page flash. A switch only needs to swap `messages` in place; the
      // keyed {#each} then reuses the DOM for unchanged turns.
      isSwitchingVersion = true;
      loadError = null;
      const conversation = await switchBranch(conversationId, messageId);
      conversationTitle = conversation.title || null;
      messages = mapServerMessages(conversation);
      applyConversationTotals(conversation);
      // The shown version can expose a different artifact set — reset the panel
      // and re-prime the stream so it reflects the version now on screen.
      showArtifactPanel = false;
      restoreArtifactStream(conversationId);
    } catch (err) {
      loadError =
        err instanceof ApiError
          ? err
          : new ApiError(500, $_("chat.errors.failedToLoadConversation"));
    } finally {
      isSwitchingVersion = false;
    }
  }

  /**
   * A one-shot signal carrying the id of a user message whose in-place editor
   * should open. Used by the interrupted-response banner's "Edit prompt" action
   * to edit the prompt that produced the stopped answer; ChatMessage opens its
   * editor when this matches, then clears it.
   */
  let promptEditRequest = $state<string | null>(null);

  // "Edit prompt" on an interrupted answer: open the editor on the user message
  // that produced it.
  function handleEditPrompt(assistantId: string) {
    if (isLoading) return;
    const index = messages.findIndex((m) => m.id === assistantId);
    if (index < 0) return;
    let userIndex = index - 1;
    while (userIndex >= 0 && messages[userIndex].role !== "user") userIndex--;
    if (userIndex < 0) return;
    promptEditRequest = messages[userIndex].id;
  }

  function handleMcpAuthStatusChange(
    messageId: string,
    serverId: string,
    status: McpAuthRequest["status"],
  ) {
    messages = messages.map((msg) => {
      if (msg.id !== messageId || !msg.mcpAuthRequests) return msg;
      return {
        ...msg,
        mcpAuthRequests: msg.mcpAuthRequests.map((r) =>
          r.server_id === serverId ? { ...r, status } : r,
        ),
      };
    });
  }

  function handleMcpAuthConnected(messageId: string, serverId: string) {
    messages = messages.map((msg) => {
      if (msg.id !== messageId || !msg.mcpAuthRequests) return msg;
      return {
        ...msg,
        mcpAuthRequests: msg.mcpAuthRequests.map((r) =>
          r.server_id === serverId ? { ...r, status: "connected" as const } : r,
        ),
      };
    });

    // The connector now works again — refresh the Tools popup so it drops the
    // needs-reconnect state.
    void loadMcpServers();

    // Check if all auth requests for this message are now connected
    const msg = messages.find((m) => m.id === messageId);
    if (msg?.mcpAuthRequests?.every((r) => r.status === "connected")) {
      continueProcessingRequest(messageId);
    }
  }

  function handleMcpAuthError(
    messageId: string,
    serverId: string,
    errorMsg: string,
  ) {
    messages = messages.map((msg) => {
      if (msg.id !== messageId || !msg.mcpAuthRequests) return msg;
      return {
        ...msg,
        mcpAuthRequests: msg.mcpAuthRequests.map((r) =>
          r.server_id === serverId
            ? { ...r, status: "error" as const, error: errorMsg }
            : r,
        ),
      };
    });
  }

  function closeToolPrompts<T extends { tool_id: string; status: string }>(
    prompts: T[] | undefined,
    toolId?: string,
  ): T[] | undefined {
    return prompts?.map((prompt) =>
      prompt.status === "pending" && (!toolId || prompt.tool_id === toolId)
        ? { ...prompt, status: "closed" }
        : prompt,
    );
  }

  function updateAnsweredPrompt(
    generation: ChatGeneration,
    messageId: string,
    update: (message: ChatMessageType) => ChatMessageType,
  ) {
    if (generation.updateStreamingMessage && generation.messageId === messageId) {
      generation.updateStreamingMessage(update);
    } else if (isCurrentGeneration(generation)) {
      messages = messages.map((message) => message.id === messageId ? update(message) : message);
    }
  }

  async function handleToolApprovalDecision(
    messageId: string,
    toolId: string,
    promptId: string,
    decision: ToolDecision,
  ) {
    const generation = activeEntry;
    if (!generation || generation.messageId !== messageId) throw new Error("Prompt is no longer active.");
    await respondToolDecision(messageId, toolId, promptId, decision);
    updateAnsweredPrompt(generation, messageId, (message) =>
      resolveToolPrompt(message, { prompt_id: promptId, decision }));
  }

  async function handleToolElicitationResponse(
    messageId: string,
    toolId: string,
    promptId: string,
    decision: ElicitationDecision,
    content?: Record<string, unknown>,
  ) {
    const generation = activeEntry;
    if (!generation || generation.messageId !== messageId) throw new Error("Prompt is no longer active.");
    await respondElicitation(messageId, toolId, promptId, decision, content);
    updateAnsweredPrompt(generation, messageId, (message) =>
      resolveToolPrompt(message, { prompt_id: promptId, decision }));
  }

  // Resume a turn that paused for an MCP OAuth connect (the user has now
  // connected the connector). The paused answer is replaced by a fresh run of
  // the same user turn, streamed through the shared per-conversation machinery
  // so it stays isolated to this chat like any other reply (ENGG-530).
  async function continueProcessingRequest(assistantMessageId: string) {
    const msgIndex = messages.findIndex((m) => m.id === assistantMessageId);
    if (msgIndex <= 0 || !conversationId || !modelReady) return;

    // Walk back to the user turn this answer replied to — not always the
    // immediately preceding entry once edits/versions are in play (ENGG-459).
    let userIndex = msgIndex - 1;
    while (userIndex >= 0 && messages[userIndex].role !== "user") userIndex--;
    if (userIndex < 0) return;
    const userMessage = messages[userIndex];
    const continueConversationId = conversationId;

    loadError = null;
    autoScrollEnabled = true;
    // Drop the paused answer (its OAuth prompt is now resolved); the continued
    // run streams a fresh answer in its place.
    messages = messages.filter((m) => m.id !== assistantMessageId);

    await runAssistantStream({
      key: continueConversationId,
      conversationIdForGeneration: continueConversationId,
      promptText: userMessage.content,
      invoke: (callbacks) =>
        sendMessage({
          message: userMessage.content,
          conversationId: continueConversationId,
          provider: selectedProvider,
          modelName: selectedModel,
          uploadedFiles: userMessage.files?.map((f) => ({
            id: f.id,
            name: f.name || "",
            size: f.size || 0,
            type: f.type || "",
          })),
          webSearch: webSearchSupported && webSearchEnabled,
          selectedMcpServers,
          ...callbacks,
        }),
    });
  }

  function filterLatestById<T extends { tool_id: string }>(
    arr?: T[] | null,
  ): T[] {
    if (!arr || !arr.length) {
      return arr || [];
    }

    const uniqueIds = new Set<string>();
    const result: T[] = [];

    for (let i = arr.length - 1; i >= 0; i--) {
      if (!uniqueIds.has(arr[i].tool_id)) {
        uniqueIds.add(arr[i].tool_id);
        result.push(arr[i]);
      }
    }

    return result.reverse();
  }

  function mergeWebSearchResults(
    toolCalls: ToolCall[],
    toolsResults: ToolResult[],
    status: "completed" | "running" = "completed",
  ): MergedToolResult | null {
    // Get only web search tools
    const webSearchToolCalls = toolCalls.filter(
      (tc) => tc.kind === "web_search",
    );
    const webSearchToolResults = toolsResults.filter(
      (tr) => tr.kind === "web_search",
    );

    // If no web calls, return null
    if (!webSearchToolCalls || !webSearchToolCalls.length) {
      return null;
    }

    // If no results, return the last tool call
    if (!webSearchToolResults || !webSearchToolResults.length) {
      return {
        tool_name: toolCalls[toolCalls.length - 1].tool_name,
        kind: toolCalls[toolCalls.length - 1].kind,
        status,
      };
    }

    // Remove duplicates having same tool_id
    const latestResultsByToolId = filterLatestById(webSearchToolResults);

    // Merge results
    const tool_name = latestResultsByToolId[0].tool_name;
    const kind = latestResultsByToolId[0].kind;
    let query = latestResultsByToolId[0].web_search?.query || "";
    const queries = new Set<string>([]);
    const results = new Set<WebSearchResult>([]);

    latestResultsByToolId.forEach((curr) => {
      // Update query
      if (curr.web_search?.query) {
        query = curr.web_search?.query;
      }

      // Add new queries
      curr.web_search?.queries?.forEach((query) => {
        queries.add(query);
      });

      // Add new results
      curr.web_search?.results?.forEach((result) => {
        results.add(result);
      });
    });

    return {
      tool_name,
      kind,
      web_search: {
        query,
        queries: Array.from(queries),
        results: Array.from(results),
      },
      status,
    };
  }

  /**
   * Map a server conversation's messages into the client's ChatMessageType
   * shape. Shared by the initial load, version switching and the post-edit /
   * regenerate reload, so all three render a conversation identically — now
   * including per-message `versions` for the switcher (ENGG-459).
   */
  function mapServerMessages(conversation: any): ChatMessageType[] {
    return (conversation.messages || []).map((msg: any) => {
      const toolResults = msg.tool_results || msg.tools_results || [];
      const toolCalls = msg.tool_calls || [];

      // Reconstruct pending MCP OAuth requests from persisted tool_results.
      // The backend stores OAuth-required failures as tool_results with
      // status === 'error' and an authorization_url in the output payload.
      const mcpAuthRequests: McpAuthRequest[] = [];
      const seenServerIds = new Set<string>();
      for (const tr of toolResults) {
        const out = tr?.output;
        const authUrl = out?.authorization_url;
        const serverId = out?.server_id;
        if (
          tr?.status === "error" &&
          authUrl &&
          serverId &&
          !seenServerIds.has(serverId)
        ) {
          seenServerIds.add(serverId);
          const matchingCall = toolCalls.find(
            (tc: any) => tc.tool_id === tr.tool_id,
          );
          mcpAuthRequests.push({
            server_id: serverId,
            server_name: out.server_name || serverId,
            tool_name: matchingCall?.tool_name || tr.tool_name || "",
            authorization_url: authUrl,
            scopes: out.scopes,
            status: "pending",
          });
        }
      }

      return {
        id: msg.id,
        generating: msg.generating === true,
        isStreaming: msg.generating === true,
        role: msg.role,
        content: msg.parts.text || "",
        timestamp: msg.created_at || new Date().toISOString(),
        model: msg.model,
        usage: msg.usage,
        files: msg.parts.files || [],
        toolCalls,
        toolsResults: toolResults,
        mergedWebSearch: mergeWebSearchResults(
          toolCalls,
          toolResults,
          "completed",
        ),
        mcpAuthRequests:
          mcpAuthRequests.length > 0 ? mcpAuthRequests : undefined,
        // Server-declared artifacts (metadata only — content fetched by id).
        artifacts: msg.parts.artifacts || [],
        // Version metadata that drives the `< 1 / 2 >` switcher (ENGG-459).
        versions: msg.versions || undefined,
        // Why the turn stopped early, persisted across reloads so the
        // "response was interrupted" banner survives a refresh.
        stopReason: msg.stop_reason || undefined,
        cancelled: msg.stop_reason === "user_cancelled" || undefined,
      };
    });
  }

  /**
   * Re-fetch a conversation and re-render it. Used after an edit or regenerate
   * stream finishes, so the freshly branched version metadata (and any turns
   * the server recomputed) replace the optimistic view (ENGG-459).
   */
  async function reloadConversation(chatId: string) {
    const version = conversationLoadVersion;
    const conversation = await getConversation(chatId);
    if (disposed || conversationId !== chatId || version !== conversationLoadVersion) return;
    conversationTitle = conversation.title || null;
    messages = mapServerMessages(conversation);
    applyConversationTotals(conversation);
    restoreArtifactStream(chatId);
  }

  async function loadConversationFromUrl() {
    const loadVersion = ++conversationLoadVersion;
    pendingConversationModel = null;
    pollingStopId = null;
    const urlParams = new URLSearchParams(window.location.search);
    const chatId = urlParams.get("chatId");

    if (chatId) {
      try {
        isLoadingConversation = true;
        loadError = null;
        showArtifactPanel = false;

        // Switch the on-screen identity to the target chat *before* the fetch.
        // A reply still streaming in the chat we just left keeps its own
        // generation (keyed by its conversation id) and runs in the background;
        // pointing the view at the new chat now means a slow or failed load
        // (e.g. offline) shows this chat's loading/error state instead of the
        // previous chat's streaming bubble — which, via `!currentStreamingMessage`,
        // also suppressed the error banner entirely (ENGG-530).
        conversationId = chatId;
        messages = [];

        const conversation = await getConversation(chatId);
        if (disposed || loadVersion !== conversationLoadVersion) return;
        // Reflect the conversation's title in the browser tab.
        conversationTitle = conversation.title || null;

        // Convert server messages to the client's ChatMessageType shape.
        messages = mapServerMessages(conversation);
        applyConversationTotals(conversation);
        restoreArtifactStream(chatId);

        // Web search enabled
        webSearchEnabled = conversation.web_search_enabled || false;

        // Extract model and provider from conversation
        // Use last message model if messages exist, otherwise use conversation model
        let modelToUse = conversation.model;
        if (conversation.messages && conversation.messages.length > 0) {
          const lastMessage =
            conversation.messages[conversation.messages.length - 1];
          if (lastMessage.model) {
            modelToUse = lastMessage.model;
          }
        }

        selectConversationModel(modelToUse);
      } catch (err) {
        if (disposed || loadVersion !== conversationLoadVersion) return;
        // A fetch that never reached the server (offline / dropped connection)
        // throws a TypeError rather than an ApiError. Surface it as a clear
        // network error with a retry hint instead of a raw "Failed to fetch".
        const isNetworkError =
          (typeof navigator !== "undefined" && navigator.onLine === false) ||
          err instanceof TypeError;
        const apiError =
          err instanceof ApiError
            ? err
            : isNetworkError
              ? new ApiError(0, {
                  type: "rich",
                  code: 0,
                  description: $_("chat.errors.networkError"),
                  solution: $_("chat.errors.networkErrorSolution"),
                  description_key: "chat.errors.networkError",
                  solution_key: "chat.errors.networkErrorSolution",
                  params: {},
                  external_code: null,
                })
              : new ApiError(
                  500,
                  err instanceof Error
                    ? err.message
                    : $_("chat.errors.failedToLoadConversation"),
                );

        loadError = apiError;
        console.error("Failed to load conversation:", err);
        messages = []; // Clear messages on error
      } finally {
        if (disposed || loadVersion !== conversationLoadVersion) return;
        isLoadingConversation = false;

        // Wait for Svelte to finish updating the DOM with the new messages.
        await tick();

        // Open at the latest message. A long conversation keeps growing after
        // this first paint, so pin to the bottom until it settles rather than
        // scrolling once (which lands partway up on large chats).
        autoScrollEnabled = true;
        showScrollToBottom = false;
        scrollToBottomReliably();

        // Focus the input field
        messageInput?.focus();
      }
    } else {
      // No chatId in URL, clear everything. A fresh draft key detaches any
      // reply still streaming in the chat we just left, so this new chat starts
      // clean and that reply keeps running in the background (ENGG-530).
      conversationId = null;
      currentDraftKey = makeDraftKey();
      conversationTitle = null;
      messages = [];
      conversationCost = 0;
      conversationTokens = 0;
      loadError = null;
      isLoadingConversation = false;
      showArtifactPanel = false;

      // Set model and provider from query params, or default to the last-used
      // model (falling back to the latest available). An explicit ?model= param
      // always wins; otherwise applyDefaultModel() picks the right default once
      // the registry is available (loadModels re-applies it on first mount).
      const urlModel = urlParams.get("model");
      if (urlModel) {
        selectConversationModel(urlModel, urlParams.get("provider"));
      } else {
        applyDefaultModel();
      }
      webSearchEnabled = urlParams.get("webSearch") === "true";

      // A `?mcpServers=` deep link pre-seeds the sent list; loadMcpServers()
      // then overlays the user's server-stored switches (and preserves these
      // deep-link ids as externals). Without the param the list comes entirely
      // from the backend feed.
      const mcpServersParam = urlParams.get("mcpServers");
      selectedMcpServers = mcpServersParam ? mcpServersParam.split(",") : [];

      // Chat started from a project workspace: remember it so the new conversation gets linked.
      // Keep projectId in the URL so the association survives a reload before the first message
      // and stays visible while chatting; linking runs once (pendingProjectId is cleared after).
      pendingProjectId = urlParams.get("projectId");

      if (pendingProjectId) {
        loadProjectMcpServers(pendingProjectId);
      } else {
        // Not in a project workspace, so the conversation is the owner's alone.
        chatVisibility = "private";
      }

      // Check for an initial message in URL
      const initialMessage = urlParams.get("message");
      if (initialMessage) {
        // Clear the message and configuration params from URL
        const url = new URL(window.location.href);
        url.searchParams.delete("message");
        url.searchParams.delete("model");
        url.searchParams.delete("provider");
        url.searchParams.delete("webSearch");
        url.searchParams.delete("mcpServers");
        window.history.replaceState({}, "", url.toString());

        // Queue the prompt and send it once a real model is resolved. If the
        // registry is already loaded (e.g. an in-app navigation) applyDefaultModel
        // above has set selectedModel, so this flushes immediately; otherwise
        // loadModels() flushes it when the models arrive.
        pendingInitialMessage = initialMessage;
        flushPendingInitialMessage();
      }
    }
  }

  // Focus the chat input when requested (e.g., when "New Chat" is clicked).
  // "New Chat" navigates to "/", but if a brand-new chat is still streaming its
  // first reply the URL is already "/" (we don't navigate while it streams), so
  // the route doesn't change and loadConversationFromUrl won't run. Detach that
  // reply with a fresh draft key here too, so the composer clears and the reply
  // keeps streaming in the background rather than bouncing the user back to it.
  function handleFocusChatInput() {
    if (conversationId === null && activeEntry) {
      currentDraftKey = makeDraftKey();
    }
    messageInput?.focus();
  }

  // Command palette → switch the active model. The palette knows only the
  // registry keys, so resolve them against the loaded providers here.
  function handleCommandSelectModel(event: Event) {
    const detail = (event as CustomEvent<SelectModelDetail>).detail;
    if (!detail?.model) return;
    const provider =
      providers.find((p) => p.key === detail.provider) ??
      providers.find((p) => p.models?.some((m) => m.key === detail.model));
    const model = provider?.models?.find((m) => m.key === detail.model);
    if (provider && model) selectModel(provider, model);
  }

  // Command palette → flip the composer's web-search toggle.
  function handleCommandToggleWebSearch() {
    if (webSearchSupported) webSearchEnabled = !webSearchEnabled;
  }

  // Keep the tab title fresh when the open conversation is renamed or gets its
  // server-generated title (dispatched by the sidebar).
  function handleConversationTitleChanged(event: Event) {
    const detail = (event as CustomEvent<{ id?: string; title?: string }>)
      .detail;
    if (
      detail &&
      detail.id === conversationId &&
      typeof detail.title === "string"
    ) {
      conversationTitle = detail.title;
    }
  }

  onMount(() => {
    scrollToBottom(false);
    loadConversationFromUrl();
    loadModels();
    loadMcpServers();
    refreshBudget();

    // Focus the chat input if nothing else is focused
    if (!document.activeElement || document.activeElement === document.body) {
      messageInput?.focus();
    }

    // Listen for URL changes (when using history.pushState)
    window.addEventListener("popstate", handleUrlChange);

    // Listen for focus chat input event (from Sidebar "New Chat" button)
    window.addEventListener("focusChatInput", handleFocusChatInput);

    // Command palette actions targeting the active chat.
    window.addEventListener(APP_EVENTS.selectModel, handleCommandSelectModel);
    window.addEventListener(
      APP_EVENTS.toggleWebSearch,
      handleCommandToggleWebSearch,
    );

    // Keep the browser-tab title in sync with sidebar renames / auto-titles.
    window.addEventListener(
      "conversationTitleChanged",
      handleConversationTitleChanged,
    );

    // Also listen for custom pushstate events
    const originalPushState = history.pushState;
    history.pushState = function (...args) {
      originalPushState.apply(history, args);
      setTimeout(handleUrlChange, 0); // Small delay to ensure URL is updated
    };

    return () => {
      disposed = true;
      conversationLoadVersion++;
      window.removeEventListener("popstate", handleUrlChange);
      window.removeEventListener("focusChatInput", handleFocusChatInput);
      window.removeEventListener(
        APP_EVENTS.selectModel,
        handleCommandSelectModel,
      );
      window.removeEventListener(
        APP_EVENTS.toggleWebSearch,
        handleCommandToggleWebSearch,
      );
      window.removeEventListener(
        "conversationTitleChanged",
        handleConversationTitleChanged,
      );
      history.pushState = originalPushState;
      stopPinToBottom?.();
    };
  });
</script>

{#if isLoadingConversation}
  <!-- Loading state: wait until we know if there are messages -->
  <div
    class="chat-container chat-container--loading"
    role="status"
    aria-label={$_("chat.messageInput.loadingModels")}
    aria-busy="true"
  ></div>
{:else if visibleMessages.length === 0}
  <!-- Empty state — Figma "chat/empty-state" (159:15193, round 2) -->
  <div class="chat-container chat-container--empty">
    <div class="chat-scroll-area">
      <div class="welcome-hero">
        <div class="sticker-ring" aria-hidden="true">
          <div class="sticker-inner">
            <div class="chat-bubble-block">
              <svg
                class="bubble-icon"
                viewBox="-1.17 -1.17 24 24"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M 1.074 15.538 L 2.004 15.169 L 1.991 15.136 L 1.975 15.104 L 1.074 15.538 Z M 1.176 16.802 L 2.128 17.11 L 2.143 17.064 L 2.153 17.017 L 1.176 16.802 Z M 0.022 20.367 L -0.929 20.059 L -0.946 20.111 L -0.957 20.165 L 0.022 20.367 Z M 1.362 21.632 L 1.618 22.599 L 1.63 22.595 L 1.642 22.592 L 1.362 21.632 Z M 5.059 20.551 L 4.865 19.57 L 4.821 19.579 L 4.779 19.591 L 5.059 20.551 Z M 6.25 20.651 L 6.673 19.745 L 6.639 19.729 L 6.605 19.716 L 6.25 20.651 Z M 1.074 15.538 L 0.145 15.906 C 0.231 16.123 0.25 16.36 0.2 16.587 L 1.176 16.802 L 2.153 17.017 C 2.289 16.4 2.237 15.757 2.004 15.169 L 1.074 15.538 Z M 1.176 16.802 L 0.225 16.494 L -0.929 20.059 L 0.022 20.367 L 0.974 20.675 L 2.128 17.11 L 1.176 16.802 Z M 0.022 20.367 L -0.957 20.165 C -1.029 20.513 -1.01 20.873 -0.903 21.211 L 0.05 20.911 L 1.004 20.61 C 1 20.597 0.999 20.582 1.002 20.568 L 0.022 20.367 Z M 0.05 20.911 L -0.903 21.211 C -0.797 21.55 -0.605 21.856 -0.347 22.099 L 0.339 21.372 L 1.026 20.646 C 1.016 20.636 1.008 20.624 1.004 20.61 L 0.05 20.911 Z M 0.339 21.372 L -0.347 22.099 C -0.089 22.343 0.227 22.517 0.57 22.604 L 0.817 21.635 L 1.063 20.666 C 1.049 20.662 1.037 20.655 1.026 20.646 L 0.339 21.372 Z M 0.817 21.635 L 0.57 22.604 C 0.914 22.692 1.275 22.69 1.618 22.599 L 1.362 21.632 L 1.105 20.666 C 1.091 20.669 1.077 20.669 1.063 20.666 L 0.817 21.635 Z M 1.362 21.632 L 1.642 22.592 L 5.34 21.511 L 5.059 20.551 L 4.779 19.591 L 1.081 20.672 L 1.362 21.632 Z M 5.059 20.551 L 5.254 21.532 C 5.468 21.489 5.69 21.508 5.895 21.585 L 6.25 20.651 L 6.605 19.716 C 6.05 19.505 5.447 19.455 4.865 19.57 L 5.059 20.551 Z M 6.25 20.651 L 5.827 21.557 C 8.354 22.737 11.216 22.986 13.91 22.262 L 13.65 21.296 L 13.39 20.33 C 11.152 20.933 8.773 20.725 6.673 19.745 L 6.25 20.651 Z M 13.65 21.296 L 13.91 22.262 C 16.603 21.537 18.954 19.884 20.547 17.595 L 19.726 17.024 L 18.905 16.452 C 17.581 18.355 15.628 19.728 13.39 20.33 L 13.65 21.296 Z M 19.726 17.024 L 20.547 17.595 C 22.14 15.306 22.874 12.528 22.619 9.75 L 21.623 9.842 L 20.627 9.934 C 20.839 12.241 20.23 14.55 18.905 16.452 L 19.726 17.024 Z M 21.623 9.842 L 22.619 9.75 C 22.363 6.973 21.135 4.375 19.151 2.415 L 18.448 3.127 L 17.745 3.838 C 19.394 5.467 20.415 7.626 20.627 9.934 L 21.623 9.842 Z M 18.448 3.127 L 19.151 2.415 C 17.167 0.455 14.554 -0.741 11.774 -0.963 L 11.694 0.034 L 11.615 1.031 C 13.925 1.215 16.097 2.209 17.745 3.838 L 18.448 3.127 Z M 11.694 0.034 L 11.774 -0.963 C 8.994 -1.184 6.225 -0.416 3.955 1.205 L 4.536 2.018 L 5.118 2.832 C 7.004 1.485 9.305 0.847 11.615 1.031 L 11.694 0.034 Z M 4.536 2.018 L 3.955 1.205 C 1.686 2.826 0.062 5.197 -0.63 7.898 L 0.339 8.147 L 1.307 8.395 C 1.882 6.149 3.232 4.179 5.118 2.832 L 4.536 2.018 Z M 0.339 8.147 L -0.63 7.898 C -1.322 10.6 -1.037 13.46 0.174 15.972 L 1.074 15.538 L 1.975 15.104 C 0.969 13.016 0.732 10.64 1.307 8.395 L 0.339 8.147 Z"
                  fill="currentColor"
                  fill-rule="nonzero"
                ></path>
              </svg>
            </div>
          </div>
        </div>
        <h2 class="main-title">{$_("chat.emptyState.title")}</h2>
        <div class="greeting">
          <p class="greeting__sub">{$_("chat.emptyState.description")}</p>
        </div>
      </div>

      <div class="spacer-40" aria-hidden="true"></div>

      <div class="input-section">
        <BudgetBanner
          {budget}
          requesting={budgetRequesting}
          onRequestMore={handleRequestBudgetRaise}
        />
        <MessageInput
          bind:this={messageInput}
          onSend={handleSendMessage}
          disabled={isLoading}
          canStop={canStopGeneration}
          stopping={isStopping}
          onStop={handleStopGeneration}
          placeholder={selectedIsImageModel
            ? $_("chat.messageInput.placeholderImage")
            : selectedModel
              ? $_("chat.messageInput.placeholderWithModel", {
                  values: { model: selectedModel },
                })
              : $_("chat.messageInput.placeholder")}
          imageModelSelected={selectedIsImageModel}
          {selectedModel}
          {selectedProvider}
          {mcpServers}
          {selectedMcpServers}
          {loadingMcpServers}
          {mcpServersError}
          {webSearchEnabled}
          onWebSearchToggle={handleCommandToggleWebSearch}
          onMcpToggle={toggleMcpServer}
          onReloadConnectors={loadMcpServers}
          onRemoveModel={handleRemoveModel}
          onModelSelect={selectModel}
          {providers}
          {specialties}
          {priceTiers}
          {globalAttachments}
          {loadingModels}
          {modelReady}
          {modelsError}
          onReloadModels={loadModels}
          {conversationId}
          bind:pendingSkillIds
        />
        <!-- Mirror the composer meta bar so the usage/department-budget meter (its
             popover) is reachable on the empty chat too, not only mid-conversation
             (ENGG-570). On a fresh chat there is no spend yet, so the meter shows
             only when a department budget is configured and leads with it. -->
        <div class="composer-meta-bar">
          <div class="meta-spacer" aria-hidden="true"></div>
          <span class="disclaimer">{$_("chat.emptyState.aiDisclaimer")}</span>
          <div class="usage-slot">
            <UsageMeter
              {conversationCost}
              {conversationTokens}
              {contextWindow}
              {contextTokens}
              {budget}
              modelName={findModel(providers, selectedModel, selectedProvider)?.model?.name ?? selectedModel}
              onNewChat={startNewChat}
            />
          </div>
        </div>
      </div>

      <div class="spacer-32" aria-hidden="true"></div>

      <div class="cards-row">
        {#each suggestionCards as card (card.id)}
          <button
            class="sug-card"
            type="button"
            onclick={() => messageInput?.setMessage(card.prompt)}
          >
            <span class="sug-card__icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                <path
                  d={card.icon}
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                />
              </svg>
            </span>
            <span class="sug-card__copy">
              <span class="sug-card__title">{card.title}</span>
              <span class="sug-card__body">{card.body}</span>
            </span>
          </button>
        {/each}
      </div>
    </div>

    {#if error && !currentStreamingMessage}
      <div
        class="error-banner error-banner--centered"
        role="alert"
        aria-live="assertive"
        class:error-banner--warning={error.externalCode === "budget_warning"}
      >
        <div class="error-icon" aria-hidden="true">
          {#if error.externalCode === "budget_warning"}
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              aria-hidden="true"
            >
              <path
                d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3.05h16.94a2 2 0 0 0 1.71-3.05l-8.47-14.14a2 2 0 0 0-3.42 0z"
              ></path>
              <line x1="12" y1="9" x2="12" y2="13"></line>
              <line x1="12" y1="17" x2="12.01" y2="17"></line>
            </svg>
          {:else}
            <svg
              width="20"
              height="20"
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
          {/if}
        </div>
        <div class="error-content">
          <span class="error-title">
            {getLocalizedError(error, "description", $_) ||
              $_("error.fallback.description")}
          </span>
          {#if getLocalizedError(error, "solution", $_)}
            <span class="error-message">
              {getLocalizedError(error, "solution", $_)}
            </span>
          {/if}
        </div>
        <button
          class="dismiss-btn"
          onclick={dismissError}
          aria-label={$_("chat.errors.dismissError")}
          title={$_("chat.errors.dismissError")}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
      </div>
    {/if}
  </div>
{:else}
  <!-- Active chat: bottom-anchored input -->
  <div class="chat-layout" class:chat-layout--with-artifact={showArtifactPanel}>
    <div class="chat-container">
      <div
        class="messages-container"
        bind:this={messagesContainer}
        onscroll={handleScroll}
        role="log"
        aria-live="polite"
        aria-label={$_("chat.messageInput.messageInput")}
      >
        <div class="messages-inner">
          {#each visibleMessages as message, index (message.id)}
            <!-- Chat message -->
            <ChatMessage
              {message}
              isLastAssistant={message.role === "assistant" &&
                message.id === lastAssistantId}
              onEdit={handleEditMessage}
              onRegenerate={message.role === "assistant"
                ? handleRegenerate
                : handleRegenerateFromUser}
              onEditPrompt={message.role === "assistant"
                ? handleEditPrompt
                : undefined}
              onSwitchVersion={handleSwitchVersion}
              openEditFor={promptEditRequest}
              onEditOpened={() => (promptEditRequest = null)}
              isBusy={isLoading || isSwitchingVersion}
              {selectedModelInfo}
              {providers}
              onMcpAuthConnected={(serverId) =>
                handleMcpAuthConnected(message.id, serverId)}
              onMcpAuthError={(serverId, err) =>
                handleMcpAuthError(message.id, serverId, err)}
              onMcpAuthStatusChange={(serverId, status) =>
                handleMcpAuthStatusChange(message.id, serverId, status)}
              onToolApprovalDecision={(toolId, promptId, decision) =>
                handleToolApprovalDecision(message.id, toolId, promptId, decision)}
              onToolElicitationResponse={(toolId, promptId, decision, content) =>
                handleToolElicitationResponse(message.id, toolId, promptId, decision, content)}
              onShowArtifact={handleShowArtifact}
            />
          {/each}

          {#if isTyping}
            <div
              role="status"
              aria-label={$_("chat.messageInput.loadingModels")}
              aria-live="polite"
            >
              <TypingIndicator generatingImage={selectedIsImageModel} />
            </div>
          {/if}

          {#if error && !currentStreamingMessage}
            <div
              class="error-banner"
              role="alert"
              aria-live="assertive"
              class:error-banner--warning={error.externalCode ===
                "budget_warning"}
            >
              <div class="error-icon" aria-hidden="true">
                {#if error.externalCode === "budget_warning"}
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    aria-hidden="true"
                  >
                    <path
                      d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3.05h16.94a2 2 0 0 0 1.71-3.05l-8.47-14.14a2 2 0 0 0-3.42 0z"
                    ></path>
                    <line x1="12" y1="9" x2="12" y2="13"></line>
                    <line x1="12" y1="17" x2="12.01" y2="17"></line>
                  </svg>
                {:else}
                  <svg
                    width="20"
                    height="20"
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
                {/if}
              </div>
              <div class="error-content">
                <span class="error-title">
                  {getLocalizedError(error, "description", $_) ||
                    $_("error.fallback.description")}
                </span>
                {#if getLocalizedError(error, "solution", $_)}
                  <span class="error-message">
                    {getLocalizedError(error, "solution", $_)}
                  </span>
                {/if}
              </div>
              {#if error.externalCode !== "budget_warning"}
                <button
                  class="retry-btn"
                  onclick={handleRetryLastTurn}
                  disabled={isLoading || autoReconnecting}
                  title={$_("chat.errors.retry")}
                >
                  {#if autoReconnecting}
                    <span class="retry-spinner" aria-hidden="true"></span>
                    <span>{$_("chat.errors.reconnecting")}</span>
                  {:else}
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
                      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                      <polyline points="21 3 21 9 15 9" />
                    </svg>
                    <span>{$_("chat.errors.retry")}</span>
                  {/if}
                </button>
              {/if}
              <button
                class="dismiss-btn"
                onclick={dismissError}
                aria-label={$_("chat.errors.dismissError")}
                title={$_("chat.errors.dismissError")}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  aria-hidden="true"
                >
                  <line x1="18" y1="6" x2="6" y2="18"></line>
                  <line x1="6" y1="6" x2="18" y2="18"></line>
                </svg>
              </button>
            </div>
          {/if}
        </div>
      </div>

      <!-- The navigator's tick rail sits on the right edge; hide it while the
           artifact panel occupies that half so the two don't overlap. -->
      {#if !showArtifactPanel}
        <MessageScrollNavigator {messages} scrollContainer={messagesContainer} />
      {/if}

      <div class="input-container">
        {#if showScrollToBottom}
          <button
            class="scroll-to-bottom-btn"
            onclick={handleScrollToBottomClick}
            title={$_("chat.scrollToLatest")}
            aria-label={$_("chat.scrollToLatest")}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <line x1="12" y1="5" x2="12" y2="19"></line>
              <polyline points="19 12 12 19 5 12"></polyline>
            </svg>
          </button>
        {/if}
        <BudgetBanner
          {budget}
          requesting={budgetRequesting}
          onRequestMore={handleRequestBudgetRaise}
        />
        <MessageInput
          bind:this={messageInput}
          onSend={handleSendMessage}
          disabled={isLoading}
          canStop={canStopGeneration}
          stopping={isStopping}
          onStop={handleStopGeneration}
          placeholder={selectedIsImageModel
            ? $_("chat.messageInput.placeholderImage")
            : selectedModel
              ? $_("chat.messageInput.placeholderWithModel", {
                  values: { model: selectedModel },
                })
              : $_("chat.messageInput.placeholder")}
          imageModelSelected={selectedIsImageModel}
          {selectedModel}
          {selectedProvider}
          {mcpServers}
          {selectedMcpServers}
          {loadingMcpServers}
          {mcpServersError}
          {webSearchEnabled}
          onWebSearchToggle={handleCommandToggleWebSearch}
          onMcpToggle={toggleMcpServer}
          onReloadConnectors={loadMcpServers}
          onRemoveModel={handleRemoveModel}
          onModelSelect={selectModel}
          {providers}
          {specialties}
          {priceTiers}
          {globalAttachments}
          {loadingModels}
          {modelReady}
          {modelsError}
          onReloadModels={loadModels}
          {conversationId}
          bind:pendingSkillIds
        />
        <div class="composer-meta-bar">
          <div class="meta-spacer" aria-hidden="true"></div>
          <p class="ai-disclaimer">{$_("chat.emptyState.aiDisclaimer")}</p>
          <div class="usage-slot">
            <UsageMeter
              {conversationCost}
              {conversationTokens}
              {contextWindow}
              {contextTokens}
              {budget}
              modelName={findModel(providers, selectedModel, selectedProvider)?.model?.name ?? selectedModel}
              onNewChat={startNewChat}
            />
          </div>
        </div>
      </div>
    </div>

    {#if showArtifactPanel}
      <div class="artifact-panel-wrapper">
        <ArtifactPanel
          artifacts={panelArtifacts}
          activeIndex={panelActiveIndex}
          onselect={handleSelectArtifact}
          onclose={handleCloseArtifact}
        />
      </div>
    {/if}
  </div>
{/if}

<style>
  .chat-layout {
    display: flex;
    height: 100vh;
    width: 100%;
  }

  .chat-layout .chat-container {
    flex: 1;
    min-width: 0;
    transition: flex 0.3s ease;
  }

  .chat-layout--with-artifact .chat-container {
    flex: 1;
  }

  .artifact-panel-wrapper {
    width: 50%;
    max-width: 50%;
    flex-shrink: 0;
    animation: artifactPanelIn 0.3s cubic-bezier(0.4, 0, 0.2, 1);
  }

  @keyframes artifactPanelIn {
    from {
      width: 0;
      opacity: 0;
    }
    to {
      width: 50%;
      opacity: 1;
    }
  }

  .chat-container {
    display: flex;
    flex-direction: column;
    height: 100vh;
    width: 100%;
    background: var(--gx-page);
  }

  .chat-container--loading {
    display: flex;
  }

  .messages-container {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    scroll-behavior: smooth;
    position: relative;
  }

  /* Transcript column — chat-empty-state.html ".conv-scroll" / ".msg-row":
     a 720px measure that lines up with the composer below it, 60px of lead-in
     and 32px between turns. 768px = 720px + the 24px gutters. */
  .messages-inner {
    max-width: 1048px;
    margin: 0 auto;
    width: 100%;
    box-sizing: border-box;
    padding: 60px 24px 32px;
    display: flex;
    flex-direction: column;
    gap: 32px;
  }

  /* ===== Empty state (Figma "chat/empty-state" 159:15193) ===== */
  .chat-container--empty {
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
    background: var(--gx-page);
  }

  .chat-scroll-area {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    flex-grow: 1;
    align-self: stretch;
    padding: 60px 40px 40px;
    overflow-y: auto;
    /* A flex item defaults to min-width:auto, which pinned this column to its
       content's min-content width — the 720px measure plus 80px of padding — so
       the empty state overflowed any viewport narrower than 800px and pushed the
       third card off-screen. */
    min-width: 0;
    width: 100%;
    box-sizing: border-box;
  }

  .welcome-hero {
    display: flex;
    flex-direction: column;
    gap: 16px;
    align-items: center;
    align-self: stretch;
    flex-shrink: 0;
  }

  /* Three-layer sticker (round 2): a conic-gradient ring around a soft
     off-white disc around the brand-blue chat-bubble tile. Design review
     ENGG-426 called the 104px sticker oversized; scaled to 88px, with the
     glyph kept proportionally larger (24/56) so it reads more clearly.
     Motion (Figma): the whole sticker breathes on a 6.4s scale loop. Switched
     off by the global prefers-reduced-motion rule in app.css. */
  .sticker-ring {
    position: relative;
    width: 88px;
    height: 88px;
    border-radius: 44px;
    background: conic-gradient(
      from 90deg at 50% 50%,
      rgb(79, 114, 210) 0deg,
      rgb(96, 150, 228) 126deg,
      rgb(147, 174, 234) 252deg,
      rgb(79, 114, 210) 360deg
    );
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    animation: sticker-breathe 6.4s linear infinite;
  }

  @keyframes sticker-breathe {
    0% {
      animation-timing-function: ease-in-out;
      scale: 1 1;
    }
    25% {
      animation-timing-function: ease-in-out;
      scale: 1.06 1.06;
    }
    50% {
      animation-timing-function: ease-in-out;
      scale: 1 1;
    }
    75% {
      animation-timing-function: ease-in-out;
      scale: 1.06 1.06;
    }
    100% {
      scale: 1 1;
    }
  }

  .sticker-inner {
    position: relative;
    width: 81px;
    height: 83px;
    border-radius: 42px;
    background: var(--gx-sticker-disc);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .chat-bubble-block {
    width: 56px;
    height: 56px;
    border-radius: 16px;
    background: rgb(63, 92, 184);
    box-shadow: 0 6px 16px 0 rgba(63, 92, 184, 0.251);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  /* The glyph path overshoots a 0..21.668 box by ~1px on every side, so the
     viewBox is padded to fit it whole; overflow stays visible as a safeguard
     against clipping at the edges. */
  .bubble-icon {
    width: 22px;
    height: 22px;
    color: #fff;
    overflow: visible;
    flex-shrink: 0;
  }

  /* Design specifies Sora, not loaded elsewhere in the app; Montserrat is
     the existing display face and the design's own fallback after Sora. */
  .main-title {
    margin: 0;
    font-family: var(--gx-font-display);
    font-weight: 700;
    font-size: 26px;
    line-height: 100%;
    text-align: center;
    background: linear-gradient(90deg, #3F5CB8 0%, #4A86D6 100%);
    -webkit-background-clip: text;
    background-clip: text;
    -webkit-text-fill-color: transparent;
  }

  .greeting {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: center;
    align-self: stretch;
  }

  .greeting__sub {
    margin: 0;
    font-family: var(--gx-font);
    font-weight: 600;
    font-size: 20px;
    line-height: 100%;
    text-align: center;
    color: var(--gx-slate-900);
    text-wrap: pretty;
  }

  .spacer-40 {
    height: 40px;
    flex-shrink: 0;
    align-self: stretch;
  }

  .spacer-32 {
    height: 32px;
    flex-shrink: 0;
    align-self: stretch;
  }

  /* Composer column and cards row share the design's 720px measure. Expressed as
     `width:100%; max-width:720px` rather than the reverse so neither can demand
     more width than the column actually has. */
  .input-section {
    width: 100%;
    max-width: 720px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: center;
    flex-shrink: 0;
  }

  .disclaimer {
    align-self: stretch;
    font-family: var(--gx-font-display);
    font-weight: 400;
    font-size: 11px;
    line-height: 14px;
    text-align: center;
    color: var(--gx-slate-400);
  }

  .cards-row {
    width: 100%;
    max-width: 720px;
    /* auto-fit + minmax reflows 3 -> 2 -> 1 at whatever width the column has,
       keeping every card the same size (a wrapping flex row would stretch a lone
       card on the last line) and equal height per row. */
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: 16px;
    align-items: stretch;
  }

  .sug-card {
    min-width: 0;
    min-height: 143px;
    display: flex;
    flex-direction: column;
    /* app.css sets `align-items: center; justify-content: center` on every
       `button`, which centres the 36px icon and floats the whole stack
       vertically. The design leaves both at their initial value: icon, title
       and body all flush left, content top-aligned. */
    align-items: stretch;
    justify-content: flex-start;
    gap: 12px;
    padding: 20px;
    border: none;
    border-radius: 16px;
    background: var(--gx-card);
    box-shadow:
      inset 0 0 0 1px var(--gx-ring-soft),
      0 4px 16px 0 rgba(15, 23, 42, 0.0235);
    text-align: left;
    cursor: pointer;
    backdrop-filter: none;
    transition:
      box-shadow 120ms ease,
      transform 120ms ease;
  }

  .sug-card:hover {
    background: var(--gx-card);
    box-shadow:
      inset 0 0 0 1px rgb(203, 213, 225),
      0 8px 22px 0 rgba(15, 23, 42, 0.055);
    transform: translateY(-1px);
  }

  .sug-card:focus-visible {
    outline: 2px solid var(--gx-teal);
    outline-offset: 2px;
  }

  .sug-card__icon {
    display: flex;
    width: 36px;
    height: 36px;
    border-radius: 10px;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    background: var(--gx-org-brand-alt-tint);
    color: var(--gx-org-brand-alt);
  }

  .sug-card__copy {
    display: flex;
    flex-direction: column;
    gap: 6px;
    align-self: stretch;
  }

  .sug-card__title {
    font-family: var(--gx-font);
    font-weight: 600;
    font-size: 14px;
    line-height: 100%;
    color: var(--gx-card-title-ink);
  }

  .sug-card__body {
    font-family: var(--gx-font-display);
    font-weight: 400;
    font-size: 12px;
    line-height: 16px;
    color: var(--gx-an-sub);
    text-wrap: pretty;
  }

  .ai-disclaimer {
    margin: 0.5rem 0 0 0;
    font-size: 0.75rem;
    color: var(--text-tertiary, rgba(128, 128, 128, 0.6));
    text-align: center;
  }

  .input-container .ai-disclaimer {
    margin: 0;
    width: auto;
    max-width: 680px;
    font-family: var(--gx-font-display);
    font-weight: 400;
    font-size: 11px;
    line-height: 14px;
    text-align: center;
    color: var(--gx-slate-400);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    padding: 0 12px;
  }

  .error-banner--centered {
    position: absolute;
    bottom: 2rem;
    left: 50%;
    transform: translateX(-50%);
    max-width: 500px;
    width: calc(100% - 2rem);
  }

  .error-banner {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 1rem 1.25rem;
    margin: 1rem 0;
    background: linear-gradient(
      135deg,
      rgba(239, 68, 68, 0.1) 0%,
      rgba(239, 68, 68, 0.05) 100%
    );
    border: 1px solid rgba(239, 68, 68, 0.2);
    border-radius: 12px;
    color: #ef4444;
    backdrop-filter: blur(10px);
    animation: slideIn 0.3s cubic-bezier(0.4, 0, 0.2, 1);
    position: relative;
    overflow: hidden;
  }

  .error-banner::before {
    content: "";
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 2px;
    background: linear-gradient(90deg, #ef4444 0%, #f87171 100%);
  }

  .error-banner--warning {
    background: linear-gradient(
      135deg,
      rgba(245, 158, 11, 0.1) 0%,
      rgba(245, 158, 11, 0.05) 100%
    );
    border: 1px solid rgba(245, 158, 11, 0.2);
    color: #f59e0b;
  }

  .error-banner--warning::before {
    background: linear-gradient(90deg, #f59e0b 0%, #fbbf24 100%);
  }

  .error-banner--warning .error-icon {
    background: rgba(245, 158, 11, 0.1);
  }

  .error-banner--warning .error-title {
    color: #f59e0b;
  }

  .error-banner--warning .error-message {
    color: rgba(245, 158, 11, 0.8);
  }

  .error-banner--warning .dismiss-btn {
    color: rgba(245, 158, 11, 0.6);
  }

  .error-banner--warning .dismiss-btn:hover {
    background: rgba(245, 158, 11, 0.1);
    color: #f59e0b;
  }

  @keyframes slideIn {
    from {
      opacity: 0;
      transform: translateY(-10px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  .error-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    background: rgba(239, 68, 68, 0.1);
    border-radius: 8px;
    flex-shrink: 0;
  }

  .error-content {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }

  .error-title {
    font-size: 0.875rem;
    font-weight: 600;
    color: #ef4444;
  }

  .error-message {
    font-size: 0.875rem;
    color: rgba(239, 68, 68, 0.8);
    line-height: 1.5;
  }

  .retry-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0.4rem 0.75rem;
    background: rgba(239, 68, 68, 0.1);
    border: 1px solid rgba(239, 68, 68, 0.25);
    border-radius: 8px;
    color: #ef4444;
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s ease;
    flex-shrink: 0;
    white-space: nowrap;
  }

  .retry-btn:hover:not(:disabled) {
    background: rgba(239, 68, 68, 0.18);
    border-color: rgba(239, 68, 68, 0.4);
  }

  .retry-btn:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .retry-spinner {
    width: 13px;
    height: 13px;
    border: 2px solid rgba(239, 68, 68, 0.3);
    border-top-color: #ef4444;
    border-radius: 50%;
    animation: retrySpin 0.7s linear infinite;
  }

  @keyframes retrySpin {
    to {
      transform: rotate(360deg);
    }
  }

  .dismiss-btn {
    padding: 0.5rem;
    background: transparent;
    border: none;
    color: rgba(239, 68, 68, 0.6);
    cursor: pointer;
    border-radius: 8px;
    transition: all 0.2s ease;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .dismiss-btn:hover {
    background: rgba(239, 68, 68, 0.1);
    color: #ef4444;
    transform: scale(1.1);
  }

  .dismiss-btn:focus-visible {
    outline: 2px solid #ef4444;
    outline-offset: 2px;
  }

  /* Bottom composer bar — chat-empty-state.html ".conv-bottom-area": the page
     surface, a hairline rule against the transcript and the same 720px
     composer column the empty state uses. */
  .input-container {
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    padding: 16px 60px 20px;
    background: var(--gx-page);
    position: relative;
    width: 100%;
    box-sizing: border-box;
  }

  /* Meta bar below the composer: aligns the usage meter directly with the right edge
     of the composer box, while keeping the AI disclaimer centered. */
  .composer-meta-bar {
    width: min(1048px, 100%);
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    position: relative;
    min-height: 28px;
    margin-top: 4px;
    padding: 0 4px;
    box-sizing: border-box;
  }

  .meta-spacer {
    min-width: 0;
  }

  .usage-slot {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    z-index: 20;
    min-width: 0;
  }

  @media (max-width: 768px) {
    .composer-meta-bar {
      display: flex;
      flex-direction: column-reverse;
      align-items: center;
      gap: 6px;
      min-height: auto;
      margin-top: 2px;
    }

    .meta-spacer {
      display: none;
    }

    .usage-slot {
      width: 100%;
      justify-content: flex-end;
    }
  }


  /* Floating "jump to latest" control — sits just above the composer, centred
     over the transcript column (so it follows the artifact-panel split). */
  .scroll-to-bottom-btn {
    position: absolute;
    top: -34px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 38px;
    height: 38px;
    border-radius: 50%;
    border: 1px solid var(--surface-border);
    background: var(--surface-card, var(--gx-page));
    color: var(--text-primary);
    cursor: pointer;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18);
    transition:
      transform 0.15s ease,
      background 0.15s ease;
    animation: scrollBtnIn 0.18s ease both;
  }

  /* The global `svg { max-width: 100% }` collapses the icon to 0 width inside
     this flex button, so clear that cap and pin an explicit size. */
  .scroll-to-bottom-btn svg {
    width: 20px;
    height: 20px;
    min-width: 20px;
    max-width: none;
    flex-shrink: 0;
  }

  .scroll-to-bottom-btn:hover {
    background: var(--btn-tertiary);
    transform: translateX(-50%) translateY(-2px);
  }

  @keyframes scrollBtnIn {
    from {
      opacity: 0;
      transform: translateX(-50%) translateY(6px);
    }
    to {
      opacity: 1;
      transform: translateX(-50%) translateY(0);
    }
  }

  /* The composer itself keeps the design's fixed measure. */
  .input-container :global(.input-area-wrapper) {
    width: min(1048px, 100%);
  }

  /* Custom scrollbar */
  .messages-container::-webkit-scrollbar {
    width: 8px;
  }

  .messages-container::-webkit-scrollbar-track {
    background: transparent;
  }

  .messages-container::-webkit-scrollbar-thumb {
    background: var(--glass-stroke-light);
    border-radius: 4px;
    transition: background 0.2s ease;
  }

  .messages-container::-webkit-scrollbar-thumb:hover {
    background: var(--text-secondary);
  }

  @media (max-width: 768px) {
    /* Fill the shell's content box rather than the viewport: on mobile the
       app renders a ~45px header above this, so a hardcoded 100vh overflows
       its parent by exactly the header's height. */
    .chat-layout {
      height: 100%;
    }

    .chat-container {
      height: 100%;
    }

    .messages-inner {
      padding: 24px 16px 20px;
      gap: 20px;
    }

    .messages-container {
      min-height: 0;
    }

    .chat-scroll-area {
      padding: 32px 16px 24px;
      justify-content: flex-start;
    }

    .sticker-ring {
      width: 84px;
      height: 84px;
      border-radius: 42px;
    }

    .sticker-inner {
      width: 78px;
      height: 79px;
      border-radius: 40px;
    }

    .chat-bubble-block {
      width: 52px;
      height: 52px;
      border-radius: 15px;
    }

    .bubble-icon {
      width: 20px;
      height: 20px;
    }

    .main-title {
      font-size: 22px;
    }

    .greeting__sub {
      font-size: 17px;
      line-height: 130%;
    }

    .spacer-40 {
      height: 24px;
    }

    .spacer-32 {
      height: 24px;
    }

    /* The grid already reflows; on small screens just let the cards shrink to
       their content instead of holding the design's 143px card height. */
    .sug-card {
      min-height: 0;
    }

    .input-container {
      padding: 12px 16px 16px;
    }

    .ai-disclaimer {
      margin: 0.25rem 0 0 0;
      font-size: 0.75rem;
    }

    .input-container .ai-disclaimer {
      margin: 0;
    }
  }

  @media (max-width: 480px) {
    .sticker-ring {
      width: 72px;
      height: 72px;
      border-radius: 36px;
    }

    .sticker-inner {
      width: 66px;
      height: 67px;
      border-radius: 34px;
    }

    .chat-bubble-block {
      width: 44px;
      height: 44px;
      border-radius: 13px;
    }

    .bubble-icon {
      width: 17px;
      height: 17px;
    }

    .main-title {
      font-size: 20px;
    }

    .greeting__sub {
      font-size: 15px;
      line-height: 130%;
    }
  }
</style>
