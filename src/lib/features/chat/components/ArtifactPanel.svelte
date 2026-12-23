<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import { tick } from "svelte";
  import { renderMarkdown, highlightCode, copyToClipboard } from "../../../utils/markdown";
  import { renderMermaidDiagrams } from "../../../utils/mermaid";
  import { escapeHtml } from "../../../utils/html";
  import { getArtifact } from "../../../api/artifactsApi";
  import { _ } from "svelte-i18n";
  import SaveToProjectModal from "./SaveToProjectModal.svelte";
  import { classifyArtifact, type ArtifactItem, type ArtifactType } from "../artifacts";
  import { ARTIFACT_SANDBOX, buildArtifactDocument, flintChartDocument } from "../artifactSandbox";

  interface Props {
    /** All artifacts to show. More than one renders a tab bar to switch between
     *  them — a single response can produce several (ENGG-387). */
    artifacts: ArtifactItem[];
    /** Index of the artifact to show. */
    activeIndex?: number;
    onselect?: (index: number) => void;
    onclose: () => void;
  }

  let { artifacts, activeIndex = 0, onselect, onclose }: Props = $props();

  // Clamp to a valid entry and fall back to a harmless empty artifact so the
  // template never dereferences undefined while the list settles.
  const EMPTY: ArtifactItem = { code: "", type: "html", title: "" };
  let clampedIndex = $derived(Math.min(Math.max(activeIndex, 0), Math.max(artifacts.length - 1, 0)));
  let current = $derived<ArtifactItem>(artifacts[clampedIndex] ?? EMPTY);
  let artifactId = $derived(current.id);
  let title = $derived(current.title ?? "");
  let type = $derived<ArtifactType>(current.type);
  let language = $derived(current.language);
  // Streaming state follows the ACTIVE artifact — so a finished artifact stays
  // downloadable even while another one is still streaming in another tab.
  let isStreaming = $derived(current.streaming ?? false);

  // Content cache for persisted artifacts (reload / card click): those arrive as
  // metadata only, so we fetch content from the backend by id — the client never
  // reads it out of the message text (ENGG-387, server-driven).
  let contentById = $state<Record<string, string>>({});
  let isLoadingContent = $state(false);
  // Ids whose backing file was deleted (artifact fetched with content absent).
  let deletedById = $state<Record<string, boolean>>({});
  // Effective content: in-memory (streaming) if present, else the fetched copy.
  let code = $derived(current.code || (current.id ? contentById[current.id] ?? "" : ""));
  // The artifact's file was deleted server-side — show a notice, not an empty viewer.
  let isDeleted = $derived(!!(current.id && deletedById[current.id]));
  // What the preview iframe runs: the artifact behind a CSP and storage shim
  // (ENGG-462). A Flint chart (ENGG-569) compiles its JSON into a drawing; it is
  // normally drawn inline in the message, but the panel renders it too for
  // robustness if one is ever opened here.
  let sandboxedDocument = $derived(
    type === "html"
      ? buildArtifactDocument(code)
      : type === "flint-chart" && code.length > 0
        ? buildArtifactDocument(flintChartDocument(code))
        : "",
  );

  $effect(() => {
    const id = current.id;
    // Fetch once per id when we have no in-memory content yet. Never fetch while
    // the artifact is still streaming (ENGG-543): at artifact_start the content
    // is empty and the backend hasn't persisted it yet, so a fetch-by-id would
    // 404 and poison the content cache — the content arrives via the stream.
    if (id && current.code.length === 0 && contentById[id] === undefined && !isLoadingContent && !isStreaming) {
      isLoadingContent = true;
      getArtifact(id)
        .then((a) => {
          // Content absent → the backing file was deleted (grengin-api 1.0.4).
          if (a.content == null) {
            deletedById = { ...deletedById, [id]: true };
            contentById = { ...contentById, [id]: "" };
          } else {
            contentById = { ...contentById, [id]: a.content };
          }
        })
        .catch(() => { contentById = { ...contentById, [id]: "" }; })
        .finally(() => { isLoadingContent = false; });
    }
  });

  let renderedMarkdown = $state("");
  let markdownPreviewEl = $state<HTMLDivElement | undefined>(undefined);
  // Syntax-highlighted source for `code` artifacts. Highlighting is async (it may
  // lazy-load a language), so it's computed in an effect into this state. Skipped
  // while streaming — the plain-text view carries the typing cursor.
  let highlightedCode = $state("");
  let copySuccess = $state(false);
  let showSaveToProject = $state(false);
  let toastMessage = $state("");
  let showToast = $state(false);
  let isDownloading = $state(false);

  function triggerToast(message: string) {
    toastMessage = message;
    showToast = true;
    setTimeout(() => { showToast = false; }, 2200);
  }

  $effect(() => {
    // Render the markdown preview live as the artifact streams in (ENGG-543) —
    // the same way chat messages render incrementally. Dropping the "finished"
    // guard means half-written markdown is shown as it arrives; renderMarkdown
    // sanitizes and tolerates incomplete syntax so the layout stays intact.
    if (type === "markdown" && code.length > 0) {
      renderedMarkdown = renderMarkdown(code);
    } else if (type !== "markdown") {
      renderedMarkdown = "";
    }
  });

  $effect(() => {
    // Highlight a finished code artifact (async; may lazy-load the language).
    if (type === "code" && !isStreaming && code.length > 0) {
      const src = code;
      const lang = language;
      highlightCode(src, lang).then((html) => {
        // Guard against a race where the active artifact changed mid-highlight.
        if (src === code) highlightedCode = html;
      });
    } else {
      highlightedCode = "";
    }
  });

  let activeView = $state<"code" | "preview">("code");
  // Once the viewer manually picks a view for the current artifact, stop auto-
  // switching so the live markdown stream doesn't yank them back on every chunk.
  let viewLocked = $state(false);
  let codeContainer: HTMLPreElement | undefined = $state(undefined);
  let iframeKey = $state(0);

  // Reset the manual-view lock whenever the active artifact changes.
  $effect(() => {
    clampedIndex;
    viewLocked = false;
  });

  function pickView(view: "code" | "preview") {
    activeView = view;
    viewLocked = true;
  }

  $effect(() => {
    if (viewLocked) return;
    // A code artifact has no live preview — it only shows its highlighted source.
    // Markdown shows its rendered preview immediately and streams into it
    // (ENGG-543). HTML jumps to its preview once it finishes streaming — a
    // partial document can't be run safely in the sandboxed iframe.
    if (type === "code") {
      activeView = "code";
    } else if (type === "markdown") {
      activeView = "preview";
    } else if (!isStreaming && code.length > 0) {
      activeView = "preview";
    }
  });

  // Match the app's theme detection (a `dark` class on <html>, else the OS
  // preference) so Mermaid diagrams render in a matching palette.
  function isDarkTheme(): boolean {
    return (
      document.documentElement.classList.contains("dark") ||
      window.matchMedia("(prefers-color-scheme: dark)").matches
    );
  }

  // Upgrade ```mermaid fences in the markdown preview into rendered diagrams.
  // Runs whenever the rendered HTML changes and the preview is on screen; the
  // mermaid library is imported lazily and only when a diagram is present.
  $effect(() => {
    renderedMarkdown; // track re-renders
    if (
      type === "markdown" &&
      activeView === "preview" &&
      markdownPreviewEl &&
      renderedMarkdown.length > 0 &&
      !isStreaming
    ) {
      // Only upgrade mermaid fences once the artifact has finished streaming:
      // a half-written ```mermaid block can't be parsed, and re-running the
      // renderer on every chunk would flicker (ENGG-543).
      const el = markdownPreviewEl;
      tick().then(() => renderMermaidDiagrams(el, isDarkTheme()));
    }
  });

  $effect(() => {
    if (activeView === "code" && isStreaming && codeContainer) {
      tick().then(() => {
        if (codeContainer) {
          codeContainer.scrollTop = codeContainer.scrollHeight;
        }
      });
    }
  });

  $effect(() => {
    // Keep the streaming markdown preview pinned to the bottom, mirroring the
    // code view, so freshly streamed content stays in sight (ENGG-543).
    if (activeView === "preview" && type === "markdown" && isStreaming && markdownPreviewEl) {
      renderedMarkdown; // re-run as content grows
      const el = markdownPreviewEl;
      tick().then(() => {
        el.scrollTop = el.scrollHeight;
      });
    }
  });

  async function handleCopy() {
    const success = await copyToClipboard(code);
    if (success) {
      copySuccess = true;
      triggerToast("Copied to clipboard");
      setTimeout(() => { copySuccess = false; }, 2000);
    }
  }

  async function handleDownload() {
    if (isDownloading || isStreaming || code.length === 0) return;
    isDownloading = true;
    try {
      // Prefer the backend copy (source of truth) when we have a persisted id,
      // but fall back to the in-memory content so download always works once the
      // artifact has finished generating — even if the backend didn't return an
      // id (ENGG-387: download must not be blocked on a missing id).
      let downloadContent = code;
      let downloadType = type;
      let downloadLang = language;
      let downloadTitle = title;
      if (artifactId) {
        try {
          const artifact = await getArtifact(artifactId);
          // Content absent → the backing file was deleted: nothing to download.
          if (artifact.content == null) {
            deletedById = { ...deletedById, [artifactId]: true };
            triggerToast($_("chat.artifactPanel.fileDeletedTitle"));
            return;
          }
          downloadContent = artifact.content;
          downloadTitle = artifact.title || title;
          const kind = classifyArtifact(artifact.content_type, downloadTitle);
          downloadType = kind.type;
          downloadLang = kind.language;
        } catch {
          // Backend fetch failed — fall through to the in-memory content.
        }
      }

      let fileName: string;
      let ext: string;
      let mimeType: string;
      if (downloadType === "code") {
        // Keep the real filename and extension (e.g. .java) — the title is a
        // filename here, not a display name.
        const dot = (downloadTitle || "").lastIndexOf(".");
        const base = dot > 0 ? downloadTitle.slice(0, dot) : downloadTitle;
        const titleExt = dot > 0 ? downloadTitle.slice(dot + 1).toLowerCase() : "";
        fileName =
          base.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || "code";
        ext = titleExt || downloadLang || "txt";
        mimeType = "text/plain";
      } else {
        const isMarkdown = downloadType === "markdown";
        ext = isMarkdown ? "md" : "html";
        mimeType = isMarkdown ? "text/markdown" : "text/html";
        fileName =
          (downloadTitle || title).replace(/[^a-zA-Z0-9\s-]/g, "").trim().replace(/\s+/g, "-").toLowerCase() ||
          "artifact";
      }
      const blob = new Blob([downloadContent], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${fileName}.${ext}`;
      a.click();
      URL.revokeObjectURL(url);
      triggerToast(`Downloaded ${fileName}.${ext}`);
    } catch {
      triggerToast("Download failed");
    } finally {
      isDownloading = false;
    }
  }

  function handleReload() {
    iframeKey++;
  }

  function markdownDocument(bodyHtml: string, pageTitle: string): string {
    return `<!doctype html><html><head><meta charset="utf-8"><title>${pageTitle}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { color-scheme: light dark; --fg: #1f2328; --muted: #59636e; --bg: #ffffff; --soft: #f6f8fa; --line: #d1d9e0; --link: #0969da; }
  @media (prefers-color-scheme: dark) { :root { --fg: #e6edf3; --muted: #9198a1; --bg: #0d1117; --soft: #161b22; --line: #3d444d; --link: #4493f8; } }
  body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 860px; margin: 0 auto; padding: 40px 24px 64px; }
  h1, h2 { border-bottom: 1px solid var(--line); padding-bottom: .3em; }
  a { color: var(--link); }
  code { background: var(--soft); padding: .15em .35em; border-radius: 6px; font-size: .9em; }
  pre { background: var(--soft); padding: 16px; border-radius: 8px; overflow: auto; }
  pre code { background: none; padding: 0; }
  blockquote { margin: 0; padding: 0 1em; color: var(--muted); border-left: 4px solid var(--line); }
  table { border-collapse: collapse; display: block; overflow: auto; }
  th, td { border: 1px solid var(--line); padding: 6px 13px; }
  tr:nth-child(2n) { background: var(--soft); }
  img { max-width: 100%; }
</style></head><body><main>${bodyHtml}</main></body></html>`;
  }

  /**
   * Opens the finished artifact in a new browser tab.
   *
   * A blob: URL inherits this app's origin, so artifact HTML loaded into it
   * directly could read the auth tokens in localStorage. The new tab is
   * therefore only a shell around a sandboxed iframe (no allow-same-origin),
   * which gives the artifact an opaque origin of its own.
   */
  function codeDocument(source: string, pageTitle: string): string {
    // Preformatted source page — a code artifact is never executed as HTML.
    return `<!doctype html><html><head><meta charset="utf-8"><title>${pageTitle}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { color-scheme: light dark; --fg: #1f2328; --bg: #ffffff; }
  @media (prefers-color-scheme: dark) { :root { --fg: #e6edf3; --bg: #0d1117; } }
  body { margin: 0; background: var(--bg); color: var(--fg); }
  pre { margin: 0; padding: 20px; overflow: auto; tab-size: 2;
    font: 13px/1.6 "SF Mono", Monaco, Menlo, "Ubuntu Mono", monospace; }
</style></head><body><pre>${escapeHtml(source)}</pre></body></html>`;
  }

  function handleOpenInNewTab() {
    if (isStreaming || code.length === 0) return;
    const isMarkdown = type === "markdown";
    const isCode = type === "code";
    const pageTitle = escapeHtml(
      title || (isMarkdown ? "Markdown Document" : isCode ? "Code" : "HTML Artifact"),
    );
    const content = isMarkdown
      ? markdownDocument(renderMarkdown(code), pageTitle)
      : isCode
        ? codeDocument(code, pageTitle)
        : buildArtifactDocument(code);
    const sandbox = isMarkdown || isCode
      ? "allow-popups allow-popups-to-escape-sandbox"
      : "allow-scripts allow-popups allow-forms allow-modals";
    const page = `<!doctype html><html><head><meta charset="utf-8"><title>${pageTitle}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html, body { margin: 0; height: 100%; } iframe { display: block; width: 100%; height: 100%; border: 0; }</style>
</head><body><iframe title="${pageTitle}" sandbox="${sandbox}" srcdoc="${escapeHtml(content)}"></iframe></body></html>`;

    const url = URL.createObjectURL(new Blob([page], { type: "text/html" }));
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.click();
    // The new tab has loaded its document by then; reloading it afterwards
    // would need the panel's button again.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
</script>

<div class="artifact-panel">
  <div class="artifact-header">
    <div class="header-left">
      <div class="view-toggle">
        <button
          class="toggle-btn"
          class:active={activeView === "preview"}
          onclick={() => pickView("preview")}
          disabled={type === "code" || (isStreaming && type !== "markdown")}
          title={type === "code" ? "Code artifacts have no preview" : "Preview"}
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
          >
            <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </button>
        <button
          class="toggle-btn"
          class:active={activeView === "code"}
          onclick={() => pickView("code")}
          title="Code"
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
          >
            <polyline points="16 18 22 12 16 6" />
            <polyline points="8 6 2 12 8 18" />
          </svg>
        </button>
      </div>
      {#if isStreaming}
        <span class="streaming-indicator">
          <span class="streaming-dot"></span>
        </span>
      {/if}
    </div>
    <div class="header-right">
      {#if activeView === "preview" && !isStreaming && type === "html"}
        <button
          class="header-btn"
          onclick={handleReload}
          title="Reload preview"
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
          >
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <polyline points="21 3 21 9 15 9" />
          </svg>
        </button>
      {/if}
      {#if !isStreaming && code.length > 0}
        <button
          class="header-btn"
          onclick={handleOpenInNewTab}
          title="Open in new tab"
          aria-label="Open in new tab"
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
          >
            <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
            <polyline points="15 3 21 3 21 9" />
            <line x1="10" y1="14" x2="21" y2="3" />
          </svg>
        </button>
      {/if}
      <button
        class="header-btn"
        onclick={handleDownload}
        title="Download as .{type === 'markdown' ? 'md' : type === 'code' ? (language ?? 'txt') : 'html'}"
        disabled={isStreaming || isDownloading || (code.length === 0 && !artifactId)}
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
        >
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
      </button>
      <button
        class="header-btn"
        onclick={() => (showSaveToProject = true)}
        title={$_("chat.saveToProject.title")}
        disabled={isStreaming}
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
        >
          <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
          <polyline points="17 21 17 13 7 13 7 21" />
          <polyline points="7 3 7 8 15 8" />
        </svg>
      </button>
      <button
        class="header-btn"
        class:success={copySuccess}
        onclick={handleCopy}
        title={copySuccess ? "Copied!" : "Copy code"}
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
        >
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
      </button>
      <button
        class="header-btn close-btn"
        onclick={onclose}
        title="Close"
        aria-label="Close panel"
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
        >
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </div>
  </div>

  {#if artifacts.length > 1}
    <div class="artifact-tabs" role="tablist">
      {#each artifacts as artifact, i}
        {@const label = artifact.title || (artifact.type === "markdown" ? "Markdown Document" : "HTML Artifact")}
        <button
          class="artifact-tab"
          class:active={i === clampedIndex}
          role="tab"
          aria-selected={i === clampedIndex}
          onclick={() => onselect?.(i)}
          title={label}
        >
          <span class="artifact-tab-index">{i + 1}</span>
          <span class="artifact-tab-label">{label}</span>
        </button>
      {/each}
    </div>
  {/if}

  {#if showToast}
    <div class="toast">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="20 6 9 17 4 12" />
      </svg>
      <span>{toastMessage}</span>
    </div>
  {/if}

  <div class="artifact-body">
    {#if isDeleted}
      <div class="artifact-deleted">
        <svg
          width="32"
          height="32"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M3 6h18" />
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          <line x1="10" y1="11" x2="10" y2="17" />
          <line x1="14" y1="11" x2="14" y2="17" />
        </svg>
        <span class="artifact-deleted__title">{$_("chat.artifactPanel.fileDeletedTitle")}</span>
        <span class="artifact-deleted__body">{$_("chat.artifactPanel.fileDeletedBody")}</span>
      </div>
    {:else if isLoadingContent && code.length === 0}
      <div class="artifact-loading">
        <span class="artifact-spinner"></span>
        <span>Loading artifact…</span>
      </div>
    {:else if activeView === "code"}
      {#if type === "code" && highlightedCode}
        <pre class="code-view" bind:this={codeContainer}><code class="hljs">{@html highlightedCode}</code></pre>
      {:else}
        <pre class="code-view" bind:this={codeContainer}><code
            >{code}{#if isStreaming}<span class="cursor-blink">|</span>{/if}</code
          ></pre>
      {/if}
    {:else if type === "markdown"}
      <div class="markdown-preview" bind:this={markdownPreviewEl}>{@html renderedMarkdown}</div>
    {:else}
      {#key iframeKey}
        <iframe
          title="Artifact Preview"
          class="preview-iframe"
          srcdoc={sandboxedDocument}
          sandbox={ARTIFACT_SANDBOX}
        ></iframe>
      {/key}
    {/if}
  </div>
</div>

{#if showSaveToProject}
  <SaveToProjectModal
    messageContent={code}
    onclose={() => (showSaveToProject = false)}
  />
{/if}

<style>
  .artifact-panel {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100vh;
    border-left: 1px solid var(--surface-border);
    background: var(--bg-primary);
    animation: panelSlideIn 0.25s cubic-bezier(0.4, 0, 0.2, 1);
  }

  @keyframes panelSlideIn {
    from {
      opacity: 0;
      transform: translateX(16px);
    }
    to {
      opacity: 1;
      transform: translateX(0);
    }
  }

  /* ── Header ── */
  .artifact-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    border-bottom: 1px solid var(--surface-border);
    background: var(--surface-subtle);
    flex-shrink: 0;
  }

  .header-left {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  /* ── Loading state (fetching persisted content) ── */
  .artifact-loading {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    height: 100%;
    color: #888;
    font-size: 13px;
  }

  .artifact-spinner {
    width: 22px;
    height: 22px;
    border: 2px solid rgba(255, 255, 255, 0.15);
    border-top-color: rgba(255, 255, 255, 0.6);
    border-radius: 50%;
    animation: artifactSpin 0.7s linear infinite;
  }

  @keyframes artifactSpin {
    to { transform: rotate(360deg); }
  }

  /* Deleted-file notice — stands in for the viewer when the backing file is gone. */
  .artifact-deleted {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    height: 100%;
    padding: 24px;
    text-align: center;
    color: var(--text-secondary, #888);
  }

  .artifact-deleted__title {
    font-size: 15px;
    font-weight: 600;
    color: var(--text-primary, #ddd);
  }

  .artifact-deleted__body {
    font-size: 13px;
    color: var(--text-secondary, #888);
  }

  /* ── Multi-artifact tabs ── */
  /* Theme-aware tabs: every colour comes from a token with light+dark variants.
     The old hardcoded white-on-translucent-white values vanished in light mode
     (active and hover text were #fff on a near-white surface). The hierarchy is
     bar (subtle) → hover (card) → active (raised card + shadow + brand index). */
  .artifact-tabs {
    display: flex;
    gap: 6px;
    padding: 8px 12px;
    overflow-x: auto;
    border-bottom: 1px solid var(--surface-border);
    background: var(--surface-subtle);
    flex-shrink: 0;
    scrollbar-width: thin;
  }

  .artifact-tab {
    /* Share the row evenly, shrink to fit, but stay readable. min-width:0 is
       required so the label can ellipsize inside a flex item. */
    flex: 1 1 0;
    min-width: 96px;
    max-width: 220px;
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 5px 10px;
    border: 1px solid var(--surface-border);
    border-radius: 8px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    text-align: left;
    cursor: pointer;
    transition: color 0.15s, background 0.15s, border-color 0.15s;
  }

  .artifact-tab-index {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    border-radius: 5px;
    background: var(--btn-tertiary);
    color: var(--text-secondary);
    font-size: 10px;
    font-weight: 600;
    line-height: 1;
  }

  .artifact-tab-label {
    flex: 1 1 auto;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .artifact-tab:hover {
    color: var(--text-primary);
    background: var(--surface-card);
    border-color: var(--surface-border);
  }

  .artifact-tab.active {
    color: var(--text-primary);
    background: var(--surface-card-interactive);
    border-color: var(--surface-border);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12);
  }

  .artifact-tab.active .artifact-tab-index {
    background: var(--brand, #4079c5);
    color: #fff;
  }

  .header-right {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  /* ── View toggle (icon-only pill) ── */
  /* Segmented control. Every colour here has to come from a token with both
     theme variants: the panel background is --bg-primary, which flips with the
     theme, so the hardcoded white-on-white this used to carry made the ACTIVE
     segment's icon invisible in light mode (and the inactive #aaa nearly so). */
  .view-toggle {
    display: flex;
    background: var(--surface-card);
    border: 1px solid var(--surface-border);
    border-radius: 10px;
    padding: 3px;
    gap: 2px;
  }

  .toggle-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 4px 12px;
    border: none;
    border-radius: 7px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    transition: all 0.15s;
  }

  .toggle-btn:hover:not(:disabled) {
    color: var(--text-primary);
    background: var(--btn-tertiary);
  }

  /* The raised segment: lifts off the track in both themes rather than relying
     on a translucent white that only reads on a dark surface. */
  .toggle-btn.active {
    background: var(--surface-card-interactive);
    color: var(--text-primary);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
  }

  .toggle-btn:disabled {
    opacity: 0.3;
    cursor: not-allowed;
  }

  /* ── Streaming dot ── */
  .streaming-indicator {
    display: flex;
    align-items: center;
  }

  .streaming-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--brand-green, #22c55e);
    animation: pulse 1.4s ease-in-out infinite;
  }

  @keyframes pulse {
    0%,
    100% {
      opacity: 1;
      transform: scale(1);
    }
    50% {
      opacity: 0.35;
      transform: scale(0.75);
    }
  }

  /* ── Header buttons ── */
  .header-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 4px 10px;
    border: none;
    border-radius: 8px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    transition: all 0.15s;
  }

  .header-btn:hover {
    background: var(--btn-tertiary);
    color: var(--text-primary);
  }

  .header-btn.success {
    color: #22c55e;
  }

  .header-btn.close-btn {
    font-weight: 600;
    font-size: 0.85rem;
  }

  /* ── Toast ── */
  .toast {
    position: absolute;
    top: 56px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 20px;
    background: rgba(20, 20, 20, 0.92);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border: 1px solid rgba(34, 197, 94, 0.25);
    border-radius: 12px;
    color: #fff;
    font-size: 0.84rem;
    font-weight: 500;
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.35);
    z-index: 100;
    animation: toastIn 0.3s cubic-bezier(0.16, 1, 0.3, 1), toastOut 0.25s 1.9s ease-in forwards;
    pointer-events: none;
  }

  @keyframes toastIn {
    from {
      opacity: 0;
      transform: translateX(-50%) translateY(-8px) scale(0.95);
    }
    to {
      opacity: 1;
      transform: translateX(-50%) translateY(0) scale(1);
    }
  }

  @keyframes toastOut {
    from {
      opacity: 1;
      transform: translateX(-50%) translateY(0) scale(1);
    }
    to {
      opacity: 0;
      transform: translateX(-50%) translateY(-8px) scale(0.95);
    }
  }

  /* ── Body ── */
  .artifact-body {
    flex: 1;
    overflow: hidden;
  }

  /* ── Code view ── */
  .code-view {
    margin: 0;
    padding: 14px;
    height: 100%;
    overflow: auto;
    background: rgba(var(--glass-tint, 255, 255, 255), 0.02);
    font-family: "SF Mono", Monaco, Menlo, "Ubuntu Mono", monospace;
    font-size: 0.82rem;
    line-height: 1.65;
    color: var(--text-primary, #e0e0e0);
    white-space: pre-wrap;
    word-break: break-word;
    tab-size: 2;
  }

  .cursor-blink {
    animation: blink 0.8s step-end infinite;
    color: var(--brand, #6366f1);
    font-weight: bold;
  }

  @keyframes blink {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0;
    }
  }

  /* ── Markdown preview ── */
  .markdown-preview {
    padding: 14px 20px;
    height: 100%;
    overflow: auto;
    color: var(--text-primary, #e0e0e0);
    font-size: 0.9rem;
    line-height: 1.7;
  }

  .markdown-preview :global(h1),
  .markdown-preview :global(h2),
  .markdown-preview :global(h3) {
    margin: 1em 0 0.5em;
    color: var(--text-primary, #fff);
  }

  .markdown-preview :global(h1:first-child),
  .markdown-preview :global(h2:first-child),
  .markdown-preview :global(h3:first-child) {
    margin-top: 0;
  }

  .markdown-preview :global(p) {
    margin: 0 0 0.75em;
  }

  .markdown-preview :global(ul),
  .markdown-preview :global(ol) {
    margin: 0.5em 0;
    padding-inline-start: 1.5em;
  }

  /* ".markdown-preview" scrolls, so it clips markers that overflow its
     inline-start edge. Numbered markers need room for their digits or the
     leading one is cut off — see ENGG-431. */
  .markdown-preview :global(ol) {
    padding-inline-start: 2.5em;
  }

  .markdown-preview :global(code) {
    font-family: "SF Mono", Monaco, Menlo, monospace;
    font-size: 0.85em;
    background: rgba(var(--glass-tint, 255, 255, 255), 0.08);
    padding: 2px 6px;
    border-radius: 4px;
  }

  .markdown-preview :global(pre) {
    margin: 0.75em 0;
    padding: 14px;
    border-radius: 8px;
    background: rgba(var(--glass-tint, 255, 255, 255), 0.04);
    overflow-x: auto;
  }

  .markdown-preview :global(pre code) {
    background: transparent;
    padding: 0;
  }

  /* Rendered Mermaid diagram — centred, scrollable if wider than the panel. */
  .markdown-preview :global(.mermaid-diagram) {
    display: flex;
    justify-content: center;
    margin: 1em 0;
    overflow-x: auto;
  }

  .markdown-preview :global(.mermaid-diagram svg) {
    max-width: 100%;
    height: auto;
  }

  /* An unrenderable diagram falls back to its source. */
  .markdown-preview :global(.mermaid-error) {
    width: 100%;
    color: var(--text-secondary, #aaa);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .markdown-preview :global(blockquote) {
    border-left: 3px solid var(--brand, #6366f1);
    margin: 0.75em 0;
    padding-left: 1em;
    color: var(--text-secondary, #aaa);
  }

  .markdown-preview :global(table) {
    border-collapse: collapse;
    margin: 0.75em 0;
    width: 100%;
  }

  .markdown-preview :global(th),
  .markdown-preview :global(td) {
    padding: 6px 12px;
    border: 1px solid var(--glass-border, rgba(255, 255, 255, 0.1));
    text-align: left;
  }

  .markdown-preview :global(th) {
    background: rgba(var(--glass-tint, 255, 255, 255), 0.06);
    font-weight: 600;
  }

  /* ── Preview iframe ── */
  .preview-iframe {
    width: 100%;
    height: 100%;
    border: none;
    background: #fff;
  }
</style>
