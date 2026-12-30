<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import type { ChatMessage, McpAuthRequest } from "../../../types/chat";
  import type { ToolResult, GeneratedFile } from "../../../types/toolCall";
  import { renderMarkdown, copyToClipboard } from "../../../utils/markdown";
  import ConnectorConnectCard from "./ConnectorConnectCard.svelte";
  import { iconUrl } from "../../../api/admin/connectors";
  import {
    providerIconSvg,
    providerIconUrl,
  } from "../../../utils/providerIcon";
  import { onMount, onDestroy, tick, untrack } from "svelte";
  import {
    findModel,
    isImageModel,
    isGrenginEngineModel,
    type ProviderInfo,
  } from "../../../api/models";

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

  // Highlight.js themes are imported statically in app.css and gated by
  // prefers-color-scheme media queries, so we only need to keep isDarkMode
  // in sync for provider-icon swapping below.
  onMount(() => {
    syncThemeState();
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    mediaQuery.addEventListener("change", syncThemeState);
    return () => mediaQuery.removeEventListener("change", syncThemeState);
  });
  import {
    speechSynthesisSupported,
    subscribeTTSState,
    toggleSpeaking,
    stopSpeaking,
    type TTSState,
  } from "../../../utils/tts";
  import { downloadFile } from "../../../api/fileApi";
  import { formatRelativeTime } from "../../../utils/format";
  import { _ } from "svelte-i18n";
  import { get } from "svelte/store";
  import WebSearch from "./WebSearch.svelte";
  import ToolCallTimeline from "./ToolCallTimeline.svelte";
  import RunJsStep from "./RunJsStep.svelte";
  import FlintChart from "./FlintChart.svelte";
  import McpOAuthPrompt from "./McpOAuthPrompt.svelte";
  import McpApprovalPrompt from "./McpApprovalPrompt.svelte";
  import McpElicitationPrompt from "./McpElicitationPrompt.svelte";
  import type { ToolDecision, ElicitationDecision } from "../../../api/chatApi";
  import MessageVersions from "./MessageVersions.svelte";
  import {
    extractMessageArtifacts,
    stripArtifactTags,
    type ArtifactItem,
  } from "../artifacts";

  interface Props {
    message: ChatMessage & {
      files?: Array<{ id: string; name?: string; type?: string }>;
    };
    onEdit?: (id: string, newContent: string) => void;
    /** Regenerate this assistant answer (ENGG-459); given the assistant message id. */
    onRegenerate?: (id: string) => void;
    /** "Edit prompt" on an interrupted answer; given the assistant message id. */
    onEditPrompt?: (id: string) => void;
    /** Switch to a sibling version by its message id (ENGG-459). */
    onSwitchVersion?: (messageId: string) => void;
    /** When this equals the message id, open its in-place editor (e.g. "Edit prompt"). */
    openEditFor?: string | null;
    /** Called once the editor has been opened for `openEditFor`, so the parent can clear it. */
    onEditOpened?: () => void;
    /**
     * An answer is streaming somewhere in the conversation. While true, Edit,
     * Regenerate and version switching are disabled so nothing changes mid-flight.
     */
    isBusy?: boolean;
    /**
     * This is the most recent assistant turn (ENGG-510). Its action row is
     * pinned open on every screen size; every other message reveals its row on
     * hover (desktop) or always/long-press (mobile).
     */
    isLastAssistant?: boolean;
    selectedModelInfo?: ProviderInfo;
    providers?: ProviderInfo[];
    onMcpAuthConnected?: (serverId: string) => void;
    onMcpAuthError?: (serverId: string, error: string) => void;
    onMcpAuthStatusChange?: (
      serverId: string,
      status: McpAuthRequest["status"],
    ) => void;
    /** The user answered a write step's approval card. */
    onToolApprovalDecision?: (toolId: string, decision: ToolDecision) => void;
    /** The user answered an MCP elicitation prompt. */
    onToolElicitationResponse?: (
      toolId: string,
      decision: ElicitationDecision,
      content?: Record<string, unknown>,
    ) => void;
    /** Prompt answers by tool_id — the authority for whether a card is answered. */
    answeredPrompts?: Record<string, string>;
    onShowArtifact?: (artifacts: ArtifactItem[], index: number) => void;
  }

  let {
    message,
    onEdit,
    onRegenerate,
    onEditPrompt,
    onSwitchVersion,
    openEditFor = null,
    onEditOpened,
    isBusy = false,
    isLastAssistant = false,
    selectedModelInfo,
    providers,
    onMcpAuthConnected,
    onMcpAuthError,
    onMcpAuthStatusChange,
    onToolApprovalDecision,
    onToolElicitationResponse,
    answeredPrompts,
    onShowArtifact,
  }: Props = $props();
  let isEditing = $state(false);
  let editContent = $state(untrack(() => message.content));
  // On touch devices, the user bubble's action row is revealed by a long-press
  // (ENGG-510) and this flag drives it; on desktop the row follows hover/focus
  // via CSS and this stays false.
  let showActions = $state(false);
  let messageContainer: HTMLDivElement;
  let editTextarea = $state<HTMLTextAreaElement | undefined>(undefined);

  /**
   * The action row's relative timestamp (ENGG-510), e.g. "1 hour ago". Long
   * style to match Figma ("1 hour ago", not "1 hr. ago"). Computed once per
   * render from the message's stored ISO timestamp.
   */
  const relativeTimestamp = $derived(
    formatRelativeTime(message.timestamp, "", "long"),
  );

  // TTS state
  let ttsState = $state<TTSState>({
    messageId: null,
    isSpeaking: false,
    isPaused: false,
    utterance: null,
  });
  let unsubscribeTTS: (() => void) | null = null;

  const isSpeaking = $derived(
    ttsState.messageId === message.id &&
      ttsState.isSpeaking &&
      !ttsState.isPaused,
  );
  const isPaused = $derived(
    ttsState.messageId === message.id &&
      ttsState.isSpeaking &&
      ttsState.isPaused,
  );
  const isActive = $derived(
    ttsState.messageId === message.id && ttsState.isSpeaking,
  );

  /**
   * True when this turn ran on an image-generation model — the design tints the
   * user bubble navy instead of green for image turns. Resolved from the
   * registry, so an unknown/absent model simply keeps the default green.
   */
  const isImageTurn = $derived(
    isImageModel(findModel(providers ?? [], message.model)?.model),
  );

  /**
   * This turn ran on a model served *through Grengin* (the built-in AI-Credits
   * engine), as opposed to a direct provider connection. The avatar keeps the
   * model/vendor mark as its main icon and adds a small Grengin badge in the
   * corner, so a reader can tell at a glance that Grengin brokered the call.
   */
  const isThroughGrengin = $derived(
    isGrenginEngineModel(findModel(providers ?? [], message.model)?.model),
  );

  // Find the provider that matches the message's model
  const messageProvider = $derived(
    providers?.find((provider) =>
      provider.models.some(
        (model) => model.key === message.model || model.key === message.model,
      ),
    ),
  );

  function handleTTSToggle() {
    toggleSpeaking(message.id, message.content);
  }

  function handleTTSStop() {
    stopSpeaking();
  }

  /**
   * What the avatar's hover card names: the registry's display name for the
   * model this turn actually ran on, falling back to the raw key the backend
   * stored (an unregistered or retired model still gets a label).
   */
  const modelDisplayName = $derived(
    findModel(providers ?? [], message.model)?.model.name ||
      message.model ||
      "",
  );

  /**
   * ".conv-ai-logo" letter fallback: the provider's initial, shown only when the
   * registry has no icon for this message's provider.
   */
  const providerLetter = $derived(
    (messageProvider?.name || messageProvider?.key || "?")
      .charAt(0)
      .toUpperCase(),
  );

  let renderedContent = $state("");
  let isRenderingMarkdown = $state(false);

  // ── Viewport-gated body rendering ──────────────────────────────────────────
  // A long transcript shouldn't pay the markdown + highlight.js cost for every
  // message. Off-screen message bodies skip that work and reserve their measured
  // height with a placeholder; the full body renders only when the message is
  // near the viewport (or while it is streaming). The `.message` element itself
  // always stays in the DOM, so the scroll logic and the message navigator —
  // which look messages up by index — keep working untouched.
  let bodyNear = $state(false);
  let measuredBodyH = $state(0);
  let cachedBodyH = $state(0);
  // What the last full render was built from — lets a message that scrolls back
  // into view reuse its HTML instead of re-parsing identical markdown.
  let lastRenderedSource = "";
  const bodyRenderFull = $derived(bodyNear || !!message.isStreaming);

  // Keep the reserved placeholder height in step with the live body height.
  $effect(() => {
    if (bodyRenderFull && measuredBodyH > 0) cachedBodyH = measuredBodyH;
  });

  onMount(() => {
    if (!messageContainer) return;
    // Observe against the SCROLL container, not the viewport: the transcript
    // scroller clips off-screen messages, so a viewport-rooted margin never sees
    // them. Rooting on the scroller makes the margin a real pre-render buffer
    // above and below the visible area, so scrolling never reveals a placeholder.
    const root = messageContainer.closest(".messages-container");
    const io = new IntersectionObserver(
      (entries) => {
        bodyNear = entries.some((e) => e.isIntersecting);
      },
      { root, rootMargin: "1400px 0px 1400px 0px" },
    );
    io.observe(messageContainer);
    return () => io.disconnect();
  });
  // Every artifact belonging to this message, taken ONLY from the backend's
  // structured `parts.artifacts` metadata (ENGG-387). The client never parses
  // <artifact> tags or code fences to *derive* artifacts — content is fetched
  // by id in the panel.
  let artifactContents = $derived<ArtifactItem[]>(
    extractMessageArtifacts(message.artifacts),
  );

  let hasPreviewableContent = $derived(artifactContents.length > 0);

  // Flint charts (ENGG-569 §9) are drawn inline in the message; every other
  // artifact keeps its card that opens the side-panel preview.
  const chartArtifacts = $derived(
    artifactContents.filter((a) => a.type === "flint-chart"),
  );
  const cardArtifacts = $derived(
    artifactContents.filter((a) => a.type !== "flint-chart"),
  );

  // ── Code-interpreter runs (ENGG-569) ──
  // Code runs (`kind: "code"`) are lifted out of the generic MCP timeline and
  // rendered with their own step component. A run may be a `run_js` execution
  // (which can produce downloadable files) or a `validate_flint_chart` check.
  const codeCalls = $derived(
    (message.toolCalls ?? []).filter((tc) => tc.kind === "code"),
  );
  const codeResults = $derived(
    ((message.toolsResults as ToolResult[]) ?? []).filter(
      (tr) => tr.kind === "code",
    ),
  );
  const codeResultById = $derived(
    new Map(codeResults.map((tr) => [tr.tool_id, tr])),
  );

  // A file rewritten by a later run in the same reply keeps its file_id; only
  // the LAST step that wrote it should offer the download (ENGG-569 §6). Map
  // each file_id to the tool_id of the last code step (in order) that produced
  // it, so each step can tell whether it is that last writer.
  const latestFileWriter = $derived.by<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const call of codeCalls) {
      const run = codeResultById.get(call.tool_id)?.code_run;
      for (const file of run?.files ?? []) {
        map[file.file_id] = call.tool_id;
      }
    }
    return map;
  });

  // The files a code run produced, shown as download cards BELOW the answer
  // (ENGG-569 §6). One card per file: a file rewritten by a later run keeps its
  // file_id, so only the last writer's version is listed. The card appears once
  // the run has produced the file — i.e. when it is ready to download.
  const downloadableFiles = $derived.by<GeneratedFile[]>(() => {
    const out: GeneratedFile[] = [];
    for (const [fileId, toolId] of Object.entries(latestFileWriter)) {
      const file = codeResultById
        .get(toolId)
        ?.code_run?.files?.find((f) => f.file_id === fileId);
      if (file) out.push(file);
    }
    return out;
  });

  // Download a generated file by its name (forces the real filename rather than
  // a random one the browser would otherwise pick).
  let busyFileId = $state<string | null>(null);
  async function saveGeneratedFile(file: GeneratedFile) {
    if (busyFileId) return;
    busyFileId = file.file_id;
    try {
      const url = await downloadFile(file.file_id);
      if (!url) return;
      const link = document.createElement("a");
      link.href = url;
      link.download = file.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      busyFileId = null;
    }
  }

  // Connect card in chat (ENGG-511). The backend marks a reply that should offer
  // connectors with `[[connect-card:<kind>]]`; the sentinel is stripped from the
  // prose and turned into an inline card below the answer.
  const CONNECT_CARD_RE = /\[\[connect-card:([a-z-]+)\]\]/i;
  const CONNECT_CARD_PRESETS: Record<
    string,
    { headingKey: string; noteKey: string; options: { key: string; label: string; icon: string }[] }
  > = {
    accounting: {
      headingKey: "chat.connectCard.accountingHeading",
      noteKey: "chat.connectCard.accountingNote",
      options: [
        { key: "quickbooks", label: "QuickBooks", icon: "https://meta.grengin.com/connectors/icons/quickbooks.svg" },
        { key: "xero", label: "Xero", icon: "https://meta.grengin.com/connectors/icons/xero.svg" },
        { key: "stripe", label: "Stripe", icon: "https://meta.grengin.com/connectors/icons/stripe.svg" },
      ],
    },
  };
  function parseConnectCard(raw: string) {
    const m = raw.match(CONNECT_CARD_RE);
    if (!m) return null;
    const preset = CONNECT_CARD_PRESETS[m[1].toLowerCase()];
    if (!preset) return null;
    return {
      heading: $_(preset.headingKey),
      note: $_(preset.noteKey),
      options: preset.options.map((o) => ({ ...o, icon: iconUrl(o.icon) })),
    };
  }

  // Strip the server-delimited <artifact> block from the shown text so the chat
  // renders clean prose (the artifact itself is surfaced via its card/panel).
  // Also strip the connect-card sentinel (see connectCard below).
  let displayContent = $derived(
    stripArtifactTags(message.content).replace(CONNECT_CARD_RE, "").trimEnd(),
  );

  // Connect card in chat (ENGG-511): when an answer needs an allowed connector
  // that isn't connected, the backend marks the reply with
  // `[[connect-card:<kind>]]` and the answer offers the connectors in place.
  const connectCard = $derived(
    message.role === "assistant"
      ? parseConnectCard(stripArtifactTags(message.content))
      : null,
  );

  const hasThinking = $derived(!!message.thinking?.trim());

  /**
   * The turn is live and has produced nothing visible yet. This is the whole
   * dead window the user sees as a blank bubble — and it exists whether or not
   * the backend ever sends a thinking_delta, so the live row is driven by THIS,
   * not by the presence of reasoning text.
   */
  const thinkingActive = $derived(
    !!message.isStreaming && !displayContent.trim(),
  );

  /** Show the row while the turn is working, and afterwards if it left reasoning. */
  const showThinking = $derived(thinkingActive || hasThinking);

  /**
   * Reasoning is context, not the answer, so it collapses as soon as the answer
   * starts. Until then it stays open — while the model is still working it is
   * the only thing on screen.
   */
  let thinkingOpen = $state(false);

  /**
   * Plain `let`, deliberately not $state: once the reader has opened or closed
   * the block themselves, the effect below stops managing it, and this latch
   * must not itself re-trigger that effect.
   */
  let thinkingUserControlled = false;

  $effect(() => {
    const autoOpen = hasThinking && !displayContent.trim();
    if (thinkingUserControlled) return;
    thinkingOpen = autoOpen;
  });

  function toggleThinking() {
    if (!hasThinking) return;
    thinkingUserControlled = true;
    thinkingOpen = !thinkingOpen;
  }

  /* ---- elapsed timer ----
     `thinkingStartMs` is a plain let, not $state: the interval reads it and
     writes `thinkingElapsedMs`, and making the start stamp reactive would put
     the effect's own write back into its own dependency set. */
  let thinkingStartMs = 0;
  let thinkingElapsedMs = $state(0);

  $effect(() => {
    if (!thinkingActive) return;
    if (!thinkingStartMs) thinkingStartMs = Date.now();

    // 200ms is well under a second, so the counter never visibly skips one.
    const id = setInterval(() => {
      thinkingElapsedMs = Date.now() - thinkingStartMs;
    }, 200);
    return () => clearInterval(id);
  });

  const thinkingSeconds = $derived(
    Math.max(1, Math.round(thinkingElapsedMs / 1000)),
  );

  /**
   * The phrase escalates with the wait, which is what makes a long pause read
   * as "still working" rather than "stuck".
   */
  const thinkingPhrase = $derived(
    thinkingSeconds >= 10
      ? $_("chat.message.thinkingStill")
      : $_("chat.message.thinkingActive"),
  );

  /* While reasoning streams, keep the newest line in view — the panel is the
     progress indicator, so a stale first line would defeat the point. */
  let thinkingTextEl = $state<HTMLDivElement | null>(null);

  $effect(() => {
    const el = thinkingTextEl;
    // read so the effect re-runs on every delta
    const _ = message.thinking;
    if (!el || !thinkingActive) return;
    el.scrollTop = el.scrollHeight;
  });

  // Async markdown rendering with copy button addition
  $effect(() => {
    // Skip the expensive markdown + highlight pass while the body is off-screen;
    // it runs once the message scrolls near (bodyRenderFull flips true).
    if (!bodyRenderFull) return;
    const contentToRender =
      message.role === "assistant" ? displayContent : message.content;
    // Already rendered this exact content — don't re-parse on a scroll-in.
    if (contentToRender === lastRenderedSource && renderedContent) return;
    lastRenderedSource = contentToRender;
    const render = async () => {
      if (message.role === "assistant") {
        isRenderingMarkdown = true;
        try {
          renderedContent = await renderMarkdown(contentToRender);
          await tick();
          addCopyButtonsToCodeBlocks();
        } catch {
          renderedContent = `<p>${contentToRender}</p>`;
        } finally {
          isRenderingMarkdown = false;
        }
      } else {
        renderedContent = contentToRender;
      }
    };

    render();
  });

  // ── Mobile long-press (ENGG-510) ──────────────────────────────────────────
  // On touch devices a user message reveals its action row by long-press, not by
  // tap. We arm a timer on touchstart and fire it after the hold threshold; a
  // scroll (touchmove) or an early release cancels it. The press itself is
  // suppressed from the browser's text-selection and context menu on the bubble
  // (see `-webkit-touch-callout`/`user-select` in CSS and `oncontextmenu`).
  const LONG_PRESS_MS = 450;
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let longPressFired = false;

  function clearLongPress() {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  }

  function handleUserTouchStart() {
    if (message.role !== "user" || isEditing) return;
    longPressFired = false;
    clearLongPress();
    longPressTimer = setTimeout(() => {
      longPressFired = true;
      showActions = true;
    }, LONG_PRESS_MS);
  }

  function handleUserTouchMove() {
    clearLongPress();
  }

  function handleUserTouchEnd() {
    clearLongPress();
  }

  // After a long-press has opened the row, swallow the context menu it would
  // otherwise raise on the same gesture.
  function handleUserContextMenu(e: Event) {
    if (longPressFired) {
      e.preventDefault();
      longPressFired = false;
    }
  }

  // Close the long-press row when the pointer goes down outside this message.
  function handleClickOutside(e: MouseEvent) {
    if (messageContainer && !messageContainer.contains(e.target as Node)) {
      showActions = false;
    }
  }

  onMount(() => {
    document.addEventListener("click", handleClickOutside);

    // Subscribe to TTS state changes
    if (speechSynthesisSupported) {
      unsubscribeTTS = subscribeTTSState((newState) => {
        ttsState = newState;
      });
    }

    return () => {
      document.removeEventListener("click", handleClickOutside);
    };
  });

  onDestroy(() => {
    // Clean up TTS subscription
    if (unsubscribeTTS) {
      unsubscribeTTS();
    }
    // Stop TTS if this message was speaking
    if (ttsState.messageId === message.id && ttsState.isSpeaking) {
      stopSpeaking();
    }
  });

  // A message has sibling versions worth a switcher only when the backend
  // reports more than one (ENGG-459).
  const hasVersions = $derived(
    !!message.versions && message.versions.total > 1,
  );

  // The answer was stopped by the user before it finished — shown as the
  // "response was interrupted" banner. `cancelled` covers the live stream;
  // `stopReason` makes it survive a reload (from GET /chat/{id}).
  const isInterrupted = $derived(
    !message.isStreaming &&
      !message.error &&
      (!!message.cancelled || message.stopReason === "user_cancelled"),
  );

  // A newer message in the same chat (another tab/API client) superseded this
  // running reply (grengin-api 0.9.14 `user_edited`). Its partial text is kept;
  // the banner says the conversation changed, not that anything was "edited".
  const isSuperseded = $derived(
    !message.isStreaming &&
      !message.error &&
      message.stopReason === "user_edited",
  );

  // Open the in-place editor when the parent asks (e.g. the banner's "Edit
  // prompt"), then let it clear the one-shot signal.
  $effect(() => {
    if (
      openEditFor &&
      openEditFor === message.id &&
      message.role === "user" &&
      !isEditing &&
      !isBusy
    ) {
      startEdit();
      queueMicrotask(() => onEditOpened?.());
    }
  });

  function startEdit() {
    if (message.role !== "user" || message.isStreaming || isBusy) return;
    isEditing = true;
    editContent = message.content;
    tick().then(() => {
      if (editTextarea) {
        editTextarea.focus();
        editTextarea.style.height = "auto";
        editTextarea.style.height = editTextarea.scrollHeight + "px";
      }
    });
  }

  function cancelEdit() {
    isEditing = false;
    editContent = message.content;
  }

  function saveEdit() {
    if (editContent.trim() && onEdit) {
      onEdit(message.id, editContent.trim());
      isEditing = false;
    }
  }

  let copySuccess = $state(false);

  // File blob URLs state
  let fileBlobUrls = $state<Map<string, string>>(new Map());
  let fileLoadingStates = $state<Map<string, boolean>>(new Map());

  // Image preview modal state
  let previewImage = $state<{ url: string; name: string } | null>(null);

  function openImagePreview(blobUrl: string, fileName: string) {
    previewImage = { url: blobUrl, name: fileName };
  }

  function closeImagePreview() {
    previewImage = null;
  }

  // Middle slot of the ".image-card__overlay" pill: copy the rendered image to
  // the clipboard. Silently no-ops where the async clipboard image API is
  // unavailable, so the other two actions keep working.
  let imageCopied = $state(false);

  async function copyImageToClipboard(blobUrl: string) {
    try {
      const blob = await (await fetch(blobUrl)).blob();
      await navigator.clipboard.write([
        new ClipboardItem({ [blob.type]: blob }),
      ]);
      imageCopied = true;
      setTimeout(() => {
        imageCopied = false;
      }, 2000);
    } catch (err) {
      console.error("Failed to copy image:", err);
    }
  }

  // Download a rendered image (generated or attached) to the user's device,
  // reusing the authenticated file download. Falls back to fetching if the
  // blob URL isn't cached yet.
  async function downloadImageFile(fileId: string, fileName: string) {
    let blobUrl = fileBlobUrls.get(fileId);
    if (!blobUrl) {
      const fetched = await downloadFile(fileId);
      if (!fetched) return;
      blobUrl = fetched;
    }
    const a = document.createElement("a");
    a.href = blobUrl;
    a.download = sanitizeDownloadName(fileName);
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // Turn a prompt-derived alt/name into a safe, readable download filename.
  function sanitizeDownloadName(name: string): string {
    const base =
      (name || "image")
        .replace(/[\\/:*?"<>|]+/g, " ")
        .trim()
        .slice(0, 80) || "image";
    return /\.[a-z0-9]+$/i.test(base) ? base : `${base}.png`;
  }

  async function handleFileClick(fileId: string, fileName: string) {
    try {
      // Download file with authentication
      const blobUrl = await downloadFile(fileId);
      if (blobUrl) {
        // Open blob URL in new tab
        window.open(blobUrl, "_blank");
      } else {
        console.error("Failed to download file");
      }
    } catch (err) {
      console.error("Error downloading file:", err);
    }
  }

  // Derived image count for dynamic grid sizing
  const imageFiles = $derived(
    message.files?.filter((f) => f.type?.startsWith("image/")) ?? [],
  );
  const imageCount = $derived(imageFiles.length);
  const nonImageFiles = $derived(
    message.files?.filter((f) => !f.type?.startsWith("image/")) ?? [],
  );

  // Helper functions for file handling
  function isImage(type?: string): boolean {
    return type?.startsWith("image/") || false;
  }

  function isVideo(type?: string): boolean {
    return type?.startsWith("video/") || false;
  }

  /**
   * Transcript attachment layouts (chat-empty-state.html round 4). The design
   * draws two of them and the file list decides which one a turn gets:
   *   - a lone image  → ".image-card", the 500px card with the filename/size
   *     meta bar, stacked above the green ".bubble--user"
   *   - anything else → ".attachment-grid" of 130px image/video tiles and
   *     220px file cards, stacked above the light ".msg-bubble-sent"
   */
  const attachedFiles = $derived(message.files ?? []);
  const soleImageFile = $derived(
    attachedFiles.length === 1 && isImage(attachedFiles[0].type)
      ? attachedFiles[0]
      : null,
  );
  const useImageCard = $derived(
    message.role === "user" && soleImageFile !== null,
  );
  const useAttachmentGrid = $derived(
    message.role === "user" && attachedFiles.length > 0 && !useImageCard,
  );

  /** Assistant image output — the design's ".msg-stack" (logo + borderless card + caption). */
  const generatedImages = $derived(message.role !== "user" ? imageFiles : []);
  const assistantOtherFiles = $derived(
    message.role !== "user" ? nonImageFiles : [],
  );

  /**
   * ".image-card__tag" — the design prints "Image/PNG", which is just the real
   * MIME type with each half capitalised. No mapping table, no guessing.
   */
  function mimeTag(type?: string): string {
    if (!type) return "";
    return type
      .split("/")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join("/");
  }

  /** ".att-video__time" — real duration, read off the loaded video metadata. */
  let videoDurations = $state(new Map<string, string>());

  function formatDuration(seconds: number): string {
    if (!Number.isFinite(seconds)) return "";
    const total = Math.round(seconds);
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  }

  function handleVideoMetadata(fileId: string, event: Event) {
    const el = event.currentTarget as HTMLVideoElement;
    const label = formatDuration(el.duration);
    if (!label) return;
    videoDurations.set(fileId, label);
    videoDurations = new Map(videoDurations);
  }

  function formatFileSize(bytes?: number): string {
    if (!bytes || bytes === 0) return "0 Bytes";
    const k = 1024;
    const sizes = ["Bytes", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + " " + sizes[i];
  }

  // Load file binary data only for image files
  let loadedFileIds = new Set<string>();

  $effect(() => {
    const files = message.files;

    if (files && files.length > 0) {
      files.forEach((file) => {
        // Fetch blob URLs for images (inline render) and videos (poster frame
        // plus the real duration in ".att-video__time"), once each.
        if (
          (isImage(file.type) || isVideo(file.type)) &&
          !loadedFileIds.has(file.id)
        ) {
          loadedFileIds.add(file.id);

          // Set loading state immediately
          fileLoadingStates.set(file.id, true);
          fileLoadingStates = new Map(fileLoadingStates);

          // Load image asynchronously without blocking
          downloadFile(file.id)
            .then((blobUrl) => {
              if (blobUrl) {
                fileBlobUrls.set(file.id, blobUrl);
                fileBlobUrls = new Map(fileBlobUrls);
              }
              // Clear loading state
              fileLoadingStates.set(file.id, false);
              fileLoadingStates = new Map(fileLoadingStates);
            })
            .catch((err) => {
              console.error("Failed to load image:", err);
              fileLoadingStates.set(file.id, false);
              fileLoadingStates = new Map(fileLoadingStates);
            });
        }
      });
    }

    // Cleanup blob URLs when component unmounts
    return () => {
      fileBlobUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  });

  // Function to add copy buttons to code blocks
  function addCopyButtonsToCodeBlocks() {
    if (messageContainer && message.role === "assistant") {
      const codeBlocks = messageContainer.querySelectorAll("pre");
      codeBlocks.forEach((pre, index) => {
        if (!pre.querySelector(".copy-code-btn")) {
          const code = pre.querySelector("code");
          if (code) {
            const button = document.createElement("button");
            button.className = "copy-code-btn";
            const copyText = get(_)("chat.message.copy");
            const copiedText = get(_)("chat.message.copied");
            button.innerHTML = `
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                <path d="m5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
              </svg>
              <span>${copyText}</span>
            `;
            button.onclick = async () => {
              const codeText = code.textContent || "";
              const success = await copyToClipboard(codeText);
              if (success) {
                button.innerHTML = `
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <polyline points="20,6 9,17 4,12"></polyline>
                  </svg>
                  <span>${copiedText}</span>
                `;
                setTimeout(() => {
                  button.innerHTML = `
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                      <path d="m5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                    </svg>
                  `;
                }, 2000);
              }
            };
            pre.style.position = "relative";
            pre.appendChild(button);
          }
        }
      });
    }
  }

  async function copyMessageContent() {
    const success = await copyToClipboard(message.content);
    if (success) {
      copySuccess = true;
      setTimeout(() => {
        copySuccess = false;
      }, 2000);
    }
  }
</script>

<!--
  Assistant avatar — chat-empty-state.html ".conv-ai-logo": a 36px near-black
  rounded square holding the provider mark, falling back to the provider's
  initial (the design draws "O"). Rendered as a snippet because ".msg-stack-row"
  needs the same tile beside a generated image card.
-->
{#snippet aiLogo()}
  <!--
    The tile carries the turn's model name as a hover card, so a conversation
    that switched models mid-thread can be read back turn by turn. The same
    name is the tile's accessible name, which is how assistive tech gets it —
    the tile is not a control, so it is deliberately not focusable.
  -->
  <div
    class="conv-ai-logo"
    class:conv-ai-logo--labelled={modelDisplayName}
    role={modelDisplayName ? "img" : undefined}
    aria-label={modelDisplayName || undefined}
  >
    {#if messageProvider?.icon}
      {@const avatarIcon = getIconForTheme(messageProvider)}
      {@const avatarSvg = providerIconSvg(avatarIcon)}
      {@const avatarUrl = providerIconUrl(avatarIcon)}
      {#if avatarSvg}
        <span class="provider-icon-img" aria-hidden="true"
          >{@html avatarSvg}</span
        >
      {:else if avatarUrl}
        <img src={avatarUrl} alt="" class="provider-icon-img" />
      {:else}
        {providerLetter}
      {/if}
    {:else}
      {providerLetter}
    {/if}

    <!--
      "Through Grengin" badge — a model served by the built-in Grengin engine
      keeps its vendor mark as the big icon and gets the small Grengin logo in
      the corner. Rendered as an <img> (not inline SVG) so the tile's
      `brightness(0) invert(1)` glyph-whitening rule leaves the brand green mark
      untouched. Decorative: the turn's model is already the tile's label.
    -->
    {#if isThroughGrengin}
      <span class="conv-ai-badge" aria-hidden="true">
        <img src="/grengin-icon.svg" alt="" class="conv-ai-badge__img" />
      </span>
    {/if}

    {#if modelDisplayName}
      <span class="model-tip" role="tooltip">
        <span class="model-tip__name">{modelDisplayName}</span>
        {#if messageProvider?.name}
          <span class="model-tip__provider">{messageProvider.name}</span>
        {/if}
      </span>
    {/if}
  </div>
{/snippet}

<!--
  ".image-card" — the 500px card. `withMeta` draws the filename/size/MIME bar
  the design puts under a user's image; the assistant's generated image uses
  ".image-card--noMeta". The ".image-card__overlay" action pill is hover/focus
  only, which is how the design renders (the mockup pins it open because it is
  a static page).
-->
{#snippet imageCard(
  file: { id: string; name?: string; type?: string; size?: number },
  blobUrl: string,
  withMeta: boolean,
)}
  <div class="image-card" class:image-card--noMeta={!withMeta}>
    <img
      class="image-card__img"
      src={blobUrl}
      alt={file.name || $_("chat.message.imageAlt")}
    />
    <div class="image-card__overlay">
      <button
        type="button"
        class="image-card__dlbtn"
        onclick={() =>
          openImagePreview(blobUrl, file.name || $_("chat.message.imageAlt"))}
        aria-label={$_("chat.message.viewImage", {
          values: { name: file.name || $_("chat.message.imageAlt") },
        })}
        title={$_("chat.message.viewImage", {
          values: { name: file.name || $_("chat.message.imageAlt") },
        })}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
      <button
        type="button"
        class="image-card__dlbtn"
        onclick={() => copyImageToClipboard(blobUrl)}
        aria-label={$_("chat.message.copyImage")}
        title={$_("chat.message.copyImage")}
      >
        {#if imageCopied}
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M20 6L9 17l-5-5"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        {:else}
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="9"
              y="9"
              width="13"
              height="13"
              rx="2"
              stroke="currentColor"
              stroke-width="2"
            />
            <path
              d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"
              stroke="currentColor"
              stroke-width="2"
            />
          </svg>
        {/if}
      </button>
      <button
        type="button"
        class="image-card__dlbtn"
        onclick={() =>
          downloadImageFile(file.id, file.name || $_("chat.message.imageAlt"))}
        aria-label={$_("chat.message.downloadImage")}
        title={$_("chat.message.downloadImage")}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
    </div>
    {#if withMeta}
      <div class="image-card__meta">
        <div class="image-card__meta-left">
          <svg
            width="16"
            height="13"
            viewBox="0 0 16 13"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="1"
              y="3"
              width="14"
              height="9"
              rx="2"
              stroke="currentColor"
              stroke-width="1.2"
            />
            <circle
              cx="8"
              cy="7.5"
              r="2.5"
              stroke="currentColor"
              stroke-width="1.2"
            />
            <path
              d="M5 3l1-1.5h4L11 3"
              stroke="currentColor"
              stroke-width="1.2"
            />
          </svg>
          <span class="image-card__filename"
            >{file.name || $_("chat.message.imageAlt")}</span
          >
          {#if file.size}
            <span class="image-card__filesize"
              >&bull; {formatFileSize(file.size)}</span
            >
          {/if}
        </div>
        {#if file.type}
          <span class="image-card__tag">{mimeTag(file.type)}</span>
        {/if}
      </div>
    {/if}
  </div>
{/snippet}

<!--
  ".attachment-grid" — 130px image/video tiles and 220px file cards. Videos get
  a real poster frame and their real duration from the loaded metadata.
-->
{#snippet attachmentGrid(
  files: Array<{ id: string; name?: string; type?: string; size?: number }>,
)}
  <div class="attachment-grid">
    {#each files as file (file.id)}
      {#if isImage(file.type)}
        {@const blobUrl = fileBlobUrls.get(file.id)}
        {#if blobUrl}
          <button
            type="button"
            class="att-image"
            onclick={() =>
              openImagePreview(
                blobUrl,
                file.name || $_("chat.message.imageAlt"),
              )}
            aria-label={file.name || $_("chat.message.imageAlt")}
            title={file.name || $_("chat.message.imageAlt")}
          >
            <img src={blobUrl} alt={file.name || $_("chat.message.imageAlt")} />
          </button>
        {:else}
          <div
            class="att-image att-image--pending"
            aria-label={file.name}
          ></div>
        {/if}
      {:else if isVideo(file.type)}
        {@const blobUrl = fileBlobUrls.get(file.id)}
        <div class="att-video">
          {#if blobUrl}
            <!-- svelte-ignore a11y_media_has_caption -->
            <video
              src={blobUrl}
              preload="metadata"
              muted
              onloadedmetadata={(event) => handleVideoMetadata(file.id, event)}
            ></video>
          {/if}
          <button
            type="button"
            class="att-video__play"
            onclick={() =>
              handleFileClick(
                file.id,
                file.name || $_("chat.message.fileFallback"),
              )}
            aria-label={file.name || $_("chat.message.fileFallback")}
            title={file.name || $_("chat.message.fileFallback")}
          >
            <svg
              width="10"
              height="12"
              viewBox="0 0 10 12"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d="M0 0l10 6-10 6z" />
            </svg>
          </button>
          {#if videoDurations.get(file.id)}
            <span class="att-video__time">{videoDurations.get(file.id)}</span>
          {/if}
        </div>
      {:else}
        <div class="att-file">
          <span class="att-file__icon" aria-hidden="true">
            <svg width="14" height="17" viewBox="0 0 14 17" fill="none">
              <path
                d="M2 1h7l4 4v10a1 1 0 01-1 1H2a1 1 0 01-1-1V2a1 1 0 011-1z"
                stroke="currentColor"
                stroke-width="1.3"
                stroke-linejoin="round"
              />
            </svg>
          </span>
          <span class="att-file__text">
            <span class="att-file__name"
              >{file.name || $_("chat.message.fileFallback")}</span
            >
            {#if file.size}
              <span class="att-file__size">{formatFileSize(file.size)}</span>
            {/if}
          </span>
          <button
            type="button"
            class="att-file__dl"
            onclick={() =>
              handleFileClick(
                file.id,
                file.name || $_("chat.message.fileFallback"),
              )}
            aria-label={$_("chat.message.downloadFile")}
            title={$_("chat.message.downloadFile")}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
        </div>
      {/if}
    {/each}
  </div>
{/snippet}

<!--
  ENGG-510 action row — sits directly BELOW the bubble (not over it), left under
  an AI answer and right under a user message. Copy / Read aloud / Regenerate for
  the AI; Copy / Edit / Regenerate for the user; both ending in a relative
  timestamp. The row reserves its height always and only fades in, so revealing
  it on hover never shifts the layout.

  Visibility is driven entirely by the modifier classes + CSS:
    --always             last AI answer: pinned open on every screen size
    --reveal-hover       desktop: show on message hover / keyboard focus
    --reveal-mobile-*    mobile: AI = always, user = long-press (.actions-visible)
-->
{#snippet assistantActionRow()}
  <div
    class="msg-action-row msg-action-row--assistant"
    class:msg-action-row--always={isLastAssistant}
    class:msg-action-row--reveal-hover={!isLastAssistant}
    class:msg-action-row--reveal-mobile-always={!isLastAssistant}
    class:tts-active={isActive}
  >
    <!-- Copy -->
    <button
      class="action-btn"
      class:success={copySuccess}
      onclick={copyMessageContent}
      aria-label={$_("chat.message.copyContent")}
      title={$_("chat.message.copyContent")}
    >
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
      >
        {#if copySuccess}
          <polyline points="20,6 9,17 4,12"></polyline>
        {:else}
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"
          ></path>
        {/if}
      </svg>
    </button>
    <!-- Read aloud (TTS) -->
    {#if speechSynthesisSupported}
      <button
        class="action-btn"
        onclick={handleTTSToggle}
        aria-label={isSpeaking
          ? $_("chat.message.pause")
          : isPaused
            ? $_("chat.message.resume")
            : $_("chat.message.listen")}
        title={isSpeaking
          ? $_("chat.message.pause")
          : isPaused
            ? $_("chat.message.resume")
            : $_("chat.message.listen")}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          aria-hidden="true"
        >
          {#if isSpeaking}
            <!-- Pause icon -->
            <rect x="6" y="4" width="4" height="16"></rect>
            <rect x="14" y="4" width="4" height="16"></rect>
          {:else if isPaused}
            <!-- Play icon -->
            <polygon points="5,3 19,12 5,21"></polygon>
          {:else}
            <!-- Speaker icon -->
            <polygon points="11,5 6,9 2,9 2,15 6,15 11,19"></polygon>
            <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
            <path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>
          {/if}
        </svg>
      </button>
      <!-- Stop (only while speaking) -->
      {#if isActive}
        <button
          class="action-btn"
          onclick={handleTTSStop}
          aria-label={$_("chat.message.stop")}
          title={$_("chat.message.stop")}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <rect x="4" y="4" width="16" height="16" rx="2"></rect>
          </svg>
        </button>
      {/if}
    {/if}
    <!-- Regenerate — branches a new version of this answer (ENGG-459) -->
    {#if onRegenerate}
      <button
        class="action-btn"
        onclick={() => onRegenerate?.(message.id)}
        disabled={isBusy}
        aria-label={$_("chat.message.regenerate")}
        title={$_("chat.message.regenerate")}
      >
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
          <polyline points="23 4 23 10 17 10"></polyline>
          <polyline points="1 20 1 14 7 14"></polyline>
          <path
            d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"
          ></path>
        </svg>
      </button>
    {/if}
    {#if relativeTimestamp}
      <span class="msg-action-row__time">{relativeTimestamp}</span>
    {/if}
  </div>
{/snippet}

{#snippet userActionRow()}
  <div
    class="msg-action-row msg-action-row--user msg-action-row--reveal-hover msg-action-row--reveal-mobile-press"
  >
    <!-- Copy -->
    <button
      class="action-btn"
      class:success={copySuccess}
      onclick={copyMessageContent}
      aria-label={$_("chat.message.copyContent")}
      title={$_("chat.message.copyContent")}
    >
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
      >
        {#if copySuccess}
          <polyline points="20,6 9,17 4,12"></polyline>
        {:else}
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"
          ></path>
        {/if}
      </svg>
    </button>
    <!-- Edit — opens the in-place editor (ENGG-459) -->
    {#if onEdit}
      <button
        class="action-btn"
        onclick={startEdit}
        disabled={isBusy}
        aria-label={$_("chat.message.editMessage")}
        title={$_("chat.message.editMessage")}
      >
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
          <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"
          ></path>
          <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"
          ></path>
        </svg>
      </button>
    {/if}
    {#if relativeTimestamp}
      <span class="msg-action-row__time">{relativeTimestamp}</span>
    {/if}
  </div>
{/snippet}

<!--
  Shared assistant content — the rendered markdown / artifacts. Rendered as a
  snippet because a generated-image turn wraps the same body in a caption bubble
  under the ".msg-stack" image card.
-->
{#snippet assistantInner()}
  <div
    class="message-body"
    bind:offsetHeight={measuredBodyH}
    style:min-height={bodyRenderFull ? undefined : (cachedBodyH || 160) + "px"}
  >
    {#if showThinking}
      <!--
        The live progress row, in the shape Claude Code uses: an animated glyph,
        the elapsed seconds, and a phrase that escalates as the wait grows. It
        is driven by `thinkingActive` (the turn is streaming with nothing to
        show yet), so it appears even when the backend sends no thinking_delta
        at all — that gap was previously a blank bubble. When reasoning HAS
        streamed, the same row becomes the disclosure for it.
      -->
      <svelte:element
        this={hasThinking ? "button" : "div"}
        role={hasThinking ? "button" : "status"}
        type={hasThinking ? "button" : undefined}
        class="thinking-row"
        class:thinking-row--active={thinkingActive}
        class:thinking-row--expandable={hasThinking}
        aria-expanded={hasThinking ? thinkingOpen : undefined}
        aria-live={thinkingActive && !hasThinking ? "polite" : undefined}
        onclick={hasThinking ? toggleThinking : undefined}
      >
        <span class="thinking-row__glyph" aria-hidden="true">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
            <path
              d="M12 1.6l1.55 6.3 4.62-4.62-2.9 5.84 6.3-1.55-5.84 2.9 5.84 2.9-6.3-1.55 2.9 5.84-4.62-4.62L12 22.4l-1.55-6.3-4.62 4.62 2.9-5.84-6.3 1.55 5.84-2.9-5.84-2.9 6.3 1.55-2.9-5.84 4.62 4.62z"
            />
          </svg>
        </span>

        {#if thinkingActive}
          <span class="thinking-row__elapsed">{thinkingSeconds}s</span>
          <span class="thinking-row__dot" aria-hidden="true">·</span>
          <span class="thinking-row__phrase">{thinkingPhrase}</span>
        {:else}
          <span class="thinking-row__phrase thinking-row__phrase--done">
            {$_("chat.message.thoughtFor", {
              values: { seconds: thinkingSeconds },
            })}
          </span>
        {/if}

        {#if hasThinking}
          <svg
            class="thinking-row__chev"
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <polyline points="9 6 15 12 9 18" />
          </svg>
        {/if}
      </svelte:element>

      {#if hasThinking && thinkingOpen}
        <div class="thinking-panel">
          <div class="thinking-panel__text" bind:this={thinkingTextEl}>{message.thinking}{#if thinkingActive}<span
                class="thinking-panel__caret"
                aria-hidden="true"
              ></span>{/if}</div>
        </div>
      {/if}
    {/if}

    {#if bodyRenderFull}{@html renderedContent}{/if}

    {#if connectCard && !message.isStreaming}
      <div class="connect-card-wrap">
        <ConnectorConnectCard heading={connectCard.heading} note={connectCard.note} options={connectCard.options} />
      </div>
    {/if}

    {#if chartArtifacts.length > 0}
      {#each chartArtifacts as chart (chart.id ?? chart.title)}
        <FlintChart artifact={chart} />
      {/each}
    {/if}

    {#if cardArtifacts.length > 0}
      {#each cardArtifacts as artifact, i}
        <button
          class="artifact-card"
          onclick={() => onShowArtifact?.(cardArtifacts, i)}
        >
          <div class="artifact-card-icon">
            {#if artifact.type === "markdown"}
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
              >
                <path
                  d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
                />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
                <polyline points="10 9 9 9 8 9" />
              </svg>
            {:else}
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
              >
                <polyline points="16 18 22 12 16 6" />
                <polyline points="8 6 2 12 8 18" />
              </svg>
            {/if}
          </div>
          <div class="artifact-card-info">
            <span class="artifact-card-title"
              >{artifact.title ||
                (artifact.type === "html"
                  ? "HTML Artifact"
                  : "Markdown Document")}</span
            >
            <span class="artifact-card-hint">Click to open preview</span>
          </div>
          <svg
            class="artifact-card-arrow"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <path d="M5 12h14M12 5l7 7-7 7" />
          </svg>
        </button>
      {/each}
    {/if}

    <!--
      Files a code run produced (Word, PDF, Excel, …), shown BELOW the answer as
      download cards that reuse the artifact preview card. They appear only once
      the file is ready to download (ENGG-569 §6).
    -->
    {#if downloadableFiles.length > 0}
      {#each downloadableFiles as file (file.file_id)}
        <button
          class="artifact-card"
          onclick={() => saveGeneratedFile(file)}
          disabled={busyFileId === file.file_id}
        >
          <div class="artifact-card-icon">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            >
              <path
                d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
              />
              <polyline points="14 2 14 8 20 8" />
            </svg>
          </div>
          <div class="artifact-card-info">
            <span class="artifact-card-title">{file.name}</span>
            <span class="artifact-card-hint"
              >{$_("chat.message.downloadFile")}{#if file.size} ·
                {formatFileSize(file.size)}{/if}</span
            >
          </div>
          {#if busyFileId === file.file_id}
            <span class="artifact-card-spinner" aria-hidden="true"></span>
          {:else}
            <svg
              class="artifact-card-arrow"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
          {/if}
        </button>
      {/each}
    {/if}

    <!--
      Generated images are lifted out into the design's ".msg-stack" above;
      anything else the model returns keeps the ".attachment-grid" cards.
    -->
    {#if assistantOtherFiles.length > 0}
      {@render attachmentGrid(assistantOtherFiles)}
    {/if}
  </div>

  <!-- Version switcher — sits under the answer once it has siblings (ENGG-459). -->
  {#if !message.isStreaming && hasVersions && onSwitchVersion && message.versions}
    <div class="msg-versions-row msg-versions-row--assistant">
      <MessageVersions
        versions={message.versions}
        messageId={message.id}
        disabled={isBusy}
        onSwitch={(id) => onSwitchVersion?.(id)}
      />
    </div>
  {/if}
{/snippet}

<div
  class="message"
  class:user={message.role === "user"}
  class:assistant={message.role !== "user"}
  class:streaming={message.isStreaming}
  class:actions-visible={showActions}
  class:has-images={message.role === "user" && imageCount > 0}
  class:message--stacked={useImageCard ||
    useAttachmentGrid ||
    generatedImages.length > 0}
  bind:this={messageContainer}
>
  <!--
    Avatar only for assistant messages, and only in the plain-bubble case: a
    generated-image turn tucks the same avatar inside ".msg-stack-row" instead.
  -->
  {#if message.role !== "user" && generatedImages.length === 0}
    <div class="message-avatar">
      {@render aiLogo()}
    </div>
  {/if}

  <div class="message-content">
    <!-- Tool calls display (if any) -->
    {#if message.mergedWebSearch}
      <div class="tool-calls-container">
        <WebSearch mergedWebSearch={message.mergedWebSearch} />
      </div>
    {/if}

    <!-- Code-interpreter run steps (ENGG-569) — own component, not the timeline -->
    {#if codeCalls.length > 0}
      <div class="tool-calls-container run-steps">
        {#each codeCalls as call (call.tool_id)}
          <RunJsStep
            {call}
            result={codeResultById.get(call.tool_id)}
            isGenerating={!!message.isStreaming}
          />
        {/each}
      </div>
    {/if}

    <!-- MCP tool call timeline (non-web-search, non-artifact, non-code tools) -->
    {#if message.toolCalls && message.toolCalls.some((tc) => tc.kind !== "web_search" && tc.kind !== "code" && tc.tool_name !== "create_artifact")}
      <div class="tool-calls-container">
        <ToolCallTimeline
          toolCalls={message.toolCalls.filter(
            (tc) => tc.kind !== "code" && tc.tool_name !== "create_artifact",
          )}
          toolResults={((message.toolsResults as ToolResult[]) || []).filter(
            (tr) => tr.kind !== "code" && tr.tool_name !== "create_artifact",
          )}
          toolProgress={message.toolProgress}
        />
      </div>
    {/if}

    {#if message.role === "user"}
      <!--
        Attachments sit ABOVE the bubble, not inside it (design ".msg-stack--user"
        for a lone image, ".thread-aligner" for everything else). They stay put
        while editing — an edit only swaps the text (ENGG-459).
      -->
      {#if useImageCard && soleImageFile}
        <div class="msg-stack msg-stack--user">
          {#if fileLoadingStates.get(soleImageFile.id)}
            <div class="image-loader image-loader--card">
              <div class="spinner"></div>
              <div class="loader-text">{$_("chat.message.loadingImage")}</div>
            </div>
          {:else}
            {@const cardUrl = fileBlobUrls.get(soleImageFile.id)}
            {#if cardUrl}
              {@render imageCard(soleImageFile, cardUrl, true)}
            {/if}
          {/if}
        </div>
      {:else if useAttachmentGrid}
        {@render attachmentGrid(attachedFiles)}
      {/if}

      {#if isEditing}
        <!--
          In-place edit box (ENGG-459). Esc cancels, Ctrl/Cmd+Enter saves;
          Save streams a fresh answer and branches a new version of this message.
        -->
        <div class="edit-container">
          <textarea
            bind:this={editTextarea}
            bind:value={editContent}
            class="edit-textarea"
            aria-label={$_("chat.message.editMessage")}
            oninput={(e) => {
              const target = e.target as HTMLTextAreaElement;
              target.style.height = "auto";
              target.style.height = target.scrollHeight + "px";
            }}
            onkeydown={(e) => {
              if (e.key === "Escape") cancelEdit();
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                saveEdit();
              }
            }}
          ></textarea>
          <div class="edit-actions">
            <button
              type="button"
              class="edit-btn edit-btn--cancel"
              onclick={cancelEdit}
            >
              {$_("chat.message.cancel")}
            </button>
            <button
              type="button"
              class="edit-btn edit-btn--save"
              onclick={saveEdit}
              disabled={!editContent.trim()}
            >
              {$_("chat.message.save")}
            </button>
          </div>
        </div>
      {:else}
        <!--
          Long-press on touch opens this bubble's action row (ENGG-510). The
          handlers arm/cancel the press timer; the CSS on `.user-message` blocks
          the browser's own callout/selection so the hold reads as a reveal, and
          `oncontextmenu` swallows the menu the same gesture would raise.

          The touch handlers are a touch-only convenience for revealing the
          action row; every action is independently reachable by hover and
          keyboard and carries its own aria-label, so the bubble itself needs no
          interactive role.
        -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="user-message"
          class:user-message--image={isImageTurn}
          class:user-message--sent={useAttachmentGrid}
          class:user-message--wide={useImageCard}
          ontouchstart={handleUserTouchStart}
          ontouchmove={handleUserTouchMove}
          ontouchend={handleUserTouchEnd}
          ontouchcancel={handleUserTouchEnd}
          oncontextmenu={handleUserContextMenu}
        >
          <div class="message-body">
            <p>{message.content}</p>
          </div>
        </div>
      {/if}

      <!-- Action row under the user bubble (ENGG-510). -->
      {#if !isEditing && !message.isStreaming}
        {@render userActionRow()}
      {/if}

      <!-- Version switcher under the user bubble (ENGG-459). -->
      {#if !message.isStreaming && hasVersions && onSwitchVersion && message.versions}
        <div class="msg-versions-row msg-versions-row--user">
          <MessageVersions
            versions={message.versions}
            messageId={message.id}
            disabled={isBusy}
            onSwitch={(id) => onSwitchVersion?.(id)}
          />
        </div>
      {/if}
    <!--
      `showThinking` belongs in this gate: without it an assistant turn that is
      streaming but has produced nothing yet renders as a bare avatar and no
      body at all — the blank bubble a reasoning model leaves for as long as it
      thinks. The progress row IS the body in that window.
    -->
    {:else if message.content || (message.files && message.files.length > 0) || hasPreviewableContent || showThinking}
      {#if generatedImages.length > 0}
        <!-- ".msg-stack": logo + borderless image card, caption bubble below. -->
        <div class="msg-stack">
          <div class="msg-stack-row">
            {@render aiLogo()}
            <div class="msg-stack-images">
              {#each generatedImages as file (file.id)}
                {#if fileLoadingStates.get(file.id)}
                  <div class="image-loader image-loader--card">
                    <div class="spinner"></div>
                    <div class="loader-text">
                      {$_("chat.message.generatingImage")}
                    </div>
                  </div>
                {:else}
                  {@const genUrl = fileBlobUrls.get(file.id)}
                  {#if genUrl}
                    {@render imageCard(file, genUrl, false)}
                  {/if}
                {/if}
              {/each}
            </div>
          </div>
          <!-- The caption bubble only exists when the model actually returned
               text alongside the image; an image-only turn has no bubble. -->
          {#if message.content.trim() || hasPreviewableContent || assistantOtherFiles.length > 0}
            <div class="assistant-message">
              {@render assistantInner()}
            </div>
            {#if !message.isStreaming}
              {@render assistantActionRow()}
            {/if}
          {/if}
        </div>
      {:else}
        <div
          class="assistant-message"
          class:assistant-message--no-text={!displayContent.trim()}
        >
          {@render assistantInner()}
        </div>
        {#if !message.isStreaming}
          {@render assistantActionRow()}
        {/if}
      {/if}
    {/if}

    {#if message.mcpAuthRequests && message.mcpAuthRequests.length > 0}
      <div class="mcp-auth-container">
        {#each message.mcpAuthRequests as authRequest (authRequest.server_id)}
          <McpOAuthPrompt
            {authRequest}
            onConnected={(serverId) => onMcpAuthConnected?.(serverId)}
            onError={(serverId, err) => onMcpAuthError?.(serverId, err)}
            onStatusChange={(serverId, status) =>
              onMcpAuthStatusChange?.(serverId, status)}
          />
        {/each}
      </div>
    {/if}

    {#if message.mcpApprovalRequests && message.mcpApprovalRequests.length > 0}
      <div class="mcp-prompt-container">
        {#each message.mcpApprovalRequests as approval (approval.tool_id)}
          <McpApprovalPrompt
            {approval}
            statusOverride={answeredPrompts?.[approval.tool_id]}
            onDecision={(toolId, decision) =>
              onToolApprovalDecision?.(toolId, decision)}
          />
        {/each}
      </div>
    {/if}

    {#if message.mcpElicitationRequests && message.mcpElicitationRequests.length > 0}
      <div class="mcp-prompt-container">
        {#each message.mcpElicitationRequests as elicitation (elicitation.tool_id)}
          <McpElicitationPrompt
            {elicitation}
            statusOverride={answeredPrompts?.[elicitation.tool_id]}
            onResponse={(toolId, decision, content) =>
              onToolElicitationResponse?.(toolId, decision, content)}
          />
        {/each}
      </div>
    {/if}

    {#if isInterrupted || isSuperseded}
      <!--
        Claude-style "response was interrupted" banner. Shows under the (possibly
        partial) answer, with the same recovery actions: edit the prompt that
        produced it, or try the answer again (regenerate). When the turn was
        superseded by a newer message (0.9.14), the lead says the conversation
        changed instead.
      -->
      <div class="interrupted-banner">
        <span class="interrupted-banner__lead">
          <svg
            class="interrupted-banner__icon"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="16" x2="12" y2="12"></line>
            <line x1="12" y1="8" x2="12.01" y2="8"></line>
          </svg>
          <span
            >{isSuperseded
              ? $_("chat.message.conversationChanged")
              : $_("chat.message.responseInterrupted")}</span
          >
        </span>
        {#if onEditPrompt || onRegenerate}
          <span class="interrupted-banner__actions">
            {#if onEditPrompt}
              <button
                type="button"
                class="interrupted-banner__btn"
                onclick={() => onEditPrompt?.(message.id)}
                disabled={isBusy}
              >
                {$_("chat.message.editPrompt")}
              </button>
            {/if}
            {#if onRegenerate}
              <button
                type="button"
                class="interrupted-banner__btn"
                onclick={() => onRegenerate?.(message.id)}
                disabled={isBusy}
              >
                {$_("chat.message.tryAgain")}
              </button>
            {/if}
          </span>
        {/if}
      </div>
    {/if}

    {#if message.error}
      <div class="error-message">
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
        >
          <circle cx="12" cy="12" r="10"></circle>
          <line x1="12" y1="8" x2="12" y2="12"></line>
          <line x1="12" y1="16" x2="12.01" y2="16"></line>
        </svg>
        <span>{message.error}</span>
      </div>
    {/if}
  </div>
</div>

<!-- Image Preview Modal -->
{#if previewImage}
  <div
    class="modal-backdrop"
    role="dialog"
    aria-modal="true"
    tabindex="-1"
    aria-label={$_("chat.message.imagePreview") || "Image preview"}
    onclick={closeImagePreview}
    onkeydown={(e) => {
      if (e.key === "Escape") closeImagePreview();
    }}
  >
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="modal-content"
      role="document"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.key === "Escape" && closeImagePreview()}
    >
      <button
        class="modal-close"
        onclick={closeImagePreview}
        aria-label={$_("chat.message.closePreview")}
      >
        ✕
      </button>
      <img
        src={previewImage.url}
        alt={previewImage.name}
        class="preview-image"
      />
      <div class="preview-toolbar">
        <span class="preview-filename">{previewImage.name}</span>
        <a
          class="preview-download-btn"
          href={previewImage.url}
          download={sanitizeDownloadName(previewImage.name)}
          aria-label={$_("chat.message.downloadImage")}
          title={$_("chat.message.downloadImage")}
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
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
            <polyline points="7 10 12 15 17 10"></polyline>
            <line x1="12" y1="15" x2="12" y2="3"></line>
          </svg>
          <span>{$_("chat.message.download")}</span>
        </a>
      </div>
    </div>
  </div>
{/if}

<style>
  .message {
    display: flex;
    gap: var(--space-md);
    align-items: flex-start;
    max-width: 90%;
    animation: fadeInUp 0.3s cubic-bezier(0.4, 0, 0.2, 1);
  }

  @keyframes fadeInUp {
    from {
      opacity: 0;
      transform: translateY(var(--space-md));
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  .message.user {
    flex-direction: row-reverse;
    align-self: flex-end;
    max-width: 75%;
  }

  .message.user.has-images {
    max-width: 90%;
  }

  .message.assistant {
    align-self: flex-start;
  }

  /* Avatar container */
  .message-avatar {
    flex-shrink: 0;
    display: flex;
    align-items: flex-start;
    justify-content: center;
  }

  /* ".conv-ai-logo" — the design's 36px near-black tile.
     Dark mode: --gx-tx-logo-bg flips to a translucent white film over the dark
     page, which still resolves DARK (~rgb(38,40,44)). That is deliberate: the
     tile stays dark in both themes, so one white glyph colour works for both and
     no theme-conditional filter is needed. */
  .conv-ai-logo {
    position: relative;
    width: 36px;
    height: 36px;
    border-radius: 8px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    font-family: var(--gx-font-display);
    font-weight: 800;
    font-size: 14px;
    line-height: 1;
    color: #fff;
  }

  /* Registry marks arrive with arbitrary ink: some paint with
     fill="currentColor" (which `color: #fff` above whitens), some ship fixed
     brand hex, and some are dark-inked SVGs authored for a LIGHT background.
     That last kind is the problem: this tile is dark in BOTH themes, so a
     dark-inked mark disappears on it — and it disappears only in light mode,
     because in dark mode `getIconForTheme` swaps in the registry's light
     `icon_dark` variant instead.

     Forcing the glyph to a white silhouette makes every kind legible in both
     themes, with no theme-conditional rule: brightness(0) collapses whatever
     ink the mark uses down to black while preserving its alpha shape, and
     invert(1) then lifts that to white. Note this renders multi-colour marks
     (Google's four-colour G) monochrome, which is consistent with the design's
     monochrome tile and its white letter fallback. */
  .conv-ai-logo :global(svg) {
    width: 36px;
    height: 36px;
    display: block;
  }

  .conv-ai-logo .provider-icon-img {
    width: 36px;
    height: 36px;
    display: block;
    object-fit: contain;
  }

  /* "Through Grengin" corner badge — a small brand chip overhanging the
     bottom-inline-end corner of the vendor tile. A white rounded-square chip
     (matching the Grengin mark's own geometry, so its corner detail isn't
     clipped) with a page-coloured ring lifts the green mark clear of the dark
     tile and reads the same in both themes. It is scoped away from
     `.conv-ai-logo :global(svg)` (that rule whitens the vendor glyph) by being
     an <img>. */
  .conv-ai-badge {
    position: absolute;
    bottom: -3px;
    inset-inline-end: -3px;
    width: 17px;
    height: 17px;
    border-radius: 5px;
    background: #fff;
    box-shadow: 0 0 0 1.5px var(--gx-page, var(--bg-primary, #fff));
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }

  .conv-ai-badge__img {
    width: 13px;
    height: 13px;
    display: block;
    object-fit: contain;
  }

  .conv-ai-logo--labelled {
    position: relative;
  }

  /* The hover card sits to the RIGHT of the tile, vertically centred, rather
     than above it: the avatar is pinned to the top of its message, so a card
     above the first turn would be clipped by the scroller. */
  .model-tip {
    position: absolute;
    top: 50%;
    inset-inline-start: calc(100% + 8px);
    transform: translateY(-50%) translateX(-4px);
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 6px 10px;
    border-radius: 8px;
    background: var(--gx-card);
    box-shadow:
      inset 0 0 0 1px var(--gx-cx-panel-ring),
      var(--gx-cx-panel-shadow);
    white-space: nowrap;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    z-index: 30;
    transition:
      opacity 0.15s ease,
      transform 0.15s ease,
      visibility 0.15s;
  }

  .conv-ai-logo--labelled:hover .model-tip {
    opacity: 1;
    visibility: visible;
    transform: translateY(-50%) translateX(0);
  }

  .model-tip__name {
    font-family: var(--gx-font);
    font-weight: 600;
    font-size: 12px;
    line-height: 16px;
    color: var(--gx-cx-ink);
  }

  .model-tip__provider {
    font-family: var(--gx-font);
    font-size: 11px;
    line-height: 14px;
    color: var(--gx-cx-sub);
  }

  /* Direction is mirrored for RTL by `inset-inline-start`; flip the arrow-less
     card's slide-in so it still eases outward from the tile. */
  :global([dir="rtl"]) .model-tip {
    transform: translateY(-50%) translateX(4px);
  }

  /* ---- thinking / progress row ---- */
  /* Modelled on Claude Code's indicator: a bare line — glyph, elapsed seconds,
     phrase — rather than a card. It carries the whole "working" state, so it
     must not look like content.

     It is sized to its text and sits at the start edge so the click target of
     an expandable reasoning block is only as wide as the line itself. */
  .thinking-row {
    width: fit-content;
    max-width: 100%;
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 8px;
    padding: 0;
    border: none;
    background: none;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    font-family: var(--gx-font);
    font-size: 12.5px;
    font-weight: 500;
    line-height: 1.2;
    color: var(--gx-slate-400);
    text-align: start;
  }

  .thinking-row--expandable {
    cursor: pointer;
  }

  .thinking-row--expandable:hover {
    background: none;
    transform: none;
    color: var(--gx-slate-500);
  }

  .thinking-row__glyph {
    display: flex;
    flex-shrink: 0;
    color: var(--gx-slate-400);
  }

  /* The glyph is the liveness cue — it turns and breathes only while working. */
  .thinking-row--active .thinking-row__glyph {
    color: var(--gx-an-dot);
    animation: thinking-glyph 2.4s cubic-bezier(0.4, 0, 0.2, 1) infinite;
  }

  @keyframes thinking-glyph {
    0% {
      transform: rotate(0deg) scale(0.86);
      opacity: 0.6;
    }
    50% {
      transform: rotate(180deg) scale(1);
      opacity: 1;
    }
    100% {
      transform: rotate(360deg) scale(0.86);
      opacity: 0.6;
    }
  }

  /* Tabular figures so the counter does not jitter as the digits change. */
  .thinking-row__elapsed {
    font-variant-numeric: tabular-nums;
    color: var(--gx-slate-400);
  }

  .thinking-row__dot {
    color: var(--gx-hair-strong);
  }

  /* The phrase carries a slow blue→violet sweep while active — the same cue a
     spinner would give, without adding a second moving part. */
  .thinking-row--active .thinking-row__phrase {
    background: linear-gradient(
      100deg,
      var(--gx-slate-400) 0%,
      var(--gx-slate-400) 34%,
      var(--gx-an-dot) 47%,
      var(--gx-cx-img-accent) 55%,
      var(--gx-slate-400) 68%,
      var(--gx-slate-400) 100%
    );
    background-size: 260% 100%;
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
    animation: thinking-sweep 2.4s linear infinite;
  }

  @keyframes thinking-sweep {
    from {
      background-position: 160% 0;
    }
    to {
      background-position: -60% 0;
    }
  }

  .thinking-row__chev {
    flex-shrink: 0;
    color: var(--gx-hair-strong);
    transition: transform 160ms ease;
  }

  .thinking-row[aria-expanded="true"] .thinking-row__chev {
    transform: rotate(90deg);
  }

  :global([dir="rtl"]) .thinking-row__chev {
    transform: rotate(180deg);
  }

  :global([dir="rtl"]) .thinking-row[aria-expanded="true"] .thinking-row__chev {
    transform: rotate(90deg);
  }

  /* A rail down the start edge marks the reasoning as an aside rather than
     prose — the indent does the work a blockquote would. */
  .thinking-panel {
    margin: 0 0 10px;
    padding-inline-start: 11px;
    border-inline-start: 2px solid var(--gx-thinking-rail);
  }

  /* Reasoning arrives as plain text, not markdown, so it renders verbatim. Its
     own scroll keeps a long chain from pushing the answer off the screen. */
  .thinking-panel__text {
    max-height: 200px;
    overflow-y: auto;
    overscroll-behavior: contain;
    font-family: var(--gx-font);
    font-size: 12.5px;
    line-height: 1.6;
    color: var(--gx-slate-400);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .thinking-panel__text::-webkit-scrollbar {
    width: 4px;
  }

  .thinking-panel__text::-webkit-scrollbar-thumb {
    border-radius: 2px;
    background: var(--gx-hair-strong);
  }

  .thinking-panel__caret {
    display: inline-block;
    width: 2px;
    height: 12px;
    margin-inline-start: 2px;
    border-radius: 1px;
    background: var(--gx-an-dot);
    vertical-align: text-bottom;
    animation: thinking-caret 1s steps(2, start) infinite;
  }

  @keyframes thinking-caret {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .thinking-row__chev {
      transition: none;
    }

    .thinking-row--active .thinking-row__glyph,
    .thinking-panel__caret {
      animation: none;
    }

    /* Without the sweep the gradient would leave the phrase transparent. */
    .thinking-row--active .thinking-row__phrase {
      background: none;
      -webkit-background-clip: border-box;
      background-clip: border-box;
      color: var(--gx-an-dot);
      animation: none;
    }
  }

  .message-content {
    display: flex;
    flex-direction: column;
    gap: var(--space-xs);
    flex: 1;
    min-width: 0;
    /* Anchor for the absolutely-positioned action row (see below). */
    position: relative;
  }

  /* User bubble — chat-empty-state.html ".bubble--user": 12px radius,
     14/18 padding, the brand-alt green fill and a 480px measure. */
  .user-message {
    position: relative;
    background: var(--gx-org-brand-alt);
    color: #fff;
    border-radius: 12px;
    padding: 14px 18px;
    width: fit-content;
    max-width: min(480px, 100%);
    margin-inline-start: auto;
    font-family: var(--gx-font-display);
    font-size: 14px;
    line-height: 20px;
    box-shadow: 0 4px 14px 0 rgba(13, 148, 136, 0.149);
    transition:
      transform 0.2s ease,
      box-shadow 0.2s ease;
  }

  /* Image turns get the design's navy fill instead of the green. */
  .user-message--image {
    box-shadow: 0 4px 14px 0 rgba(66, 122, 198, 0.18);
  }

  .user-message:hover {
    transform: translateY(-1px);
    box-shadow: 0 8px 22px 0 rgba(13, 148, 136, 0.2);
  }

  .user-message--image:hover {
    box-shadow: 0 8px 22px 0 rgba(66, 122, 198, 0.24);
  }

  .user-message p {
    margin: 0;
    line-height: 1.6;
    white-space: pre-wrap;
    word-wrap: break-word;
  }

  .user-message p:empty {
    display: none;
  }

  /* Touch devices: suppress the long-press callout and text-selection on the
     user bubble so the long-press reads as "reveal actions" (ENGG-510) rather
     than the browser's selection/context menu. Selection is handed back once the
     row is open (see `.actions-visible .user-message` in the mobile block). */
  @media (hover: none), (pointer: coarse) {
    .user-message {
      -webkit-touch-callout: none;
      -webkit-user-select: none;
      user-select: none;
    }
  }

  /* ".msg-bubble-sent" — the user turn that carries an attachment grid drops the
     green for the cool tint and the design's asymmetric tail radius. */
  .user-message--sent,
  .user-message--sent.user-message--image {
    background: var(--gx-ring-soft);
    color: var(--gx-tx-ink);
    border-radius: 16px 16px 4px 16px;
    box-shadow: none;
  }

  .user-message--sent:hover,
  .user-message--sent.user-message--image:hover {
    box-shadow: none;
  }

  /* The design widens the caption under an ".image-card" past the 480px measure. */
  .user-message--wide {
    max-width: min(652px, 100%);
  }

  /* Assistant message bubble - frosted glass effect */
  .assistant-message {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--space-md);
    background: rgba(var(--glass-tint), 0.12);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    color: var(--text-primary);
    border-radius: var(--glass-radius);
    border-bottom-left-radius: var(--space-sm);
    padding: var(--space-sm) var(--space-md);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.15),
      0 2px 12px rgba(0, 0, 0, 0.06),
      0 1px 2px rgba(0, 0, 0, 0.04);
    transition: all 0.25s ease;
  }

  .assistant-message:hover {
    background: rgba(var(--glass-tint), 0.18);
    transform: translateY(-1px);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.2),
      0 4px 20px rgba(0, 0, 0, 0.1),
      0 2px 4px rgba(0, 0, 0, 0.06);
  }

  @media (prefers-color-scheme: dark) {
    .assistant-message {
      background: rgba(var(--glass-tint), 0.08);
    }

    .assistant-message:hover {
      background: rgba(var(--glass-tint), 0.12);
    }
  }

  /* ==========================================================================
     Transcript attachments — chat-empty-state.html round 4.
     ".msg-stack" / ".thread-aligner" put the attachment ABOVE the bubble, so a
     stacked turn needs its own column gap and alignment.
     ========================================================================== */
  .message--stacked .message-content {
    gap: 16px;
  }

  .message.user .message-content {
    align-items: flex-end;
  }

  .msg-stack {
    display: flex;
    flex-direction: column;
    gap: 16px;
    width: 100%;
    min-width: 0;
  }

  .msg-stack--user {
    align-items: flex-end;
  }

  .msg-stack-row {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    min-width: 0;
  }

  /* A DEFINITE width, not `min(500px, 100%)`: ".message.assistant" is
     `align-self: flex-start`, so it is shrink-to-fit and a percentage here
     would resolve against an indefinite parent and collapse the card. */
  .msg-stack-images {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: 500px;
    max-width: 100%;
    flex-shrink: 1;
  }

  /* ---- ".image-card": the 500px card with a hover action pill ---- */
  .image-card {
    position: relative;
    width: 500px;
    max-width: 100%;
    border-radius: 12px;
    background: var(--gx-card);
    box-shadow:
      inset 0 0 0 1px var(--gx-tx-card-ring),
      var(--gx-tx-card-shadow);
    overflow: hidden;
  }

  .image-card__img {
    display: block;
    width: 100%;
    height: 260px;
    object-fit: cover;
  }

  /* The mockup pins the pill open because it is a static page; here it is a
     hover/focus affordance, which is how the design renders. */
  .image-card__overlay {
    position: absolute;
    left: 50%;
    bottom: 44px;
    transform: translateX(-50%);
    width: 122px;
    height: 46px;
    border-radius: 30px;
    background: var(--gx-tx-overlay-bg);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    display: flex;
    gap: 8px;
    padding: 8px;
    box-sizing: border-box;
    opacity: 0;
    transition: opacity 140ms ease;
    pointer-events: none;
  }

  .image-card--noMeta .image-card__overlay {
    bottom: 0;
  }

  .image-card:hover .image-card__overlay,
  .image-card:focus-within .image-card__overlay {
    opacity: 1;
    pointer-events: auto;
  }

  .image-card__dlbtn {
    width: 30px;
    height: 30px;
    padding: 0;
    border: none;
    border-radius: 15px;
    background: var(--gx-tx-overlay-btn-bg);
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    flex-shrink: 0;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .image-card__dlbtn:hover {
    background: rgba(255, 255, 255, 0.3);
  }

  .image-card__meta {
    height: 44px;
    background: var(--gx-tx-meta-bg);
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 12px;
    box-sizing: border-box;
  }

  .image-card__meta-left {
    display: flex;
    gap: 6px;
    align-items: center;
    min-width: 0;
    color: var(--gx-tx-accent);
  }

  .image-card__meta-left svg {
    flex-shrink: 0;
  }

  .image-card__filename {
    font-family: var(--gx-font);
    font-weight: 600;
    font-size: 13px;
    line-height: 16px;
    color: var(--gx-tx-meta-name);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .image-card__filesize {
    font-family: var(--gx-font);
    font-size: 11px;
    line-height: 14px;
    color: var(--gx-tx-meta-size);
    flex-shrink: 0;
  }

  .image-card__tag {
    background: var(--gx-ring-soft);
    border-radius: 6px;
    padding: 4px 8px;
    font-family: var(--gx-font);
    font-weight: 700;
    font-size: 10px;
    line-height: 12px;
    color: var(--gx-tx-accent);
    text-transform: uppercase;
    flex-shrink: 0;
  }

  /* Card-sized loader so the layout does not jump while the blob downloads. */
  .image-loader--card {
    width: 500px;
    max-width: 100%;
    height: 260px;
    aspect-ratio: auto;
    border-radius: 12px;
  }

  /* ---- ".attachment-grid": 130px tiles and 220px file cards ---- */
  .attachment-grid {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }

  .message.user .attachment-grid {
    justify-content: flex-end;
  }

  .att-image {
    width: 130px;
    height: 100px;
    padding: 0;
    border: none;
    border-radius: 12px;
    background: linear-gradient(
      127.6deg,
      var(--gx-tx-att-img-from) 0%,
      var(--gx-tx-att-img-to) 100%
    );
    overflow: hidden;
    flex-shrink: 0;
    cursor: pointer;
  }

  .att-image img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .att-image--pending {
    cursor: default;
  }

  .att-video {
    position: relative;
    width: 130px;
    height: 100px;
    border-radius: 12px;
    background: linear-gradient(
      127.6deg,
      var(--gx-tx-att-vid-from) 0%,
      var(--gx-tx-att-vid-to) 100%
    );
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    flex-shrink: 0;
  }

  .att-video video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .att-video__play {
    position: relative;
    z-index: 1;
    width: 34px;
    height: 34px;
    padding: 0;
    border: none;
    border-radius: 17px;
    background: #fff;
    box-shadow: 0 2px 6px 0 rgba(0, 0, 0, 0.149);
    display: flex;
    align-items: center;
    justify-content: center;
    color: rgb(28, 41, 56);
    cursor: pointer;
  }

  .att-video__time {
    position: absolute;
    z-index: 1;
    right: 6px;
    bottom: 6px;
    background: rgba(0, 0, 0, 0.702);
    border-radius: 4px;
    padding: 2px 4px;
    font-family: var(--gx-font);
    font-weight: 700;
    font-size: 10px;
    line-height: 12px;
    color: #fff;
  }

  .att-file {
    width: 220px;
    height: 60px;
    border-radius: 12px;
    background: var(--gx-card);
    box-shadow:
      inset 0 0 0 1px var(--gx-tx-chip-ring),
      0 2px 8px 0 rgba(0, 0, 0, 0.0392);
    display: flex;
    gap: 12px;
    align-items: center;
    padding: 12px 16px 12px 12px;
    box-sizing: border-box;
    flex-shrink: 0;
  }

  .att-file__icon {
    width: 36px;
    height: 36px;
    border-radius: 8px;
    background: var(--gx-tx-file-icon-bg);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--gx-danger);
    flex-shrink: 0;
  }

  .att-file__text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .att-file__name {
    font-family: var(--gx-font);
    font-weight: 700;
    font-size: 12px;
    line-height: 15px;
    color: var(--gx-tx-ink);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .att-file__size {
    font-family: var(--gx-font);
    font-size: 11px;
    line-height: 14px;
    color: var(--gx-org-slate-350);
  }

  .att-file__dl {
    margin-inline-start: auto;
    padding: 0;
    border: none;
    background: none;
    color: var(--gx-org-slate-350);
    display: flex;
    align-items: center;
    flex-shrink: 0;
    cursor: pointer;
    transition: color 120ms ease;
  }

  .att-file__dl:hover {
    color: var(--gx-tx-ink);
  }

  .assistant-message :global(p) {
    margin: 0 0 var(--space-md) 0;
    line-height: 1.6;
    /* Break long unbroken tokens (URLs, hashes) so prose wraps instead of
       forcing the whole message to overflow horizontally. Code and tables keep
       their own scroll containers below. */
    overflow-wrap: anywhere;
  }

  .assistant-message :global(p:last-child) {
    margin-bottom: 0;
  }

  .assistant-message :global(h1),
  .assistant-message :global(h2),
  .assistant-message :global(h3),
  .assistant-message :global(h4),
  .assistant-message :global(h5),
  .assistant-message :global(h6) {
    margin: var(--space-lg) 0 var(--space-md) 0;
  }

  .assistant-message :global(h1:first-child),
  .assistant-message :global(h2:first-child),
  .assistant-message :global(h3:first-child),
  .assistant-message :global(h4:first-child),
  .assistant-message :global(h5:first-child),
  .assistant-message :global(h6:first-child) {
    margin-top: 0;
  }

  .assistant-message :global(ul),
  .assistant-message :global(ol) {
    margin: var(--space-md) 0;
    padding-inline-start: var(--space-2xl);
  }

  /* An `outside` list marker is painted in the list's inline-start padding, and
     ".message-body" is a scroll container (overflow-x) — which clips at its
     padding box and cannot scroll towards inline-start. So any marker wider
     than this padding is silently cut off, which is what hid the leading digit
     of items 10+ (ENGG-431). Numbered markers grow with the item count, so the
     ordered list needs its own, font-relative measure: 2.5em clears a
     three-digit marker ("100.") in both LTR and RTL. Bullets are fixed-width
     and keep the tighter design indent above. */
  .assistant-message :global(ol) {
    padding-inline-start: 2.5em;
  }

  .assistant-message :global(li) {
    margin: var(--space-sm) 0;
    line-height: 1.6;
    overflow-wrap: anywhere;
  }

  .assistant-message :global(code) {
    font-family: "SF Mono", Monaco, Menlo, "Ubuntu Mono", monospace;
    font-size: 0.875em;
    background: color-mix(
      in oklab,
      var(--glass-bg-dark) 30%,
      var(--btn-tertiary)
    );
    padding: var(--space-xs) var(--space-sm);
    border-radius: var(--radius-sm);
  }

  @media (prefers-color-scheme: light) {
    .assistant-message :global(code) {
      background: #e2e8f0;
    }
  }

  .assistant-message :global(pre) {
    position: relative;
    margin: var(--space-md) 0;
    padding: var(--space-xl);
    border-radius: var(--radius-md);
    overflow-x: auto;
  }

  .assistant-message :global(pre code) {
    background: transparent;
    padding: 0;
    border-radius: 0;
    font-size: 0.875rem;
    line-height: 1.6;
    /* Size the code to its content (min the full width) so the parent <pre>'s
       overflow-x can actually scroll wide, unbroken code lines instead of
       clipping them. Without an explicit width the inline default leaves the
       pre unable to scroll. */
    display: block;
    width: max-content;
    min-width: 100%;
    box-shadow: none;
  }

  .assistant-message :global(blockquote) {
    margin: var(--space-md) 0;
    padding-inline-start: var(--space-xl);
    border-inline-start: 3px solid var(--brand);
    color: var(--text-secondary);
    font-style: italic;
  }

  .assistant-message :global(a) {
    color: var(--link-color);
    text-decoration: underline;
    transition: color 0.2s ease;
    /* Long links break to wrap rather than overflow the message column. */
    overflow-wrap: anywhere;
  }

  .assistant-message :global(a:hover) {
    color: var(--link-hover);
  }

  .assistant-message :global(table) {
    border-collapse: collapse;
    margin: var(--space-md) 0;
    width: max-content;
  }

  .assistant-message :global(th),
  .assistant-message :global(td) {
    padding: var(--space-sm) var(--space-md);
    border: 1px solid var(--glass-stroke-dark);
    text-align: start;
    word-wrap: break-word;
    overflow-wrap: break-word;
    white-space: normal;
    max-width: max(300px, 30vw);
  }

  /* Single column tables: allow full width */
  .assistant-message :global(th:only-child),
  .assistant-message :global(td:only-child) {
    max-width: none;
  }

  .assistant-message :global(th) {
    background: color-mix(
      in oklab,
      var(--glass-bg-dark) 40%,
      var(--btn-secondary)
    );
    font-weight: 600;
  }

  /* The block cursor trails streaming TEXT. Before the first token there is no
     text for it to trail, so it would render as a lone square under the
     progress row — suppress it until there is something to sit after. */
  .streaming .assistant-message:not(.assistant-message--no-text)::after {
    content: "▊";
    animation: blink 1s infinite;
    margin-inline-start: 2px;
  }

  @keyframes blink {
    0%,
    50% {
      opacity: 1;
    }
    51%,
    100% {
      opacity: 0;
    }
  }

  .mcp-auth-container {
    display: flex;
    flex-direction: column;
    gap: var(--space-sm);
    margin-top: var(--space-md);
  }

  /* Approval / elicitation prompts: at the end of the reply, aligned with the
     reply text (design "Prompts" screen). */
  .mcp-prompt-container {
    display: flex;
    flex-direction: column;
    gap: var(--space-sm);
    margin-top: var(--space-md);
  }

  /* "Response was interrupted" banner (Claude-style): a neutral bordered row
     with the notice on the start edge and the recovery actions on the end. */
  .interrupted-banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-sm);
    margin-top: var(--space-md);
    padding: var(--space-sm) var(--space-md);
    border: 1px solid var(--glass-stroke-dark);
    border-radius: var(--radius-md, 0.75rem);
    background: var(--btn-secondary);
    font-size: 0.8125rem;
    color: var(--text-secondary);
  }

  .interrupted-banner__lead {
    display: inline-flex;
    align-items: center;
    gap: var(--space-sm);
  }

  .interrupted-banner__icon {
    flex-shrink: 0;
    color: var(--text-tertiary, var(--text-secondary));
  }

  .interrupted-banner__actions {
    display: inline-flex;
    align-items: center;
    gap: var(--space-xs);
  }

  .interrupted-banner__btn {
    padding: 0.25rem 0.625rem;
    border: 1px solid var(--glass-stroke-dark);
    border-radius: var(--radius-sm, 0.5rem);
    background: var(--gx-card, transparent);
    color: var(--text-primary);
    font-family: var(--gx-font, inherit);
    font-size: 0.8125rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .interrupted-banner__btn:hover:not(:disabled) {
    border-color: var(--brand);
    color: var(--brand);
  }

  .interrupted-banner__btn:focus-visible {
    outline: 2px solid var(--brand);
    outline-offset: 2px;
  }

  .interrupted-banner__btn:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .error-message {
    display: flex;
    align-items: center;
    gap: var(--space-sm);
    margin-top: var(--space-md);
    padding: var(--space-md) var(--space-lg);
    background: var(--danger-surface);
    color: var(--brand-red);
    border-radius: var(--radius-md);
    font-size: 0.875rem;
  }

  /* ==========================================================================
     ENGG-510 — action row below the bubble
     A left-aligned (AI) / right-aligned (user) row of ghost icon buttons plus a
     relative timestamp, sitting directly under the message bubble.

     It is taken OUT of layout flow (absolutely positioned just below the
     bubble) so a hidden row reserves no height — otherwise every message, user
     and assistant, padded the transcript with ~32px of empty space and the gap
     between turns looked doubled. The row floats into the 32px inter-message
     gap that already exists, so revealing it on hover adds no space and shifts
     nothing. It stays a DOM descendant of `.message`, so `.message:hover` still
     reveals it and the pointer can travel from bubble to buttons without the
     hover dropping. `--always` rows (last AI answer, read-aloud) float into the
     transcript's bottom padding. */
  .msg-action-row {
    position: absolute;
    top: 100%;
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: 2px;
    min-height: 30px;
    width: max-content;
    max-width: 100%;
    /* Contiguous with the bubble so travelling to the buttons keeps :hover. */
    padding-top: 2px;
    opacity: 0;
    transition: opacity 0.16s ease;
    pointer-events: none;
    z-index: 1;
  }

  .msg-action-row--assistant {
    inset-inline-start: 0;
    justify-content: flex-start;
    /* Line the copy icon up with the bubble's text, past its 12px inset. */
    padding-inline-start: 4px;
  }

  .msg-action-row--user {
    inset-inline-end: 0;
    justify-content: flex-end;
    padding-inline-end: 2px;
  }

  /* Last AI answer: pinned open everywhere. */
  .msg-action-row--always,
  /* Read-aloud running: keep the row up so Stop stays reachable. */
  .msg-action-row.tts-active {
    opacity: 1;
    pointer-events: auto;
  }

  /* Desktop: reveal on hover of the whole message, and on keyboard focus into
     the row (the buttons stay in the tab order while hidden, since we fade with
     opacity, not visibility). */
  @media (hover: hover) and (pointer: fine) {
    .message:hover .msg-action-row--reveal-hover,
    .msg-action-row--reveal-hover:focus-within {
      opacity: 1;
      pointer-events: auto;
    }
  }

  /* Mobile: AI rows are always shown; user rows appear on long-press, which
     toggles `.actions-visible` on the message. */
  @media (hover: none), (pointer: coarse) {
    .msg-action-row--reveal-mobile-always {
      opacity: 1;
      pointer-events: auto;
    }

    .message.actions-visible .msg-action-row--reveal-mobile-press {
      opacity: 1;
      pointer-events: auto;
    }
  }

  /* Relative timestamp — Figma "Caption" muted grey, e.g. "1 hour ago". */
  .msg-action-row__time {
    margin-inline-start: 6px;
    font-family: var(--gx-font);
    font-size: 12px;
    line-height: 16px;
    font-weight: 500;
    color: var(--gx-slate-400, #9ca3b0);
    white-space: nowrap;
  }

  /* Ghost icon button — no chrome at rest, a soft wash on hover/focus.
     The global `button` rule in app.css paints every button with a glass
     backdrop-blur and an edge-glow box-shadow; we null both out here (and in
     the hover/active states) so these read as bare icons, matching the Figma
     action row rather than the glass button chips. */
  .action-btn {
    background: transparent;
    border: none;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    border-radius: 7px;
    padding: 5px;
    color: var(--gx-slate-400, #6b7281);
    cursor: pointer;
    transition:
      background 0.15s ease,
      color 0.15s ease;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .action-btn:focus-visible {
    outline: 2px solid var(--brand);
    outline-offset: 1px;
  }

  .action-btn:hover:not(:disabled) {
    background: var(--btn-secondary, rgba(107, 114, 129, 0.12));
    color: var(--text-primary);
    /* Override the global button:hover lift + glass shadow. */
    box-shadow: none;
    transform: none;
  }

  .action-btn:active:not(:disabled) {
    transform: scale(0.92);
    box-shadow: none;
  }

  .action-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  /* Copy confirmation — brief green tick. */
  .action-btn.success {
    color: var(--brand-green);
  }

  /* Copy button for code blocks */
  :global(.copy-code-btn) {
    position: absolute;
    top: var(--space-sm);
    inset-inline-end: var(--space-sm);
    display: flex;
    align-items: center;
    gap: var(--space-xs);
    padding: var(--space-xs) var(--space-sm);
    background: var(--btn-secondary);
    border: 1px solid var(--glass-stroke-dark);
    border-radius: var(--radius-sm);
    color: var(--text-secondary);
    font-size: 0.75rem;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.2s ease;
    opacity: 0;
  }

  :global(pre:hover .copy-code-btn) {
    opacity: 1;
  }

  :global(.copy-code-btn:hover) {
    background: var(--btn-tertiary);
    border-color: var(--brand);
    color: var(--brand);
    transform: translateY(-1px);
  }

  :global(.copy-code-btn svg) {
    flex-shrink: 0;
  }

  @media (max-width: 768px) {
    .message {
      max-width: 92%;
      gap: var(--space-sm);
    }

    .message-avatar {
      display: none;
    }

    /* A long-pressed user row must not be swallowed by the touch-select guard. */
    .message.actions-visible .user-message {
      -webkit-user-select: text;
      user-select: text;
    }

    :global(.copy-code-btn span) {
      display: none;
    }
  }

  @media (max-width: 480px) {
    .message {
      max-width: 95%;
      gap: var(--space-xs);
    }
  }

  .connect-card-wrap {
    margin-top: 0.75rem;
  }
  .message-body {
    width: 100%;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
  }

  /* Artifact card (replaces inline code block) */
  .artifact-card {
    display: flex;
    align-items: center;
    gap: var(--space-sm);
    width: 100%;
    margin-top: var(--space-md);
    padding: var(--space-sm) var(--space-md);
    border: 1px solid rgba(139, 92, 246, 0.2);
    border-radius: var(--glass-radius, 12px);
    background: rgba(139, 92, 246, 0.06);
    cursor: pointer;
    transition: all 0.2s;
    text-align: left;
    color: inherit;
  }

  .artifact-card:hover {
    background: rgba(139, 92, 246, 0.12);
    border-color: rgba(139, 92, 246, 0.35);
    transform: translateY(-1px);
    box-shadow: 0 4px 12px rgba(139, 92, 246, 0.1);
  }

  .artifact-card-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    border-radius: 8px;
    background: rgba(139, 92, 246, 0.12);
    color: #8b5cf6;
    flex-shrink: 0;
  }

  .artifact-card-info {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .artifact-card-title {
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--text-primary);
  }

  .artifact-card-hint {
    font-size: 0.72rem;
    color: var(--text-tertiary);
  }

  .artifact-card-arrow {
    color: #8b5cf6;
    flex-shrink: 0;
    opacity: 0.6;
    transition: opacity 0.15s;
  }

  .artifact-card:hover .artifact-card-arrow {
    opacity: 1;
  }

  /* Download card busy state — spinner reuses the shared `spin` keyframe. */
  .artifact-card:disabled {
    cursor: wait;
  }

  .artifact-card-spinner {
    width: 15px;
    height: 15px;
    border: 2px solid currentColor;
    border-top-color: transparent;
    border-radius: 50%;
    opacity: 0.5;
    flex-shrink: 0;
    animation: spin 0.8s linear infinite;
  }

  /* Generated image: image + hover/focus download action */
  /* ── User message: dynamic flex-wrap image grid ── */
  .image-loader {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-sm);
    background: rgba(255, 255, 255, 0.03);
    border-radius: var(--radius-md);
    aspect-ratio: 1 / 1;
    width: 100%;
  }

  .spinner {
    width: 40px;
    height: 40px;
    border: 3px solid rgba(255, 255, 255, 0.1);
    border-top-color: rgba(255, 255, 255, 0.6);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .loader-text {
    font-size: 13px;
    opacity: 0.6;
  }

  /* Image Preview Modal */
  .modal-backdrop {
    position: fixed;
    top: 0;
    inset-inline: 0;
    bottom: 0;
    background: rgba(0, 0, 0, 0.9);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 9999;
    padding: var(--space-xl);
    animation: fadeIn 0.2s ease;
  }

  @keyframes fadeIn {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  .modal-content {
    position: relative;
    max-width: 90vw;
    max-height: 90vh;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-md);
  }

  .modal-close {
    position: fixed;
    top: 20px;
    inset-inline-end: 20px;
    background: rgba(255, 255, 255, 0.15);
    border: none;
    border-radius: 50%;
    width: 44px;
    height: 44px;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: all 0.2s;
    z-index: 10000;
    color: white;
    font-size: 28px;
    font-weight: 300;
    line-height: 1;
  }

  .modal-close:hover {
    background: rgba(255, 255, 255, 0.3);
    transform: scale(1.1);
  }

  .preview-image {
    max-width: 100%;
    max-height: calc(90vh - 60px);
    object-fit: contain;
    border-radius: var(--radius-md);
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
  }

  .preview-toolbar {
    display: flex;
    align-items: center;
    gap: var(--space-md);
    max-width: 100%;
  }

  .preview-filename {
    color: white;
    font-size: 14px;
    text-align: center;
    padding: var(--space-sm) var(--space-md);
    background: rgba(0, 0, 0, 0.5);
    border-radius: var(--radius-md);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .preview-download-btn {
    display: inline-flex;
    align-items: center;
    gap: var(--space-xs);
    padding: var(--space-sm) var(--space-md);
    background: var(--brand);
    color: white;
    border-radius: var(--radius-md);
    font-size: 14px;
    font-weight: 600;
    text-decoration: none;
    flex-shrink: 0;
    transition:
      background 0.18s ease,
      transform 0.18s ease;
  }

  .preview-download-btn:hover {
    background: var(--brand-hover);
    transform: translateY(-1px);
  }

  .preview-download-btn:focus-visible {
    outline: 2px solid white;
    outline-offset: 2px;
  }

  .tool-calls-container {
    max-width: 100%;
    display: flex;
    flex-direction: column;
    gap: var(--space-xs);
    margin-bottom: var(--space-sm);
  }

  @media (max-width: 768px) {
    .tool-calls-container {
      max-width: 92%;
    }
  }

  @media (max-width: 480px) {
    .tool-calls-container {
      max-width: 95%;
    }
  }

  /* ---- in-place message editor (ENGG-459) ----
     Sits where the user bubble was: right-aligned, same measure, but on a
     neutral surface because it is an input, not the sent green bubble. */
  .edit-container {
    width: fit-content;
    min-width: min(320px, 100%);
    max-width: min(480px, 100%);
    margin-inline-start: auto;
    display: flex;
    flex-direction: column;
    gap: var(--space-sm);
  }

  .edit-textarea {
    width: 100%;
    box-sizing: border-box;
    min-height: 2.75rem;
    max-height: 60vh;
    padding: 14px 18px;
    border: 1px solid var(--glass-stroke-dark);
    border-radius: 12px;
    background: var(--input-bg, var(--btn-secondary));
    color: var(--text-primary);
    font-family: var(--gx-font-display);
    font-size: 14px;
    line-height: 1.6;
    resize: none;
    overflow-y: auto;
    white-space: pre-wrap;
    word-wrap: break-word;
  }

  .edit-textarea:focus {
    outline: none;
    border-color: var(--brand);
    box-shadow: 0 0 0 2px color-mix(in oklab, var(--brand) 25%, transparent);
  }

  .edit-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-sm);
  }

  .edit-btn {
    padding: 0.375rem 0.875rem;
    border-radius: var(--radius-sm, 0.5rem);
    font-family: var(--gx-font, inherit);
    font-size: 0.8125rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .edit-btn:focus-visible {
    outline: 2px solid var(--brand);
    outline-offset: 2px;
  }

  .edit-btn--cancel {
    background: var(--btn-secondary);
    border: 1px solid var(--glass-stroke-dark);
    color: var(--text-secondary);
  }

  .edit-btn--cancel:hover {
    background: var(--btn-tertiary, var(--btn-secondary));
    color: var(--text-primary);
  }

  .edit-btn--save {
    background: var(--brand);
    border: 1px solid var(--brand);
    color: #fff;
  }

  .edit-btn--save:hover:not(:disabled) {
    filter: brightness(1.05);
  }

  .edit-btn--save:disabled {
    opacity: 0.5;
    cursor: default;
  }

  /* ---- version switcher row (ENGG-459) ----
     Follows the message's own alignment: user turns sit at the end, assistant
     turns at the start, so the `‹ 1 / 2 ›` lands under its message. */
  .msg-versions-row {
    display: flex;
  }

  .msg-versions-row--user {
    justify-content: flex-end;
  }

  .msg-versions-row--assistant {
    justify-content: flex-start;
  }
</style>
