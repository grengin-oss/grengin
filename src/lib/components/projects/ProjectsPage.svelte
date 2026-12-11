<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import { navigate } from "svelte-routing";
  import { _ } from "svelte-i18n";
  import {
    listProjects,
    deleteProject,
    shareProject,
  } from "../../api/projectsApi";
  import type { Project, ProjectCategory } from "../../types/project";
  import { toast } from "../Toaster.svelte";
  import CreateProjectModal from "./CreateProjectModal.svelte";
  import DeleteConfirmDialog from "../DeleteConfirmDialog.svelte";
  import CategoryIcon from "./CategoryIcon.svelte";
  import { setPageTitle } from "../../utils/pageTitle";

  $effect(() => {
    setPageTitle($_("sidebar.projects"));
  });

  let projects = $state<Project[]>([]);
  let loading = $state(true);
  let searchQuery = $state("");
  let showCreateModal = $state(false);
  let editingProject = $state<Project | null>(null);
  let showDeleteConfirm = $state(false);
  let projectToDelete = $state<Project | null>(null);
  let deleting = $state(false);

  // Which row/card's action menu is open (by project id), or null.
  let activeMenu = $state<string | null>(null);

  // Grid / list layout, remembered per browser so the page reopens as left.
  type ProjectsView = "grid" | "list";
  const VIEW_STORAGE_KEY = "grengin:projectsView";
  function readStoredView(): ProjectsView {
    try {
      return localStorage.getItem(VIEW_STORAGE_KEY) === "list"
        ? "list"
        : "grid";
    } catch {
      return "grid";
    }
  }
  let view = $state<ProjectsView>(readStoredView());
  function setView(next: ProjectsView) {
    view = next;
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      /* storage blocked — the choice just won't persist */
    }
  }

  // Sort order, also remembered per browser.
  type ProjectsSort = "updated" | "created" | "name";
  const SORT_STORAGE_KEY = "grengin:projectsSort";
  function readStoredSort(): ProjectsSort {
    try {
      const stored = localStorage.getItem(SORT_STORAGE_KEY);
      if (stored === "created" || stored === "name") return stored;
      return "updated";
    } catch {
      return "updated";
    }
  }
  let sortMode = $state<ProjectsSort>(readStoredSort());
  function setSort(next: ProjectsSort) {
    sortMode = next;
    try {
      localStorage.setItem(SORT_STORAGE_KEY, next);
    } catch {
      /* storage blocked — the choice just won't persist */
    }
  }

  let filteredProjects = $derived(
    searchQuery.trim()
      ? projects.filter(
          (p) =>
            p.name.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
            p.description
              .toLowerCase()
              .includes(searchQuery.trim().toLowerCase()),
        )
      : projects,
  );

  /* A missing / unparseable timestamp sorts last rather than throwing off the
     order with NaN comparisons. */
  function timeValue(dateStr: string | null | undefined): number {
    if (!dateStr) return 0;
    const t = new Date(dateStr).getTime();
    return Number.isNaN(t) ? 0 : t;
  }

  let sortedProjects = $derived.by(() => {
    const list = [...filteredProjects];
    if (sortMode === "name") {
      list.sort((a, b) => a.name.localeCompare(b.name));
    } else if (sortMode === "created") {
      list.sort((a, b) => timeValue(b.createdAt) - timeValue(a.createdAt));
    } else {
      list.sort((a, b) => timeValue(b.updatedAt) - timeValue(a.updatedAt));
    }
    return list;
  });

  /* Solid pastel tints matching the Grengin "Projects" mock. The four mock
     categories (design, writing, brainstorms, planning) use the exact Figma
     values; the rest take harmonising pastels in the same family. */
  const categoryColors: Record<
    ProjectCategory,
    { bg: string; text: string; border: string }
  > = {
    research: { bg: "#e4edfb", text: "#2f5aa6", border: "#cfe0f6" },
    planning: { bg: "#fde6d6", text: "#9a4107", border: "#f6d3bd" },
    code: { bg: "#ece7fb", text: "#5b3da6", border: "#ddd3f6" },
    meetings: { bg: "#d9f1e7", text: "#0f6b45", border: "#c2e8d6" },
    onboarding: { bg: "#e6e8fb", text: "#3f43a6", border: "#d6d9f6" },
    brainstorms: { bg: "#fce4ef", text: "#a1204f", border: "#f6cfe0" },
    writing: { bg: "#fdf1cc", text: "#7a5300", border: "#f6e6b0" },
    design: { bg: "#ddf4f8", text: "#0b6477", border: "#c5ebf1" },
  };

  function categoryLabel(category: ProjectCategory): string {
    return $_(
      `sidebar.cat${category.charAt(0).toUpperCase() + category.slice(1)}`,
    );
  }

  async function fetchProjects() {
    loading = true;
    try {
      const response = await listProjects();
      projects = response.projects;
    } catch {
      console.error("Failed to fetch projects");
    } finally {
      loading = false;
    }
  }

  function openCreateModal() {
    editingProject = null;
    showCreateModal = true;
  }

  function openEditModal(project: Project) {
    activeMenu = null;
    editingProject = project;
    showCreateModal = true;
  }

  function handleProjectCreated() {
    fetchProjects();
  }

  function confirmDelete(project: Project) {
    activeMenu = null;
    projectToDelete = project;
    showDeleteConfirm = true;
  }

  async function handleDelete() {
    if (!projectToDelete) return;
    deleting = true;
    try {
      await deleteProject(projectToDelete.id);
      toast.success(
        $_("sidebar.projectDeleted", {
          values: { name: projectToDelete.name },
        }),
      );
      projects = projects.filter((p) => p.id !== projectToDelete!.id);
      showDeleteConfirm = false;
      projectToDelete = null;
    } catch {
      toast.error($_("sidebar.deleteProjectError"));
    } finally {
      deleting = false;
    }
  }

  async function handleShare(project: Project) {
    activeMenu = null;
    try {
      const { shareUrl } = await shareProject(project.id);
      await navigator.clipboard.writeText(shareUrl);
      toast.success($_("sidebar.projectLinkCopied"));
    } catch {
      toast.error($_("sidebar.shareProjectError"));
    }
  }

  function openProject(project: Project) {
    navigate(`/projects/${project.id}`);
  }

  function toggleMenu(event: MouseEvent, id: string) {
    event.stopPropagation();
    activeMenu = activeMenu === id ? null : id;
  }

  /* Any click that isn't on an open menu closes it. */
  function handleWindowClick() {
    if (activeMenu) activeMenu = null;
  }

  /* A missing or unparseable timestamp renders as an em dash. `new Date()`
     answers "Invalid Date" for both, which is what a user saw whenever a
     field did not reach the UI. */
  function formatDate(dateStr: string | null | undefined): string {
    if (!dateStr) return "—";
    const parsed = new Date(dateStr);
    if (Number.isNaN(parsed.getTime())) return "—";
    return parsed.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  $effect(() => {
    fetchProjects();
  });
</script>

<svelte:window onclick={handleWindowClick} />

<!-- The edit / share / delete menu, shared by the grid cards and the list
     rows so both stay in step. -->
{#snippet rowMenu(project: Project)}
  <div class="row-menu">
    <button
      class="more-btn"
      type="button"
      aria-haspopup="menu"
      aria-expanded={activeMenu === project.id}
      title={$_("sidebar.projectOptions")}
      aria-label={$_("sidebar.projectOptions")}
      onclick={(e) => toggleMenu(e, project.id)}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 18 18"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M3.74687 10.2C4.40962 10.2 4.94687 9.66273 4.94687 8.99999C4.94687 8.33725 4.40962 7.79999 3.74687 7.79999C3.08413 7.79999 2.54688 8.33725 2.54688 8.99999C2.54688 9.66273 3.08413 10.2 3.74687 10.2Z"
          fill="currentColor"
        />
        <path
          d="M8.99688 10.2C9.65962 10.2 10.1969 9.66273 10.1969 8.99999C10.1969 8.33725 9.65962 7.79999 8.99688 7.79999C8.33413 7.79999 7.79688 8.33725 7.79688 8.99999C7.79688 9.66273 8.33413 10.2 8.99688 10.2Z"
          fill="currentColor"
        />
        <path
          d="M14.2469 10.2C14.9096 10.2 15.4469 9.66273 15.4469 8.99999C15.4469 8.33725 14.9096 7.79999 14.2469 7.79999C13.5841 7.79999 13.0469 8.33725 13.0469 8.99999C13.0469 9.66273 13.5841 10.2 14.2469 10.2Z"
          fill="currentColor"
        />
      </svg>
    </button>
    {#if activeMenu === project.id}
      <div
        class="menu-dropdown"
        role="menu"
        tabindex="-1"
        onclick={(e) => e.stopPropagation()}
        onkeydown={(e) => e.stopPropagation()}
      >
        <button
          class="menu-item"
          type="button"
          role="menuitem"
          onclick={() => openEditModal(project)}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <path d="M4 17.25V21h3.75L17.81 10.94l-3.75-3.75L4 17.25z" />
            <path
              d="M20.71 7.04a1.003 1.003 0 0 0 0-1.42l-2.34-2.34a1.003 1.003 0 0 0-1.42 0l-1.83 1.83 3.75 3.75 1.84-1.82z"
            />
          </svg>
          {$_("sidebar.editProject")}
        </button>
        <button
          class="menu-item"
          type="button"
          role="menuitem"
          onclick={() => handleShare(project)}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <circle cx="18" cy="5" r="3" /><circle
              cx="6"
              cy="12"
              r="3"
            /><circle cx="18" cy="19" r="3" />
            <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
            <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
          </svg>
          {$_("sidebar.copyProjectLink")}
        </button>
        <button
          class="menu-item menu-item--danger"
          type="button"
          role="menuitem"
          onclick={() => confirmDelete(project)}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <polyline points="3,6 5,6 21,6" />
            <path
              d="m19,6v14a2,2 0 0,1 -2,2H7a2,2 0 0,1 -2,-2V6m3,0V4a2,2 0 0,1 2,-2h4a2,2 0 0,1 2,2v2"
            />
          </svg>
          {$_("sidebar.delete")}
        </button>
      </div>
    {/if}
  </div>
{/snippet}

<!-- The lock / people glyph + label used for the "access" column and the
     grid card's visibility chip. -->
{#snippet accessBadge(project: Project)}
  {#if project.visibility === "team"}
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      aria-hidden="true"
    >
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
    </svg>
    {$_("projects.team")}
  {:else}
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      aria-hidden="true"
    >
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
    {$_("projects.private")}
  {/if}
{/snippet}

<div class="projects-page">
  <!-- Title block -->
  <div class="title-block">
    <div class="grow">
      <div class="title-row">
        <h1 class="page-title">{$_("sidebar.allProjects")}</h1>
        {#if projects.length > 0}
          <span class="count-badge" aria-label={`${projects.length} projects`}>
            {projects.length}
          </span>
        {/if}
      </div>
      <p class="subtitle">{$_("projects.subtitle")}</p>
    </div>
    <button class="btn-primary" type="button" onclick={openCreateModal}>
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M8.0026 3.33331V12.6666M3.33594 7.99998H12.6693"
          stroke-width="1.46667"
          stroke-linecap="round"
          stroke="currentColor"
        />
      </svg>
      <span>{$_("sidebar.newProject")}</span>
    </button>
  </div>

  {#if !loading && projects.length > 0}
    <!-- Toolbar: search, sort, grid/list toggle -->
    <div class="toolbar">
      <label class="search">
        <svg
          width="18"
          height="18"
          viewBox="0 0 18 18"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M13.5 8.25C13.5 11.1495 11.1495 13.5 8.25 13.5C5.35051 13.5 3 11.1495 3 8.25C3 5.35051 5.35051 3 8.25 3C11.1495 3 13.5 5.35051 13.5 8.25Z"
            stroke-width="1.35"
            stroke-linecap="round"
            stroke="currentColor"
          />
          <path
            d="M15 15L12.375 12.375"
            stroke-width="1.35"
            stroke-linecap="round"
            stroke="currentColor"
          />
        </svg>
        <input
          type="search"
          placeholder={$_("sidebar.searchPlaceholder")}
          aria-label={$_("sidebar.searchPlaceholder")}
          bind:value={searchQuery}
        />
        {#if searchQuery}
          <button
            class="clear-search"
            type="button"
            onclick={() => (searchQuery = "")}
            aria-label={$_("sidebar.clearSearch")}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            >
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        {/if}
      </label>

      <div class="select-btn">
        <select
          class="sort-input"
          aria-label={$_("projects.sortLabel")}
          value={sortMode}
          onchange={(e) => setSort(e.currentTarget.value as ProjectsSort)}
        >
          <option value="updated">{$_("projects.sortRecentlyUpdated")}</option>
          <option value="created">{$_("projects.sortRecentlyCreated")}</option>
          <option value="name">{$_("projects.sortNameAsc")}</option>
        </select>
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M4 6L8 10L12 6"
            stroke-width="1.33333"
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke="currentColor"
          />
        </svg>
      </div>

      <nav class="layout-toggles" aria-label={$_("projects.viewModeLabel")}>
        <button
          type="button"
          class="layout-opt"
          aria-current={view === "grid" ? "page" : undefined}
          onclick={() => setView("grid")}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 14 14"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M1.75 5.25H12.25M1.75 8.75H12.25M5.25 1.75V12.25M8.75 1.75V12.25M2.91667 1.75H11.0833C11.7277 1.75 12.25 2.27233 12.25 2.91667V11.0833C12.25 11.7277 11.7277 12.25 11.0833 12.25H2.91667C2.27233 12.25 1.75 11.7277 1.75 11.0833V2.91667C1.75 2.27233 2.27233 1.75 2.91667 1.75Z"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke="currentColor"
            />
          </svg>
          {$_("projects.viewGrid")}
        </button>
        <button
          type="button"
          class="layout-opt"
          aria-current={view === "list" ? "page" : undefined}
          onclick={() => setView("list")}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 14 14"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M1.75 2.9162H1.75583M1.75 7H1.75583M1.75 11.0838H1.75583M4.66667 2.9162H12.25M4.66667 7H12.25M4.66667 11.0838H12.25"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke="currentColor"
            />
          </svg>
          {$_("projects.viewList")}
        </button>
      </nav>
    </div>
  {/if}

  {#if loading}
    <div class="state-wrap">
      <div class="loading-spinner"></div>
      <span>{$_("sidebar.loadingProjects")}</span>
    </div>
  {:else if filteredProjects.length === 0 && searchQuery}
    <div class="empty-card">
      <span class="empty-ic">
        <svg
          width="26"
          height="26"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.35-4.35" />
        </svg>
      </span>
      <h2>{$_("sidebar.noChatsFound")}</h2>
    </div>
  {:else if projects.length === 0}
    <div class="empty-card">
      <span class="empty-ic">
        <svg
          width="26"
          height="26"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          aria-hidden="true"
        >
          <path
            d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"
          />
        </svg>
      </span>
      <h2>{$_("sidebar.noProjectsYet")}</h2>
      <p>{$_("projects.emptyStateDesc")}</p>
      <button class="btn-primary" type="button" onclick={openCreateModal}>
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M8.0026 3.33331V12.6666M3.33594 7.99998H12.6693"
            stroke-width="1.46667"
            stroke-linecap="round"
            stroke="currentColor"
          />
        </svg>
        {$_("sidebar.createProject")}
      </button>
    </div>
  {:else if view === "list"}
    <!-- List view: the mock's All Projects table -->
    <table class="list-table">
      <thead>
        <tr>
          <th scope="col">{$_("projects.colName")}</th>
          <th scope="col" class="c-tag">{$_("projects.colTag")}</th>
          <th scope="col" class="c-access">{$_("projects.colAccess")}</th>
          <th scope="col" class="c-upd">{$_("projects.colUpdated")}</th>
          <th scope="col" class="c-chats">{$_("projects.tabChats")}</th>
          <th scope="col" class="c-act" aria-hidden="true"></th>
        </tr>
      </thead>
      <tbody>
        {#each sortedProjects as project (project.id)}
          {@const colors = categoryColors[project.category]}
          <tr data-project={project.name}>
            <td>
              <div class="row-name">
                <span
                  class="proj-icon md"
                  style:background={colors?.bg || "var(--chip)"}
                  style:color={colors?.text || "var(--muted)"}
                  aria-hidden="true"
                >
                  <CategoryIcon category={project.category} size={19} />
                </span>
                <div>
                  <button
                    class="nm"
                    type="button"
                    onclick={() => openProject(project)}
                  >
                    {project.name}
                  </button>
                  {#if project.description}
                    <span class="ds">{project.description}</span>
                  {:else}
                    <span class="ds ds--empty">
                      {$_("projects.noDescription")}
                    </span>
                  {/if}
                </div>
              </div>
            </td>
            <td class="c-tag">
              <span
                class="tag"
                style:background={colors?.bg}
                style:color={colors?.text}
                style:--tag-border={colors?.border}
              >
                {categoryLabel(project.category)}
              </span>
            </td>
            <td class="c-access">
              <span
                class="access"
                class:access--team={project.visibility === "team"}
              >
                {@render accessBadge(project)}
              </span>
            </td>
            <td class="c-upd">{formatDate(project.updatedAt)}</td>
            <td class="c-chats">{project.chatCount ?? 0}</td>
            <td class="c-act">{@render rowMenu(project)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {:else}
    <!-- Grid view -->
    <section class="grid-view" aria-label={$_("sidebar.allProjects")}>
      {#each sortedProjects as project (project.id)}
        {@const colors = categoryColors[project.category]}
        <article class="card" data-project={project.name}>
          <div class="card-top">
            <span
              class="proj-icon lg"
              style:background={colors?.bg || "var(--chip)"}
              style:color={colors?.text || "var(--muted)"}
              aria-hidden="true"
            >
              <CategoryIcon category={project.category} size={22} />
            </span>
            {@render rowMenu(project)}
          </div>
          <div class="card-body">
            <h3 class="card-title">
              <button
                class="card-link"
                type="button"
                onclick={() => openProject(project)}
              >
                {project.name}
              </button>
            </h3>
            {#if project.description}
              <p class="card-desc">{project.description}</p>
            {:else}
              <p class="card-desc card-desc--empty">
                {$_("projects.noDescription")}
              </p>
            {/if}
          </div>
          <div class="tags">
            <span
              class="tag"
              style:background={colors?.bg}
              style:color={colors?.text}
              style:--tag-border={colors?.border}
            >
              {categoryLabel(project.category)}
            </span>
            <span
              class="tag private"
              class:team={project.visibility === "team"}
            >
              {@render accessBadge(project)}
            </span>
          </div>
          <div class="card-foot">
            <span>
              <svg
                width="14"
                height="14"
                viewBox="0 0 14 14"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M12.25 7C12.25 9.89949 9.89949 12.25 7 12.25C4.1005 12.25 1.75 9.89949 1.75 7C1.75 4.1005 4.1005 1.75 7 1.75C9.89949 1.75 12.25 4.1005 12.25 7Z"
                  stroke-width="1.05"
                  stroke-linecap="round"
                  stroke="currentColor"
                />
                <path
                  d="M7 4.08331V6.99998L8.75 8.16665"
                  stroke-width="1.05"
                  stroke-linecap="round"
                  stroke="currentColor"
                />
              </svg>
              {formatDate(project.updatedAt)}
            </span>
            <span>
              <svg
                width="14"
                height="14"
                viewBox="0 0 14 14"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M2.33594 2.91669H11.6693V9.33335H5.2526L2.33594 11.6667V2.91669Z"
                  stroke-width="1.05"
                  stroke-linejoin="round"
                  stroke="currentColor"
                />
              </svg>
              {$_("sidebar.projectChats", {
                values: { count: project.chatCount ?? 0 },
              })}
            </span>
          </div>
        </article>
      {/each}

      <!-- The dashed "New project" tile closing the grid. -->
      <button class="new-card" type="button" onclick={openCreateModal}>
        <span class="plus">
          <svg
            width="20"
            height="20"
            viewBox="0 0 20 20"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M9.9974 4.16669V15.8334M4.16406 10H15.8307"
              stroke-width="1.83333"
              stroke-linecap="round"
              stroke="currentColor"
            />
          </svg>
        </span>
        <span class="new-title">{$_("projects.newProjectCardTitle")}</span>
        <span class="new-desc">{$_("projects.newProjectCardDesc")}</span>
      </button>
    </section>
  {/if}
</div>

<CreateProjectModal
  isOpen={showCreateModal}
  onclose={() => {
    showCreateModal = false;
    editingProject = null;
  }}
  onCreated={handleProjectCreated}
  editProject={editingProject}
/>

{#if showDeleteConfirm}
  <DeleteConfirmDialog
    title={$_("sidebar.deleteProject")}
    subtitle={projectToDelete?.name}
    message={$_("sidebar.deleteProjectConfirm")}
    confirmLabel={$_("sidebar.delete")}
    busyLabel={$_("sidebar.deleting")}
    cancelLabel={$_("sidebar.cancel")}
    isBusy={deleting}
    onCancel={() => {
      showDeleteConfirm = false;
      projectToDelete = null;
    }}
    onConfirm={handleDelete}
  />
{/if}

<style>
  /* ===== Grengin "Projects" mock — All Projects (grid + list) =====
     Tokens scoped to this page so the design matches the Figma file exactly
     without disturbing the rest of the app's theme. */
  .projects-page {
    --ink: #0f1e3f;
    --ink-2: #1f2937;
    --muted: #566380;
    --grey-500: #6b7281;
    --line: #dde4f1;
    --primary: #427ac6;
    --primary-ink: #3d66ad;
    --tint: #eff4fc;
    --tint-2: #eaf0fb;
    --chip: #f0f4fb;
    --page: #f8fafc;
    --font-ui: "Inter", system-ui, sans-serif;
    --font-display: "Figtree", "Inter", system-ui, sans-serif;

    display: flex;
    flex-direction: column;
    gap: 32px;
    padding: 24px 48px 48px;
    background: var(--page);
    color: var(--ink);
    font-family: var(--font-ui);
    -webkit-font-smoothing: antialiased;
    min-height: 100%;
  }

  .projects-page :global(svg) {
    display: block;
    flex-shrink: 0;
  }

  .projects-page button {
    font: inherit;
    cursor: pointer;
  }

  /* app.css paints every bare input/textarea/select as a frosted-glass pill
     (background, blur and an inset shadow). The redesigned controls set their
     own flat fills, so strip the glass here or it shows through as an inner
     box behind the search field and the sort dropdown. */
  .projects-page input,
  .projects-page select {
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }

  .projects-page :focus-visible {
    outline: 2px solid var(--primary-ink);
    outline-offset: 2px;
  }

  /* Title block */
  .title-block {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .title-block .grow {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }

  .title-row {
    display: flex;
    align-items: center;
    gap: 11px;
  }

  .page-title {
    margin: 0;
    font-size: 28px;
    font-weight: 800;
    color: var(--ink-2);
    line-height: normal;
  }

  .count-badge {
    background: var(--tint-2);
    color: var(--primary-ink);
    border-radius: 999px;
    padding: 3px 11px;
    font-size: 13px;
    font-weight: 600;
  }

  .subtitle {
    margin: 0;
    font-size: 15px;
    color: var(--muted);
  }

  .btn-primary {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    background: var(--primary-ink);
    color: #fff;
    border: 0;
    border-radius: 8px;
    padding: 10px 16px;
    font-size: 14px;
    font-weight: 600;
    white-space: nowrap;
  }

  .btn-primary:hover {
    background: #345a9b;
  }

  /* Toolbar */
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
  }

  .search {
    flex: 1;
    min-width: 240px;
    height: 48px;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 16px;
    background: #fff;
    border: 1px solid var(--line);
    border-radius: 12px;
  }

  .search svg {
    color: var(--muted);
  }

  .search input {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: none;
    font: inherit;
    font-size: 15px;
    color: var(--ink);
    background: transparent;
    padding: 0 2px;
  }

  .search input::placeholder {
    color: var(--muted);
    opacity: 1;
  }

  .search:focus-within {
    border-color: var(--primary-ink);
  }

  /* The wrapper's focus-within border is the focus indicator; suppress the
     input's own outline so focusing it doesn't draw a second inner ring. */
  .search input:focus,
  .search input:focus-visible {
    outline: none;
  }

  .clear-search {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 2px;
    border: 0;
    background: none;
    border-radius: 6px;
    color: var(--muted);
  }

  .clear-search:hover {
    color: var(--ink);
    background: var(--chip);
  }

  .select-btn {
    position: relative;
    height: 48px;
    display: inline-flex;
    align-items: center;
  }

  .select-btn .sort-input {
    appearance: none;
    -webkit-appearance: none;
    height: 48px;
    box-sizing: border-box;
    padding: 0 40px 0 16px;
    background: #fff;
    border: 1px solid var(--line);
    border-radius: 12px;
    font: inherit;
    font-size: 14px;
    font-weight: 500;
    color: var(--ink);
    cursor: pointer;
  }

  .select-btn .sort-input:focus-visible {
    outline: 2px solid var(--primary-ink);
    outline-offset: 0;
    border-color: var(--primary-ink);
  }

  .select-btn > svg {
    position: absolute;
    right: 16px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--muted);
    pointer-events: none;
  }

  .layout-toggles {
    display: flex;
    align-items: center;
    height: 31px;
    box-sizing: border-box;
    gap: 2px;
    padding: 2px;
    background: var(--tint);
    border-radius: 8px;
  }

  .layout-opt {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 27px;
    box-sizing: border-box;
    padding: 6px 12px;
    border: 0;
    background: none;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 600;
    line-height: 1.2;
    color: #5f6774;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    transition: background-color 120ms ease;
  }

  .layout-opt:hover {
    transform: none;
    box-shadow: none;
  }

  .layout-opt[aria-current="page"] {
    background: #fff;
    color: var(--primary-ink);
    box-shadow: 0 1px 1px rgba(0, 0, 0, 0.05);
  }

  /* State / empty */
  .state-wrap {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
    padding: 72px 24px;
    color: var(--muted);
    font-size: 14px;
  }

  .loading-spinner {
    width: 32px;
    height: 32px;
    border: 3px solid var(--line);
    border-top-color: var(--primary-ink);
    border-radius: 50%;
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .empty-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    padding: 56px 24px;
    text-align: center;
    background: #fff;
    border: 1px dashed var(--line);
    border-radius: 20px;
  }

  .empty-ic {
    width: 56px;
    height: 56px;
    border-radius: 16px;
    background: var(--tint-2);
    color: var(--primary-ink);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .empty-card h2 {
    margin: 0;
    font-family: var(--font-display);
    font-weight: 700;
    font-size: 22px;
    letter-spacing: -0.3px;
    color: var(--ink);
  }

  .empty-card p {
    margin: 0;
    max-width: 420px;
    font-size: 15px;
    line-height: 1.5;
    color: var(--muted);
  }

  .empty-card .btn-primary {
    margin-top: 8px;
  }

  /* ===== Grid view ===== */
  .grid-view {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 20px;
    align-items: start;
  }

  @media (max-width: 1280px) {
    .grid-view {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  @media (max-width: 960px) {
    .grid-view {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .card {
    background: #fff;
    border: 1px solid var(--line);
    border-radius: 16px;
    padding: 20px 20px 44px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    position: relative;
  }

  .card:hover {
    border-color: #c6d2e8;
  }

  .card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .proj-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    line-height: 1;
  }

  .proj-icon.lg {
    width: 46px;
    height: 46px;
    border-radius: 13px;
    font-size: 22px;
  }

  .proj-icon.md {
    width: 40px;
    height: 40px;
    border-radius: 12px;
    font-size: 19px;
  }

  .card-body {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .card-title {
    margin: 0;
    font-family: var(--font-display);
    font-weight: 700;
    font-size: 21px;
    letter-spacing: -0.3px;
    color: var(--ink);
    line-height: normal;
  }

  /* The title is the card's link; its ::after is stretched over the whole
     card so a click anywhere opens the project (the kebab sits above it via
     its own z-index). background/shadow are stripped so app.css's glass pill
     doesn't paint a white box behind the title. */
  .card-link {
    border: 0;
    background: none;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    padding: 0;
    font: inherit;
    color: inherit;
    text-align: start;
    cursor: pointer;
    display: inline;
    /* The title is a <button>; app.css gives bare buttons a hover transform.
       A transform here would re-root the stretched ::after to the title box,
       collapsing the full-card overlay and causing a hover on/off flicker.
       Keep it transform-free so the overlay always spans the whole card. */
    transform: none;
    transition: none;
  }

  .card-link:hover,
  .card-link:active {
    transform: none;
  }

  .card-link::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: 16px;
    z-index: 1;
  }

  .card-desc {
    margin: 0;
    font-size: 14px;
    line-height: 21px;
    color: var(--muted);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    /* Reserve two lines so every card is the same height and the dashed
       "New project" tile lines up with them. */
    min-height: 42px;
  }

  .card-desc--empty {
    font-style: italic;
    opacity: 0.85;
  }

  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .tag {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border-radius: 8px;
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
    border: none;
    box-shadow: none;
  }

  .tag.private {
    background: var(--chip);
    color: var(--muted);
    font-weight: 500;
    box-shadow: none;
  }

  .tag.private.team {
    background: color-mix(in srgb, var(--primary-ink) 10%, transparent);
    color: var(--primary-ink);
  }

  .card-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-top: 1px solid var(--line);
    padding-top: 15px;
    font-size: 13px;
    color: var(--muted);
  }

  .card-foot span {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  /* More / kebab menu */
  .row-menu {
    position: relative;
    z-index: 2;
    flex-shrink: 0;
  }

  .more-btn {
    width: 36px;
    height: 36px;
    border-radius: 10px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 0;
    padding: 0;
    background: none;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    transition: background-color 120ms ease;
    color: var(--muted);
  }

  .more-btn:hover,
  .more-btn[aria-expanded="true"] {
    background: var(--chip);
    transform: none;
    box-shadow: none;
  }

  .menu-dropdown {
    position: absolute;
    top: calc(100% + 4px);
    inset-inline-end: 0;
    min-width: 170px;
    padding: 6px;
    background: #fff;
    border: 1px solid var(--line);
    border-radius: 12px;
    box-shadow: 0 10px 28px rgba(15, 23, 42, 0.12);
    z-index: 30;
  }

  .menu-item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 8px 10px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--ink);
    font-size: 13px;
    font-weight: 500;
    text-align: start;
  }

  .menu-item:hover {
    background: var(--tint);
  }

  .menu-item svg {
    color: var(--muted);
  }

  .menu-item--danger {
    color: #c0392b;
  }

  .menu-item--danger svg {
    color: #c0392b;
  }

  .menu-item--danger:hover {
    background: #fdecea;
  }

  /* New-project tile */
  .new-card {
    align-self: stretch;
    min-height: 220px;
    border: 1px dashed var(--line);
    border-radius: 16px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    text-align: center;
    padding: 20px;
    background: transparent;
    color: var(--muted);
    white-space: normal;
  }

  .new-card:hover {
    border-color: #b9c7e2;
    background: #fbfcfe;
  }

  .new-card .plus {
    width: 44px;
    height: 44px;
    border-radius: 22px;
    background: var(--tint-2);
    color: var(--primary-ink);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .new-card .new-title {
    font-family: var(--font-display);
    font-weight: 700;
    font-size: 17px;
    color: var(--ink);
  }

  .new-card .new-desc {
    font-size: 13px;
    line-height: 19.5px;
    color: var(--muted);
    max-width: 200px;
  }

  /* ===== List view ===== */
  .list-table {
    width: 100%;
    border-collapse: collapse;
  }

  .list-table th {
    text-align: left;
    padding: 12px 0;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.6px;
    text-transform: uppercase;
    color: var(--muted);
    line-height: normal;
  }

  .list-table td {
    border-top: 1px solid var(--line);
    padding: 15px 0 14px;
    font-size: 14px;
    color: var(--muted);
    vertical-align: middle;
  }

  .list-table th:first-child,
  .list-table td:first-child {
    padding-left: 24px;
  }

  .list-table th:last-child,
  .list-table td:last-child {
    padding-right: 24px;
  }

  .list-table th + th,
  .list-table td + td {
    padding-left: 16px;
  }

  .list-table .c-tag {
    width: 146px;
  }
  .list-table .c-access {
    width: 126px;
  }
  .list-table .c-upd {
    width: 146px;
  }
  .list-table .c-chats {
    width: 90px;
  }
  .list-table .c-act {
    width: 56px;
  }

  .list-table tbody tr:hover td {
    background: #f3f6fb;
  }

  .row-name {
    display: flex;
    align-items: center;
    gap: 14px;
  }

  /* Bare text link. background/shadow/blur/transform are stripped so app.css's
     glass-pill button style doesn't paint a white box behind the name (same as
     the grid's .card-link). */
  .row-name .nm {
    font-family: var(--font-display);
    font-weight: 700;
    font-size: 16px;
    /* Blue because the name is the clickable link to the project. */
    color: var(--primary-ink);
    display: block;
    border: 0;
    background: none;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    transform: none;
    transition: none;
    padding: 0;
    text-align: start;
    cursor: pointer;
  }

  .row-name .nm:hover,
  .row-name .nm:active {
    background: none;
    box-shadow: none;
    transform: none;
    text-decoration: underline;
  }

  .row-name .ds {
    font-size: 13px;
    color: var(--muted);
    margin-top: 2px;
    display: block;
  }

  .row-name .ds--empty {
    font-style: italic;
    opacity: 0.85;
  }

  .access {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .access--team {
    color: var(--primary-ink);
  }

  .c-act {
    text-align: right;
  }

  .c-act .row-menu {
    display: inline-flex;
  }

  /* The mock list has no actions column; keep the kebab for functionality
     but reveal it only on row hover / focus so rows read as clean as the mock. */
  .list-table .c-act .more-btn {
    opacity: 0;
    transition: opacity 120ms ease;
  }

  .list-table tbody tr:hover .c-act .more-btn,
  .list-table .c-act .more-btn:focus-visible,
  .list-table .c-act .more-btn[aria-expanded="true"] {
    opacity: 1;
  }

  @media (max-width: 768px) {
    .projects-page {
      padding: 16px;
      gap: 20px;
    }

    .title-block {
      flex-direction: column;
      align-items: flex-start;
      gap: 12px;
    }

    .btn-primary {
      width: 100%;
      justify-content: center;
    }

    .grid-view {
      grid-template-columns: minmax(0, 1fr);
    }

    .search {
      flex: 1 1 100%;
    }

    .list-table .c-access,
    .list-table .c-upd {
      display: none;
    }
  }
</style>
