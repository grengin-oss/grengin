<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0

Browse connectors (ENGG-511). The catalog picker, mirroring the AI Engines
"Browse Providers" dialog (.bp-modal): the published connector catalog grouped
by category, searchable, with a "+" to connect each one. This is the ONLY place
the full catalog is shown (from the MCP Servers page).
-->
<script lang="ts">
  import Modal from '$lib/admin/components/Modal.svelte';
  import ConnectorCard from '$lib/admin/components/connectors/ConnectorCard.svelte';
  import { _ } from 'svelte-i18n';
  import {
    type ConnectorCatalogEntry,
    type ConnectorCategory,
  } from '$lib/api/admin/connectors.js';

  interface Props {
    isOpen: boolean;
    /** The whole catalog — discovery shows volume (connected ones get a green light). */
    entries: ConnectorCatalogEntry[];
    categories: ConnectorCategory[];
    /** Keys the user has already connected (shown with a green light, no Connect). */
    connectedKeys?: Set<string>;
    /** Keys an admin has added; the rest show Add instead of Connect. */
    addedKeys?: Set<string>;
    connectingKey?: string | null;
    addingKey?: string | null;
    onConnect: (key: string) => void | Promise<void>;
    onAdd?: (key: string) => void | Promise<void>;
    onOpen?: (key: string) => void;
    /** "Add your own server" in the footer section. */
    onAddServer?: () => void;
  }
  let {
    isOpen = $bindable(),
    entries,
    categories,
    connectedKeys = new Set(),
    addedKeys,
    connectingKey = null,
    addingKey = null,
    onConnect,
    onAdd,
    onOpen,
    onAddServer,
  }: Props = $props();

  const PREVIEW = 6;

  let query = $state('');
  let category = $state('all');
  let expanded = $state<Record<string, boolean>>({});

  const labelOf = $derived.by(() => {
    const m = new Map<string, string>();
    for (const c of categories) m.set(c.id, c.label);
    return m;
  });
  /** Translated label for known category ids; the catalog's own label otherwise. */
  function categoryLabel(id: string): string {
    const key = `admin.connectors.categories.${id}`;
    const translated = $_(key);
    return translated !== key ? translated : (labelOf.get(id) ?? id);
  }

  function matches(c: ConnectorCatalogEntry, q: string): boolean {
    if (!q) return true;
    const n = q.toLowerCase();
    return (
      c.display_name.toLowerCase().includes(n) ||
      c.job.toLowerCase().includes(n) ||
      c.description.toLowerCase().includes(n) ||
      c.keywords.some((k) => k.toLowerCase().includes(n))
    );
  }

  const byKey = $derived(new Map(entries.map((c) => [c.key, c])));

  function membersOf(c: ConnectorCatalogEntry): ConnectorCatalogEntry[] {
    return (c.members ?? []).map((key) => byKey.get(key)).filter((m): m is ConnectorCatalogEntry => !!m);
  }

  /** A catalog key the org already has — an admin added it, or it's connected. */
  const isTaken = (key: string) => connectedKeys.has(key) || (addedKeys?.has(key) ?? false);
  /** Only connectors not added yet. Added ones leave the picker and live on the
      MCP Servers list instead. Member resolution still uses the full catalog. */
  const available = $derived(entries.filter((c) => !isTaken(c.key)));

  /** A suite matches when it, or any app it combines, matches the search and category. */
  const filtered = $derived.by(() => {
    const q = query.trim();
    return available.filter((c) =>
      [c, ...membersOf(c)].some((e) => matches(e, q) && (category === 'all' || e.category === category)),
    );
  });

  /** Suites (one sign-in for several apps of one provider) are shown first. */
  const suites = $derived(filtered.filter((c) => c.members?.length));

  // An app a suite already covers is added through that suite; searching for it still finds the suite.
  const suiteMembers = $derived(new Set(entries.flatMap((c) => c.members ?? [])));

  // Region builds of one suite (same apps, another data centre) show as one card with a region choice.
  const suiteGroups = $derived.by(() => {
    const byApps = new Map<string, ConnectorCatalogEntry[]>();
    for (const s of suites) {
      const id = [...(s.members ?? [])].sort().join(",");
      byApps.set(id, [...(byApps.get(id) ?? []), s]);
    }
    return [...byApps.entries()].map(([id, variants]) => ({ id, variants }));
  });
  let regionChoice = $state<Record<string, string>>({});
  const regionLabel = (c: ConnectorCatalogEntry) => c.display_name.match(/\(([^)]+)\)\s*$/)?.[1] ?? c.display_name;
  const baseName = (c: ConnectorCatalogEntry) => c.display_name.replace(/\s*\([^)]+\)\s*$/, "");
  function chosenVariant(group: { id: string; variants: ConnectorCatalogEntry[] }): ConnectorCatalogEntry {
    const inUse = group.variants.find((v) => connectedKeys.has(v.key) || addedKeys?.has(v.key));
    const key = regionChoice[group.id] ?? inUse?.key;
    return group.variants.find((v) => v.key === key) ?? group.variants[0];
  }
  const regionDuplicates = $derived(
    available.filter((c) => c.members?.length).length -
      new Set(available.filter((c) => c.members?.length).map((c) => [...(c.members ?? [])].sort().join(","))).size,
  );
  const visibleCount = $derived(available.filter((c) => !suiteMembers.has(c.key)).length - regionDuplicates);

  /** Category tabs, in catalog order (connectors.html `.cat-row`: always all of them). */
  const tabs = $derived(categories.map((c) => c.id));

  /** Matching entries grouped by category, in catalog order. */
  const groups = $derived.by(() => {
    const buckets = new Map<string, ConnectorCatalogEntry[]>();
    for (const c of filtered.filter((entry) => !entry.members?.length && !suiteMembers.has(entry.key))) {
      const arr = buckets.get(c.category) ?? [];
      arr.push(c);
      buckets.set(c.category, arr);
    }
    return categories
      .map((c) => c.id)
      .filter((id) => buckets.has(id))
      .map((id) => ({ key: id, entries: buckets.get(id) as ConnectorCatalogEntry[] }));
  });

  function toggle(key: string) {
    expanded = { ...expanded, [key]: !expanded[key] };
  }
