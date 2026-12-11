<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import { _ } from "svelte-i18n";
  import { navigate } from "svelte-routing";
  import ChatMessage from "./ChatMessage.svelte";
  import ArtifactPanel from "./ArtifactPanel.svelte";
  import { toast } from "../../../components/Toaster.svelte";
  import { ApiError } from "../../../api/client";
  import { downloadSharedChatFile, forkSharedChat, getSharedChat } from "../../../api/sharesApi";
  import type { ArtifactItem } from "../artifacts";
  import type { ChatMessage as ChatMessageType } from "../../../types/chat";
  import type { SharedChatArtifact, SharedChatFile, SharedChatMessage, SharedChatView } from "../../../types/shares";
  import { setPageTitle } from "../../../utils/pageTitle";

  // `token` is the secret from the link: it goes to the API and nowhere else (no title, no logs).
  let { token }: { token: string } = $props();

  type LoadState = "loading" | "ready" | "unavailable" | "error";

  let view = $state<SharedChatView | null>(null);
  let loadState = $state<LoadState>("loading");
  let forking = $state(false);
  let downloading = $state<string | null>(null);
  let panelArtifacts = $state<ArtifactItem[]>([]);
  let panelIndex = $state(0);
  let showPanel = $state(false);

  $effect(() => {
    void load(token);
  });

  $effect(() => {
    const title = view?.chat.title?.trim();
    setPageTitle(title || $_("chat.share.viewer.title"));
  });

  async function load(linkToken: string) {
    loadState = "loading";
    view = null;
    showPanel = false;
    try {
      const loaded = await getSharedChat(linkToken);
      if (linkToken !== token) return;
      view = loaded;
      loadState = "ready";
    } catch (error) {
      if (linkToken !== token) return;
      // Missing, revoked, expired and not-allowed links all answer 404 on purpose.
      loadState = error instanceof ApiError && error.status === 404 ? "unavailable" : "error";
    }
  }

  const artifactsById = $derived(
    new Map<string, SharedChatArtifact>(
      (view?.chat.messages ?? []).flatMap((m) => m.artifacts.map((a) => [a.id, a] as const)),
    ),
  );

  function toChatMessage(message: SharedChatMessage): ChatMessageType {
    return {
      id: message.id,
      role: message.role,
      content: message.text,
      timestamp: message.created_at,
      model: message.role === "assistant" ? message.model_name : null,
      artifacts: message.artifacts.map((a) => ({
        id: a.id,
        file_id: a.file_id,
        title: a.title,
        content_type: a.content_type,
      })),
    };
  }

  // The panel fetches persisted artifacts through owner-only routes, so hand it the
  // snapshot's own copy instead; with no id it shows and downloads the content given.
  function showArtifacts(items: ArtifactItem[], index: number) {
    panelArtifacts = items.map((item) => ({
      title: item.title,
      type: item.type,
      language: item.language,
      code: (item.id && artifactsById.get(item.id)?.content) || "",
    }));
    panelIndex = index;
    showPanel = true;
  }

  function formatSize(bytes?: number): string {
    if (bytes == null) return "";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  async function download(file: SharedChatFile) {
    if (!file.download_url || downloading) return;
    downloading = file.id;
    try {
      const blob = await downloadSharedChatFile(token, file.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name || "file";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error($_("chat.share.viewer.downloadError"));
    } finally {
      downloading = null;
    }
  }

  async function continueChat() {
    if (forking) return;
    forking = true;
    try {
      const { conversation_id } = await forkSharedChat(token);
      window.dispatchEvent(new CustomEvent("refreshChatHistory"));
      // Chat.svelte opens a conversation from ?chatId; there is no /chat/:id route.
      navigate(`/?chatId=${encodeURIComponent(conversation_id)}`);
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0;
      if (status === 404) {
        loadState = "unavailable";
      } else {
        toast.error(
          status === 409 ? $_("chat.share.viewer.continueRetry") : $_("chat.share.viewer.continueError"),
        );
      }
    } finally {
      forking = false;
    }
  }
</script>

{#if loadState === "loading"}
  <div class="shared-state" role="status">{$_("chat.share.viewer.loading")}</div>
{:else if loadState !== "ready" || !view}
  <section class="shared-state" aria-labelledby="shared-state-title">
    <h1 id="shared-state-title">
      {loadState === "unavailable" ? $_("chat.share.viewer.unavailableTitle") : $_("chat.share.viewer.errorTitle")}
    </h1>
    <p>
      {loadState === "unavailable" ? $_("chat.share.viewer.unavailableBody") : $_("chat.share.viewer.errorBody")}
    </p>
    <div class="shared-state-actions">
      {#if loadState === "error"}
        <button type="button" class="btn-secondary" onclick={() => load(token)}>{$_("chat.share.retry")}</button>
      {/if}
      <button type="button" class="btn-primary" onclick={() => navigate("/")}>{$_("chat.share.viewer.goHome")}</button>
    </div>
  </section>
{:else}
  <div class="shared-layout">
    <div class="shared-main">
      <!-- Sticky top bar: mirrors the chat page's title bar. Shows provenance
           (shared badge), the conversation title and read-only/expiry context. -->
      <header class="shared-topbar">
        <div class="shared-topbar-inner">
          <div class="shared-heading">
            <div class="shared-title-row">
              <span class="shared-badge">{$_("chat.share.viewer.badge")}</span>
              <h1 title={view.chat.title?.trim() || $_("chat.share.viewer.untitled")}>
                {view.chat.title?.trim() || $_("chat.share.viewer.untitled")}
              </h1>
            </div>
            <p class="shared-note">
              {$_("chat.share.viewer.readOnly")}
              {#if view.expires_at}
                · {$_("chat.share.expiresOn", { values: { date: new Date(view.expires_at).toLocaleDateString() } })}
              {/if}
            </p>
          </div>
        </div>
      </header>

      <!-- Scrollable transcript, styled like the chat page. -->
      <div class="shared-scroll">
        <div class="messages-inner">
          {#each view.chat.messages as message (message.id)}
            <div class="shared-message" class:shared-message--user={message.role === "user"}>
              <ChatMessage message={toChatMessage(message)} onShowArtifact={showArtifacts} />
              {#if message.files.length > 0}
                <ul class="shared-files" aria-label={$_("chat.share.viewer.files")}>
                  {#each message.files as file (file.id)}
                    <li>
                      <button
                        type="button"
                        class="shared-file"
                        onclick={() => download(file)}
                        disabled={!file.download_url || downloading === file.id}
                        title={file.download_url ? $_("chat.share.viewer.download") : $_("chat.share.viewer.fileUnavailable")}
                      >
                        <span class="shared-file-name">{file.name}</span>
                        {#if file.size != null}<span class="shared-file-size">{formatSize(file.size)}</span>{/if}
                      </button>
                    </li>
                  {/each}
                </ul>
              {/if}
            </div>
          {/each}
        </div>
      </div>

      <!-- Bottom-anchored action bar in place of the composer: no message input,
           just the read-only context and the Continue call to action. -->
      <div class="shared-footer">
        <div class="shared-cta">
          <div class="shared-cta-text">
            <span class="shared-cta-icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
            </span>
            <span class="shared-cta-copy">{$_("chat.share.viewer.readOnly")}</span>
          </div>
          <button type="button" class="btn-primary" onclick={continueChat} disabled={forking}>
            {forking ? $_("chat.share.viewer.continuing") : $_("chat.share.viewer.continueLabel")}
          </button>
        </div>
      </div>
    </div>

    {#if showPanel}
      <div class="artifact-panel-wrapper">
        <ArtifactPanel
          artifacts={panelArtifacts}
          activeIndex={panelIndex}
          onselect={(index) => (panelIndex = index)}
          onclose={() => (showPanel = false)}
        />
      </div>
    {/if}
  </div>
{/if}

<style>
  .shared-layout {
    display: flex;
    height: 100vh;
    width: 100%;
  }

  /* Column that mirrors the chat page: sticky bar, scrolling transcript,
     bottom-anchored action bar — all on the same page surface. */
  .shared-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    height: 100vh;
    background: var(--gx-page);
  }

  .shared-topbar {
    flex-shrink: 0;
    background: color-mix(in srgb, var(--gx-page) 85%, transparent);
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    border-bottom: 1px solid var(--gx-line);
  }

  .shared-topbar-inner {
    max-width: 1048px;
    margin: 0 auto;
    box-sizing: border-box;
    padding: 14px 24px;
  }

  .shared-title-row {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .shared-heading h1 {
    margin: 0;
    font-size: 17px;
    font-weight: 600;
    color: var(--gx-ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .shared-badge {
    flex-shrink: 0;
    display: inline-block;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--gx-blue-soft);
    color: var(--gx-blue);
    font-size: 12px;
    font-weight: 500;
  }

  .shared-note {
    margin: 4px 0 0;
    color: var(--gx-muted);
    font-size: 13px;
  }

  .shared-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    scroll-behavior: smooth;
  }

  .messages-inner {
    max-width: 1048px;
    margin: 0 auto;
    width: 100%;
    box-sizing: border-box;
    padding: 48px 24px 32px;
    display: flex;
    flex-direction: column;
    gap: 32px;
  }

  /* A flex column so each ChatMessage's own align-self (user → right,
     assistant → left) takes effect, matching the chat page exactly. */
  .shared-message {
    display: flex;
    flex-direction: column;
  }

  .shared-message--user {
    align-items: flex-end;
  }

  .shared-message--user .shared-files {
    justify-content: flex-end;
  }

  /* Bottom-anchored action bar — stands where the composer would be, but is a
     call to action rather than an input. */
  .shared-footer {
    flex-shrink: 0;
    padding: 12px 24px 20px;
    background: linear-gradient(to top, var(--gx-page) 60%, transparent);
  }

  .shared-cta {
    max-width: 768px;
    margin: 0 auto;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 12px 12px 12px 18px;
    border: 1px solid var(--gx-line);
    border-radius: 16px;
    background: var(--gx-surface);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  }

  .shared-cta-text {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    color: var(--gx-muted);
  }

  .shared-cta-icon {
    flex-shrink: 0;
    display: inline-flex;
    color: var(--gx-dim);
  }

  .shared-cta-copy {
    font-size: 13px;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .shared-files {
    list-style: none;
    margin: 8px 0 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .shared-file {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    max-width: 320px;
    padding: 6px 10px;
    border: 1px solid var(--gx-line);
    border-radius: 8px;
    background: var(--gx-surface);
    color: var(--gx-ink);
    font-size: 13px;
    cursor: pointer;
  }

  .shared-file:hover:not(:disabled) {
    background: var(--gx-row-hover);
  }

  .shared-file:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .shared-file-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .shared-file-size {
    color: var(--gx-dim);
    flex-shrink: 0;
  }

  .artifact-panel-wrapper {
    width: 50%;
    max-width: 50%;
    flex-shrink: 0;
  }

  .shared-state {
    max-width: 480px;
    margin: 18vh auto 0;
    padding: 0 24px;
    text-align: center;
    color: var(--gx-muted);
  }

  .shared-state h1 {
    font-size: 20px;
    font-weight: 600;
    color: var(--gx-ink);
    margin: 0 0 8px;
  }

  .shared-state-actions {
    display: flex;
    justify-content: center;
    gap: 8px;
    margin-top: 20px;
  }

  .btn-primary,
  .btn-secondary {
    padding: 8px 14px;
    border-radius: 8px;
    font-size: 14px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
  }

  .btn-primary {
    border: 1px solid var(--gx-blue);
    background: var(--gx-blue);
    color: #fff;
    flex-shrink: 0;
  }

  .btn-primary:hover:not(:disabled) {
    background: color-mix(in srgb, var(--gx-blue) 90%, #000);
  }

  .btn-primary:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .btn-secondary {
    border: 1px solid var(--gx-line);
    background: var(--gx-surface);
    color: var(--gx-ink);
  }

  @media (max-width: 768px) {
    .shared-cta {
      flex-direction: column;
      align-items: stretch;
      padding: 14px;
    }

    .shared-cta .btn-primary {
      width: 100%;
    }

    .messages-inner {
      padding: 32px 16px 24px;
    }

    .artifact-panel-wrapper {
      position: fixed;
      inset: 0;
      width: 100%;
      max-width: 100%;
      z-index: 50;
    }
  }
</style>
