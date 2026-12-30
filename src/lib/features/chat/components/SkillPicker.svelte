<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<!--
  Skill rows for the composer's Tools menu (design: chat-empty-state.html,
  ".tools-skills-box"). This owns the real skill wiring:
    - the catalog comes from GET /skills (active only)
    - with a conversation, toggling calls POST/DELETE /conversations/{id}/skills
    - before the conversation exists, choices are staged in `pendingSkillIds`;
      Chat.svelte sends them with the first message and links them for later ones
  The component renders rows only — the panel, section label and surrounding
  chrome belong to MessageInput's tools menu.

  The built-in "artifacts" skill is excluded from these rows — see the note on
  `loadAvailable` below.
-->

<script lang="ts">
  import { onMount } from "svelte";
  import { navigate } from "svelte-routing";
  import { _ } from "svelte-i18n";
  import {
    listSkills,
    listConversationSkills,
    linkSkill,
    unlinkSkill,
  } from "../../../api/skills.js";
  import {
    isArtifactsSkill,
    type SkillResponse,
    type SkillCatalogEntry,
    type PendingSkillLinks,
  } from "../../../types/skill.js";
  import { ApiError } from "../../../api/client.js";
  import { visibleRows } from "../toolRows";
  import { toast } from "../../../components/Toaster.svelte";

  interface Props {
    /** Active conversation id, or null for a not-yet-created chat. */
    conversationId?: string | null;
    /** Skills selected before the conversation exists; linked on first send. Bindable. */
    pendingSkillIds?: string[];
    /** Links being created for a just-started conversation; those skills show as on meanwhile. */
    pendingSkillLinks?: PendingSkillLinks | null;
    /** How many skills are currently on — read by the Tools chip's badge. Bindable. */
    selectedCount?: number;
    /** Render-ready catalog (with on/off state) for the composer's inline "/" menu. Bindable. */
    catalog?: SkillCatalogEntry[];
    /** How many rows to show; the published catalog and count still cover every skill. */
    limit?: number;
  }

  let {
    conversationId = null,
    pendingSkillIds = $bindable([]),
    pendingSkillLinks = null,
    selectedCount = $bindable(0),
    catalog = $bindable([]),
    limit = Infinity,
  }: Props = $props();

  let loading = $state(false);
  let available = $state<SkillResponse[]>([]);
  let linkedIds = $state<string[]>([]);
  let busyId = $state<string | null>(null);

  // Which ids are currently selected depends on whether the conversation exists yet.
  const selectedIds = $derived(conversationId ? linkedIds : pendingSkillIds);

  // Publish the count upward so the Tools chip can badge it.
  $effect(() => {
    selectedCount = selectedIds.length;
  });

  // Publish a flattened catalog upward for the composer's inline "/" menu, kept
  // in sync with the loaded skills and the current selection.
  $effect(() => {
    catalog = available.map((skill) => ({
      id: skill.id,
      name: skill.name,
      description: skill.description ?? undefined,
      avatar: skill.avatar ?? "✨",
      selected: selectedIds.includes(skill.id),
    }));
  });

  // Imperative entry point for the inline "/" menu: toggle a skill by id,
  // reusing the same link/unlink + staging logic as the Tools menu rows.
  export function toggleById(id: string) {
    const skill = available.find((s) => s.id === id);
    if (skill) void toggle(skill);
  }

  /*
   * Built-in skills are deliberately absent from this menu: they are always
   * active and gate platform behaviour (artifacts, and now the code-interpreter
   * and chart skills — ENGG-569) rather than being a per-conversation choice.
   * There is nothing to pick, and attaching one returns 404. Every skill with
   * `is_builtin: true` is filtered out of BOTH lists below — the catalog (so no
   * row renders) and the conversation's linked set (so the Tools chip does not
   * badge a skill with no visible row on a conversation that already has it
   * linked server-side). `isArtifactsSkill` is kept as a belt-and-braces guard
   * for the local mock, which seeds the artifacts skill without the flag.
   */
  async function loadAvailable() {
    loading = true;
    try {
      const res = await listSkills({ is_active: true });
      available = (res.skills ?? []).filter(
        (skill) => !skill.is_builtin && !isArtifactsSkill(skill),
      );
    } catch {
      available = [];
    } finally {
      loading = false;
    }
  }

  /** The links still being created for conversation `id`, if it was just started. */
  function linksInProgress(id: string): PendingSkillLinks | null {
    return pendingSkillLinks?.conversationId === id ? pendingSkillLinks : null;
  }

  async function loadLinked() {
    const id = conversationId;
    if (!id) {
      linkedIds = [];
      return;
    }
    // Reading the list back before the first message's skills are linked would
    // show them as off, so show them as on and wait for the links first.
    const linking = linksInProgress(id);
    if (linking) {
      linkedIds = [...linking.skillIds];
      await linking.done;
    }
    try {
      const links = await listConversationSkills(id);
      if (id !== conversationId) return;
      linkedIds = links
        .filter((l) => !l.skill.is_builtin && !isArtifactsSkill(l.skill))
        .map((l) => l.skill.id);
    } catch {
      if (id === conversationId) linkedIds = [];
    }
  }

  // Reload the linked set whenever the conversation changes.
  let lastConversationId = $state<string | null>(null);
  $effect(() => {
    if (conversationId !== lastConversationId) {
      lastConversationId = conversationId ?? null;
      void loadLinked();
    }
  });

  onMount(loadAvailable);

  async function toggle(skill: SkillResponse) {
    const id = skill.id;
    const isSelected = selectedIds.includes(id);

    // No conversation yet — just stage the selection.
    if (!conversationId) {
      pendingSkillIds = isSelected
        ? pendingSkillIds.filter((s) => s !== id)
        : [...pendingSkillIds, id];
      return;
    }

    busyId = id;
    try {
      // Never unlink a skill whose link request is still on its way.
      await linksInProgress(conversationId)?.done;
      if (isSelected) {
        await unlinkSkill(conversationId, id);
        linkedIds = linkedIds.filter((s) => s !== id);
      } else {
        await linkSkill(conversationId, id);
        linkedIds = [...linkedIds, id];
      }
    } catch (error) {
      const message =
        error instanceof ApiError
          ? error.description || $_("chat.skills.updateFailed")
          : $_("chat.skills.updateFailed");
      toast.error(message);
    } finally {
      busyId = null;
    }
  }
