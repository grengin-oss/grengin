<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import type { MergedToolResult, WebSearchResult } from "../../../types/toolCall";
  import { _ } from "svelte-i18n";

  interface Props {
    mergedWebSearch: MergedToolResult;
  }

  let { mergedWebSearch }: Props = $props();

  const PAGE_SIZE = 10;
  const PAGE_STEP = 20;

  // Determine tool status based on the status field
  const isCompleted = $derived(mergedWebSearch.status === "completed");
  const isRunning = $derived(mergedWebSearch.status === "running");

  const allResults = $derived<WebSearchResult[]>(
    mergedWebSearch.web_search?.results ?? [],
  );
  const hasResults = $derived(allResults.length > 0);

  // Get the latest result title while running
  const latestResultTitle = $derived(
    hasResults ? allResults[allResults.length - 1]?.title : null,
  );

  let isExpanded = $state(false);
  let filterText = $state("");
  let visibleCount = $state(PAGE_SIZE);

  // Palette for the letter avatars (deterministic by hostname).
  const AVATAR_COLORS = [
    "#6b7a2e", "#c25a2b", "#3b6fb0", "#7a6a1f", "#1f8a74",
    "#158a6e", "#b3521f", "#6d44c4", "#148a7a", "#2a7d8c",
    "#a23a5b", "#4a7d2e", "#8a5a1f", "#345e9e", "#2e8a4a",
  ];

  interface ParsedResult {
    original: WebSearchResult;
    index: number;
    hostname: string;
    path: string;
    letter: string;
    color: string;
    favicon: string;
    href: string;
  }

  function parse(result: WebSearchResult, index: number): ParsedResult {
    let hostname = result.url;
    let path = "";
    try {
      const u = new URL(result.url);
      hostname = u.hostname.replace(/^www\./, "");
      path = (u.pathname === "/" ? "" : u.pathname) + u.search;
    } catch {
      // Leave hostname as the raw url if it cannot be parsed.
    }
    const letter = (hostname[0] ?? "?").toUpperCase();
    let hash = 0;
    for (let i = 0; i < hostname.length; i++) {
      hash = (hash * 31 + hostname.charCodeAt(i)) >>> 0;
    }
    return {
      original: result,
      index,
      hostname,
      path,
      letter,
      color: AVATAR_COLORS[hash % AVATAR_COLORS.length],
      favicon: `https://www.google.com/s2/favicons?domain=${hostname}&sz=64`,
      href: result.url,
    };
  }

  // Track favicons that failed to load, keyed by result index, so we can
  // fall back to the colored letter avatar for just those sources.
  let failedFavicons = $state<Record<number, boolean>>({});

  function markFaviconFailed(index: number) {
    if (!failedFavicons[index]) {
      failedFavicons = { ...failedFavicons, [index]: true };
    }
  }

  const parsedResults = $derived(allResults.map(parse));

  const filteredResults = $derived.by(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return parsedResults;
    return parsedResults.filter(
      (r) =>
        r.hostname.toLowerCase().includes(q) ||
        r.path.toLowerCase().includes(q) ||
        r.href.toLowerCase().includes(q),
    );
  });

  const totalFiltered = $derived(filteredResults.length);
  const visibleResults = $derived(filteredResults.slice(0, visibleCount));
  const shownCount = $derived(visibleResults.length);
  const remaining = $derived(Math.max(0, totalFiltered - shownCount));
  const nextBatch = $derived(Math.min(PAGE_STEP, remaining));

  // Reset pagination whenever the filter changes.
  $effect(() => {
    filterText;
    visibleCount = PAGE_SIZE;
  });

  function toggleExpanded() {
    if (hasResults) {
      isExpanded = !isExpanded;
    }
  }

  function handleKeyDown(e: KeyboardEvent) {
    if ((e.key === "Enter" || e.key === " ") && hasResults) {
      e.preventDefault();
      isExpanded = !isExpanded;
    }
  }

  function showMore() {
    visibleCount += PAGE_STEP;
  }
</script>

