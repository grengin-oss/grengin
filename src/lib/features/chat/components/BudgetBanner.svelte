<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import { _ } from "svelte-i18n";
  import type { MyBudgetStatus } from "../../../api/budget";

  // Presentational: the department-budget bar above the composer. Shows nothing until the budget is
  // low or spent; blocked state adds a "Request more" action that pings the budget admins.
  let {
    budget = null,
    requesting = false,
    onRequestMore,
  }: {
    budget?: MyBudgetStatus | null;
    requesting?: boolean;
    onRequestMore?: () => void;
  } = $props();

  function money(n: number): string {
    if (!n || n <= 0) return "$0.00";
    if (n < 0.01) return `$${n.toFixed(3)}`;
    return `$${n.toFixed(2)}`;
  }

  function resetDate(iso?: string): string {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  const dept = $derived(budget?.department_name ?? "");
  const configured = $derived(budget?.configured === true);
  // Blocked: a hard stop (budget spent and the department blocks) with a way to ask for more.
  const blocked = $derived(budget?.blocked === true);
  // Reached the limit but still allowed to send (the department only warns on exceed). Shown in the
  // same red style, minus the "paused" wording — otherwise it was silent even though spend is over.
  const exhausted = $derived(configured && budget?.status === "exhausted" && !blocked);
  // Low but not yet at the limit: a soft heads-up.
  const low = $derived(configured && budget?.status === "low" && !blocked && !exhausted);
  // Anything at or over the limit uses the red treatment; "low" stays amber.
  const atLimit = $derived(blocked || exhausted);
  const show = $derived(atLimit || low);
</script>

{#if show}
  <div
    class="budget-banner"
    class:budget-banner--blocked={atLimit}
    role="status"
    aria-live="polite"
  >
    <span class="banner-icon" aria-hidden="true">
      {#if atLimit}⛔{:else}⚠️{/if}
    </span>
    <p class="banner-text">
      {#if blocked}
        {$_("chat.usage.bannerBlocked", {
          values: { department: dept, date: resetDate(budget?.period_end) },
        })}
      {:else if exhausted}
        {$_("chat.usage.bannerExhausted", { values: { department: dept } })}
      {:else}
        {$_("chat.usage.bannerAlmost", {
          values: { department: dept, amount: money(budget?.remaining ?? 0) },
        })}
      {/if}
    </p>
    {#if atLimit}
      <button
        class="banner-action"
        type="button"
        disabled={requesting}
        onclick={() => onRequestMore?.()}
      >
        {$_("chat.usage.requestMore")}
      </button>
    {/if}
  </div>
{/if}

<style>
  .budget-banner {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 14px;
    border-radius: 12px;
    background: rgba(245, 158, 11, 0.12);
    border: 1px solid rgba(245, 158, 11, 0.3);
    color: #92400e;
    font-size: 12.5px;
    line-height: 1.4;
  }

  .budget-banner--blocked {
    background: rgba(239, 68, 68, 0.1);
    border-color: rgba(239, 68, 68, 0.3);
    color: #991b1b;
  }

  .banner-icon {
    flex-shrink: 0;
    font-size: 13px;
    line-height: 1;
  }

  .banner-text {
    margin: 0;
    flex: 1 1 auto;
    font-weight: 500;
  }

  .banner-action {
    flex-shrink: 0;
    padding: 5px 12px;
    border-radius: 9999px;
    border: 1px solid currentColor;
    background: transparent;
    color: inherit;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition:
      background-color 0.15s ease,
      opacity 0.15s ease;
  }

  .banner-action:hover:not(:disabled) {
    background: rgba(239, 68, 68, 0.12);
  }

  .banner-action:disabled {
    opacity: 0.6;
    cursor: default;
  }

  :global(.dark) .budget-banner,
  :global([data-theme="dark"]) .budget-banner {
    background: rgba(245, 158, 11, 0.14);
    color: #fde68a;
  }

  :global(.dark) .budget-banner--blocked,
  :global([data-theme="dark"]) .budget-banner--blocked {
    background: rgba(239, 68, 68, 0.14);
    color: #fecaca;
  }
</style>
