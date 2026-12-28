<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import { _ } from "svelte-i18n";
  import type { MyBudgetStatus } from "../../../api/budget";

  // Presentational: the composer's "Context & Usage" meter. Shows this session's spend, how full the
  // selected model's context window is right now, and — when the user's department has a budget — how
  // much of that budget is left for the period. A single trigger pill opens the detailed popover.
  let {
    conversationCost = 0,
    conversationTokens = 0,
    contextWindow = 0,
    contextTokens = 0,
    modelName = "",
    budget = null,
    onNewChat,
  }: {
    /** Cumulative USD spent this session. */
    conversationCost?: number;
    /** Cumulative tokens spent this session (input + output across every turn). */
    conversationTokens?: number;
    /** The selected model's context-window size, 0 when it reports none. */
    contextWindow?: number;
    /** How full the context window is right now (the latest turn's input + output tokens). */
    contextTokens?: number;
    modelName?: string;
    budget?: MyBudgetStatus | null;
    /** Start a fresh chat — drives the context section's "Start a new chat" action. */
    onNewChat?: () => void;
  } = $props();

  let open = $state(false);
  let wrapperEl: HTMLDivElement | undefined = $state(undefined);

  function money(n: number): string {
    if (!n || n <= 0) return "$0.00";
    if (n < 0.001) return "<$0.001";
    if (n < 0.01) return `$${n.toFixed(3)}`;
    return `$${n.toFixed(2)}`;
  }

  // Compact token count for the trigger pill (e.g. "10k", "1.2M").
  function formatTokens(n: number): string {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 10_000) return `${Math.round(n / 1_000)}k`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
    return `${n}`;
  }

  // Full, grouped count for the popover (e.g. "106,000").
  function formatCount(n: number): string {
    return Math.max(0, Math.round(n)).toLocaleString();
  }

  function formatResetDate(iso?: string): string {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  // ── Context window: how full the model's working memory is for this chat ──
  const hasContext = $derived(contextWindow > 0 && contextTokens > 0);

  const ctxPct = $derived.by<number | null>(() => {
    if (!hasContext) return null;
    return Math.min(100, (contextTokens / contextWindow) * 100);
  });

  const remainingTokens = $derived(
    contextWindow > contextTokens ? contextWindow - contextTokens : 0,
  );

  // healthy → neutral "n% used"; warning → "Getting full"; critical → "Full".
  const ctxLevel = $derived.by<"healthy" | "warning" | "critical">(() => {
    if (ctxPct === null) return "healthy";
    if (ctxPct >= 100 || remainingTokens <= 0) return "critical";
    if (ctxPct >= 75) return "warning";
    return "healthy";
  });

  // ── Department budget for the period, when one is configured ──
  const budgetConfigured = $derived(budget?.configured === true);
  const budgetBlocked = $derived(budget?.blocked === true);

  const budgetPct = $derived.by<number | null>(() => {
    if (!budgetConfigured) return null;
    if (typeof budget?.used_ratio === "number") {
      return Math.min(100, Math.max(0, budget.used_ratio * 100));
    }
    const limit = budget?.limit ?? 0;
    const spent = budget?.spent ?? 0;
    return limit > 0 ? Math.min(100, (spent / limit) * 100) : null;
  });

  // Graded the same way the backend grades it (`status`), so the meter, the pill
  // and the budget banner never disagree.
  const budgetLevel = $derived.by<"healthy" | "warning" | "critical">(() => {
    if (!budgetConfigured) return "healthy";
    if (budgetBlocked || budget?.status === "exhausted") return "critical";
    if (budget?.status === "low") return "warning";
    return "healthy";
  });

  // ── Trigger pill ──
  // Lead with the budget when it is the salient thing — nearing/at the limit, or before any spend —
  // otherwise lead with this chat's cost, tokens and context fill.
  const noSpend = $derived(conversationCost <= 0 && conversationTokens <= 0);
  const budgetFirst = $derived(
    budgetConfigured &&
      budgetPct !== null &&
      (budgetBlocked || budgetLevel !== "healthy" || noSpend),
  );

  // The pill reflects whichever is more urgent: context fill or budget use.
  const triggerLevel = $derived.by<"healthy" | "warning" | "critical">(() => {
    const rank = { healthy: 0, warning: 1, critical: 2 } as const;
    return rank[budgetLevel] >= rank[ctxLevel] ? budgetLevel : ctxLevel;
  });

  const showMeter = $derived(
    conversationCost > 0 || conversationTokens > 0 || budgetConfigured,
  );

  function handleNewChat() {
    open = false;
    onNewChat?.();
  }

  // Close on outside click / Escape while open.
  $effect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (wrapperEl && !wrapperEl.contains(e.target as Node)) open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") open = false;
    };
    document.addEventListener("click", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  });