<div class="tool-call-container" class:expanded={isExpanded}>
  <button
    class="tool-call-toggle"
    class:completed={isCompleted}
    class:running={isRunning}
    class:clickable={hasResults}
    onclick={toggleExpanded}
    onkeydown={handleKeyDown}
    disabled={!hasResults}
    aria-expanded={isExpanded}
  >
    {#if isCompleted}
      <svg
        class="status-icon check"
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.5"
      >
        <circle
          cx="12"
          cy="12"
          r="10"
          fill="var(--brand-green)"
          stroke="var(--brand-green)"
        ></circle>
        <polyline points="8 12 11 15 16 9" stroke="white"></polyline>
      </svg>
    {:else if isRunning}
      <div class="spinner-small"></div>
    {/if}

    <span class="toggle-text">
      {#if isCompleted}
        {$_("chat.toolCalls.searchedTheWeb")}
      {:else if isRunning && latestResultTitle}
        {latestResultTitle}
      {:else}
        {$_("chat.toolCalls.searching")}
      {/if}
    </span>

    {#if hasResults}
      <span class="results-badge">
        {allResults.length}
        {$_("chat.toolCalls.results")}
      </span>
    {/if}

    <svg
      class="chevron"
      class:rotated={isExpanded}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
    >
      <polyline points="6,9 12,15 18,9"></polyline>
    </svg>
  </button>

  {#if isExpanded && hasResults}
    <div class="tool-details">
      <div class="filter-row">
        <div class="filter-input">
          <svg
            class="search-icon"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <circle cx="11" cy="11" r="7"></circle>
            <line x1="16.5" y1="16.5" x2="21" y2="21"></line>
          </svg>
          <input
            type="text"
            bind:value={filterText}
            placeholder={$_("chat.toolCalls.filterPlaceholder")}
            aria-label={$_("chat.toolCalls.filterPlaceholder")}
          />
        </div>
        <span class="showing-count">
          {$_("chat.toolCalls.showingOfResults", {
            values: { shown: shownCount, total: totalFiltered },
          })}
        </span>
      </div>

      {#if totalFiltered === 0}
        <div class="no-matches">{$_("chat.toolCalls.noMatches")}</div>
      {:else}
        <ol class="sources-list">
          {#each visibleResults as result (result.index)}
            <li class="source-item">
              <span class="source-rank">{result.index + 1}</span>
              <a
                href={result.href}
                target="_blank"
                rel="noopener noreferrer"
                class="source-link"
              >
                <span
                  class="source-favicon"
                  class:favicon-failed={failedFavicons[result.index]}
                  style={`--fallback-color:${result.color}`}
                >
                  {#if failedFavicons[result.index]}
                    {result.letter}
                  {:else}
                    <img
                      src={result.favicon}
                      alt=""
                      loading="lazy"
                      onerror={() => markFaviconFailed(result.index)}
                    />
                  {/if}
                </span>
                <span class="source-text">
                  <span class="source-host">{result.hostname}</span><span
                    class="source-path">{result.path}</span
                  >
                </span>
              </a>
            </li>
          {/each}
        </ol>

        {#if remaining > 0}
          <button class="show-more" onclick={showMore}>
            <span class="show-more-label">
              {$_("chat.toolCalls.showMore", { values: { count: nextBatch } })}
            </span>
            <span class="show-more-remaining">
              {$_("chat.toolCalls.remaining", { values: { count: remaining } })}
            </span>
          </button>
        {/if}
      {/if}
    </div>
  {/if}
</div>

<style>
  .tool-call-container {
    border: 1px solid var(--glass-stroke-light);
    border-radius: 0.875rem;
    background: var(--surface-elevated);
    overflow: hidden;
  }

  .tool-call-toggle {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    width: 100%;
    padding: 0.875rem 1rem;
    background: transparent;
    border: none;
    color: var(--text-secondary);
    font-size: 0.9375rem;
    font-weight: 600;
    cursor: default;
    transition: background 0.2s ease;
  }

  .tool-call-toggle.clickable {
    cursor: pointer;
  }

  .tool-call-toggle.clickable:hover {
    background: var(--surface-subtle);
  }

  .tool-call-toggle.completed {
    color: var(--text-primary);
  }

  .status-icon {
    flex-shrink: 0;
  }

  .status-icon.check {
    color: var(--brand-green);
  }

  .spinner-small {
    width: 20px;
    height: 20px;
    border: 2px solid var(--glass-stroke-light);
    border-top-color: var(--text-secondary);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
    flex-shrink: 0;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .toggle-text {
    flex: 1;
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .results-badge {
    flex-shrink: 0;
    padding: 0.1875rem 0.625rem;
    border-radius: 999px;
    background: rgb(var(--brand-rgb, 64 121 197) / 0.12);
    color: var(--brand, #4079c5);
    font-size: 0.8125rem;
    font-weight: 600;
    white-space: nowrap;
  }

  .chevron {
    flex-shrink: 0;
    transition: transform 0.2s ease;
    color: var(--text-tertiary, color-mix(in srgb, var(--text-secondary) 60%, transparent));
  }

  .chevron.rotated {
    transform: rotate(180deg);
  }

  .tool-details {
    padding: 0.875rem 1rem 1rem 1rem;
    border-top: 1px solid var(--glass-stroke-light);
    animation: slideDown 0.2s ease;
  }

  @keyframes slideDown {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  .filter-row {
    display: flex;
    align-items: center;
    gap: 1rem;
    margin-bottom: 0.875rem;
  }

  .filter-input {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
  }

  .search-icon {
    position: absolute;
    left: 0.75rem;
    color: var(--text-tertiary, color-mix(in srgb, var(--text-secondary) 60%, transparent));
    pointer-events: none;
  }

  .filter-input input {
    width: 100%;
    padding: 0.625rem 0.875rem 0.625rem 2.25rem;
    border: 1px solid var(--glass-stroke-light);
    border-radius: 0.625rem;
    background: var(--surface-subtle);
    color: var(--text-primary);
    font-size: 0.875rem;
    outline: none;
    transition:
      border-color 0.15s ease,
      box-shadow 0.15s ease;
  }

  .filter-input input::placeholder {
    color: var(--text-tertiary, color-mix(in srgb, var(--text-secondary) 60%, transparent));
  }

  .filter-input input:focus {
    border-color: var(--brand, #4079c5);
    box-shadow: 0 0 0 3px rgb(var(--brand-rgb, 64 121 197) / 0.18);
    background: var(--surface-elevated);
  }

  .showing-count {
    flex-shrink: 0;
    font-size: 0.8125rem;
    color: var(--text-tertiary, color-mix(in srgb, var(--text-secondary) 60%, transparent));
    white-space: nowrap;
  }

  .no-matches {
    padding: 1.5rem 0.5rem;
    text-align: center;
    color: var(--text-tertiary, color-mix(in srgb, var(--text-secondary) 60%, transparent));
    font-size: 0.875rem;
  }

  .sources-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }

  .source-item {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }

  .source-rank {
    flex-shrink: 0;
    width: 1.25rem;
    text-align: right;
    font-size: 0.8125rem;
    font-variant-numeric: tabular-nums;
    color: var(--text-tertiary, color-mix(in srgb, var(--text-secondary) 60%, transparent));
  }

  .source-link {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.5rem 0.625rem;
    margin: 0.125rem 0;
    text-decoration: none;
    color: var(--text-primary);
    border-radius: 0.625rem;
    transition: background 0.15s ease;
  }

  .source-link:hover {
    background: var(--surface-subtle);
  }

  .source-favicon {
    position: relative;
    flex-shrink: 0;
    width: 1.75rem;
    height: 1.75rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 0.5rem;
    background: var(--surface-subtle);
    border: 1px solid var(--glass-stroke-light);
    overflow: hidden;
  }

  .source-favicon img {
    width: 1.125rem;
    height: 1.125rem;
    object-fit: contain;
  }

  /* Colored letter avatar, shown only when the favicon image fails to load. */
  .source-favicon.favicon-failed {
    background: var(--fallback-color, var(--brand, #4079c5));
    border-color: transparent;
    color: #fff;
    font-size: 0.8125rem;
    font-weight: 700;
    line-height: 1;
  }

  .source-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.9375rem;
  }

  .source-host {
    font-weight: 600;
    color: var(--text-primary);
  }

  .source-path {
    color: var(--text-tertiary, color-mix(in srgb, var(--text-secondary) 60%, transparent));
  }

  .show-more {
    margin-top: 0.75rem;
    display: inline-flex;
    align-items: center;
    gap: 0.625rem;
    padding: 0.625rem 1rem;
    border: 1px solid var(--glass-stroke-light);
    border-radius: 0.625rem;
    background: var(--surface-subtle);
    color: var(--text-primary);
    font-size: 0.875rem;
    cursor: pointer;
    transition:
      background 0.15s ease,
      border-color 0.15s ease;
  }

  .show-more:hover {
    background: var(--surface-elevated);
    border-color: var(--color-accent-primary, #3b6fb0);
  }

  .show-more-label {
    font-weight: 600;
    color: var(--brand, #4079c5);
  }

  .show-more-remaining {
    color: var(--text-tertiary, color-mix(in srgb, var(--text-secondary) 60%, transparent));
  }

  @media (max-width: 768px) {
    .tool-call-toggle {
      padding: 0.75rem 0.875rem;
      font-size: 0.875rem;
    }

    .tool-details {
      padding: 0.75rem 0.875rem 0.875rem 0.875rem;
    }

    .filter-row {
      flex-direction: column;
      align-items: stretch;
      gap: 0.5rem;
    }

    .showing-count {
      text-align: right;
    }
  }
</style>