</script>

{#if loading}
  <span class="cx-state">{$_("chat.skills.loading")}</span>
{:else if available.length === 0}
  <span class="cx-state cx-state--empty">
    {$_("chat.skills.emptyTitle")}
    <button
      type="button"
      class="cx-link"
      onclick={(e) => {
        e.stopPropagation();
        navigate("/settings?tab=skills");
      }}
    >
      {$_("chat.skills.createSkill")}
    </button>
  </span>
{:else}
  {#each visibleRows(available, limit) as skill (skill.id)}
    {@const on = selectedIds.includes(skill.id)}
    <div class="tools-skill-row">
      <span class="skill-emoji" aria-hidden="true">{skill.avatar ?? "✨"}</span>
      <span class="skill-text">
        <span class="skill-title">{skill.name}</span>
        {#if skill.description}
          <span class="skill-sub" title={skill.description}
            >{skill.description}</span
          >
        {/if}
      </span>
      <button
        type="button"
        class="toggle"
        class:toggle--on={on}
        disabled={busyId === skill.id}
        aria-pressed={on}
        aria-label={skill.name}
        onclick={(e) => {
          e.stopPropagation();
          void toggle(skill);
        }}
      ></button>
    </div>
  {/each}
{/if}

<style>
  /* Row geometry, type and the pill toggle are transcribed from the design's
     ".tools-skill-row" / ".toggle". The panel around them lives in
     MessageInput.svelte. */
  .cx-state {
    font-family: var(--gx-font);
    font-size: 12px;
    color: var(--gx-cx-sub);
    padding: 2px 0;
  }

  /* "No skills yet. Create a skill" — the action reads as an inline link. */
  .cx-state--empty {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px;
  }
  .cx-link {
    padding: 0;
    border: none;
    background: none;
    font: inherit;
    font-weight: 600;
    color: var(--gx-org-primary-500);
    cursor: pointer;
    box-shadow: none;
    text-decoration: none;
  }
  .cx-link:hover {
    text-decoration: underline;
  }
  .cx-link:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
    border-radius: 3px;
  }

  .tools-skill-row {
    display: flex;
    gap: 12px;
    align-items: center;
  }

  .skill-emoji {
    width: 34px;
    height: 34px;
    border-radius: 8px;
    background: var(--gx-cx-tile-bg);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 18px;
    flex-shrink: 0;
  }

  .skill-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex-grow: 1;
    min-width: 0;
  }

  .skill-title {
    font-family: var(--gx-font);
    font-weight: 600;
    font-size: 13px;
    color: var(--gx-cx-ink);
  }

  .skill-sub {
    font-family: var(--gx-font);
    font-size: 12px;
    color: var(--gx-cx-sub);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* 36x20 track, 16px thumb — app.css's global button rule would otherwise add
     padding, a blur and centering, so all three are reset here. Shared geometry
     with the connector toggles in MessageInput. */
  .toggle {
    width: 36px;
    height: 20px;
    min-width: 36px;
    border-radius: 10px;
    border: none;
    background: var(--gx-cx-toggle-off);
    display: flex;
    align-items: center;
    justify-content: flex-start;
    padding: 2px;
    box-sizing: border-box;
    flex-shrink: 0;
    cursor: pointer;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    transition: background-color 120ms ease;
  }

  .toggle::after {
    content: "";
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: #fff;
  }

  .toggle--on {
    background: var(--gx-cx-toggle-on);
    justify-content: flex-end;
  }

  .toggle:disabled {
    opacity: 0.6;
    cursor: wait;
  }
</style>
