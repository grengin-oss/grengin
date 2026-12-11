<!--
  SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
  SPDX-License-Identifier: Apache-2.0

  "Who can use it" — the three access choices for a connector, shared by the
  connector page card and the access modal shown right after adding one.

  Everyone and Admins only are picked here. Some teams is not: it needs rules
  that say which teams, and those live in Advanced → Access rules, so that row
  only hands off (onPickTeams). Choosing it here never saves "only some teams"
  with no teams in it, which would lock everybody out.
-->
<script lang="ts">
  import { _ } from "svelte-i18n";
  import type { McpDefaultAccess } from "../../types.js";

  type Props = {
    /** The access the connector has now (or the one picked in the modal). */
    value: McpDefaultAccess | null;
    /** Marks one choice "Recommended". */
    recommended?: McpDefaultAccess | null;
    /** Workspace size for the Everyone line; the line drops the number without it. */
    memberCount?: number | null;
    disabled?: boolean;
    /** "row" puts the three side by side (page); "stack" lists them (modal). */
    layout?: "row" | "stack";
    onSelect: (value: McpDefaultAccess) => void;
    onPickTeams: () => void;
  };

  let {
    value,
    recommended = null,
    memberCount = null,
    disabled = false,
    layout = "row",
    onSelect,
    onPickTeams,
  }: Props = $props();

  const everyoneDesc = $derived(
    memberCount != null && memberCount > 0
      ? $_("admin.connectorOverview.everyoneDesc", { values: { count: memberCount } })
      : $_("admin.connectorOverview.everyoneDescNoCount"),
  );
</script>

{#snippet recommendedBadge(choice: McpDefaultAccess)}
  {#if recommended === choice}
    <span class="ac-badge">{$_("admin.connectorOverview.recommended")}</span>
  {/if}
{/snippet}

<div
  class="ac-choices"
  class:ac-choices--stack={layout === "stack"}
  role="radiogroup"
  aria-label={$_("admin.connectorOverview.whoCanUse")}
>
  <button
    class="ac-choice"
    class:ac-choice--on={value === "all_users"}
    type="button"
    role="radio"
    aria-checked={value === "all_users"}
    {disabled}
    onclick={() => onSelect("all_users")}
  >
    <span class="ac-radio" aria-hidden="true"></span>
    <span class="ac-choice__text">
      <span class="ac-choice__title">
        {$_("admin.connectorOverview.everyone")}
        {@render recommendedBadge("all_users")}
      </span>
      <span class="ac-choice__desc">{everyoneDesc}</span>
    </span>
  </button>

  <!-- Hands off to Advanced → Access rules; nothing is saved from here. -->
  <button
    class="ac-choice"
    class:ac-choice--on={value === "explicit_only"}
    type="button"
    role="radio"
    aria-checked={value === "explicit_only"}
    {disabled}
    onclick={onPickTeams}
  >
    <span class="ac-radio" aria-hidden="true"></span>
    <span class="ac-choice__text">
      <span class="ac-choice__title">
        {$_("admin.connectorOverview.someTeams")}
        {@render recommendedBadge("explicit_only")}
      </span>
      <span class="ac-choice__desc ac-choice__desc--link">
        {$_("admin.connectorOverview.someTeamsDesc")}
        <span class="ac-choice__arrow" aria-hidden="true">&#8594;</span>
      </span>
    </span>
  </button>

  <button
    class="ac-choice"
    class:ac-choice--on={value === "admin_only"}
    type="button"
    role="radio"
    aria-checked={value === "admin_only"}
    {disabled}
    onclick={() => onSelect("admin_only")}
  >
    <span class="ac-radio" aria-hidden="true"></span>
    <span class="ac-choice__text">
      <span class="ac-choice__title">
        {$_("admin.connectorOverview.adminsOnly")}
        {@render recommendedBadge("admin_only")}
      </span>
      <span class="ac-choice__desc">{$_("admin.connectorOverview.adminsOnlyDesc")}</span>
    </span>
  </button>
</div>

<style>
  .ac-choices {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
  }
  .ac-choices--stack {
    grid-template-columns: minmax(0, 1fr);
  }
  @media (max-width: 640px) {
    .ac-choices {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  /* app.css paints every bare <button> as a centred glass pill; these are flat
     cards, so undo that here. */
  .ac-choice {
    display: flex;
    align-items: flex-start;
    justify-content: flex-start;
    gap: 10px;
    padding: 14px;
    border-radius: 10px;
    border: 1px solid var(--gx-hair, #dee1e6);
    background: var(--gx-surface, #fff);
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    font: inherit;
    line-height: normal;
    white-space: normal;
    color: inherit;
    cursor: pointer;
    text-align: start;
    transition:
      border-color 120ms ease,
      background-color 120ms ease;
  }
  .ac-choice:hover,
  .ac-choice:active {
    background: var(--gx-org-row-hover, #fafbfc);
    box-shadow: none;
    transform: none;
  }
  .ac-choice--on,
  .ac-choice--on:hover {
    border-color: var(--gx-tx-accent, #3f5cb8);
    background: var(--gx-nav-active-bg, #eef2fc);
  }
  .ac-choice:focus-visible {
    outline: 2px solid var(--gx-tx-accent, #3f5cb8);
    outline-offset: 2px;
  }
  .ac-choice:disabled {
    opacity: 0.6;
    cursor: default;
    background: var(--gx-surface, #fff);
  }
  .ac-choice--on:disabled {
    background: var(--gx-nav-active-bg, #eef2fc);
  }
  .ac-radio {
    flex-shrink: 0;
    width: 16px;
    height: 16px;
    margin-top: 2px;
    border-radius: 8px;
    box-shadow: inset 0 0 0 1.5px var(--gx-org-slate-350, #c7cbd3);
    background: #fff;
  }
  .ac-choice--on .ac-radio {
    box-shadow: inset 0 0 0 5px var(--gx-tx-accent, #3f5cb8);
  }
  .ac-choice__text {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }
  .ac-choice__title {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    font-weight: 600;
    font-size: 14px;
    color: var(--gx-org-ink, #1b1e24);
  }
  .ac-choice__desc {
    font-size: 12px;
    line-height: 1.4;
    color: var(--gx-an-sub, #868c99);
    white-space: normal;
  }
  .ac-choice__desc--link {
    color: var(--gx-ac-link, #427ac6);
  }
  .ac-choice__arrow {
    display: inline-block;
  }
  :global([dir="rtl"]) .ac-choice__arrow {
    transform: scaleX(-1);
  }
  .ac-badge {
    padding: 2px 8px;
    border-radius: 20px;
    background: var(--gx-org-primary-tint, #eef7f1);
    color: var(--gx-org-brand-alt, #3d8c64);
    font-weight: 600;
    font-size: 11px;
    line-height: 16px;
    white-space: nowrap;
  }
</style>
