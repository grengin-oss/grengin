<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<!--
  Approval card for a write step waiting on the user (design "Prompts" screen,
  Template 1). Sits at the end of the reply, left-aligned with the reply text.
  The user reviews the pending action and its arguments, then chooses:
  Deny · Always allow in this chat · Allow once. Enter activates the focused button.
  After an answer, the card collapses to a one-line record.
-->
<script lang="ts">
  import type { McpApprovalRequest } from "../../../types/chat";
  import type { ToolDecision } from "../../../api/chatApi";

  interface Props {
    approval: McpApprovalRequest;
    /** Serial position among the message's waiting prompts, e.g. 1 of 2. */
    position?: { index: number; total: number };
    onDecision: (toolId: string, promptId: string, decision: ToolDecision) => Promise<void>;
  }

  let { approval, position, onDecision }: Props = $props();

  const answered = $derived(approval.status !== "pending");
  let sending = $state(false);
  let error = $state("");

  const appInitial = $derived(
    (approval.server_name || "?").trim().charAt(0).toUpperCase() || "?",
  );

  const argRows = $derived(
    Object.entries(approval.arguments ?? {}).map(([k, v]) => ({ k, v: formatArgValue(v) })),
  );

  function formatArgValue(value: unknown): string {
    if (value === null || value === undefined) return "—";
    if (typeof value === "string") return value;
    if (typeof value === "boolean") return value ? "Yes" : "No";
    if (typeof value === "number") return String(value);
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }

  async function decide(decision: ToolDecision) {
    if (answered || sending) return;
    sending = true;
    error = "";
    try {
      await onDecision(approval.tool_id, approval.prompt_id, decision);
    } catch {
      error = "Could not send your response. Try again if this prompt is still active.";
    } finally {
      sending = false;
    }
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === "Escape" && !answered && !sending) {
      e.preventDefault();
      void decide("deny");
    }
  }

  const recordLabel = $derived(
    approval.status === "allow_once"
      ? "Allowed once"
      : approval.status === "allow_always"
        ? "Allowed · always in this chat"
        : approval.status === "deny"
          ? "Not run — you declined"
          : "This prompt is no longer active.",
  );
</script>