</script>

{#snippet warnIcon()}
  <svg class="badge-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M12 3.5 22 20H2L12 3.5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
    <path d="M12 10v4M12 17.5h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
  </svg>
{/snippet}

{#snippet fullIcon()}
  <svg class="badge-icon" width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <rect x="4" y="4" width="16" height="16" rx="3.5" />
  </svg>
{/snippet}

{#snippet checkIcon()}
  <svg class="badge-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M5 12.5 10 17.5 19.5 7" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
{/snippet}

{#if showMeter}
  <div class="usage" bind:this={wrapperEl}>
    <!-- ── Trigger pill ── -->
    <button
      class="usage-trigger"
      class:active={open}
      class:warning={triggerLevel === "warning"}
      class:critical={triggerLevel === "critical"}
      type="button"
      aria-expanded={open}
      aria-label={$_("chat.usage.title")}
      title={$_("chat.usage.title")}
      onclick={(e) => {
        e.stopPropagation();
        open = !open;
      }}
    >
      {#if budgetBlocked}
        <!-- Department budget reached: new messages are paused -->
        <svg class="trigger-glyph" width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="5" y="11" width="14" height="10" rx="2" stroke="currentColor" stroke-width="2" />
          <path d="M8 11V8a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="2" />
        </svg>
        <span class="trigger-val over">{$_("chat.usage.limitReached")}</span>
      {:else if budgetFirst && budgetPct !== null}
        <!-- Department budget usage leads the pill -->
        <svg class="trigger-glyph" width="16" height="10" viewBox="0 0 16 10" fill="none" aria-hidden="true">
          <rect x="0.5" y="3" width="15" height="4" rx="2" fill="currentColor" opacity="0.18" />
          <rect x="0.5" y="3" width={Math.max(2, (budgetPct / 100) * 15)} height="4" rx="2" fill="currentColor" />
        </svg>
        <span class="trigger-label">{budget?.department_name}</span>
        <span class="trigger-sep">·</span>
        <span
          class="trigger-val"
          class:warn={budgetLevel === "warning"}
          class:over={budgetLevel === "critical"}
        >
          {$_("chat.usage.ofLimit", { values: { percent: Math.round(budgetPct) } })}
        </span>
      {:else}
        <!-- Spend, tokens, and (when known) how full the context window is -->
        <svg class="trigger-glyph coin" width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2" />
          <path
            d="M12 7.5v9M9.7 9.2c0-1 1-1.7 2.3-1.7s2.3.7 2.3 1.6c0 2.3-4.6 1.2-4.6 3.6 0 1 1 1.7 2.3 1.7s2.3-.7 2.3-1.6"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
          />
        </svg>
        {#if triggerLevel !== "healthy"}
          <svg class="trigger-glyph warn-tri" width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 3.5 22 20H2L12 3.5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
            <path d="M12 10v4M12 17.5h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
          </svg>
        {/if}
        <span class="trigger-cost">{money(conversationCost)}</span>
        {#if conversationTokens > 0}
          <span class="trigger-sep">·</span>
          <span class="trigger-tokens">{formatTokens(conversationTokens)}</span>
        {/if}
        {#if ctxPct !== null}
          <span class="trigger-div" aria-hidden="true"></span>
          <span
            class="trigger-val"
            class:warn={ctxLevel === "warning"}
            class:over={ctxLevel === "critical"}
          >
            {$_("chat.usage.percentContext", { values: { percent: Math.round(ctxPct) } })}
          </span>
        {/if}
      {/if}
    </button>

    {#if open}
      <div
        class="usage-pop"
        role="dialog"
        aria-modal="false"
        aria-label={$_("chat.usage.title")}
      >
        <!-- Header -->
        <div class="pop-header">
          <span class="pop-icon-badge" aria-hidden="true">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
              <path d="M4 7h7M15 7h5M4 17h5M13 17h7" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
              <circle cx="13" cy="7" r="2.4" stroke="currentColor" stroke-width="2" />
              <circle cx="11" cy="17" r="2.4" stroke="currentColor" stroke-width="2" />
            </svg>
          </span>
          <h4 class="pop-title">{$_("chat.usage.title")}</h4>
        </div>

        <!-- Session cost & total tokens -->
        <div class="metrics-row">
          <div class="metric-card">
            <span class="metric-label">{$_("chat.usage.sessionCost")}</span>
            <span class="metric-val">{money(conversationCost)}</span>
          </div>
          <div class="metric-card">
            <span class="metric-label">{$_("chat.usage.totalTokens")}</span>
            <span class="metric-val">{formatCount(conversationTokens)}</span>
          </div>
        </div>

        {#if ctxPct !== null}
          <div class="divider" role="separator"></div>

          <!-- Context window -->
          <section class="pop-section">
            <div class="section-header">
              <span class="section-title">
                {$_("chat.usage.contextWindow")}{#if modelName}{" · "}{modelName}{/if}
              </span>
              {#if ctxLevel === "critical"}
                <span class="badge badge--crit">{@render fullIcon()}{$_("chat.usage.nearLimit")}</span>
              {:else if ctxLevel === "warning"}
                <span class="badge badge--warn">{@render warnIcon()}{$_("chat.usage.fillingUp")}</span>
              {:else}
                <span class="badge badge--info">
                  {$_("chat.usage.percentUsed", { values: { percent: Math.round(ctxPct) } })}
                </span>
              {/if}
            </div>

            <p class="big-line">
              <span class="big-num">{formatCount(contextTokens)}</span>
              <span class="big-of">{$_("chat.usage.ofTokens", { values: { total: formatCount(contextWindow) } })}</span>
            </p>

            <div class="bar-track">
              <div
                class="bar-fill bar-fill--{ctxLevel}"
                style:width="{Math.min(100, Math.max(ctxPct, 3))}%"
              ></div>
            </div>

            <div class="meta-line">
              <span class="meta-left">{$_("chat.usage.leftThisPeriod", { values: { amount: formatCount(remainingTokens) } })}</span>
              <span class="meta-right">{$_("chat.usage.newChatStartsAt")}</span>
            </div>

            {#if ctxLevel !== "healthy"}
              <p class="ctx-guidance">
                {ctxLevel === "critical" ? $_("chat.usage.criticalDesc") : $_("chat.usage.warningDesc")}
              </p>
              <button class="new-chat-link" type="button" onclick={handleNewChat}>
                {$_("chat.usage.startNewChat")}
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </button>
            {/if}
          </section>
        {/if}

        {#if budgetConfigured && budgetPct !== null}
          <div class="divider" role="separator"></div>

          <!-- Department budget -->
          <section class="pop-section">
            <div class="section-header">
              <span class="section-title">
                {$_("chat.usage.deptBudget", {
                  values: { department: budget?.department_name ?? "", period: budget?.period ?? "" },
                })}
              </span>
              {#if budgetLevel === "critical"}
                <span class="badge badge--crit">{@render fullIcon()}{$_("chat.usage.limitReached")}</span>
              {:else if budgetLevel === "warning"}
                <span class="badge badge--warn">{@render warnIcon()}{$_("chat.usage.almostLimit")}</span>
              {:else}
                <span class="badge badge--ok">{@render checkIcon()}{$_("chat.usage.onTrack")}</span>
              {/if}
            </div>

            <p class="big-line">
              <span class="big-num">{money(budget?.spent ?? 0)}</span>
              <span class="big-of">{$_("chat.usage.ofValue", { values: { value: money(budget?.limit ?? 0) } })}</span>
            </p>

            <div class="bar-track">
              <div
                class="bar-fill bar-fill--budget-{budgetLevel}"
                style:width="{Math.min(100, Math.max(budgetPct, 3))}%"
              ></div>
            </div>

            <div class="meta-line">
              <span
                class="meta-left"
                class:meta-warn={budgetLevel === "warning"}
                class:meta-over={budgetLevel === "critical"}
              >
                {$_("chat.usage.leftThisPeriod", { values: { amount: money(budget?.remaining ?? 0) } })}
              </span>
              {#if budget?.period_end}
                <span class="meta-right">{$_("chat.usage.resets", { values: { date: formatResetDate(budget.period_end) } })}</span>
              {/if}
            </div>
          </section>
        {/if}

        {#if ctxPct === null}
          <!-- No context window reported: explain the gap (and who shares the budget) -->
          <p class="pop-note">
            {#if budgetConfigured}{$_("chat.usage.sharedBy", { values: { department: budget?.department_name ?? "" } })}{" "}{/if}{$_("chat.usage.unspecifiedDesc")}
          </p>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .usage {
    position: relative;
    display: inline-flex;
  }

  /* ── Trigger pill ── */
  .usage-trigger {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 11px;
    border: 1px solid var(--surface-border, rgba(0, 0, 0, 0.08));
    border-radius: 9999px;
    background: var(--surface-card-interactive, var(--surface-card, #ffffff));
    color: var(--text-secondary, #64748b);
    font-size: 11.5px;
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
    transition:
      background-color 0.15s ease,
      border-color 0.15s ease,
      color 0.15s ease,
      box-shadow 0.15s ease,
      transform 0.1s ease;
  }

  .usage-trigger:hover {
    color: var(--text-primary, #0f172a);
    border-color: var(--text-secondary, #94a3b8);
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
  }

  .usage-trigger:active {
    transform: scale(0.98);
  }

  .usage-trigger.active {
    color: var(--text-primary, #0f172a);
    border-color: var(--brand, #4079c5);
    box-shadow: 0 0 0 2px rgba(64, 121, 197, 0.15);
  }

  .usage-trigger.warning {
    border-color: rgba(245, 158, 11, 0.45);
    background: rgba(245, 158, 11, 0.08);
  }

  .usage-trigger.critical {
    border-color: rgba(239, 68, 68, 0.5);
    background: rgba(239, 68, 68, 0.07);
    animation: triggerPulse 2s infinite ease-in-out;
  }

  @keyframes triggerPulse {
    0%,
    100% {
      box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.2);
    }
    50% {
      box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.2);
    }
  }

  .trigger-glyph {
    display: block;
    flex-shrink: 0;
  }

  .trigger-glyph.coin {
    color: var(--brand, #4079c5);
    opacity: 0.9;
  }

  .trigger-glyph.warn-tri {
    color: #d97706;
  }

  .usage-trigger.critical .trigger-glyph.warn-tri {
    color: #dc2626;
  }

  .trigger-label {
    font-size: 11px;
    font-weight: 500;
    color: var(--text-secondary, #64748b);
  }

  .trigger-val {
    font-variant-numeric: tabular-nums;
    font-weight: 700;
    color: var(--text-primary, #0f172a);
  }

  .trigger-val.warn {
    color: #d97706;
  }

  .trigger-val.over {
    color: #dc2626;
  }

  .trigger-sep {
    color: var(--text-secondary, #94a3b8);
    opacity: 0.6;
    margin: 0 -1px;
  }

  .trigger-div {
    width: 1px;
    height: 13px;
    background: var(--surface-border, rgba(0, 0, 0, 0.18));
    margin: 0 2px;
  }

  .trigger-cost,
  .trigger-tokens {
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    color: var(--text-secondary, #64748b);
  }

  /* ── Popover ── */
  .usage-pop {
    position: absolute;
    bottom: calc(100% + 10px);
    right: 0;
    z-index: 70;
    width: 320px;
    max-width: calc(100vw - 32px);
    padding: 16px;
    border: 1px solid var(--surface-border, rgba(0, 0, 0, 0.1));
    border-radius: 16px;
    background: var(--surface-card-interactive, var(--surface-card, #ffffff));
    box-shadow:
      0 16px 40px -8px rgba(0, 0, 0, 0.2),
      0 4px 12px rgba(0, 0, 0, 0.06);
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 14px;
    box-sizing: border-box;
    animation: usagePopIn 0.16s cubic-bezier(0.16, 1, 0.3, 1);
  }

  @keyframes usagePopIn {
    from {
      opacity: 0;
      transform: translateY(6px) scale(0.98);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }

  .pop-header {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .pop-icon-badge {
    width: 28px;
    height: 28px;
    border-radius: 8px;
    background: rgba(64, 121, 197, 0.12);
    color: var(--brand, #4079c5);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .pop-title {
    margin: 0;
    font-size: 14px;
    font-weight: 700;
    line-height: 1.2;
    color: var(--text-primary, #0f172a);
    letter-spacing: -0.01em;
  }

  .divider {
    height: 1px;
    background: var(--surface-border, rgba(0, 0, 0, 0.08));
    margin: 0 -16px;
  }

  /* Session cost & total tokens */
  .metrics-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }

  .metric-card {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 10px 12px;
    border: 1px solid var(--surface-border, rgba(0, 0, 0, 0.08));
    border-radius: 10px;
    background: var(--surface-muted, rgba(0, 0, 0, 0.015));
  }

  .metric-label {
    font-size: 10.5px;
    font-weight: 500;
    color: var(--text-secondary, #64748b);
    line-height: 1.1;
  }

  .metric-val {
    font-size: 16px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--text-primary, #0f172a);
    line-height: 1.15;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* Section (context window / budget) */
  .pop-section {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  .section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .section-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-primary, #0f172a);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px;
    border-radius: 9999px;
    font-size: 11px;
    font-weight: 600;
    line-height: 1.2;
    white-space: nowrap;
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
  }

  .badge-icon {
    display: block;
    flex-shrink: 0;
  }

  .badge--info {
    background: rgba(64, 121, 197, 0.12);
    color: var(--brand, #3a6fc4);
  }

  .badge--ok {
    background: rgba(16, 185, 129, 0.13);
    color: #059669;
  }

  .badge--warn {
    background: rgba(245, 158, 11, 0.16);
    color: #b45309;
  }

  .badge--crit {
    background: rgba(239, 68, 68, 0.14);
    color: #dc2626;
  }

  .big-line {
    margin: 0;
    display: flex;
    align-items: baseline;
    gap: 6px;
    flex-wrap: wrap;
  }

  .big-num {
    font-size: 22px;
    font-weight: 800;
    line-height: 1.05;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
    color: var(--text-primary, #0f172a);
  }

  .big-of {
    font-size: 12px;
    font-weight: 500;
    color: var(--text-secondary, #64748b);
  }

  /* Progress bar */
  .bar-track {
    width: 100%;
    height: 8px;
    border-radius: 9999px;
    background: var(--surface-border, rgba(0, 0, 0, 0.08));
    overflow: hidden;
  }

  .bar-fill {
    height: 100%;
    border-radius: 9999px;
    transition: width 0.35s ease;
  }

  .bar-fill--healthy,
  .bar-fill--budget-healthy {
    background: var(--brand, #4079c5);
  }

  .bar-fill--warning,
  .bar-fill--budget-warning {
    background: #f59e0b;
  }

  .bar-fill--critical,
  .bar-fill--budget-critical {
    background: #ef4444;
  }

  .meta-line {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }

  .meta-left,
  .meta-right {
    font-size: 11.5px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--text-secondary, #64748b);
  }

  .meta-left.meta-warn {
    color: #d97706;
    font-weight: 600;
  }

  .meta-left.meta-over {
    color: #dc2626;
    font-weight: 600;
  }

  .ctx-guidance {
    margin: 2px 0 0;
    font-size: 11.5px;
    line-height: 1.45;
    color: var(--text-secondary, #64748b);
  }

  .new-chat-link {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    align-self: flex-start;
    padding: 0;
    border: none;
    background: none;
    color: var(--brand, #4079c5);
    font-size: 12px;
    font-weight: 700;
    cursor: pointer;
  }

  .new-chat-link:hover {
    text-decoration: underline;
  }

  .pop-note {
    margin: 0;
    font-size: 11px;
    font-weight: 450;
    line-height: 1.45;
    color: var(--text-secondary, #64748b);
  }

  /* ── Dark theme ── */
  :global(.dark) .usage-trigger,
  :global([data-theme="dark"]) .usage-trigger {
    background: var(--surface-card, #12141a);
    border-color: rgba(255, 255, 255, 0.1);
    color: var(--text-secondary, #94a3b8);
  }

  :global(.dark) .usage-trigger:hover,
  :global([data-theme="dark"]) .usage-trigger:hover {
    background: var(--surface-card-interactive, #181b22);
    border-color: rgba(255, 255, 255, 0.2);
    color: #ffffff;
  }

  :global(.dark) .usage-pop,
  :global([data-theme="dark"]) .usage-pop {
    background: var(--surface-card-interactive, #181b22);
    border-color: rgba(255, 255, 255, 0.12);
    box-shadow: 0 20px 48px -8px rgba(0, 0, 0, 0.6);
  }

  :global(.dark) .metric-card,
  :global([data-theme="dark"]) .metric-card {
    background: rgba(255, 255, 255, 0.04);
    border-color: rgba(255, 255, 255, 0.08);
  }

  :global(.dark) .divider,
  :global([data-theme="dark"]) .divider,
  :global(.dark) .bar-track,
  :global([data-theme="dark"]) .bar-track {
    background: rgba(255, 255, 255, 0.1);
  }

  :global(.dark) .badge--info,
  :global([data-theme="dark"]) .badge--info {
    background: rgba(96, 165, 250, 0.2);
    color: #93c5fd;
  }

  :global(.dark) .badge--ok,
  :global([data-theme="dark"]) .badge--ok {
    background: rgba(16, 185, 129, 0.2);
    color: #34d399;
  }

  :global(.dark) .badge--warn,
  :global([data-theme="dark"]) .badge--warn {
    background: rgba(245, 158, 11, 0.2);
    color: #fbbf24;
  }

  :global(.dark) .badge--crit,
  :global([data-theme="dark"]) .badge--crit {
    background: rgba(239, 68, 68, 0.2);
    color: #f87171;
  }
</style>