</script>

<Modal
  bind:isOpen
  variant="ai-browse"
  title={$_("admin.connectors.browse")}
  subtitle={$_("admin.connectors.count", { values: { count: visibleCount } })}
  onclose={() => (isOpen = false)}
>
  {#snippet headerIcon()}
    <span class="bp-icon">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M9 15l6-6M10.5 6.5l1.2-1.2a3.6 3.6 0 0 1 5.1 5.1l-1.2 1.2M13.5 17.5l-1.2 1.2a3.6 3.6 0 0 1-5.1-5.1l1.2-1.2"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </span>
  {/snippet}

  {#snippet headerExtra()}
    <div class="bp-search">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="7" cy="7" r="4.5" stroke="currentColor" stroke-width="1.3" />
        <path d="m13 13-2.5-2.5" stroke="currentColor" stroke-width="1.3" />
      </svg>
      <input
        type="text"
        bind:value={query}
        placeholder={$_("admin.connectors.searchPlaceholder")}
        aria-label={$_("admin.connectors.searchLabel")}
      />
    </div>
  {/snippet}

  {#snippet children()}
    {#if available.length === 0}
      <p class="bp-empty">{$_("admin.connectors.allConnected")}</p>
    {:else}
      <div class="bp-tabs" role="group" aria-label={$_("admin.connectors.categoryLabel")}>
        <button
          class="bp-tab"
          type="button"
          aria-pressed={category === 'all'}
          onclick={() => (category = 'all')}
        >
          {$_("admin.connectors.allTools")}
        </button>
        {#each tabs as key (key)}
          <button
            class="bp-tab"
            type="button"
            aria-pressed={category === key}
            onclick={() => (category = key)}
          >
            {categoryLabel(key)}
          </button>
        {/each}
      </div>

      <span class="bp-results-count">
        {$_("admin.connectors.showing", { values: { shown: suiteGroups.length + groups.reduce((sum, group) => sum + group.entries.length, 0), total: visibleCount } })}
      </span>

      {#if filtered.length === 0}
        <div class="bp-noresults">
          <span class="bp-noresults-icon" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <circle cx="10" cy="10" r="6.5" stroke="currentColor" stroke-width="1.6" />
              <path d="m19 19-4-4M7 13l6-6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            </svg>
          </span>
          <p class="bp-noresults-title">
            {$_("admin.connectors.noMatch", { values: { query: query.trim() } })}
          </p>
          <p class="bp-noresults-sub">{$_("admin.connectors.noMatchHint")}</p>
          <div class="bp-noresults-actions">
            <button class="bp-noresults-add" type="button" onclick={() => onAddServer?.()}>
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M8 3.5v9M3.5 8h9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
              </svg>
              {$_("admin.connectors.noMatchAddCustom", { values: { query: query.trim() } })}
            </button>
            <button class="bp-noresults-clear" type="button" onclick={() => (query = '')}>
              {$_("admin.connectors.clearSearch")}
            </button>
          </div>
        </div>
      {:else}
        <div class="bp-groups">
          {#if suites.length}
            <div class="bp-group">
              <div class="bp-group-heading">
                <span class="bp-category">{$_("admin.connectors.suites")}</span>
                <span class="bp-count">{suiteGroups.length}</span>
              </div>
              <p class="bp-suites-sub">{$_("admin.connectors.suitesSub")}</p>
              <div class="bp-cards">
                {#each suiteGroups as group (group.id)}
                  {@const c = chosenVariant(group)}
                  {@const regional = group.variants.length > 1}
                  <ConnectorCard
                    entry={regional ? { ...c, display_name: baseName(c) } : c}
                    connected={connectedKeys.has(c.key)}
                    connecting={connectingKey === c.key}
                    added={addedKeys ? addedKeys.has(c.key) : true}
                    adding={addingKey === c.key}
                    categoryLabel={categoryLabel(c.category)}
                    members={membersOf(c).map((m) => ({ key: m.key, name: m.display_name, icon: m.icon }))}
                    regions={regional ? group.variants.map((variant) => ({ key: variant.key, label: regionLabel(variant) })) : []}
                    onRegionChange={(key) => (regionChoice = { ...regionChoice, [group.id]: key })}
                    onOpen={() => onOpen?.(c.key)}
                    onConnect={() => onConnect(c.key)}
                    onAdd={() => onAdd?.(c.key)}
                  />
                {/each}
              </div>
            </div>
          {/if}
          {#each groups as group (group.key)}
            {@const isOpen2 = !!expanded[group.key]}
            {@const shown = isOpen2 ? group.entries : group.entries.slice(0, PREVIEW)}
            {@const hidden = group.entries.length - shown.length}
            <div class="bp-group">
              <div class="bp-group-heading">
                <span class="bp-category">{categoryLabel(group.key)}</span>
                <span class="bp-count">{group.entries.length}</span>
              </div>
              <div class="bp-cards">
                {#each shown as c (c.key)}
                  <ConnectorCard
                    entry={c}
                    connected={connectedKeys.has(c.key)}
                    connecting={connectingKey === c.key}
                    added={addedKeys ? addedKeys.has(c.key) : true}
                    adding={addingKey === c.key}
                    categoryLabel={categoryLabel(c.category)}
                    onOpen={() => onOpen?.(c.key)}
                    onConnect={() => onConnect(c.key)}
                    onAdd={() => onAdd?.(c.key)}
                  />
                {/each}
              </div>
              {#if hidden > 0 || isOpen2}
                <button class="bp-show-more" type="button" onclick={() => toggle(group.key)}>
                  {isOpen2
                    ? $_("admin.connectors.showLess")
                    : $_("admin.connectors.showMore", { values: { count: hidden } })}
                </button>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    {/if}

  {/snippet}

  {#snippet footer()}
    <div class="bp-footer">
      <span class="bp-footer-q">{$_("admin.connectors.elseTitle")}</span>
      <button class="bp-footer-add" type="button" onclick={() => onAddServer?.()}>
        <svg class="bp-footer-plus" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.6" />
          <path d="M12 8.5v7M8.5 12h7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
        </svg>
        {$_("admin.connectors.addOwnServer")}
      </button>
    </div>
  {/snippet}
</Modal>

<style>
  .bp-suites-sub {
    margin: 8px 0 0;
    font-size: 13px;
    line-height: 20px;
    color: var(--gx-an-sub);
  }
  .bp-icon {
    width: 40px;
    height: 40px;
    border-radius: 10px;
    background: var(--gx-org-primary-500);
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    flex-shrink: 0;
  }
  .bp-icon svg { display: block; }

  .bp-search {
    height: 42px;
    border-radius: 8px;
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    display: flex;
    gap: 10px;
    padding: 0 14px;
    align-items: center;
    color: var(--gx-an-sub);
    box-sizing: border-box;
  }
  .bp-search:focus-within { box-shadow: inset 0 0 0 1px var(--gx-org-primary-500); }
  .bp-search svg { display: block; flex-shrink: 0; }
  .bp-search input {
    flex-grow: 1;
    min-width: 0;
    border: 0;
    outline: 0;
    padding: 0;
    border-radius: 0;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    background: transparent;
    font-size: 14px;
    color: var(--gx-slate-900);
  }
  .bp-search input:focus {
    box-shadow: none;
    background: transparent;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
  .bp-search input::placeholder { color: var(--gx-an-sub); opacity: 1; }

  /* Category tabs — connectors.html `.cat-row` / `.chip`. Explicit box values
     override app.css's global <button> pill styles. */
  .bp-tabs { display: flex; gap: 8px; flex-wrap: wrap; }
  .bp-tab {
    height: 32px;
    border-radius: 20px;
    padding: 7px 14px;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    background: var(--gx-surface);
    border: 1px solid var(--gx-hair);
    box-shadow: none;
    font-family: var(--gx-font);
    font-weight: 500;
    font-size: 13px;
    line-height: 100%;
    color: var(--gx-slate-900);
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 120ms ease;
  }
  .bp-tab:hover { background: var(--gx-fill-soft); transform: none; box-shadow: none; }
  .bp-tab[aria-pressed='true'] {
    background: rgb(27, 30, 36);
    border-color: rgb(27, 30, 36);
    color: #fff;
    font-weight: 600;
  }
  .bp-tab:focus-visible { outline: 2px solid rgb(66, 122, 198); outline-offset: 2px; }

  .bp-results-count { font-weight: 400; font-size: 12px; line-height: 100%; color: var(--gx-an-sub); }
  .bp-empty { margin: 0; font-size: 13px; line-height: 1.5; color: var(--gx-an-sub); }

  .bp-groups { display: flex; flex-direction: column; gap: 20px; }
  .bp-group-heading { display: flex; gap: 7px; align-items: center; }
  .bp-category {
    font-weight: 700;
    font-size: 12px;
    line-height: 100%;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: var(--gx-an-sub);
  }
  .bp-count { font-weight: 400; font-size: 12px; line-height: 100%; color: var(--gx-an-sub); }

  .bp-cards {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
    margin-top: 10px;
    align-items: stretch;
  }
  .bp-show-more {
    display: block;
    margin-top: 10px;
    font-weight: 600;
    font-size: 13px;
    line-height: 100%;
    color: var(--gx-org-primary-500);
    background: none;
    border: 0;
    cursor: pointer;
  }
  .bp-show-more:hover { text-decoration: underline; }
  .bp-show-more:focus-visible { outline: 2px solid var(--gx-org-primary-500); outline-offset: 2px; }

  /* Pinned footer bar — "Can't find your server? ⊕ Add a custom MCP Server". */
  .bp-footer {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .bp-footer-q {
    font-weight: 400;
    font-size: 14px;
    line-height: 20px;
    color: var(--gx-slate-500);
  }
  .bp-footer-add {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-weight: 600;
    font-size: 14px;
    line-height: 20px;
    color: var(--gx-org-primary-500);
    background: none;
    border: 0;
    padding: 0;
    cursor: pointer;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
  .bp-footer-add:hover,
  .bp-footer-add:focus,
  .bp-footer-add:focus-visible,
  .bp-footer-add:active {
    background: none;
    box-shadow: none;
    transform: none;
  }
  .bp-footer-add:hover { text-decoration: underline; }
  .bp-footer-add:focus-visible { outline: 2px solid var(--gx-org-primary-500); outline-offset: 2px; border-radius: 4px; }
  .bp-footer-plus { display: block; flex-shrink: 0; }

  /* No search results — empty state. */
  .bp-noresults {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    padding: 40px 24px 44px;
  }
  .bp-noresults-icon {
    width: 52px;
    height: 52px;
    border-radius: 13px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--gx-an-sub);
    background: var(--gx-fill-soft);
    margin-bottom: 16px;
  }
  .bp-noresults-icon svg { display: block; }
  .bp-noresults-title {
    margin: 0 0 6px;
    font-weight: 700;
    font-size: 15px;
    line-height: 1.4;
    color: var(--gx-slate-900);
  }
  .bp-noresults-sub {
    margin: 0 0 20px;
    max-width: 340px;
    font-weight: 400;
    font-size: 13px;
    line-height: 1.55;
    color: var(--gx-an-sub);
  }
  .bp-noresults-actions {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }
  .bp-noresults-add {
    height: 40px;
    border-radius: 10px;
    padding: 0 18px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    font-weight: 600;
    font-size: 13.5px;
    line-height: 100%;
    white-space: nowrap;
    cursor: pointer;
    background: var(--gx-org-primary-500);
    border: 1px solid var(--gx-org-primary-500);
    color: #fff;
    transition: background-color 120ms ease;
  }
  .bp-noresults-add:hover { background: var(--gx-org-primary-500-hover); border-color: var(--gx-org-primary-500-hover); }
  .bp-noresults-add svg { display: block; }
  .bp-noresults-add:focus-visible { outline: 2px solid var(--gx-org-primary-500); outline-offset: 2px; }
  .bp-noresults-clear {
    font-weight: 600;
    font-size: 13px;
    line-height: 100%;
    color: var(--gx-an-sub);
    background: none;
    border: 0;
    padding: 4px 8px;
    cursor: pointer;
    box-shadow: none;
  }
  .bp-noresults-clear:hover { color: var(--gx-slate-900); background: none; text-decoration: underline; }
  .bp-noresults-clear:focus-visible { outline: 2px solid var(--gx-org-primary-500); outline-offset: 2px; }

  @media (max-width: 1000px) {
    .bp-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @media (max-width: 600px) {
    .bp-cards { grid-template-columns: minmax(0, 1fr); }
  }
</style>