{#if answered}
  <!-- Compact record kept after the user answers. -->
  <div class="appr-record" class:appr-record--deny={approval.status === "deny"}>
    {#if approval.status === "deny"}
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M5.6 5.6l12.8 12.8"></path></svg>
    {:else}
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M8 12.5l2.5 2.5L16 9.5"></path></svg>
    {/if}
    <span class="appr-record__action">{approval.action}</span>
    <span class="appr-record__note">{recordLabel}</span>
  </div>
{:else}
  <!-- Enter uses the button’s native action; Escape denies. -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <section
    class="approval"
    role="group"
    aria-label="Grengin needs your approval"
    tabindex="-1"
    onkeydown={onKeydown}
  >
    <header class="approval__head">
      <span class="approval__avatar" aria-hidden="true">{appInitial}</span>
      <div class="approval__ask">
        <p class="approval__q">
          Allow Grengin to <strong>{approval.action}</strong> in
          <strong>{approval.server_name}</strong>?
        </p>
        <p class="approval__sub">This tool may change data in {approval.server_name}.</p>
      </div>
      {#if position && position.total > 1}
        <span class="approval__count">{position.index} of {position.total}</span>
      {/if}
      <span class="approval__access">{approval.access}</span>
    </header>

    {#if argRows.length > 0}
      <p class="approval__hint">{argRows.length} {argRows.length === 1 ? "argument" : "arguments"} to review</p>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard users must be able to scroll the argument list) -->
      <div class="approval__args" tabindex="0" role="region" aria-label="Arguments to review">
        {#each argRows as row (row.k)}
          <div class="approval__arg">
            <span class="approval__arg-k">{row.k}</span>
            <span class="approval__arg-v">{row.v}</span>
          </div>
        {/each}
      </div>
    {/if}

    {#if error}<p role="alert">{error}</p>{/if}
    <footer class="approval__actions">
      <span class="approval__hint">{sending ? "Sending…" : "Esc to deny"}</span>
      <button type="button" class="approval__btn" disabled={sending} onclick={() => decide("deny")}>Deny</button>
      <button type="button" class="approval__btn" disabled={sending} onclick={() => decide("allow_always")}>Always allow in this chat</button>
      <button type="button" class="approval__btn approval__btn--primary" disabled={sending} onclick={() => decide("allow_once")}>Allow once</button>
    </footer>
  </section>
{/if}

<style>
  .approval {
    border: 1px solid #eed7a6;
    background: #fffbf3;
    border-radius: 12px;
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    outline: none;
    font-family: "Inter", system-ui, -apple-system, sans-serif;
    color: #16241f;
    max-width: 640px;
  }

  .approval__head {
    display: flex;
    gap: 12px;
    align-items: flex-start;
  }

  .approval__avatar {
    width: 28px;
    height: 28px;
    flex-shrink: 0;
    border-radius: 7px;
    background: #eff4fc;
    color: #2d5fa4;
    font-size: 12px;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .approval__ask {
    flex: 1;
    min-width: 0;
  }

  .approval__q {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    line-height: 1.4;
  }

  .approval__q strong {
    font-weight: 700;
  }

  .approval__sub {
    margin: 4px 0 0;
    font-size: 13px;
    color: #4c5c56;
  }

  .approval__count {
    font-size: 12px;
    color: #475467;
    white-space: nowrap;
  }

  .approval__access {
    font-size: 12px;
    font-weight: 600;
    color: #8a5a0b;
    background: #fbf1de;
    border-radius: 999px;
    padding: 3px 10px;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .approval__args {
    max-height: 18rem;
    overflow: auto;
    background: #ffffff;
    border: 1px solid #e2e8f0;
    border-radius: 8px;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 13px;
  }

  .approval__arg {
    display: flex;
    gap: 12px;
  }

  .approval__arg-k {
    width: 120px;
    flex-shrink: 0;
    color: #64748b;
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 12px;
    overflow-wrap: anywhere;
  }

  .approval__arg-v {
    flex: 1;
    min-width: 0;
    white-space: pre-line;
    line-height: 1.5;
    word-break: break-word;
  }

  .approval__actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .approval__hint {
    margin-right: auto;
    font-size: 12px;
    color: #64748b;
  }

  .approval__btn {
    min-height: 40px;
    padding: 0 16px;
    border-radius: 10px;
    border: 1px solid #e2e8f0;
    background: #ffffff;
    font-size: 14px;
    font-weight: 500;
    color: #1c2938;
    cursor: pointer;
    transition:
      background 0.12s ease,
      border-color 0.12s ease;
  }

  .approval__btn:hover {
    background: #f6f8fb;
  }

  .approval__btn--primary {
    border: 0;
    background: #2d5fa4;
    color: #ffffff;
    font-weight: 600;
    padding: 0 18px;
  }

  .approval__btn--primary:hover {
    background: #254f8a;
  }

  /* Answered record */
  .appr-record {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border: 1px solid #e2e8f0;
    border-radius: 10px;
    background: #ffffff;
    font-size: 13px;
    color: #15803d;
    max-width: 640px;
  }

  .appr-record--deny {
    color: #64748b;
  }

  .appr-record__action {
    font-weight: 500;
    color: #1c2938;
  }

  .appr-record__note {
    margin-left: auto;
    color: #475467;
  }

  /* ─── Dark theme ─── */
  @media (prefers-color-scheme: dark) {
    .approval {
      border-color: rgba(224, 181, 102, 0.35);
      background: #1a1912;
      color: #f3f5f4;
    }
    .approval__avatar {
      background: rgba(127, 176, 240, 0.16);
      color: #a9cbf6;
    }
    .approval__sub {
      color: #b3bdb8;
    }
    .approval__count {
      color: #a3aebd;
    }
    .approval__access {
      color: #e0b566;
      background: rgba(199, 154, 46, 0.2);
    }
    .approval__args {
      background: #0d0f13;
      border-color: rgba(255, 255, 255, 0.1);
    }
    .approval__arg-k {
      color: #a3aebd;
    }
    .approval__hint {
      color: #a3aebd;
    }
    .approval__btn {
      border-color: rgba(255, 255, 255, 0.14);
      background: transparent;
      color: #f3f5f4;
    }
    .approval__btn:hover {
      background: rgba(255, 255, 255, 0.06);
    }
    .approval__btn--primary {
      background: #4a7dd4;
      color: #ffffff;
    }
    .approval__btn--primary:hover {
      background: #3f6ec0;
    }
    .appr-record {
      border-color: rgba(255, 255, 255, 0.1);
      background: #14161c;
      color: #6ee7a4;
    }
    .appr-record--deny {
      color: #a3aebd;
    }
    .appr-record__action {
      color: #f3f5f4;
    }
    .appr-record__note {
      color: #a3aebd;
    }
  }

  :root[data-theme="dark"] .approval {
    border-color: rgba(224, 181, 102, 0.35);
    background: #1a1912;
    color: #f3f5f4;
  }
  :root[data-theme="dark"] .approval__avatar {
    background: rgba(127, 176, 240, 0.16);
    color: #a9cbf6;
  }
  :root[data-theme="dark"] .approval__sub {
    color: #b3bdb8;
  }
  :root[data-theme="dark"] .approval__count {
    color: #a3aebd;
  }
  :root[data-theme="dark"] .approval__access {
    color: #e0b566;
    background: rgba(199, 154, 46, 0.2);
  }
  :root[data-theme="dark"] .approval__args {
    background: #0d0f13;
    border-color: rgba(255, 255, 255, 0.1);
  }
  :root[data-theme="dark"] .approval__arg-k {
    color: #a3aebd;
  }
  :root[data-theme="dark"] .approval__hint {
    color: #a3aebd;
  }
  :root[data-theme="dark"] .approval__btn {
    border-color: rgba(255, 255, 255, 0.14);
    background: transparent;
    color: #f3f5f4;
  }
  :root[data-theme="dark"] .approval__btn:hover {
    background: rgba(255, 255, 255, 0.06);
  }
  :root[data-theme="dark"] .approval__btn--primary {
    background: #4a7dd4;
    color: #ffffff;
  }
  :root[data-theme="dark"] .appr-record {
    border-color: rgba(255, 255, 255, 0.1);
    background: #14161c;
    color: #6ee7a4;
  }
  :root[data-theme="dark"] .appr-record--deny {
    color: #a3aebd;
  }
  :root[data-theme="dark"] .appr-record__action {
    color: #f3f5f4;
  }
  :root[data-theme="dark"] .appr-record__note {
    color: #a3aebd;
  }
</style>
