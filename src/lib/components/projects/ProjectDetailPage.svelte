<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import { navigate } from "svelte-routing";
  import { _ } from "svelte-i18n";
  import {
    getProjectDetail,
    updateProjectInstructions,
    uploadProjectSource,
    deleteProjectSource,
    shareProject,
    getProjectMembers,
    searchProjectMembers,
    removeProjectMember,
    getProjectArtifacts,
    unlinkProjectFromConversation,
    getProjectMcpServers,
    enableProjectMcpServer,
    disableProjectMcpServer,
  } from "../../api/projectsApi";
  import CreateProjectModal from "./CreateProjectModal.svelte";
  import AddMemberModal from "./AddMemberModal.svelte";
  import CategoryIcon from "./CategoryIcon.svelte";
  import { getChatMcpServers } from "../../api/chatApi";
  import { resolveDefaultModel } from "../../features/chat/modelPreferences";
  import MessageInput from "../../features/chat/components/MessageInput.svelte";
  import { getModels, findModel } from "../../api/models";
  import type {
    ProviderInfo,
    ModelInfo,
    SpecialtyInfo,
    PriceTierInfo,
    GlobalAttachments,
  } from "../../api/models";
  import type { MCPServer } from "../../admin/types";
  import type {
    Project,
    ProjectSource,
    ProjectChat,
    SourceProcessingStatus,
    ProjectCategory,
    ProjectMember,
    ProjectMemberSearchResult,
    ProjectArtifact,
  } from "../../types/project";
  import { toast } from "../Toaster.svelte";
  import { setCrumbLeaf } from "../layout/index.js";
  import { setPageTitle } from "../../utils/pageTitle";
  import { escapeHtml } from "../../utils/html";

  let { id }: { id: string } = $props();

  let project = $state<Project | null>(null);

  // The top bar shows this project's name as the last breadcrumb.
  $effect(() => {
    setCrumbLeaf(project?.name ?? null);
    return () => setCrumbLeaf(null);
  });

  $effect(() => {
    setPageTitle(project?.name ?? $_("sidebar.projects"));
    return () => setPageTitle(null);
  });
  let sources = $state<ProjectSource[]>([]);
  let chats = $state<ProjectChat[]>([]);
  let loading = $state(true);
  let activeTab = $state<
    "chats" | "sources" | "tools" | "instructions" | "members" | "activity"
  >("chats");

  let instructions = $state("");
  // The instructions as last PERSISTED (on load, or after a successful save).
  // The setup checklist reads this, not the live textarea, so typing an unsaved
  // draft never ticks the "Add instructions" step or the progress bar.
  let savedInstructions = $state("");
  let savingInstructions = $state(false);
  let instructionsChanged = $state(false);

  let uploading = $state(false);
  let dragOver = $state(false);
  let deletingSourceId = $state<string | null>(null);

  let searchChats = $state("");
  let showEditModal = $state(false);
  let showMembersModal = $state(false);
  let sharing = $state(false);

  // Members state
  let members = $state<ProjectMember[]>([]);
  let loadingMembers = $state(false);
  let memberSearchQuery = $state("");
  let memberSearchResults = $state<ProjectMemberSearchResult[]>([]);
  let searchingMembers = $state(false);
  let removingMemberId = $state<string | null>(null);
  let confirmRemoveMember = $state<ProjectMember | null>(null);
  let memberSearchTimeout: ReturnType<typeof setTimeout> | null = null;

  // Confirmation state
  let confirmDeleteSource = $state<ProjectSource | null>(null);
  let confirmRemoveChat = $state<ProjectChat | null>(null);
  let removingChatId = $state<string | null>(null);

  // Artifacts state
  let artifacts = $state<ProjectArtifact[]>([]);
  let loadingArtifacts = $state(false);

  function openEditModal() {
    showEditModal = true;
  }

  function handleProjectUpdated() {
    fetchProject();
  }

  async function handleShare() {
    if (!project) return;
    sharing = true;
    try {
      const { shareUrl } = await shareProject(project.id);
      await navigator.clipboard.writeText(shareUrl);
      toast.success($_("sidebar.projectLinkCopied"));
    } catch {
      toast.error($_("sidebar.shareProjectError"));
    } finally {
      sharing = false;
    }
  }

  /* Solid pastel tints matching the Grengin "Projects" mock. */
  const categoryColors: Record<ProjectCategory, { bg: string; text: string }> =
    {
      research: { bg: "#e4edfb", text: "#2f5aa6" },
      planning: { bg: "#fde6d6", text: "#9a4107" },
      code: { bg: "#ece7fb", text: "#5b3da6" },
      meetings: { bg: "#d9f1e7", text: "#0f6b45" },
      onboarding: { bg: "#e6e8fb", text: "#3f43a6" },
      brainstorms: { bg: "#fce4ef", text: "#a1204f" },
      writing: { bg: "#fdf1cc", text: "#7a5300" },
      design: { bg: "#ddf4f8", text: "#0b6477" },
    };

  interface McpTool {
    name: string;
    description: string;
  }

  type ProjectMcpServer = MCPServer & {
    icon?: string;
    connected: boolean;
    tools: McpTool[];
  };

  let mcpServers = $state<ProjectMcpServer[]>([]);
  let loadingTools = $state(false);
  let expandedServerId = $state<string | null>(null);
  let selectedMcpServers = $state<string[]>([]);
  let webSearchEnabled = $state(false);

  // Models state
  let providers = $state<ProviderInfo[]>([]);
  let specialties = $state<SpecialtyInfo[]>([]);
  let priceTiers = $state<PriceTierInfo[]>([]);
  let globalAttachments = $state<GlobalAttachments | undefined>(undefined);
  let loadingModels = $state(true);
  let modelsError = $state<string | null>(null);
  let selectedModel = $state("");
  let selectedProvider = $state("");
  const webSearchSupported = $derived(
    findModel(providers, selectedModel, selectedProvider)?.model
      .supports_web_search !== false,
  );
  $effect(() => {
    if (!webSearchSupported) webSearchEnabled = false;
  });

  async function loadModels() {
    loadingModels = true;
    modelsError = null;
    try {
      const response = await getModels();
      providers = response.providers;
      specialties = response.specialties ?? [];
      priceTiers = response.price_tiers ?? [];
      globalAttachments = response.global_attachments;
      const model = resolveDefaultModel(providers);
      if (model) selectModel(model.provider, model.model);
    } catch (error) {
      console.error("Failed to load models:", error);
      modelsError = $_("chat.errors.failedToLoadModels");
    } finally {
      loadingModels = false;
    }
  }

  function selectModel(provider: ProviderInfo, model: ModelInfo) {
    selectedProvider = provider.key;
    selectedModel = model.key;
  }

  function handleRemoveModel() {
    selectedModel = "";
    selectedProvider = "";
  }

  function toggleMcpServer(serverId: string) {
    if (selectedMcpServers.includes(serverId)) {
      selectedMcpServers = selectedMcpServers.filter((id) => id !== serverId);
    } else {
      selectedMcpServers = [...selectedMcpServers, serverId];
    }
  }

  let togglingServerId = $state<string | null>(null);

  async function fetchMcpServers() {
    loadingTools = true;
    try {
      const [{ servers }, projectServers] = await Promise.all([
        getChatMcpServers(),
        getProjectMcpServers(id),
      ]);
      const enabledIds = new Set(projectServers.map((ps) => ps.serverId));
      mcpServers = servers.map((s: any) => ({
        ...s,
        enabled: enabledIds.has(s.id),
      }));
    } catch {
      console.error("Failed to fetch MCP servers");
    } finally {
      loadingTools = false;
    }
  }

  async function toggleServer(index: number) {
    const server = mcpServers[index];
    const newEnabled = !server.enabled;
    togglingServerId = server.id;
    try {
      if (newEnabled) {
        await enableProjectMcpServer(id, server.id);
      } else {
        await disableProjectMcpServer(id, server.id);
      }
      mcpServers[index].enabled = newEnabled;
    } catch {
      toast.error(
        newEnabled
          ? $_("projects.enableServerError")
          : $_("projects.disableServerError"),
      );
    } finally {
      togglingServerId = null;
    }
  }

  function toggleExpand(serverId: string) {
    expandedServerId = expandedServerId === serverId ? null : serverId;
  }

  let uploadedSources = $derived(
    sources.filter((s) => s.origin !== "artifact"),
  );

  let artifactSourceIds = $derived(
    new Set(sources.filter((s) => s.origin === "artifact").map((s) => s.id)),
  );

  let dedupedArtifacts = $derived(
    artifacts.filter((a) => !artifactSourceIds.has(a.id)),
  );

  let allArtifactItems = $derived([
    ...sources.filter((s) => s.origin === "artifact"),
    ...dedupedArtifacts,
  ]);

  /* "Set up this project" checklist state for the right-hand rail. The member
     count includes the owner, so an invite only counts once someone else is on
     the project. */
  let hasInstructions = $derived(savedInstructions.trim().length > 0);
  let hasSources = $derived(
    uploadedSources.length + allArtifactItems.length > 0,
  );
  let hasMembers = $derived(members.length > 1);
  let setupDone = $derived(
    (hasInstructions ? 1 : 0) + (hasSources ? 1 : 0) + (hasMembers ? 1 : 0),
  );

  let filteredChats = $derived(
    chats.length
      ? searchChats.trim()
        ? chats.filter((c) => {
            const query = searchChats.trim().toLowerCase();
            return (
              (c.title ?? "").toLowerCase().includes(query) ||
              (c.lastMessage ?? "").toLowerCase().includes(query)
            );
          })
        : chats
      : [],
  );

  interface ActivityEvent {
    id: string;
    type:
      | "chat_created"
      | "chat_updated"
      | "source_uploaded"
      | "artifact_added"
      | "project_created"
      | "project_updated"
      | "instructions_updated";
    title: string;
    description: string;
    timestamp: string;
    icon: string;
  }

  let activities = $derived.by(() => {
    const events: ActivityEvent[] = [];

    // Project creation
    if (project) {
      events.push({
        id: "proj_created",
        type: "project_created",
        title: $_("projects.actProjectCreated"),
        description: $_("projects.actProjectCreatedDesc", {
          values: { name: project.name },
        }),
        timestamp: project.createdAt,
        icon: "🚀",
      });
      if (project.createdAt !== project.updatedAt) {
        events.push({
          id: "proj_updated",
          type: "project_updated",
          title: $_("projects.actProjectUpdated"),
          description: $_("projects.actProjectUpdatedDesc"),
          timestamp: project.updatedAt,
          icon: "✏️",
        });
      }
      if (instructions.trim().length > 0) {
        events.push({
          id: "instructions_set",
          type: "instructions_updated",
          title: $_("projects.actInstructionsConfigured"),
          description: $_("projects.actInstructionsDesc", {
            values: { count: instructions.length },
          }),
          timestamp: project.updatedAt,
          icon: "📝",
        });
      }
    }

    // Chat events
    for (const chat of chats) {
      events.push({
        id: `chat_created_${chat.id}`,
        type: "chat_created",
        title: $_("projects.actChatStarted"),
        description: chat.title ?? $_("sidebar.untitledChat"),
        timestamp: chat.createdAt,
        icon: "💬",
      });
      if (chat.createdAt !== chat.updatedAt) {
        events.push({
          id: `chat_updated_${chat.id}`,
          type: "chat_updated",
          title: $_("projects.actChatActivity", {
            values: { count: chat.messageCount },
          }),
          description: chat.lastMessage ?? "",
          timestamp: chat.updatedAt,
          icon: "🔄",
        });
      }
    }

    // Source events
    for (const source of sources) {
      if (source.origin === "artifact") {
        events.push({
          id: `source_${source.id}`,
          type: "artifact_added",
          title: $_("projects.actArtifactContributed"),
          description: source.fileName,
          timestamp: source.uploadedAt,
          icon: "💾",
        });
      } else {
        events.push({
          id: `source_${source.id}`,
          type: "source_uploaded",
          title: $_("projects.actSourceUploaded"),
          description: source.fileName,
          timestamp: source.uploadedAt,
          icon: "📎",
        });
      }
    }

    // Sort newest first
    events.sort(
      (a, b) =>
        new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
    );
    return events;
  });

  async function fetchMembers() {
    loadingMembers = true;
    try {
      members = await getProjectMembers(id);
    } catch {
      console.error("Failed to fetch members");
    } finally {
      loadingMembers = false;
    }
  }

  function handleMemberSearchInput() {
    if (memberSearchTimeout) clearTimeout(memberSearchTimeout);
    const q = memberSearchQuery.trim();
    if (!q) {
      memberSearchResults = [];
      return;
    }
    memberSearchTimeout = setTimeout(async () => {
      searchingMembers = true;
      try {
        const response = await searchProjectMembers(id, q);
        const memberIds = new Set(members.map((m) => m.userId));
        memberSearchResults = response.users.filter(
          (u) => !memberIds.has(u.id),
        );
      } catch {
        memberSearchResults = [];
      } finally {
        searchingMembers = false;
      }
    }, 300);
  }

  function requestRemoveMember(member: ProjectMember) {
    confirmRemoveMember = member;
  }

  function cancelRemoveMember() {
    confirmRemoveMember = null;
  }

  async function confirmAndRemoveMember() {
    const member = confirmRemoveMember;
    if (!member) return;
    confirmRemoveMember = null;
    removingMemberId = member.id;
    try {
      await removeProjectMember(id, member.userId);
      members = members.filter((m) => m.id !== member.id);
      toast.success(
        $_("projects.memberRemoved", {
          values: { name: member.name || member.email },
        }),
      );
    } catch {
      toast.error($_("projects.memberRemoveError"));
    } finally {
      removingMemberId = null;
    }
  }

  async function fetchArtifacts() {
    loadingArtifacts = true;
    try {
      artifacts = await getProjectArtifacts(id);
    } catch {
      console.error("Failed to fetch artifacts");
    } finally {
      loadingArtifacts = false;
    }
  }

  async function fetchProject() {
    loading = true;
    try {
      const [proj] = await Promise.all([
        getProjectDetail(id),
        fetchMcpServers(),
        loadModels(),
        fetchMembers(),
        fetchArtifacts(),
      ]);
      project = proj;
      instructions = proj.instructions || "";
      savedInstructions = instructions;
      sources = proj.sources || [];
      chats = proj.chats || [];
    } catch {
      toast.error($_("projects.loadProjectError"));
    } finally {
      loading = false;
    }
  }

  async function saveInstructions() {
    savingInstructions = true;
    try {
      await updateProjectInstructions(id, instructions);
      // Only now that the save succeeded does the checklist count it as done.
      savedInstructions = instructions;
      toast.success($_("projects.instructionsSaved"));
      instructionsChanged = false;
    } catch {
      toast.error($_("projects.instructionsSaveError"));
    } finally {
      savingInstructions = false;
    }
  }

  function handleInstructionsInput() {
    instructionsChanged = true;
  }

  async function handleFileUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    uploading = true;
    try {
      const added: ProjectSource[] = [];
      for (const file of Array.from(files)) {
        const source = await uploadProjectSource(id, file);
        added.push(source);
        sources = [...sources, source];
      }
      // The upload answers with the final indexing state; report a failure instead of a plain success.
      const failed = added.find((source) => source.processingStatus === "error");
      if (failed) {
        toast.error(
          $_("projects.sourceProcessingFailed", {
            values: {
              name: failed.fileName,
              reason: failed.processingError || $_("projects.sourceStatusError"),
            },
          }),
        );
      } else {
        toast.success(
          $_("projects.filesUploaded", { values: { count: files.length } }),
        );
      }
    } catch {
      toast.error($_("projects.fileUploadError"));
    } finally {
      uploading = false;
    }
  }

  function requestDeleteSource(source: ProjectSource) {
    confirmDeleteSource = source;
  }

  function cancelDeleteSource() {
    confirmDeleteSource = null;
  }

  async function confirmAndDeleteSource() {
    const source = confirmDeleteSource;
    if (!source) return;
    confirmDeleteSource = null;
    deletingSourceId = source.id;
    try {
      await deleteProjectSource(id, source.id);
      sources = sources.filter((s) => s.id !== source.id);
      artifacts = artifacts.filter((a) => a.id !== source.id);
      toast.success($_("projects.fileRemoved"));
    } catch {
      toast.error($_("projects.fileRemoveError"));
    } finally {
      deletingSourceId = null;
    }
  }

  function requestRemoveChat(chat: ProjectChat) {
    confirmRemoveChat = chat;
  }

  function cancelRemoveChat() {
    confirmRemoveChat = null;
  }

  async function confirmAndRemoveChat() {
    const chat = confirmRemoveChat;
    if (!chat) return;
    confirmRemoveChat = null;
    removingChatId = chat.id;
    try {
      await unlinkProjectFromConversation(chat.id, id);
      chats = chats.filter((c) => c.id !== chat.id);
      toast.success($_("projects.chatRemoved"));
    } catch {
      toast.error($_("projects.chatRemoveError"));
    } finally {
      removingChatId = null;
    }
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    dragOver = false;
    handleFileUpload(e.dataTransfer?.files ?? null);
  }

  function handleDragOver(e: DragEvent) {
    e.preventDefault();
    dragOver = true;
  }

  function handleDragLeave() {
    dragOver = false;
  }

  function openChat(chat: ProjectChat) {
    navigate(`/?chatId=${chat.id}`);
  }

  function startNewChat() {
    navigate(`/?projectId=${id}`);
  }

  /* A missing or unparseable timestamp renders as an em dash rather than
     the literal "Invalid Date". */
  function formatDate(dateStr: string | null | undefined): string {
    if (!dateStr) return "\u2014";
    const parsed = new Date(dateStr);
    if (Number.isNaN(parsed.getTime())) return "\u2014";
    return parsed.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  /** The meta labels read "Created:" etc.; as stacked stat labels the colon goes. */
  function statLabel(label: string): string {
    return label.replace(/\s*[:：]\s*$/, "");
  }

  function formatTime(dateStr: string | null | undefined): string {
    if (!dateStr) return "";
    const parsed = new Date(dateStr);
    if (Number.isNaN(parsed.getTime())) return "";
    return parsed.toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
  }

  function getFileIcon(fileType: string): string {
    if (fileType.startsWith("image/")) return "🖼️";
    if (fileType === "application/pdf") return "📕";
    if (
      fileType.includes("spreadsheet") ||
      fileType.includes("excel") ||
      fileType.includes(".sheet")
    )
      return "📊";
    if (fileType.includes("presentation") || fileType.includes("powerpoint"))
      return "📽️";
    if (fileType.includes("word") || fileType.includes("document")) return "📝";
    if (fileType.startsWith("text/")) return "📄";
    if (fileType.includes("json") || fileType.includes("xml")) return "🔧";
    return "📎";
  }

  $effect(() => {
    fetchProject();
  });
</script>

<div class="project-detail">
  {#if loading}
    <div class="loading-state">
      <div class="loading-spinner"></div>
      <span>{$_("projects.loadingProject")}</span>
    </div>
  {:else if project}
    <!-- Back Button -->
    <div class="navigation-header">
      <button
        class="back-btn"
        type="button"
        onclick={() => navigate("/projects")}
      >
        <svg
          class="back-icon"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
        >
          <path d="M19 12H5M12 19l-7-7 7-7" />
        </svg>
        <span>{$_("projects.backToProjects")}</span>
      </button>
    </div>

    <!-- Header Panel -->
    <div
      class="project-header"
      style:--cat-bg={categoryColors[project.category]?.bg ||
        "var(--gx-fill-soft)"}
      style:--cat-text={categoryColors[project.category]?.text ||
        "var(--gx-org-primary-500)"}
      style:--cat-border={categoryColors[project.category]?.text
        ? `color-mix(in oklch, ${categoryColors[project.category].text} 30%, transparent)`
        : "var(--gx-hair)"}
    >
      <div class="project-info">
        <div class="project-icon-wrapper">
          <div class="project-icon" aria-hidden="true">
            <CategoryIcon category={project.category} size={32} />
          </div>
        </div>
        <div class="project-meta">
          <div class="meta-badges">
            <span class="category-badge">
              {$_(
                `sidebar.cat${project.category.charAt(0).toUpperCase() + project.category.slice(1)}`,
              )}
            </span>
            <span
              class="visibility-chip"
              class:visibility-chip--team={project.visibility === "team"}
            >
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
            </span>
          </div>
          <div class="project-name-row">
            <h1 class="project-name">{project.name}</h1>
            <div class="header-actions">
              <button
                class="header-action-btn"
                type="button"
                onclick={openEditModal}
                title={$_("sidebar.editProject")}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M2.66797 13.3333L5.33464 12.6667L12.668 5.33334C12.9332 5.06813 13.0822 4.70841 13.0822 4.33334C13.0822 3.95827 12.9332 3.59856 12.668 3.33334C12.4028 3.06813 12.043 2.91913 11.668 2.91913C11.2929 2.91913 10.9332 3.06813 10.668 3.33334L3.33464 10.6667L2.66797 13.3333Z"
                    stroke-width="1.2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke="currentColor"
                  />
                </svg>
                {$_("projects.edit")}
              </button>
              <button
                class="header-action-btn"
                type="button"
                onclick={() => (showMembersModal = true)}
                title={$_("projects.addMembers")}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M8.33464 5.33333C8.33464 6.622 7.28997 7.66667 6.0013 7.66667C4.71264 7.66667 3.66797 6.622 3.66797 5.33333C3.66797 4.04467 4.71264 3 6.0013 3C7.28997 3 8.33464 4.04467 8.33464 5.33333Z"
                    stroke-width="1.2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke="currentColor"
                  />
                  <path
                    d="M1.66797 13.3333C1.66797 12.184 2.12451 11.0818 2.93717 10.2692C3.74983 9.45653 4.85203 8.99998 6.0013 8.99998C7.15057 8.99998 8.25277 9.45653 9.06543 10.2692C9.87809 11.0818 10.3346 12.184 10.3346 13.3333M12.0013 5.33331V9.33331M10.0013 7.33331H14.0013"
                    stroke-width="1.2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke="currentColor"
                  />
                </svg>
                {$_("projects.members")}
              </button>
              <button
                class="header-action-btn"
                type="button"
                onclick={handleShare}
                disabled={sharing}
                title={$_("sidebar.copyProjectLink")}
                aria-label={$_("sidebar.copyProjectLink")}
              >
                {#if sharing}
                  <div class="loading-spinner tiny"></div>
                {:else}
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 16 16"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M14 3.33331C14 4.43788 13.1046 5.33331 12 5.33331C10.8954 5.33331 10 4.43788 10 3.33331C10 2.22874 10.8954 1.33331 12 1.33331C13.1046 1.33331 14 2.22874 14 3.33331Z"
                      stroke-width="1.2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke="currentColor"
                    />
                    <path
                      d="M6 8C6 9.10457 5.10457 10 4 10C2.89543 10 2 9.10457 2 8C2 6.89543 2.89543 6 4 6C5.10457 6 6 6.89543 6 8Z"
                      stroke-width="1.2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke="currentColor"
                    />
                    <path
                      d="M14 12.6667C14 13.7713 13.1046 14.6667 12 14.6667C10.8954 14.6667 10 13.7713 10 12.6667C10 11.5621 10.8954 10.6667 12 10.6667C13.1046 10.6667 14 11.5621 14 12.6667Z"
                      stroke-width="1.2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke="currentColor"
                    />
                    <path
                      d="M5.73438 7.06669L10.2677 4.40002M5.73438 8.93336L10.2677 11.6"
                      stroke-width="1.2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke="currentColor"
                    />
                  </svg>
                {/if}
                {$_("projects.share")}
              </button>
            </div>
          </div>
          {#if project.description}
            <p class="project-desc">{project.description}</p>
          {/if}
        </div>
      </div>
      <dl class="project-stats">
        <div class="stat">
          <dt>{statLabel($_("projects.metaCreated"))}</dt>
          <dd>
            {formatDate(project.createdAt)}
            <span class="stat-sub">{formatTime(project.createdAt)}</span>
          </dd>
        </div>
        <div class="stat">
          <dt>{statLabel($_("projects.metaLastActivity"))}</dt>
          <dd>
            {formatDate(project.updatedAt)}
            <span class="stat-sub">{formatTime(project.updatedAt)}</span>
          </dd>
        </div>
        <div class="stat">
          <dt>{statLabel($_("projects.metaChats"))}</dt>
          <dd>{chats.length}</dd>
        </div>
        <div class="stat">
          <dt>{statLabel($_("projects.metaSources"))}</dt>
          <dd>{uploadedSources.length + allArtifactItems.length}</dd>
        </div>
        <div class="stat">
          <dt>{statLabel($_("projects.metaMembers"))}</dt>
          <dd>{members.length}</dd>
        </div>
      </dl>
    </div>

    <!-- Two-column body: composer + tabs on the left, setup rail on the right -->
    <div class="p-body">
      <div class="p-left">
        <!-- Message Input -->
        <div class="project-chat-input-wrapper">
          <MessageInput
            onSend={(message) => {
              const mcpParam =
                selectedMcpServers.length > 0
                  ? `&mcpServers=${encodeURIComponent(selectedMcpServers.join(","))}`
                  : "";
              navigate(
                `/?projectId=${id}&message=${encodeURIComponent(message)}&model=${encodeURIComponent(selectedModel)}&provider=${encodeURIComponent(selectedProvider)}&webSearch=${webSearchSupported && webSearchEnabled}${mcpParam}`,
              );
            }}
            placeholder={$_("chat.messageInput.placeholderWithModel", {
              values: { model: selectedModel },
            })}
            {selectedModel}
            {selectedProvider}
            {mcpServers}
            {selectedMcpServers}
            loadingMcpServers={loadingTools}
            {webSearchEnabled}
            onWebSearchToggle={() => {
              if (webSearchSupported) webSearchEnabled = !webSearchEnabled;
            }}
            onMcpToggle={toggleMcpServer}
            onRemoveModel={handleRemoveModel}
            onModelSelect={selectModel}
            {providers}
            {specialties}
            {priceTiers}
            {globalAttachments}
            {loadingModels}
            {modelsError}
          />
        </div>

        <!-- Tabs Segmented Control -->
        <div class="tabs-container">
          <div class="ptabs" role="tablist" aria-label={project.name}>
            <button
              class="ptab"
              type="button"
              role="tab"
              aria-selected={activeTab === "chats"}
              onclick={() => (activeTab = "chats")}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
              >
                <path
                  d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"
                />
              </svg>
              <span>{$_("projects.tabChats")}</span>
              {#if chats.length > 0}
                <span class="badge-count">{chats.length}</span>
              {/if}
            </button>
            <button
              class="ptab"
              type="button"
              role="tab"
              aria-selected={activeTab === "sources"}
              onclick={() => (activeTab = "sources")}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
              >
                <path
                  d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
                />
                <polyline points="14 2 14 8 20 8" />
              </svg>
              <span>{$_("projects.tabSources")}</span>
              {#if sources.length + artifacts.length > 0}
                <span class="badge-count">
                  {uploadedSources.length + allArtifactItems.length}
                </span>
              {/if}
            </button>
            <button
              class="ptab"
              type="button"
              role="tab"
              aria-selected={activeTab === "tools"}
              onclick={() => (activeTab = "tools")}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
              >
                <path
                  d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"
                />
              </svg>
              <span>{$_("projects.tabTools")}</span>
            </button>
            <button
              class="ptab"
              type="button"
              role="tab"
              aria-selected={activeTab === "instructions"}
              onclick={() => (activeTab = "instructions")}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
              >
                <path
                  d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"
                />
                <path
                  d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"
                />
              </svg>
              <span>{$_("projects.tabInstructions")}</span>
            </button>
            <button
              class="ptab"
              type="button"
              role="tab"
              aria-selected={activeTab === "members"}
              onclick={() => (activeTab = "members")}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
              >
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                <path d="M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
              <span>{$_("projects.tabMembers")}</span>
              {#if members.length > 0}
                <span class="badge-count">{members.length}</span>
              {/if}
            </button>
            <button
              class="ptab"
              type="button"
              role="tab"
              aria-selected={activeTab === "activity"}
              onclick={() => (activeTab = "activity")}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
              >
                <circle cx="12" cy="12" r="10" />
                <polyline points="12 6 12 12 16 14" />
              </svg>
              <span>{$_("projects.tabActivity")}</span>
            </button>
          </div>
        </div>

        <!-- Tab Content -->
        <div class="tab-content">
          <!-- CHATS TAB -->
          {#if activeTab === "chats"}
            <div class="chats-section">
              <p class="chats-private-hint">{$_("projects.chatsPrivateHint")}</p>
              {#if chats.length > 3}
                <div class="search-bar">
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2.5"
                    class="search-icon"
                  >
                    <circle cx="11" cy="11" r="8" /><path
                      d="m21 21-4.35-4.35"
                    />
                  </svg>
                  <input
                    type="text"
                    class="search-input"
                    placeholder={$_("projects.searchProjectChats")}
                    bind:value={searchChats}
                  />
                </div>
              {/if}

              {#if chats.length > 0}
                <div class="chats-header-actions">
                  <button
                    class="new-chat-action-btn"
                    type="button"
                    onclick={startNewChat}
                  >
                    <svg
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2.5"
                    >
                      <line x1="12" y1="5" x2="12" y2="19" /><line
                        x1="5"
                        y1="12"
                        x2="19"
                        y2="12"
                      />
                    </svg>
                    {$_("projects.newChat")}
                  </button>
                </div>
              {/if}

              {#if filteredChats.length === 0 && chats.length === 0}
                <div class="glass-empty-card">
                  <svg
                    width="48"
                    height="48"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                    class="empty-icon"
                    aria-hidden="true"
                  >
                    <path
                      d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"
                    />
                  </svg>
                  <h3 class="empty-title">{$_("projects.noChatsYet")}</h3>
                  <p class="empty-description">
                    {$_("projects.noChatsDesc")}
                  </p>
                  <button
                    class="empty-action-btn btn-primary"
                    onclick={startNewChat}
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2.5"
                    >
                      <line x1="12" y1="5" x2="12" y2="19" /><line
                        x1="5"
                        y1="12"
                        x2="19"
                        y2="12"
                      />
                    </svg>
                    {$_("projects.startChat")}
                  </button>
                </div>
              {:else if filteredChats.length === 0}
                <div class="empty-search-info">
                  <p>{$_("projects.noChatsMatch")}</p>
                </div>
              {:else}
                <div class="chat-list">
                  {#each filteredChats as chat (chat.id)}
                    <div
                      class="chat-card"
                      onclick={() => openChat(chat)}
                      onkeydown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openChat(chat);
                        }
                      }}
                      role="button"
                      tabindex="0"
                    >
                      <div class="chat-card-icon" aria-hidden="true">
                        <svg
                          width="18"
                          height="18"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2"
                        >
                          <path
                            d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"
                          />
                        </svg>
                      </div>
                      <div class="chat-card-body">
                        <span class="chat-card-title"
                          >{chat.title ?? $_("sidebar.untitledChat")}</span
                        >
                        {#if chat.lastMessage}
                          <span class="chat-card-preview">
                            {chat.lastMessage}
                          </span>
                        {/if}
                      </div>
                      <div class="chat-card-meta">
                        <div class="meta-row">
                          <span class="chat-card-date">
                            {formatDate(chat.updatedAt)}
                          </span>
                          <span class="chat-card-time">
                            {formatTime(chat.updatedAt)}
                          </span>
                        </div>
                        <span
                          class="chat-card-count pill pill--xs pill--primary"
                        >
                          {$_("projects.msgCount", {
                            values: { count: chat.messageCount },
                          })}
                        </span>
                      </div>
                      <button
                        class="source-delete-btn"
                        onclick={(e) => {
                          e.stopPropagation();
                          requestRemoveChat(chat);
                        }}
                        disabled={removingChatId === chat.id}
                        title={$_("projects.removeChatTitle")}
                      >
                        {#if removingChatId === chat.id}
                          <div class="loading-spinner tiny"></div>
                        {:else}
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2.5"
                          >
                            <path d="M18 6L6 18M6 6l12 12" />
                          </svg>
                        {/if}
                      </button>
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2.5"
                        class="chat-card-arrow"
                      >
                        <path d="M9 18l6-6-6-6" />
                      </svg>
                    </div>
                  {/each}
                </div>
              {/if}
            </div>

            <!-- SOURCES TAB -->
          {:else if activeTab === "sources"}
            <div class="sources-section">
              <div
                class="upload-zone-wrapper"
                class:drag-over={dragOver}
                class:uploading
                ondrop={handleDrop}
                ondragover={handleDragOver}
                ondragleave={handleDragLeave}
                role="button"
                tabindex="0"
              >
                {#if uploading}
                  <div class="loading-spinner small"></div>
                  <span class="uploading-text">
                    {$_("projects.uploadingFiles")}
                  </span>
                {:else}
                  <div class="upload-icon-container">
                    <svg
                      width="36"
                      height="36"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.5"
                      class="upload-icon"
                    >
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="17 8 12 3 7 8" />
                      <line x1="12" y1="3" x2="12" y2="15" />
                    </svg>
                  </div>
                  <span class="upload-text">
                    {$_("projects.dragDropFiles")}
                  </span>
                  <span class="upload-hint">{$_("projects.uploadHint")}</span>
                  <label
                    class="browse-btn-label pill pill--primary pill--interactive"
                  >
                    {$_("projects.browseFiles")}
                    <input
                      type="file"
                      multiple
                      hidden
                      onchange={(e) => handleFileUpload(e.currentTarget.files)}
                    />
                  </label>
                {/if}
              </div>

              {#snippet sourceStatus(item: {
                id: string;
                processingStatus?: SourceProcessingStatus;
                processingError?: string | null;
              })}
                {#if item.processingStatus === "error"}
                  <span
                    class="status-tag tag status-error"
                    title={item.processingError || undefined}
                  >
                    {$_("projects.sourceStatusError")}
                  </span>
                {:else if item.processingStatus === "pending" || item.processingStatus === "processing"}
                  <span class="status-tag tag status-pending">
                    {$_("projects.sourceStatusProcessing")}
                  </span>
                {:else if item.processingStatus === "no_file"}
                  <span class="status-tag tag status-error">
                    {$_("projects.sourceStatusNoFile")}
                  </span>
                {/if}
              {/snippet}
              {#snippet sourceError(item: {
                id: string;
                processingStatus?: SourceProcessingStatus;
                processingError?: string | null;
              })}
                {#if item.processingStatus === "error" && item.processingError}
                  <span class="source-error">{item.processingError}</span>
                {/if}
              {/snippet}
              {#if uploadedSources.length > 0 || allArtifactItems.length > 0}
                <div class="source-list">
                  {#each uploadedSources as source (source.id)}
                    <div class="source-card">
                      <div class="source-icon-badge">
                        <span class="source-icon">
                          {getFileIcon(source.fileType)}
                        </span>
                      </div>
                      <div class="source-info">
                        <span class="source-name">{source.fileName}</span>
                        <div class="source-meta">
                          <span class="origin-tag tag uploaded-tag">
                            {$_("projects.uploaded")}
                          </span>
                          {@render sourceStatus(source)}
                          <span class="size-tag tag">
                            {formatFileSize(source.fileSize)}
                          </span>
                          <span class="bullet">&middot;</span>
                          <span class="upload-date">
                            {$_("projects.uploadedOn", {
                              values: { date: formatDate(source.uploadedAt) },
                            })}
                          </span>
                        </div>
                        {@render sourceError(source)}
                      </div>
                      <button
                        class="source-delete-btn"
                        onclick={() => requestDeleteSource(source)}
                        disabled={deletingSourceId === source.id}
                        title={$_("projects.removeFile")}
                      >
                        {#if deletingSourceId === source.id}
                          <div class="loading-spinner tiny"></div>
                        {:else}
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2.5"
                          >
                            <path d="M18 6L6 18M6 6l12 12" />
                          </svg>
                        {/if}
                      </button>
                    </div>
                  {/each}

                  {#each allArtifactItems as artifact (artifact.id)}
                    <div class="source-card">
                      <div class="source-icon-badge">
                        <span class="source-icon">
                          {getFileIcon(artifact.fileType)}
                        </span>
                      </div>
                      <div class="source-info">
                        <span class="source-name">{artifact.fileName}</span>
                        <div class="source-meta">
                          <span class="origin-tag tag artifact-tag">
                            {$_("projects.artifact")}
                          </span>
                          {@render sourceStatus(artifact)}
                          <span class="size-tag tag">
                            {formatFileSize(artifact.fileSize)}
                          </span>
                          <span class="bullet">&middot;</span>
                          <span class="upload-date">
                            {$_("projects.contributedOn", {
                              values: { date: formatDate(artifact.uploadedAt) },
                            })}
                          </span>
                        </div>
                        {@render sourceError(artifact)}
                      </div>
                      <button
                        class="source-delete-btn"
                        onclick={() =>
                          requestDeleteSource({
                            id: artifact.id,
                            projectId: artifact.projectId,
                            fileName: artifact.fileName,
                            fileType: artifact.fileType,
                            fileSize: artifact.fileSize,
                            origin: "artifact" as const,
                            uploadedAt: artifact.uploadedAt,
                          })}
                        disabled={deletingSourceId === artifact.id}
                        title={$_("projects.removeArtifact")}
                      >
                        {#if deletingSourceId === artifact.id}
                          <div class="loading-spinner tiny"></div>
                        {:else}
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2.5"
                          >
                            <path d="M18 6L6 18M6 6l12 12" />
                          </svg>
                        {/if}
                      </button>
                    </div>
                  {/each}
                </div>
              {:else}
                <div class="empty-sources-info">
                  <svg
                    width="24"
                    height="24"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                  >
                    <path
                      d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
                    />
                    <polyline points="14 2 14 8 20 8" />
                  </svg>
                  <p>
                    {$_("projects.emptySourcesDesc")}
                  </p>
                </div>
              {/if}
            </div>

            <!-- TOOLS TAB -->
          {:else if activeTab === "tools"}
            <div class="tools-section">
              <div class="tools-desc-wrapper">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  class="info-icon"
                >
                  <circle cx="12" cy="12" r="10" /><line
                    x1="12"
                    y1="16"
                    x2="12"
                    y2="12"
                  /><line x1="12" y1="8" x2="12.01" y2="8" />
                </svg>
                <span>{$_("projects.mcpDesc")}</span>
              </div>

              {#if loadingTools}
                <div class="loading-state compact">
                  <div class="loading-spinner small"></div>
                  <span>{$_("projects.loadingTools")}</span>
                </div>
              {:else if mcpServers.length === 0}
                <div class="glass-empty-card">
                  <svg
                    width="48"
                    height="48"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                    class="empty-icon"
                  >
                    <path
                      d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"
                    />
                  </svg>
                  <h3 class="empty-title">{$_("projects.noMcpServers")}</h3>
                  <p class="empty-description">
                    {$_("projects.noMcpServersDesc")}
                  </p>
                </div>
              {:else}
                <div class="server-list">
                  {#each mcpServers as server, i (server.id)}
                    <div class="server-card" class:enabled={server.enabled}>
                      <div class="server-header">
                        <button
                          class="server-main"
                          onclick={() => toggleExpand(server.id)}
                        >
                          {#if server.icon}
                            <img
                              src={server.icon}
                              alt=""
                              class="server-icon-img"
                            />
                          {:else}
                            <div
                              class="server-icon-fallback"
                              class:connected={server.connected}
                            >
                              <svg
                                width="18"
                                height="18"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="2"
                              >
                                <rect
                                  x="2"
                                  y="2"
                                  width="20"
                                  height="8"
                                  rx="2"
                                  ry="2"
                                /><rect
                                  x="2"
                                  y="14"
                                  width="20"
                                  height="8"
                                  rx="2"
                                  ry="2"
                                />
                                <line x1="6" y1="6" x2="6.01" y2="6" /><line
                                  x1="6"
                                  y1="18"
                                  x2="6.01"
                                  y2="18"
                                />
                              </svg>
                            </div>
                          {/if}
                          <div class="server-info">
                            <span class="server-name">{server.name}</span>
                            <div class="server-meta">
                              <span
                                class="status-dot"
                                class:connected={server.connected}
                              ></span>
                              <span class="status-text">
                                {server.connected
                                  ? $_("projects.connected")
                                  : $_("projects.disconnected")}
                              </span>
                              {#if server.tools.length > 0}
                                <span class="bullet">&middot;</span>
                                <span class="tools-count">
                                  {$_("projects.toolCount", {
                                    values: { count: server.tools.length },
                                  })}
                                </span>
                              {/if}
                              <span class="bullet">&middot;</span>
                              <span class="transport-tag tag">
                                {server.transport_type}
                              </span>
                            </div>
                          </div>
                          <svg
                            width="16"
                            height="16"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2.5"
                            class="expand-icon"
                            class:expanded={expandedServerId === server.id}
                          >
                            <path d="M6 9l6 6 6-6" />
                          </svg>
                        </button>
                        <div class="server-toggle">
                          <button
                            class="toggle-btn"
                            onclick={() => toggleServer(i)}
                            disabled={togglingServerId === server.id}
                            title={server.enabled
                              ? $_("projects.disableServer")
                              : $_("projects.enableServer")}
                          >
                            {#if togglingServerId === server.id}
                              <div class="loading-spinner tiny"></div>
                            {:else}
                              <div
                                class="toggle-track"
                                class:on={server.enabled}
                              >
                                <div class="toggle-thumb"></div>
                              </div>
                            {/if}
                          </button>
                        </div>
                      </div>

                      {#if server.description}
                        <p class="server-desc">{server.description}</p>
                      {/if}

                      {#if expandedServerId === server.id && server.tools.length > 0}
                        <div class="tools-list">
                          {#each server.tools as tool}
                            <div class="tool-item">
                              <svg
                                width="14"
                                height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="2"
                                class="tool-item-icon"
                              >
                                <path
                                  d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"
                                />
                              </svg>
                              <div class="tool-item-info">
                                <span class="tool-item-name">{tool.name}</span>
                                {#if tool.description}
                                  <span class="tool-item-desc">
                                    {tool.description}
                                  </span>
                                {/if}
                              </div>
                            </div>
                          {/each}
                        </div>
                      {/if}
                    </div>
                  {/each}
                </div>
              {/if}
            </div>

            <!-- INSTRUCTIONS TAB -->
          {:else if activeTab === "instructions"}
            <div class="instructions-section">
              <div class="instructions-card">
                <p class="instructions-info-text">
                  {$_("projects.instructionsInfo")}
                </p>
                <div class="editor-wrapper">
                  <textarea
                    class="instructions-editor-textarea"
                    placeholder={$_("projects.instructionsPlaceholder")}
                    bind:value={instructions}
                    oninput={handleInstructionsInput}
                    rows="11"></textarea>
                </div>
                <div class="instructions-action-footer">
                  <span
                    class="char-count-badge tag"
                    class:warn={instructions.length > 4500}
                  >
                    {$_("projects.charCount", {
                      values: { count: instructions.length, max: 5000 },
                    })}
                  </span>
                  <button
                    class="save-instructions-btn btn-primary"
                    onclick={saveInstructions}
                    disabled={!instructionsChanged ||
                      savingInstructions ||
                      instructions.length > 5000}
                  >
                    {#if savingInstructions}
                      <div class="loading-spinner tiny"></div>
                      <span>{$_("projects.saving")}</span>
                    {:else}
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2.5"
                      >
                        <path
                          d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"
                        />
                        <polyline points="17 21 17 13 7 13 7 21" />
                        <polyline points="7 3 7 8 15 8" />
                      </svg>
                      <span>{$_("projects.saveInstructions")}</span>
                    {/if}
                  </button>
                </div>
              </div>
            </div>

            <!-- MEMBERS TAB -->
          {:else if activeTab === "members"}
            <div class="members-section">
              <!-- Add member search -->
              <div class="member-search-wrapper">
                <div class="member-search-header">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    class="info-icon"
                  >
                    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                    <circle cx="9" cy="7" r="4" />
                    <line x1="19" y1="8" x2="19" y2="14" />
                    <line x1="22" y1="11" x2="16" y2="11" />
                  </svg>
                  <span>{$_("projects.searchAddMembers")}</span>
                </div>
                <div class="member-search-bar">
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2.5"
                    class="search-icon"
                  >
                    <circle cx="11" cy="11" r="8" /><path
                      d="m21 21-4.35-4.35"
                    />
                  </svg>
                  <input
                    type="text"
                    class="search-input"
                    placeholder={$_("projects.searchByNameEmail")}
                    bind:value={memberSearchQuery}
                    oninput={handleMemberSearchInput}
                    autocomplete="off"
                  />
                </div>

                {#if searchingMembers}
                  <div class="member-search-status">
                    {$_("projects.searching")}
                  </div>
                {:else if memberSearchQuery.trim() && memberSearchResults.length === 0}
                  <div class="member-search-status">
                    {$_("projects.noMatchingUsers")}
                  </div>
                {:else if memberSearchResults.length > 0}
                  <div class="member-search-results">
                    {#each memberSearchResults as user (user.id)}
                      <div class="member-search-result-row">
                        <div class="member-avatar-sm">
                          {#if user.picture}
                            <img src={user.picture} alt="" class="avatar-img" />
                          {:else}
                            <span class="avatar-initials">
                              {(user.name || user.email)
                                .charAt(0)
                                .toUpperCase()}
                            </span>
                          {/if}
                        </div>
                        <div class="member-result-info">
                          <span class="member-result-name">
                            {user.name || user.email}
                          </span>
                          {#if user.name}
                            <span class="member-result-email">
                              {user.email}
                            </span>
                          {/if}
                        </div>
                        <button
                          class="member-add-btn"
                          onclick={() => {
                            showMembersModal = true;
                            memberSearchQuery = "";
                            memberSearchResults = [];
                          }}
                        >
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2.5"
                          >
                            <line x1="12" y1="5" x2="12" y2="19" /><line
                              x1="5"
                              y1="12"
                              x2="19"
                              y2="12"
                            />
                          </svg>
                          {$_("projects.add")}
                        </button>
                      </div>
                    {/each}
                  </div>
                {/if}
              </div>

              <!-- Member list -->
              {#if loadingMembers}
                <div class="loading-state compact">
                  <div class="loading-spinner small"></div>
                  <span>{$_("projects.loadingMembers")}</span>
                </div>
              {:else if members.length === 0}
                <div class="glass-empty-card">
                  <div class="empty-icon-large">👥</div>
                  <h3 class="empty-title">{$_("projects.noMembersYet")}</h3>
                  <p class="empty-description">
                    {$_("projects.noMembersDesc")}
                  </p>
                  <button
                    class="empty-action-btn btn-primary"
                    onclick={() => (showMembersModal = true)}
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2.5"
                    >
                      <line x1="12" y1="5" x2="12" y2="19" /><line
                        x1="5"
                        y1="12"
                        x2="19"
                        y2="12"
                      />
                    </svg>
                    {$_("projects.addMembers")}
                  </button>
                </div>
              {:else}
                <div class="member-list">
                  {#each members as member (member.id)}
                    <div class="member-card">
                      <div class="member-avatar">
                        {#if member.picture}
                          <img src={member.picture} alt="" class="avatar-img" />
                        {:else}
                          <span class="avatar-initials">
                            {(member.name || member.email)
                              .charAt(0)
                              .toUpperCase()}
                          </span>
                        {/if}
                      </div>
                      <div class="member-info">
                        <span class="member-name">
                          {member.name || member.email}
                        </span>
                        <div class="member-meta">
                          {#if member.name}
                            <span class="member-email">{member.email}</span>
                            <span class="bullet">&middot;</span>
                          {/if}
                          <span
                            class="member-role-tag tag"
                            class:owner-tag={member.role === "owner"}
                            class:member-tag={member.role !== "owner"}
                          >
                            {member.role}
                          </span>
                          <span class="bullet">&middot;</span>
                          <span class="member-joined">
                            {$_("projects.joinedOn", {
                              values: { date: formatDate(member.joinedAt) },
                            })}
                          </span>
                        </div>
                      </div>
                      {#if member.role !== "owner"}
                        <button
                          class="source-delete-btn"
                          onclick={() => requestRemoveMember(member)}
                          disabled={removingMemberId === member.id}
                          title={$_("projects.removeMember")}
                        >
                          {#if removingMemberId === member.id}
                            <div class="loading-spinner tiny"></div>
                          {:else}
                            <svg
                              width="14"
                              height="14"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="2.5"
                            >
                              <path d="M18 6L6 18M6 6l12 12" />
                            </svg>
                          {/if}
                        </button>
                      {/if}
                    </div>
                  {/each}
                </div>
              {/if}
            </div>

            <!-- ACTIVITY TAB -->
          {:else if activeTab === "activity"}
            <div class="activity-section">
              {#if activities.length === 0}
                <div class="glass-empty-card">
                  <div class="empty-icon-large">📋</div>
                  <h3 class="empty-title">{$_("projects.noActivityYet")}</h3>
                  <p class="empty-description">
                    {$_("projects.noActivityDesc")}
                  </p>
                </div>
              {:else}
                <div class="activity-timeline">
                  {#each activities as event (event.id)}
                    <div class="timeline-item">
                      <div class="timeline-marker">
                        <span class="timeline-icon">{event.icon}</span>
                        <div class="timeline-line"></div>
                      </div>
                      <div class="timeline-content">
                        <div class="timeline-header">
                          <span class="timeline-title">{event.title}</span>
                          <span class="timeline-time">
                            {formatDate(event.timestamp)} · {formatTime(
                              event.timestamp,
                            )}
                          </span>
                        </div>
                        <p class="timeline-description">{event.description}</p>
                      </div>
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          {/if}
        </div>
      </div>
      <!-- Green "done" badge pinned to the right edge of a completed step card. -->
      {#snippet stepCheck()}
        <span class="step-check" aria-label={$_("projects.setupDone")} role="img">
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="3"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
        </span>
      {/snippet}

      <!-- Setup checklist rail -->
      <aside class="rail" aria-label={$_("projects.setupTitle")}>
        <div class="rail-head">
          <h2>{$_("projects.setupTitle")}</h2>
          <span>{$_("projects.setupProgress", { values: { done: setupDone } })}</span>
        </div>
        <div
          class="progress"
          role="progressbar"
          aria-label={$_("projects.setupProgressLabel")}
          aria-valuemin="0"
          aria-valuemax="3"
          aria-valuenow={setupDone}
        >
          <span style:width={`${Math.max(6, (setupDone / 3) * 100)}%`}></span>
        </div>
        <div class="step" class:done={hasInstructions}>
          <span class="ic">
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M3 15L6 14.25L14.25 5.99999C14.5484 5.70162 14.716 5.29694 14.716 4.87499C14.716 4.45303 14.5484 4.04836 14.25 3.74999C13.9516 3.45162 13.547 3.284 13.125 3.284C12.703 3.284 12.2984 3.45162 12 3.74999L3.75 12L3 15Z"
                stroke-width="1.35"
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke="currentColor"
              />
            </svg>
          </span>
          <div class="txt">
            <h3>{$_("projects.setupInstructionsTitle")}</h3>
            <p>{$_("projects.setupInstructionsDesc")}</p>
            <button
              type="button"
              class="btn-sm"
              onclick={() => (activeTab = "instructions")}
            >
              {hasInstructions ? $_("projects.setupDone") : $_("projects.setupAdd")}
            </button>
          </div>
          {#if hasInstructions}{@render stepCheck()}{/if}
        </div>
        <div class="step" class:done={hasSources}>
          <span class="ic">
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M13.5 5.25L10.5 2.25H4.5V15.75H13.5V5.25ZM10.5 2.25V5.25H13.5"
                stroke-width="1.35"
                stroke-linejoin="round"
                stroke="currentColor"
              />
            </svg>
          </span>
          <div class="txt">
            <h3>{$_("projects.setupSourcesTitle")}</h3>
            <p>{$_("projects.setupSourcesDesc")}</p>
            <button
              type="button"
              class="btn-sm"
              onclick={() => (activeTab = "sources")}
            >
              {hasSources ? $_("projects.setupDone") : $_("projects.setupAdd")}
            </button>
          </div>
          {#if hasSources}{@render stepCheck()}{/if}
        </div>
        <div class="step" class:done={hasMembers}>
          <span class="ic">
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M9.375 6C9.375 7.44975 8.19975 8.625 6.75 8.625C5.30025 8.625 4.125 7.44975 4.125 6C4.125 4.55025 5.30025 3.375 6.75 3.375C8.19975 3.375 9.375 4.55025 9.375 6Z"
                stroke-width="1.35"
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke="currentColor"
              />
              <path
                d="M1.875 15C1.875 13.7071 2.38861 12.4671 3.30285 11.5529C4.21709 10.6386 5.45707 10.125 6.75 10.125C8.04293 10.125 9.28291 10.6386 10.1971 11.5529C11.1114 12.4671 11.625 13.7071 11.625 15M13.5 6V10.5M11.25 8.25H15.75"
                stroke-width="1.35"
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke="currentColor"
              />
            </svg>
          </span>
          <div class="txt">
            <h3>{$_("projects.setupMembersTitle")}</h3>
            <p>{$_("projects.setupMembersDesc")}</p>
            <button
              type="button"
              class="btn-sm"
              onclick={() => (showMembersModal = true)}
            >
              {hasMembers ? $_("projects.setupDone") : $_("projects.setupInvite")}
            </button>
          </div>
          {#if hasMembers}{@render stepCheck()}{/if}
        </div>
      </aside>
    </div>
  {:else}
    <div class="glass-empty-card">
      <h3 class="empty-title">{$_("projects.projectNotFound")}</h3>
      <button
        class="empty-action-btn btn-primary"
        onclick={() => navigate("/projects")}
      >
        {$_("projects.backToProjects")}
      </button>
    </div>
  {/if}
</div>

{#if showEditModal && project}
  <CreateProjectModal
    isOpen={showEditModal}
    onclose={() => (showEditModal = false)}
    onCreated={handleProjectUpdated}
    editProject={project}
  />
{/if}

{#if showMembersModal && project}
  <AddMemberModal
    isOpen={showMembersModal}
    projectId={project.id}
    projectName={project.name}
    existingMemberIds={new Set(members.map((m) => m.userId))}
    onclose={() => {
      showMembersModal = false;
      fetchMembers();
    }}
  />
{/if}

{#if confirmRemoveMember}
  <div
    class="confirm-overlay"
    onclick={(e) => {
      if (e.target === e.currentTarget) cancelRemoveMember();
    }}
    onkeydown={(e) => {
      if (e.key === "Escape") cancelRemoveMember();
    }}
    role="dialog"
    aria-modal="true"
    tabindex="-1"
  >
    <div class="confirm-dialog glass glass--elev1">
      <div class="confirm-icon-wrapper">
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
        >
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
      </div>
      <h3 class="confirm-title">{$_("projects.confirmRemoveMember")}</h3>
      <p class="confirm-desc">
        {@html $_("projects.confirmRemoveMemberDesc", {
          values: {
            name: escapeHtml(
              confirmRemoveMember.name || confirmRemoveMember.email,
            ),
          },
        })}
      </p>
      <div class="confirm-actions">
        <button class="confirm-cancel-btn" onclick={cancelRemoveMember}>
          {$_("projects.cancel")}
        </button>
        <button class="confirm-remove-btn" onclick={confirmAndRemoveMember}>
          {$_("projects.remove")}
        </button>
      </div>
    </div>
  </div>
{/if}

{#if confirmDeleteSource}
  <div
    class="confirm-overlay"
    onclick={(e) => {
      if (e.target === e.currentTarget) cancelDeleteSource();
    }}
    onkeydown={(e) => {
      if (e.key === "Escape") cancelDeleteSource();
    }}
    role="dialog"
    aria-modal="true"
    tabindex="-1"
  >
    <div class="confirm-dialog glass glass--elev1">
      <div class="confirm-icon-wrapper">
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
        >
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
      </div>
      <h3 class="confirm-title">{$_("projects.confirmRemoveSource")}</h3>
      <p class="confirm-desc">
        {@html $_("projects.confirmRemoveSourceDesc", {
          values: { name: escapeHtml(confirmDeleteSource.fileName) },
        })}
      </p>
      <div class="confirm-actions">
        <button class="confirm-cancel-btn" onclick={cancelDeleteSource}>
          {$_("projects.cancel")}
        </button>
        <button class="confirm-remove-btn" onclick={confirmAndDeleteSource}>
          {$_("projects.remove")}
        </button>
      </div>
    </div>
  </div>
{/if}

{#if confirmRemoveChat}
  <div
    class="confirm-overlay"
    onclick={(e) => {
      if (e.target === e.currentTarget) cancelRemoveChat();
    }}
    onkeydown={(e) => {
      if (e.key === "Escape") cancelRemoveChat();
    }}
    role="dialog"
    aria-modal="true"
    tabindex="-1"
  >
    <div class="confirm-dialog glass glass--elev1">
      <div class="confirm-icon-wrapper">
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
        >
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
      </div>
      <h3 class="confirm-title">{$_("projects.confirmRemoveChat")}</h3>
      <p class="confirm-desc">
        {@html $_("projects.confirmRemoveChatDesc", {
          values: { title: escapeHtml(confirmRemoveChat.title ?? $_("sidebar.untitledChat")) },
        })}
      </p>
      <div class="confirm-actions">
        <button class="confirm-cancel-btn" onclick={cancelRemoveChat}>
          {$_("projects.cancel")}
        </button>
        <button class="confirm-remove-btn" onclick={confirmAndRemoveChat}>
          {$_("projects.remove")}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  /* ===== Grengin "Projects" mock — Project detail =====
     Mock tokens, plus a compatibility layer that remaps the app's generic
     tokens to the mock's light palette so every existing tab/panel renders
     coherently without rewriting each rule. */
  .project-detail {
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

    /* Compatibility layer → mock light palette */
    --gx-font: var(--font-ui);
    --gx-card: #ffffff;
    --gx-hair: var(--line);
    --gx-hair-strong: #cdd6e8;
    --gx-org-ink: var(--ink);
    --gx-org-primary-500: var(--primary-ink);
    --gx-slate-500: var(--muted);
    --gx-slate-400: #8a93a5;
    --gx-an-sub: var(--muted);
    --gx-fill-soft: var(--chip);
    --gx-ring-soft: var(--tint-2);
    --gx-rule-cool: var(--tint);
    --gx-row-hover: #f3f6fb;
    --gx-tx-chip-icon-fg: var(--primary-ink);
    --gx-ac-cta-hover: #345a9b;
    --gx-org-danger: #c0392b;
    --gx-org-danger-bg: #fdecea;
    --brand: var(--primary);
    --brand-rgb: 66, 122, 198;
    --brand-hover: #345a9b;
    --text-primary: var(--ink);
    --text-secondary: var(--muted);
    --glass-stroke-dark: var(--line);
    --glass-stroke-light: #e7edf6;
    --btn-tertiary: var(--chip);
    --btn-secondary: var(--tint);
    --btn-quaternary: #e3e8f2;

    display: flex;
    flex-direction: column;
    padding: 24px 48px 48px;
    background: var(--page);
    color: var(--ink);
    font-family: var(--font-ui);
    -webkit-font-smoothing: antialiased;
    min-height: 100%;
  }

  .loading-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-md);
    padding: 8rem 2rem;
    color: var(--text-secondary);
    font-size: 0.9rem;
  }

  .loading-spinner {
    width: 36px;
    height: 36px;
    border: 3px solid var(--glass-stroke-dark);
    border-top: 3px solid var(--brand);
    border-radius: 50%;
    animation: spin 1s linear infinite;
  }

  .loading-spinner.small {
    width: 24px;
    height: 24px;
    border-width: 2.5px;
  }
  .loading-spinner.tiny {
    width: 14px;
    height: 14px;
    border-width: 2px;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  /* Back link: a quiet text link, not a pill. */
  .navigation-header {
    margin-bottom: 16px;
  }

  .back-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 2px;
    border: 0;
    background: none;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    color: var(--gx-slate-500);
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    transition: color 120ms ease;
  }

  .back-btn:hover {
    color: var(--gx-org-ink);
    background: none;
    transform: none;
    box-shadow: none;
  }

  .back-btn:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
    border-radius: 6px;
  }

  .back-icon {
    transition: transform 160ms ease;
  }

  .back-btn:hover .back-icon {
    transform: translateX(-2px);
  }

  /* ===== Header =====
     The grid card's language at page scale: hairline border, 16px corner and a
     soft wash of the category colour across the top. */
  .project-header {
    position: relative;
    margin-bottom: 20px;
    padding: 24px 28px 20px;
    border: 1px solid var(--gx-hair);
    border-radius: 16px;
    background: linear-gradient(180deg, var(--cat-bg) 0%, transparent 120px),
      var(--gx-card);
  }

  .project-info {
    display: flex;
    align-items: flex-start;
    gap: 20px;
  }

  .project-icon-wrapper {
    flex-shrink: 0;
  }

  .project-icon {
    width: 56px;
    height: 56px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 14px;
    background: var(--gx-card);
    color: var(--cat-text);
    font-size: 26px;
    line-height: 1;
    box-shadow:
      inset 0 0 0 1px var(--cat-border),
      0 1px 2px rgba(15, 23, 42, 0.05);
  }

  .project-meta {
    flex: 1;
    min-width: 0;
  }

  .meta-badges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-bottom: 8px;
  }

  .category-badge,
  .visibility-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border-radius: 6px;
    font-size: 11.5px;
    font-weight: 600;
    line-height: 100%;
    white-space: nowrap;
  }

  .category-badge {
    background: var(--cat-bg);
    box-shadow: inset 0 0 0 1px var(--cat-border);
    color: var(--cat-text);
  }

  .visibility-chip {
    background: var(--gx-fill-soft);
    color: var(--gx-slate-500);
    font-weight: 500;
  }

  .visibility-chip--team {
    background: color-mix(in oklch, var(--gx-tx-chip-icon-fg) 10%, transparent);
    color: var(--gx-tx-chip-icon-fg);
  }

  .project-name-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  /* Secondary actions: outlined, 34px — the primary (New Chat) is the filled
     Control Hub button. */
  .header-action-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 34px;
    padding: 0 12px;
    border: 1px solid var(--gx-hair-strong);
    border-radius: 8px;
    background: var(--gx-card);
    color: var(--gx-org-ink);
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    line-height: 100%;
    white-space: nowrap;
    cursor: pointer;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    transition:
      background-color 120ms ease,
      border-color 120ms ease;
  }

  .header-action-btn svg {
    color: var(--gx-slate-500);
  }

  .header-action-btn:hover:not(:disabled) {
    background: var(--gx-fill-soft);
    border-color: var(--gx-hair-strong);
    transform: none;
    box-shadow: none;
  }

  .header-action-btn:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  .header-action-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .project-name {
    margin: 0;
    min-width: 0;
    overflow-wrap: anywhere;
    font-family: "Outfit", sans-serif;
    font-size: 28px;
    font-weight: 800;
    line-height: 1.2;
    letter-spacing: -0.025em;
    color: var(--gx-org-ink);
  }

  .project-desc {
    margin: 6px 0 0;
    max-width: 72ch;
    font-size: 14px;
    line-height: 1.5;
    color: var(--gx-slate-500);
  }

  /* ===== Tabs: the Control Hub segmented control ===== */
  .tabs-container {
    display: flex;
    margin-bottom: 20px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .tabs-container::-webkit-scrollbar {
    display: none;
  }

  .ptabs {
    display: flex;
    gap: 2px;
    padding: 4px;
    border-radius: 12px;
    background: var(--gx-rule-cool);
    flex-shrink: 0;
  }

  .ptab {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 12px;
    border: 0;
    border-radius: 8px;
    background: none;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    color: var(--gx-an-sub);
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    line-height: 100%;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color 120ms ease,
      color 120ms ease,
      box-shadow 120ms ease;
  }

  .ptab:hover {
    color: var(--gx-org-ink);
    background: none;
    transform: none;
    box-shadow: none;
  }

  .ptab[aria-selected="true"] {
    background: var(--gx-card);
    color: var(--gx-org-primary-500);
    font-weight: 600;
    box-shadow: 0 1px 2px 0 rgba(0, 0, 0, 0.06);
  }

  .ptab:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 1px;
  }

  .badge-count {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 999px;
    background: var(--gx-fill-soft);
    color: var(--gx-slate-500);
    font-size: 11px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  .ptab[aria-selected="true"] .badge-count {
    background: color-mix(in oklch, var(--gx-org-primary-500) 12%, transparent);
    color: var(--gx-org-primary-500);
  }

  .tab-content {
    animation: tabFadeIn 0.3s ease;
  }

  @keyframes tabFadeIn {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  /* Chats Section */
  .search-bar {
    position: relative;
    margin-bottom: var(--space-lg);
    display: flex;
    align-items: center;
  }

  .search-icon {
    position: absolute;
    left: var(--space-md);
    color: var(--text-secondary);
    opacity: 0.6;
    pointer-events: none;
  }

  .search-input {
    width: 100%;
    padding: 0.75rem 1rem 0.75rem 2.5rem;
    border: 1px solid var(--glass-stroke-dark);
    border-radius: var(--radius-md);
    background: rgba(255, 255, 255, 0.02);
    color: var(--text-primary);
    font-size: 0.875rem;
    transition: all 0.25s ease;
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
  }

  .search-input:focus {
    outline: none;
    border-color: var(--brand);
    box-shadow: 0 0 0 3px rgba(var(--brand-rgb), 0.15);
    background: rgba(255, 255, 255, 0.04);
  }

  .chats-header-actions {
    display: flex;
    justify-content: flex-end;
    margin-bottom: var(--space-md);
  }

  .new-chat-action-btn {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 37px;
    padding: 10px 16px;
    border: none;
    border-radius: 8px;
    background: var(--gx-org-primary-500);
    color: #fff;
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    line-height: 100%;
    white-space: nowrap;
    cursor: pointer;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    transition: background-color 120ms ease;
  }

  .new-chat-action-btn:hover {
    background: var(--gx-ac-cta-hover);
    transform: none;
    box-shadow: none;
  }

  .new-chat-action-btn:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  .empty-search-info {
    padding: 24px;
    border-radius: 12px;
    background: var(--gx-ring-soft);
    text-align: center;
  }

  .empty-search-info p {
    margin: 0;
    font-size: 13px;
    line-height: 1.5;
    color: var(--gx-slate-500);
  }

  /* ===== Chats list: one bordered list with hairline-separated rows ===== */
  .chat-list {
    display: flex;
    flex-direction: column;
    border: 1px solid var(--gx-hair-strong);
    border-radius: 12px;
    background: var(--gx-card);
    overflow: hidden;
  }

  .chat-card {
    display: flex;
    align-items: center;
    gap: 14px;
    width: 100%;
    min-height: 64px;
    padding: 12px 16px;
    border: 0;
    border-top: 1px solid var(--gx-hair);
    border-radius: 0;
    background: var(--gx-card);
    color: inherit;
    text-align: start;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .chat-card:first-child {
    border-top: 0;
  }

  .chat-card:hover,
  .chat-card:focus-visible {
    background: var(--gx-row-hover);
  }

  .chat-card:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: -2px;
  }

  .chat-card-icon {
    width: 36px;
    height: 36px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    border-radius: 10px;
    background: color-mix(in oklch, var(--gx-org-primary-500) 10%, transparent);
    color: var(--gx-org-primary-500);
  }

  .chat-card-body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .chat-card-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 14px;
    font-weight: 600;
    line-height: 1.3;
    color: var(--gx-org-ink);
  }

  .chat-card-preview {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12.5px;
    line-height: 1.4;
    color: var(--gx-slate-500);
  }

  .chat-card-meta {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 5px;
    flex-shrink: 0;
  }

  .meta-row {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--gx-slate-400);
    font-variant-numeric: tabular-nums;
  }

  .chat-card-count.pill {
    padding: 3px 8px;
    border: 0;
    border-radius: 999px;
    background: var(--gx-fill-soft);
    box-shadow: none;
    color: var(--gx-slate-500);
    font-size: 11px;
    font-weight: 600;
  }

  .chat-card-arrow {
    flex-shrink: 0;
    color: var(--gx-slate-400);
    transition:
      transform 160ms ease,
      color 160ms ease;
  }

  .chat-card:hover .chat-card-arrow {
    color: var(--gx-org-primary-500);
    transform: translateX(3px);
  }

  /* Sources Tab Styling */
  .upload-zone-wrapper {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-sm);
    padding: var(--space-2xl) var(--space-xl);
    border: 2.5px dashed var(--glass-stroke-dark);
    border-radius: var(--radius-lg);
    background: rgba(255, 255, 255, 0.01);
    transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
    cursor: pointer;
    text-align: center;
  }

  .upload-zone-wrapper:hover {
    border-color: rgba(255, 255, 255, 0.15);
    background: rgba(255, 255, 255, 0.02);
  }

  .upload-zone-wrapper.drag-over {
    border-color: var(--brand);
    background: rgba(var(--brand-rgb), 0.06);
    box-shadow: 0 0 24px rgba(var(--brand-rgb), 0.1);
  }

  .upload-zone-wrapper.uploading {
    pointer-events: none;
    opacity: 0.8;
  }

  .upload-icon-container {
    width: 64px;
    height: 64px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(255, 255, 255, 0.02);
    border: 1px solid var(--glass-stroke-dark);
    color: var(--text-secondary);
    opacity: 0.8;
    margin-bottom: var(--space-xs);
    transition: all 0.3s ease;
  }

  .upload-zone-wrapper:hover .upload-icon-container {
    color: var(--text-primary);
    background: rgba(255, 255, 255, 0.05);
    transform: translateY(-2px);
  }

  .upload-text {
    font-size: 0.95rem;
    font-weight: 700;
    color: var(--text-primary);
  }

  .chats-private-hint {
    font-size: 0.78rem;
    color: var(--text-secondary);
    margin: 0 0 var(--space-sm);
  }

  .upload-hint {
    font-size: 0.78rem;
    color: var(--text-secondary);
    opacity: 0.7;
    max-width: 320px;
    margin-bottom: var(--space-xs);
  }

  .browse-btn-label {
    margin-top: var(--space-xs);
  }

  .source-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-sm);
    margin-top: var(--space-xl);
  }

  .source-card {
    display: flex;
    align-items: center;
    gap: var(--space-md);
    padding: var(--space-md);
    border-radius: var(--radius-md);
    border: 1px solid var(--glass-stroke-dark);
    transition: all 0.25s ease;
  }

  .source-card:hover {
    background: rgba(255, 255, 255, 0.02);
    border-color: rgba(255, 255, 255, 0.1);
  }

  .source-icon-badge {
    width: 42px;
    height: 42px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--radius-sm);
    background: rgba(255, 255, 255, 0.02);
    border: 1px solid var(--glass-stroke-dark);
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.1);
    flex-shrink: 0;
  }

  .source-icon {
    font-size: 1.35rem;
  }

  .source-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .source-name {
    font-size: 0.875rem;
    font-weight: 700;
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .source-meta {
    display: flex;
    align-items: center;
    gap: var(--space-xs);
    font-size: 0.72rem;
    color: var(--text-secondary);
    opacity: 0.7;
  }

  .size-tag.tag {
    padding: 1px 6px;
    font-weight: 700;
  }

  .origin-tag.tag {
    padding: 1px 6px;
    font-weight: 600;
    font-size: 0.68rem;
    letter-spacing: 0.03em;
  }

  .artifact-tag {
    background: rgba(236, 72, 153, 0.12);
    color: #ec4899;
    border: 1px solid rgba(236, 72, 153, 0.25);
  }

  .uploaded-tag {
    background: rgba(59, 130, 246, 0.12);
    color: #3b82f6;
    border: 1px solid rgba(59, 130, 246, 0.25);
  }

  .status-tag.tag {
    padding: 1px 6px;
    font-weight: 600;
    font-size: 0.68rem;
  }

  .status-error {
    background: rgba(239, 68, 68, 0.12);
    color: #ef4444;
    border: 1px solid rgba(239, 68, 68, 0.25);
  }

  .status-pending {
    background: rgba(245, 158, 11, 0.12);
    color: #d97706;
    border: 1px solid rgba(245, 158, 11, 0.25);
  }

  .source-error {
    display: block;
    margin-top: 2px;
    font-size: 0.72rem;
    color: #ef4444;
    overflow-wrap: anywhere;
  }

  .bullet {
    opacity: 0.5;
  }

  /* Row remove / delete: a quiet icon that turns red on hover. */
  .source-delete-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--gx-slate-400);
    cursor: pointer;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    transition:
      background-color 120ms ease,
      color 120ms ease;
  }

  .source-delete-btn svg {
    stroke-width: 2;
  }

  .source-delete-btn:hover:not(:disabled) {
    background: var(--gx-org-danger-bg);
    color: var(--gx-org-danger);
    transform: none;
    box-shadow: none;
  }

  .source-delete-btn:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 1px;
  }

  .source-delete-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .empty-sources-info {
    display: flex;
    align-items: center;
    gap: var(--space-md);
    padding: var(--space-lg) var(--space-xl);
    border-radius: var(--radius-md);
    border: 1px solid var(--glass-stroke-dark);
    margin-top: var(--space-xl);
    color: var(--text-secondary);
    font-size: 0.8125rem;
  }

  .empty-sources-info svg {
    opacity: 0.4;
    flex-shrink: 0;
  }

  .empty-sources-info p {
    margin: 0;
    line-height: 1.4;
    opacity: 0.8;
  }

  /* Tools Tab Styling */
  .tools-desc-wrapper {
    display: flex;
    align-items: center;
    gap: var(--space-md);
    padding: var(--space-md) var(--space-lg);
    border-radius: var(--radius-md);
    border: 1px solid var(--glass-stroke-dark);
    margin-bottom: var(--space-xl);
    font-size: 0.8125rem;
    color: var(--text-secondary);
  }

  .tools-desc-wrapper svg {
    color: var(--brand);
    flex-shrink: 0;
  }

  .tools-desc-wrapper span {
    line-height: 1.4;
    opacity: 0.9;
  }

  .server-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-md);
  }

  .server-card {
    border-radius: var(--radius-lg);
    border: 1px solid var(--glass-stroke-dark);
    overflow: hidden;
    transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
  }

  .server-card:hover {
    border-color: rgba(255, 255, 255, 0.1);
    background: rgba(255, 255, 255, 0.02);
  }

  .server-card.enabled {
    border-color: rgba(var(--brand-rgb), 0.3);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.08),
      0 0 15px rgba(var(--brand-rgb), 0.03);
  }

  .server-header {
    display: flex;
    align-items: center;
    gap: var(--space-sm);
  }

  .server-main {
    flex: 1;
    display: flex;
    align-items: center;
    gap: var(--space-md);
    padding: var(--space-md) var(--space-lg);
    background: transparent;
    border: none;
    cursor: pointer;
    color: inherit;
    text-align: start;
    min-width: 0;
    box-shadow: none;
    backdrop-filter: none;
    border-radius: 0;
  }

  .server-main:hover {
    background: transparent;
    transform: none;
    box-shadow: none;
  }

  .server-icon-img {
    width: 36px;
    height: 36px;
    border-radius: var(--radius-sm);
    object-fit: contain;
    flex-shrink: 0;
    border: 1px solid rgba(255, 255, 255, 0.06);
  }

  .server-icon-fallback {
    width: 36px;
    height: 36px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--radius-sm);
    background: var(--btn-tertiary);
    color: var(--text-secondary);
    flex-shrink: 0;
    border: 1px solid rgba(255, 255, 255, 0.04);
  }

  .server-icon-fallback.connected {
    background: rgba(var(--brand-rgb), 0.12);
    color: var(--brand);
  }

  .server-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .server-name {
    font-size: 0.9375rem;
    font-weight: 700;
    color: var(--text-primary);
  }

  .server-meta {
    font-size: 0.72rem;
    color: var(--text-secondary);
    opacity: 0.8;
    display: flex;
    align-items: center;
    gap: var(--space-xs);
  }

  .status-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--text-secondary);
    opacity: 0.5;
    flex-shrink: 0;
  }

  .status-dot.connected {
    background: #10b981;
    opacity: 1;
    box-shadow: 0 0 8px rgba(16, 185, 129, 0.5);
    animation: statusPulse 2s infinite;
  }

  @keyframes statusPulse {
    0% {
      transform: scale(0.95);
      box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.4);
    }
    70% {
      transform: scale(1.08);
      box-shadow: 0 0 0 5px rgba(16, 185, 129, 0);
    }
    100% {
      transform: scale(0.95);
      box-shadow: 0 0 0 0 rgba(16, 185, 129, 0);
    }
  }

  .status-text {
    font-weight: 500;
  }

  .transport-tag.tag {
    padding: 1px 6px;
    text-transform: uppercase;
    font-size: 0.6rem;
    font-weight: 700;
    letter-spacing: 0.02em;
  }

  .expand-icon {
    color: var(--text-secondary);
    opacity: 0.5;
    flex-shrink: 0;
    transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1);
  }

  .expand-icon.expanded {
    transform: rotate(180deg);
  }

  .server-toggle {
    padding-right: var(--space-lg);
    flex-shrink: 0;
  }

  .toggle-btn {
    background: transparent;
    border: none;
    cursor: pointer;
    padding: var(--space-xs);
    border-radius: var(--radius-sm);
    box-shadow: none;
    backdrop-filter: none;
  }

  .toggle-btn:hover {
    background: transparent;
    transform: none;
    box-shadow: none;
  }

  .toggle-track {
    width: 38px;
    height: 22px;
    border-radius: 11px;
    background: var(--glass-stroke-dark);
    position: relative;
    transition: background 0.25s cubic-bezier(0.4, 0, 0.2, 1);
    box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.2);
  }

  @media (prefers-color-scheme: light) {
    .toggle-track {
      background: var(--btn-quaternary);
    }
  }

  .toggle-track.on {
    background: var(--brand);
  }

  .toggle-thumb {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: white;
    transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1);
    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
  }

  .toggle-track.on .toggle-thumb {
    transform: translateX(16px);
  }

  .server-desc {
    padding: 0 var(--space-lg) var(--space-md);
    margin: 0;
    font-size: 0.78rem;
    color: var(--text-secondary);
    opacity: 0.75;
    line-height: 1.45;
  }

  .tools-list {
    border-top: 1px solid var(--glass-stroke-dark);
    padding: var(--space-sm) var(--space-lg) var(--space-md);
    background: rgba(0, 0, 0, 0.08);
  }

  @media (prefers-color-scheme: light) {
    .tools-list {
      background: rgba(0, 0, 0, 0.015);
    }
  }

  .tool-item {
    display: flex;
    align-items: flex-start;
    gap: var(--space-sm);
    padding: var(--space-sm) 0;
  }

  .tool-item + .tool-item {
    border-top: 1px solid rgba(255, 255, 255, 0.03);
  }

  @media (prefers-color-scheme: light) {
    .tool-item + .tool-item {
      border-top-color: rgba(0, 0, 0, 0.03);
    }
  }

  .tool-item-icon {
    color: var(--brand);
    flex-shrink: 0;
    margin-top: 2px;
  }

  .tool-item-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .tool-item-name {
    font-size: 0.8125rem;
    font-weight: 700;
    color: var(--text-primary);
    font-family: "SF Mono", "Fira Code", monospace;
  }

  .tool-item-desc {
    font-size: 0.75rem;
    color: var(--text-secondary);
    opacity: 0.7;
    line-height: 1.4;
  }

  /* Instructions Card Section */
  .instructions-card {
    padding: var(--space-xl) var(--space-2xl);
    border-radius: var(--radius-lg);
    border: 1px solid var(--glass-stroke-dark);
    display: flex;
    flex-direction: column;
    gap: var(--space-md);
  }

  .instructions-info-text {
    font-size: 0.8125rem;
    color: var(--text-secondary);
    opacity: 0.85;
    line-height: 1.5;
    margin: 0;
  }

  .editor-wrapper {
    position: relative;
    border-radius: var(--radius-md);
    border: 1px solid var(--glass-stroke-dark);
    overflow: hidden;
    background: rgba(255, 255, 255, 0.01);
    transition: border-color 0.25s ease;
  }

  .editor-wrapper:focus-within {
    border-color: var(--brand);
    box-shadow: 0 0 0 3px rgba(var(--brand-rgb), 0.12);
  }

  .instructions-editor-textarea {
    width: 100%;
    border: none;
    background: transparent;
    padding: var(--space-lg);
    color: var(--text-primary);
    font-size: 0.875rem;
    line-height: 1.6;
    resize: vertical;
    min-height: 220px;
    font-family: inherit;
  }

  .instructions-editor-textarea:focus {
    outline: none;
  }

  .instructions-editor-textarea::placeholder {
    color: var(--text-secondary);
    opacity: 0.4;
  }

  .instructions-action-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .char-count-badge.tag {
    padding: var(--space-xs) var(--space-md);
    font-weight: 700;
  }

  .char-count-badge.warn {
    color: #eab308;
    background: rgba(234, 179, 8, 0.1);
    border-color: rgba(234, 179, 8, 0.25);
  }

  .save-instructions-btn {
    display: inline-flex;
    align-items: center;
    gap: var(--space-sm);
    padding: 0.625rem 1.4rem;
    font-size: 0.8125rem;
    font-weight: 700;
    cursor: pointer;
    background: var(--brand);
    color: white;
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.15),
      0 4px 12px rgba(var(--brand-rgb), 0.2);
  }

  .save-instructions-btn:hover:not(:disabled) {
    background: var(--brand-hover);
    transform: translateY(-1px);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, 0.2),
      0 6px 18px rgba(var(--brand-rgb), 0.3);
  }

  .save-instructions-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
    transform: none;
    box-shadow: none;
  }

  /* Glass Empty Card Illustration System */
  /* The empty state every panel on this page shares — no chats, no MCP
     servers, no members, no activity, project not found. Brought onto the
     --gx-* card language: a flat surface with a hairline ring and a 12px
     corner, matching the project cards on the list page. It used to be a
     blurred glass panel that lifted on hover, which read as interactive when
     nothing about it is. */
  .glass-empty-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    padding: 48px 24px;
    text-align: center;
    background: var(--gx-card);
    border: 1px solid var(--gx-hair);
    border-radius: 12px;
    width: 100%;
    margin: 24px 0;
  }

  /* One tile for all three icon shapes the panels use: a stroked glyph, an
     emoji, or nothing. Sizing here overrides the SVG's own width/height. */
  .empty-icon,
  .empty-icon-large {
    box-sizing: border-box;
    width: 48px;
    height: 48px;
    padding: 12px;
    border-radius: 12px;
    background: var(--gx-ring-soft);
    color: var(--gx-tx-chip-icon-fg);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .empty-icon-large {
    padding: 0;
    font-size: 22px;
    line-height: 1;
  }

  .empty-title {
    margin: 0;
    font-family: var(--gx-font);
    font-weight: 700;
    font-size: 16px;
    line-height: 1.3;
    color: var(--gx-org-ink);
  }

  .empty-description {
    margin: 0;
    max-width: 460px;
    font-size: 13px;
    line-height: 1.5;
    color: var(--gx-slate-500);
  }

  .empty-action-btn {
    margin-top: 4px;
    height: 37px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 10px 16px;
    border: 0;
    border-radius: 10px;
    background: var(--gx-tx-chip-icon-fg);
    color: #fff;
    font-family: var(--gx-font);
    font-weight: 600;
    font-size: 14px;
    line-height: 100%;
    cursor: pointer;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    box-shadow: none;
    transition: background-color 120ms ease;
  }

  .empty-action-btn:hover {
    transform: none;
    background: var(--gx-ac-cta-hover);
  }

  .empty-action-btn:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  .project-chat-input-wrapper {
    width: 100%;
    margin-top: var(--space-md);
    margin-bottom: var(--space-lg);
  }

  /* ===== Stats: label above value, split by hairlines ===== */
  .project-stats {
    display: flex;
    flex-wrap: wrap;
    gap: 0;
    margin: 18px 0 0;
    padding-top: 16px;
    border-top: 1px solid var(--gx-hair);
  }

  .stat {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 0 20px;
    border-inline-start: 1px solid var(--gx-hair);
  }

  .stat:first-child {
    padding-inline-start: 0;
    border-inline-start: 0;
  }

  .stat dt {
    font-size: 10px;
    font-weight: 700;
    line-height: 14px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--gx-an-sub);
  }

  .stat dd {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    line-height: 1.3;
    color: var(--gx-org-ink);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .stat-sub {
    font-weight: 500;
    color: var(--gx-slate-400);
  }

  /* ===== Tab content cards: flat --gx-* surfaces (were frosted glass) ===== */
  .source-card,
  .server-card,
  .member-card,
  .timeline-content,
  .instructions-card,
  .member-search-wrapper,
  .tools-desc-wrapper,
  .empty-sources-info {
    background: var(--gx-card);
    border: 1px solid var(--gx-hair);
    border-radius: 12px;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }

  .source-card:hover,
  .member-card:hover,
  .server-card:hover {
    background: var(--gx-row-hover);
    border-color: var(--gx-hair-strong);
    transform: none;
    box-shadow: none;
  }

  .upload-zone-wrapper {
    background: var(--gx-card);
    border: 2px dashed var(--gx-hair-strong);
    border-radius: 14px;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }

  .upload-zone-wrapper:hover {
    border-color: color-mix(
      in oklch,
      var(--gx-org-primary-500) 45%,
      var(--gx-hair-strong)
    );
    background: var(--gx-row-hover);
  }

  /* Activity Timeline */
  .activity-section {
    display: flex;
    flex-direction: column;
  }

  .activity-timeline {
    display: flex;
    flex-direction: column;
    gap: 0;
    position: relative;
  }

  .timeline-item {
    display: flex;
    gap: var(--space-md);
    position: relative;
    min-height: 72px;
  }

  .timeline-item:last-child .timeline-line {
    display: none;
  }

  .timeline-marker {
    display: flex;
    flex-direction: column;
    align-items: center;
    flex-shrink: 0;
    width: 36px;
  }

  .timeline-icon {
    width: 36px;
    height: 36px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid var(--glass-stroke-dark);
    font-size: 0.9rem;
    z-index: 1;
    flex-shrink: 0;
  }

  .timeline-line {
    width: 2px;
    flex: 1;
    background: linear-gradient(
      to bottom,
      var(--glass-stroke-dark),
      transparent
    );
    margin-top: 4px;
  }

  .timeline-content {
    flex: 1;
    padding: var(--space-md);
    border-radius: var(--radius-md);
    border: 1px solid var(--glass-stroke-dark);
    margin-bottom: var(--space-md);
    transition: border-color 0.2s ease;
  }

  .timeline-content:hover {
    border-color: rgba(var(--brand-rgb), 0.25);
  }

  .timeline-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-sm);
    margin-bottom: var(--space-xs);
  }

  .timeline-title {
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--text-primary);
  }

  .timeline-time {
    font-size: 0.72rem;
    color: var(--text-secondary);
    opacity: 0.65;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .timeline-description {
    font-size: 0.8rem;
    color: var(--text-secondary);
    line-height: 1.45;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .empty-icon-large {
    font-size: 2.5rem;
    margin-bottom: var(--space-sm);
  }

  /* Members Tab */
  .members-section {
    display: flex;
    flex-direction: column;
  }

  .member-search-wrapper {
    padding: var(--space-lg) var(--space-xl);
    border-radius: var(--radius-lg);
    border: 1px solid var(--glass-stroke-dark);
    margin-bottom: var(--space-xl);
    display: flex;
    flex-direction: column;
    gap: var(--space-md);
  }

  .member-search-header {
    display: flex;
    align-items: center;
    gap: var(--space-md);
    font-size: 0.8125rem;
    color: var(--text-secondary);
  }

  .member-search-header svg {
    color: var(--brand);
    flex-shrink: 0;
  }

  .member-search-bar {
    position: relative;
    display: flex;
    align-items: center;
  }

  .member-search-status {
    padding: var(--space-md);
    font-size: 0.82rem;
    color: var(--text-secondary);
    text-align: center;
  }

  .member-search-results {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 220px;
    overflow-y: auto;
  }

  .member-search-result-row {
    display: flex;
    align-items: center;
    gap: var(--space-md);
    padding: var(--space-sm) var(--space-md);
    border: 1px solid var(--glass-stroke-dark);
    border-radius: var(--radius-md);
    background: rgba(255, 255, 255, 0.02);
    transition: background 0.15s ease;
  }

  .member-search-result-row:hover {
    background: rgba(255, 255, 255, 0.04);
  }

  .member-result-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .member-result-name {
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .member-result-email {
    font-size: 0.72rem;
    color: var(--text-secondary);
    opacity: 0.75;
  }

  .member-add-btn {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    gap: var(--space-xs);
    padding: 5px 14px;
    border: none;
    border-radius: var(--radius-md);
    background: var(--brand);
    color: white;
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
    transition: filter 0.15s ease;
  }

  .member-add-btn:hover {
    filter: brightness(1.1);
  }

  .member-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-sm);
  }

  .member-card {
    display: flex;
    align-items: center;
    gap: var(--space-md);
    padding: var(--space-md) var(--space-lg);
    border-radius: var(--radius-md);
    border: 1px solid var(--glass-stroke-dark);
    transition: all 0.25s ease;
  }

  .member-card:hover {
    background: rgba(255, 255, 255, 0.02);
    border-color: rgba(255, 255, 255, 0.1);
  }

  .member-avatar,
  .member-avatar-sm {
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    flex-shrink: 0;
    overflow: hidden;
    border: 1px solid var(--glass-stroke-dark);
  }

  .member-avatar {
    width: 42px;
    height: 42px;
    font-size: 1.1rem;
  }

  .member-avatar-sm {
    width: 32px;
    height: 32px;
    font-size: 0.85rem;
  }

  .avatar-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .avatar-initials {
    font-weight: 700;
    color: var(--brand);
    background: rgba(var(--brand-rgb), 0.12);
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .member-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .member-name {
    font-size: 0.9375rem;
    font-weight: 700;
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .member-meta {
    display: flex;
    align-items: center;
    gap: var(--space-xs);
    font-size: 0.72rem;
    color: var(--text-secondary);
    opacity: 0.8;
  }

  .member-email {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .member-role-tag.tag {
    padding: 1px 6px;
    font-weight: 600;
    font-size: 0.68rem;
    letter-spacing: 0.03em;
    text-transform: uppercase;
  }

  .owner-tag {
    background: rgba(234, 179, 8, 0.12);
    color: #eab308;
    border: 1px solid rgba(234, 179, 8, 0.25);
  }

  .member-tag {
    background: rgba(59, 130, 246, 0.12);
    color: #3b82f6;
    border: 1px solid rgba(59, 130, 246, 0.25);
  }

  .member-joined {
    white-space: nowrap;
  }

  /* Confirmation Dialog */
  .confirm-overlay {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.55);
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
    animation: fadeIn 0.15s ease;
  }

  .confirm-dialog {
    max-width: 380px;
    width: 90%;
    padding: var(--space-xl) var(--space-2xl);
    border-radius: var(--radius-lg);
    border: 1px solid var(--glass-stroke-dark);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-md);
    text-align: center;
    animation: scaleIn 0.2s cubic-bezier(0.4, 0, 0.2, 1);
  }

  @keyframes fadeIn {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @keyframes scaleIn {
    from {
      opacity: 0;
      transform: scale(0.95);
    }
    to {
      opacity: 1;
      transform: scale(1);
    }
  }

  .confirm-icon-wrapper {
    width: 48px;
    height: 48px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(239, 68, 68, 0.1);
    color: #ef4444;
    border: 1px solid rgba(239, 68, 68, 0.2);
  }

  .confirm-title {
    font-family: "Outfit", sans-serif;
    font-size: 1.1rem;
    font-weight: 700;
    color: var(--text-primary);
    margin: 0;
  }

  .confirm-desc {
    font-size: 0.85rem;
    color: var(--text-secondary);
    line-height: 1.5;
    margin: 0;
  }

  .confirm-actions {
    display: flex;
    gap: var(--space-sm);
    width: 100%;
    margin-top: var(--space-sm);
  }

  .confirm-cancel-btn,
  .confirm-remove-btn {
    flex: 1;
    padding: 0.6rem 1rem;
    border-radius: var(--radius-md);
    font-size: 0.8125rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .confirm-cancel-btn {
    border: 1px solid var(--glass-stroke-dark);
    background: transparent;
    color: var(--text-primary);
  }

  .confirm-cancel-btn:hover {
    background: var(--btn-secondary);
    border-color: var(--glass-stroke-light);
  }

  .confirm-remove-btn {
    border: none;
    background: #ef4444;
    color: white;
  }

  .confirm-remove-btn:hover {
    background: #dc2626;
  }

  /* Responsive styling */
  @media (max-width: 768px) {
    .project-detail {
      padding: var(--space-md);
    }

    .project-header {
      padding: 18px;
    }

    .project-info {
      flex-direction: column;
      align-items: flex-start;
      gap: 14px;
    }

    .project-name-row {
      flex-direction: column;
      align-items: flex-start;
      gap: 12px;
    }

    .project-name {
      font-size: 24px;
    }

    .header-actions {
      flex-wrap: wrap;
    }

    /* Stats wrap two per line; drop the dividers that would start each line. */
    .project-stats {
      gap: 14px 0;
    }

    .stat {
      flex: 1 1 45%;
      padding: 0;
      border-inline-start: 0;
    }

    .chat-card {
      gap: 12px;
      padding: 12px;
    }

    .chat-card-arrow {
      display: none;
    }

    .source-card {
      flex-direction: column;
      align-items: flex-start;
      gap: var(--space-sm);
    }

    .source-delete-btn {
      align-self: flex-end;
    }
  }

  /* ============================================================
     Grengin "Projects" mock — design overrides (win by source order)
     ============================================================ */

  /* Header band */
  .project-detail .project-header {
    margin-bottom: 24px;
    padding: 24px 28px 20px;
    border: 1px solid var(--line);
    border-radius: 20px;
    background: #fff;
    overflow: hidden;
  }

  .project-detail .project-info {
    align-items: center;
    gap: 20px;
  }

  .project-detail .project-icon {
    width: 64px;
    height: 64px;
    border-radius: 18px;
    background: var(--cat-bg);
    color: var(--cat-text);
    font-size: 30px;
    box-shadow: none;
  }

  .project-detail .meta-badges {
    gap: 8px;
    margin-bottom: 8px;
  }

  .project-detail .category-badge,
  .project-detail .visibility-chip {
    padding: 7px 10px;
    border-radius: 8px;
    font-size: 12px;
  }

  .project-detail .category-badge {
    background: var(--cat-bg);
    color: var(--cat-text);
    box-shadow: inset 0 0 0 1px var(--cat-border);
    font-weight: 600;
  }

  .project-detail .visibility-chip {
    background: var(--chip);
    color: var(--muted);
    font-weight: 500;
    box-shadow: none;
  }

  .project-detail .visibility-chip--team {
    background: color-mix(in srgb, var(--primary-ink) 10%, transparent);
    color: var(--primary-ink);
  }

  .project-detail .project-name {
    font-family: var(--font-display);
    font-size: 36px;
    font-weight: 800;
    letter-spacing: -0.8px;
    line-height: 1.1;
    color: var(--ink);
  }

  .project-detail .project-desc {
    margin: 8px 0 0;
    max-width: 72ch;
    font-size: 15px;
    line-height: 1.5;
    color: var(--muted);
  }

  /* Header actions: Edit / Members outlined, Share solid */
  .project-detail .header-actions {
    gap: 10px;
  }

  .project-detail .header-action-btn {
    height: 44px;
    padding: 0 16px;
    border: 1px solid var(--line);
    border-radius: 12px;
    background: #fff;
    color: var(--ink);
    font-size: 14px;
    font-weight: 600;
  }

  .project-detail .header-action-btn svg {
    color: var(--ink);
  }

  .project-detail .header-action-btn:hover:not(:disabled) {
    background: #f7f9fd;
    border-color: var(--line);
  }

  .project-detail .header-actions .header-action-btn:last-child {
    background: var(--primary-ink);
    border-color: var(--primary-ink);
    color: #fff;
  }

  .project-detail .header-actions .header-action-btn:last-child svg {
    color: #fff;
  }

  .project-detail
    .header-actions
    .header-action-btn:last-child:hover:not(:disabled) {
    background: #345a9b;
  }

  /* Full-width stats band flush to the card edges */
  .project-detail .project-stats {
    display: flex;
    flex-wrap: wrap;
    gap: 0;
    margin: 20px -28px -20px;
    padding: 16px 28px;
    border-top: 1px solid var(--line);
    background: #f6f8fd;
  }

  .project-detail .stat {
    flex: 1 1 auto;
    min-width: 130px;
    gap: 4px;
    padding: 0 24px;
    border-inline-start: 1px solid var(--line);
  }

  .project-detail .stat:first-child {
    padding-inline-start: 0;
    border-inline-start: 0;
  }

  .project-detail .stat dt {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.7px;
    text-transform: uppercase;
    color: var(--muted);
  }

  .project-detail .stat dd {
    font-size: 15px;
    font-weight: 600;
    color: var(--ink);
  }

  .project-detail .stat-sub {
    font-weight: 500;
    color: var(--grey-500);
  }

  .project-detail .stat-sub::before {
    content: "· ";
  }

  /* Composer card wrapping the message input */
  .project-detail .project-chat-input-wrapper {
    margin: 0;
    border-radius: 20px;
  }

  /* Tabs: bordered white pill bar */
  .project-detail .tabs-container {
    margin: 0;
  }

  .project-detail .ptabs {
    gap: 4px;
    padding: 5px;
    border-radius: 14px;
    background: #fff;
    border: 1px solid var(--line);
  }

  .project-detail .ptab {
    height: 40px;
    padding: 0 14px;
    border-radius: 10px;
    color: var(--muted);
    font-size: 14px;
    font-weight: 500;
  }

  .project-detail .ptab:hover {
    background: #f4f7fc;
    color: var(--ink);
  }

  .project-detail .ptab[aria-selected="true"] {
    background: var(--tint-2);
    color: var(--primary-ink);
    font-weight: 600;
    box-shadow: none;
  }

  .project-detail .badge-count {
    background: var(--chip);
    color: var(--muted);
  }

  .project-detail .ptab[aria-selected="true"] .badge-count {
    background: color-mix(in srgb, var(--primary-ink) 14%, transparent);
    color: var(--primary-ink);
  }

  /* Two-column body */
  .project-detail .p-body {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 360px;
    gap: 24px;
    align-items: start;
  }

  .project-detail .p-left {
    display: flex;
    flex-direction: column;
    gap: 24px;
    min-width: 0;
  }

  /* Empty states → mock dashed card */
  .project-detail .glass-empty-card {
    background: #fff;
    border: 1px dashed var(--line);
    border-radius: 20px;
    padding: 48px 24px;
    gap: 12px;
    margin: 0;
  }

  .project-detail .empty-icon,
  .project-detail .empty-icon-large {
    background: var(--tint-2);
    color: var(--primary-ink);
    border-radius: 16px;
    width: 56px;
    height: 56px;
  }

  .project-detail .empty-title {
    font-family: var(--font-display);
    font-size: 22px;
    font-weight: 700;
    color: var(--ink);
  }

  .project-detail .empty-description {
    color: var(--muted);
    font-size: 15px;
  }

  .project-detail .empty-action-btn,
  .project-detail .btn-primary {
    background: var(--primary-ink);
    color: #fff;
    border-radius: 10px;
  }

  .project-detail .empty-action-btn:hover,
  .project-detail .btn-primary:hover {
    background: #345a9b;
  }

  /* ===== Setup rail ===== */
  .rail {
    background: #fff;
    border: 1px solid var(--line);
    border-radius: 20px;
    padding: 22px;
    display: flex;
    flex-direction: column;
    gap: 16px;
    align-self: stretch;
  }

  .rail-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .rail-head h2 {
    margin: 0;
    font-family: var(--font-display);
    font-weight: 700;
    font-size: 19px;
    letter-spacing: -0.2px;
    color: var(--ink);
  }

  .rail-head span {
    font-size: 13px;
    font-weight: 600;
    color: var(--muted);
  }

  .progress {
    height: 6px;
    border-radius: 3px;
    background: var(--tint-2);
    overflow: hidden;
  }

  .progress span {
    display: block;
    height: 100%;
    background: var(--primary-ink);
    border-radius: 3px;
    transition: width 200ms ease;
  }

  .step {
    border: 1px solid var(--line);
    border-radius: 14px;
    padding: 15px;
    display: flex;
    gap: 12px;
    align-items: flex-start;
  }

  .step .ic {
    width: 38px;
    height: 38px;
    border-radius: 11px;
    background: var(--tint-2);
    color: var(--primary-ink);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .step .txt {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }

  .step .txt h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    color: var(--ink);
  }

  .step .txt p {
    margin: 0;
    font-size: 13px;
    line-height: 1.5;
    color: var(--muted);
    max-width: 190px;
  }

  .step .btn-sm {
    align-self: flex-start;
    margin-top: 7px;
    min-height: 36px;
    padding: 9px 14px;
    background: #fff;
    border: 1px solid var(--line);
    border-radius: 10px;
    font-size: 13px;
    font-weight: 600;
    color: var(--primary-ink);
    cursor: pointer;
  }

  .step .btn-sm:hover {
    background: #f7f9fd;
  }

  .step.done .btn-sm {
    color: #0b6477;
    border-color: #bfe6ee;
    background: #eefafc;
  }

  /* Green "done" check pinned to the right edge of a completed step card. */
  .step .step-check {
    margin-left: auto;
    align-self: center;
    flex-shrink: 0;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: #16a34a;
    color: #fff;
  }

  @media (max-width: 1024px) {
    .project-detail .p-body {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  @media (max-width: 768px) {
    .project-detail {
      padding: 16px;
    }

    .project-detail .project-stats {
      margin: 16px -18px -18px;
      padding: 14px 18px;
      gap: 12px 0;
    }

    .project-detail .stat {
      flex: 1 1 42%;
      min-width: 0;
      padding: 0 14px;
    }
  }
</style>
