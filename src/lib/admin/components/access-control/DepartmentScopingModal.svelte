<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import type { Role } from "../../../api/admin/roles.js";
  import type { Department, RoleUserAssignment, User } from "../../types.js";
  import { requiresDepartmentScope } from "../../roleAssignments.js";
  import LoadingSpinner from "../LoadingSpinner.svelte";
  import Modal from "../Modal.svelte";
  import { toast } from "../../../components/Toaster.svelte";
  import { ApiError } from "../../../api/client.js";
  import { getLocalizedError } from "../../../utils/errorLocalization.js";
  import { _ } from "svelte-i18n";
  import { tick } from "svelte";
  import {
    getDepartments,
    getDepartment,
  } from "../../../api/admin/departments.js";
  import * as rolesApi from "../../../api/admin/roles.js";
  import type { BatchFailedOperation } from "../../../api/admin/roles.js";
  import { batchFailureMessage } from "../../roleBatchErrors.js";

  interface Props {
    role: Role | null;
    user: User | null;
    isOpen: boolean;
    onclose: () => void;
    onUpdate?: () => Promise<void> | void;
  }

  let { role, user, isOpen, onclose, onUpdate }: Props = $props();

  // ENGG-564: changes are STAGED in the modal and committed on Done. `desired`
  // is the scope the user wants; `savedAssignments` is what the server holds.
  // On Done we diff the two and send one batch call (falling back to the single
  // add/remove endpoints when the batch route is not deployed).
  type ScopeEntry =
    | { kind: "all"; assignmentId?: string }
    | {
        kind: "dept";
        id: string;
        name: string;
        description: string;
        assignmentId?: string;
      };

  let savedAssignments = $state<RoleUserAssignment[]>([]);
  let desired = $state<ScopeEntry[]>([]);
  let assignmentsLoading = $state(false);
  let saving = $state(false);
  let confirmDiscard = $state(false);
  let failedOp = $state<BatchFailedOperation | null>(null);

  let departmentSearchQuery = $state("");
  let departmentSearchResults = $state<Department[]>([]);
  let departmentSearching = $state(false);
  let departmentSearchTimeout: number | undefined;
  let departmentSearchInputRef = $state<HTMLInputElement | null>(null);
  let departmentCache = $state<Record<string, Department>>({});
  let addPanelOpen = $state(false);

  // "All departments" is the single global scope (no scope_department_id).
  const desiredAll = $derived(desired.some((e) => e.kind === "all"));
  // Saved assignments no longer wanted → staged for removal ("Will be removed").
  const removedAssignments = $derived(
    savedAssignments.filter(
      (a) => !desired.some((e) => e.assignmentId === a.id),
    ),
  );
  // Desired entries with no backing assignment → staged to add ("Added").
  const pendingAdds = $derived(desired.filter((e) => !e.assignmentId));
  const hasChanges = $derived(
    pendingAdds.length > 0 || removedAssignments.length > 0,
  );
  const scopedCount = $derived(desired.length);
  // "All departments" can be added only for roles that don't require a specific
  // department, and only when it isn't already the scope.
  const canAddAll = $derived(
    !!role && !requiresDepartmentScope(role) && !desiredAll,
  );

  function resetModalState() {
    savedAssignments = [];
    desired = [];
    addPanelOpen = false;
    confirmDiscard = false;
    failedOp = null;
    resetSearchState();
  }

  function resetSearchState() {
    departmentSearchQuery = "";
    departmentSearchResults = [];
    departmentSearching = false;
    if (departmentSearchTimeout) {
      clearTimeout(departmentSearchTimeout);
      departmentSearchTimeout = undefined;
    }
  }

  function initDesiredFromSaved() {
    const globalA = savedAssignments.find((a) => !a.scope_department_id);
    if (globalA) {
      desired = [{ kind: "all", assignmentId: globalA.id }];
      return;
    }
    desired = savedAssignments
      .filter((a) => a.scope_department_id)
      .map((a) => {
        const info = getDepartmentInfo(a.scope_department_id);
        return {
          kind: "dept" as const,
          id: a.scope_department_id as string,
          name: info.name,
          description: info.description,
          assignmentId: a.id,
        };
      });
  }

  async function loadAssignments() {
    if (!role || !user) return;
    assignmentsLoading = true;
    try {
      const { assignments } = await rolesApi.getUserRoleAssignments(user.id);
      const scoped = assignments.filter(
        (assignment) => assignment.role_id === role.id,
      );
      const departmentIds = [
        ...new Set(
          scoped.map((a) => a.scope_department_id).filter(Boolean),
        ),
      ] as string[];
      await ensureDepartments(departmentIds);
      savedAssignments = scoped;
      initDesiredFromSaved();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? getLocalizedError(err, "description", $_)
          : (err as Error).message;
      toast.error(msg || $_("admin.accessControl.failedToLoadAssignments"));
    } finally {
      assignmentsLoading = false;
    }
  }

  async function ensureDepartments(ids: string[]) {
    const missingIds = ids.filter((id) => id && !(id in departmentCache));
    if (missingIds.length === 0) return;
    await Promise.all(
      missingIds.map(async (id) => {
        try {
          const department = await getDepartment(id);
          departmentCache = { ...departmentCache, [id]: department };
        } catch {
          // ignore; fall back to showing the id if the lookup fails
        }
      }),
    );
  }

  function getDepartmentInfo(departmentId?: string | null) {
    if (!departmentId)
      return {
        name: $_("admin.accessControl.globalScope"),
        description: $_("admin.accessControl.globalScopeDescription"),
      };
    const department = departmentCache[departmentId];
    return {
      name: department?.name ?? departmentId,
      description: department?.description ?? "",
    };
  }

  function initials(name: string): string {
    return name.replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase();
  }

  function highlightParts(name: string, query: string) {
    const q = query.trim().toLowerCase();
    if (!q) return { before: name, match: "", after: "" };
    const i = name.toLowerCase().indexOf(q);
    if (i < 0) return { before: name, match: "", after: "" };
    return {
      before: name.slice(0, i),
      match: name.slice(i, i + q.length),
      after: name.slice(i + q.length),
    };
  }

  function isInDesired(departmentId: string): boolean {
    return desired.some((e) => e.kind === "dept" && e.id === departmentId);
  }

  // ----- staged mutations (scope rules applied immediately) -----
  function addDepartment(department: Department) {
    if (isInDesired(department.id)) return;
    const saved = savedAssignments.find(
      (a) => a.scope_department_id === department.id,
    );
    // Adding a specific department drops "All departments".
    const specifics = desired.filter((e) => e.kind === "dept");
    desired = [
      ...specifics,
      {
        kind: "dept",
        id: department.id,
        name: department.name,
        description: department.description ?? "",
        assignmentId: saved?.id,
      },
    ];
  }

  function addAllDepartments() {
    if (!canAddAll) return;
    const savedGlobal = savedAssignments.find((a) => !a.scope_department_id);
    // "All departments" clears every specific department.
    desired = [{ kind: "all", assignmentId: savedGlobal?.id }];
  }

  function removeEntry(entry: ScopeEntry) {
    desired = desired.filter((e) => e !== entry);
  }

  function undoRemove(assignment: RoleUserAssignment) {
    if (!assignment.scope_department_id) {
      // Restoring "All departments" clears specifics.
      desired = [{ kind: "all", assignmentId: assignment.id }];
      return;
    }
    const info = getDepartmentInfo(assignment.scope_department_id);
    const specifics = desired.filter((e) => e.kind === "dept");
    desired = [
      ...specifics,
      {
        kind: "dept",
        id: assignment.scope_department_id,
        name: info.name,
        description: info.description,
        assignmentId: assignment.id,
      },
    ];
  }

  // ----- search -----
  function openAddPanel() {
    addPanelOpen = true;
    tick().then(() => departmentSearchInputRef?.focus());
  }

  function closeAddPanel() {
    addPanelOpen = false;
    departmentSearchQuery = "";
    departmentSearchResults = [];
  }

  function toggleAddPanel() {
    if (addPanelOpen) closeAddPanel();
    else openAddPanel();
  }

  function handleDepartmentSearchInput(e: Event) {
    const target = e.target as HTMLInputElement;
    const query = target.value;
    departmentSearchQuery = query;
    if (departmentSearchTimeout) clearTimeout(departmentSearchTimeout);
    if (!query.trim()) {
      departmentSearchResults = [];
      return;
    }
    departmentSearchTimeout = setTimeout(() => searchDepartments(query), 300);
  }

  function handleSearchKeydown(e: KeyboardEvent) {
    if (e.key !== "Enter") return;
    const first = departmentSearchResults.find((d) => !isInDesired(d.id));
    if (first) {
      e.preventDefault();
      addDepartment(first);
    }
  }

  async function searchDepartments(query: string) {
    if (!query.trim()) {
      departmentSearchResults = [];
      return;
    }
    departmentSearching = true;
    try {
      const response = await getDepartments({ search: query, limit: 10 });
      departmentSearchResults = response.departments;
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? getLocalizedError(err, "description", $_)
          : (err as Error).message;
      toast.error(msg || $_("admin.accessControl.failedToSearchDepartments"));
      departmentSearchResults = [];
    } finally {
      departmentSearching = false;
    }
  }

  // ----- save (Done) -----
  /**
   * A structured batch rejection — a stale department or assignment, a lost
   * permission, a reason-coded conflict — carries `failed_operation` in its
   * body: the endpoint is deployed and deliberately refused the change. Reading
   * it is how we tell a real rejection apart from a genuinely missing route.
   */
  function readFailedOperation(err: ApiError): BatchFailedOperation | null {
    const op = (err.body as { failed_operation?: BatchFailedOperation })
      ?.failed_operation;
    return op ?? null;
  }

  function isBatchUnavailable(err: ApiError): boolean {
    // Only a bare 404/405/501 with no structured failure means the batch route
    // isn't deployed. A structured rejection (even a 404 for a stale scope) must
    // surface as-is and never be retried as non-atomic single writes (doc 02),
    // or some assignments could change even though the batch was rejected.
    if (readFailedOperation(err)) return false;
    return err.status === 404 || err.status === 405 || err.status === 501;
  }

  async function applySequential(
    add: rolesApi.BatchRoleAdd[],
    remove: string[],
  ) {
    if (!user) return;
    // Ticket order: add first, then remove, so access never has a gap. The
    // single endpoint takes "All departments" as an omitted scope, not null.
    for (const a of add) {
      await rolesApi.addRoleToUser(user.id, {
        role_id: a.role_id,
        ...(a.scope_department_id
          ? { scope_department_id: a.scope_department_id }
          : {}),
      });
    }
    for (const id of remove) await rolesApi.removeRoleFromUser(user.id, id);
  }

  async function save() {
    if (!role || !user || !hasChanges || saving) return;
    saving = true;
    failedOp = null;
    const add: rolesApi.BatchRoleAdd[] = pendingAdds.map((e) => ({
      role_id: role.id,
      scope_department_id: e.kind === "all" ? null : e.id,
    }));
    const remove = removedAssignments.map((a) => a.id);
    try {
      let assignments: RoleUserAssignment[];
      try {
        const res = await rolesApi.batchUpdateUserRoles(user.id, {
          add,
          remove,
        });
        assignments = res.assignments;
      } catch (err) {
        if (err instanceof ApiError && isBatchUnavailable(err)) {
          await applySequential(add, remove);
          assignments = (await rolesApi.getUserRoleAssignments(user.id))
            .assignments;
        } else {
          throw err;
        }
      }
      const scoped = assignments.filter((a) => a.role_id === role.id);
      await ensureDepartments(
        scoped.map((a) => a.scope_department_id).filter(Boolean) as string[],
      );
      savedAssignments = scoped;
      initDesiredFromSaved();
      toast.success($_("admin.accessControl.scopeSaved"));
      await onUpdate?.();
      onclose();
    } catch (err) {
      if (err instanceof ApiError) {
        const op = (err.body as { failed_operation?: BatchFailedOperation })
          ?.failed_operation;
        failedOp = op ?? null;
        // Prefer a reason-specific message (doc 02); fall back to the server's.
        toast.error(
          batchFailureMessage(op, $_) ||
            getLocalizedError(err, "description", $_) ||
            $_("admin.accessControl.scopeSaveFailed"),
        );
      } else {
        toast.error(
          (err as Error).message ||
            $_("admin.accessControl.scopeSaveFailed"),
        );
      }
    } finally {
      saving = false;
    }
  }

  function isFailedAdd(entry: ScopeEntry): boolean {
    if (!failedOp || failedOp.type !== "add") return false;
    const scope = entry.kind === "all" ? null : entry.id;
    return (failedOp.scope_department_id ?? null) === scope;
  }

  function isFailedRemove(assignment: RoleUserAssignment): boolean {
    return failedOp?.type === "remove" && failedOp.assignment_id === assignment.id;
  }

  // ----- open / close -----
  function requestClose() {
    if (hasChanges && !saving) confirmDiscard = true;
    else onclose();
  }

  function discardAndClose() {
    onclose();
  }

  function keepEditing() {
    confirmDiscard = false;
  }

  // Plain (untracked) guard so this effect initialises once per open and never
  // stomps the user's staged state when it re-runs on later updates.
  let prevOpen = false;
  $effect(() => {
    if (isOpen && role && user) {
      if (!prevOpen) {
        prevOpen = true;
        resetSearchState();
        confirmDiscard = false;
        failedOp = null;
        // Department Admin must be scoped, so open straight into the add panel.
        addPanelOpen = requiresDepartmentScope(role);
        loadAssignments();
        if (addPanelOpen) {
          tick().then(() => departmentSearchInputRef?.focus());
        }
      }
    } else if (!isOpen) {
      if (prevOpen) {
        prevOpen = false;
        resetModalState();
      }
    }
  });
</script>

<Modal
  {isOpen}
  variant="department-scope"
  onclose={requestClose}
  title={$_("admin.accessControl.manageScopeTitle")}
  descriptionId="dept-scope-banner"
>
  {#snippet headerIcon()}
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true">
      <path
        d="M4.5 18.5V5a1.2 1.2 0 0 1 1.2-1.2h6.6A1.2 1.2 0 0 1 13.5 5v13.5M13.5 9h3a1.2 1.2 0 0 1 1.2 1.2v8.3M2.5 18.5h17M7.5 7.5h3M7.5 10.75h3M7.5 14h3"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  {/snippet}

  {#snippet headerMeta()}
    <div class="ds-meta">
      <span class="ds-chip"
        >{$_("admin.accessControl.userLabel")}
        <b>{user?.name || user?.email || ""}</b></span
      >
      <span class="ds-chip"
        >{$_("admin.accessControl.roleLabel")} <b>{role?.name || ""}</b></span
      >
    </div>
  {/snippet}

  <div
    class="ds-banner"
    class:ds-banner--empty={scopedCount === 0}
    role="status"
    id="dept-scope-banner"
  >
    {#if desiredAll}
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6.3" stroke="currentColor" stroke-width="1.4" />
        <path
          d="M5.3 8.2l1.8 1.8 3.6-3.7"
          stroke="currentColor"
          stroke-width="1.4"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      <span>{$_("admin.accessControl.scopeAppliesAll")}</span>
    {:else if scopedCount === 0}
      <span>{$_("admin.accessControl.noDepartmentsAssigned")}</span>
    {:else}
      <span
        >{$_("admin.accessControl.scopeAppliesCount", {
          values: { count: scopedCount },
        })}</span
      >
    {/if}
  </div>

  <section class="ds-section" aria-labelledby="ds-assigned-h">
    <div class="ds-sec-head">
      <div>
        <h3 id="ds-assigned-h">
          {$_("admin.accessControl.assignedDepartments")}
          <span class="ds-count" aria-hidden="true">{scopedCount}</span>
        </h3>
        <p>{$_("admin.accessControl.assignedDepartmentsHint")}</p>
      </div>
      <button
        type="button"
        class="ds-btn-add"
        class:is-active={addPanelOpen && departmentSearchQuery.trim().length > 0}
        aria-expanded={addPanelOpen}
        aria-controls="ds-add-panel"
        onclick={toggleAddPanel}
      >
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
          <path d="M7 1.8v10.4M1.8 7h10.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        </svg>
        {$_("admin.accessControl.addDepartmentsButton")}
      </button>
    </div>

    {#if addPanelOpen}
      <div class="ds-add-panel" id="ds-add-panel">
        <div class="ds-add-head">
          <div>
            <h4>{$_("admin.accessControl.searchDepartments")}</h4>
            <p>{$_("admin.accessControl.searchDepartmentsHint")}</p>
          </div>
          <button type="button" class="ds-btn-close" onclick={closeAddPanel}>
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
              <path d="M3 3l6 6M9 3 3 9" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
            </svg>
            {$_("admin.accessControl.addPanelClose")}
          </button>
        </div>

        <label class="ds-search">
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="5.3" stroke="currentColor" stroke-width="1.4" />
            <path d="M15.5 15.5l-3.6-3.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
          </svg>
          <input
            type="search"
            placeholder={$_("admin.accessControl.departmentSearchPlaceholder")}
            autocomplete="off"
            value={departmentSearchQuery}
            bind:this={departmentSearchInputRef}
            oninput={handleDepartmentSearchInput}
            onkeydown={handleSearchKeydown}
            aria-describedby="ds-search-status"
          />
        </label>

        {#if canAddAll && !departmentSearchQuery.trim()}
          <div class="ds-global">
            <div class="ds-global-text">
              <span class="ds-global-name">{$_("admin.accessControl.globalScope")}</span>
              <p>{$_("admin.accessControl.globalScopeHint")}</p>
            </div>
            <button type="button" class="ds-btn-sm" onclick={addAllDepartments}>
              {$_("admin.accessControl.assignAllDepartments")}
            </button>
          </div>
        {/if}

        {#if departmentSearching}
          <div class="ds-search-status">
            <LoadingSpinner />
            <span>{$_("admin.accessControl.loadingDepartments")}</span>
          </div>
        {:else if !departmentSearchQuery.trim()}
          <p class="ds-hint" id="ds-search-status">
            {$_("admin.accessControl.searchStartTyping")}
          </p>
        {:else if departmentSearchResults.length === 0}
          <p class="ds-results-count" id="ds-search-status" aria-live="polite">
            {$_("admin.accessControl.noDepartmentsFound")}
          </p>
        {:else}
          <p class="ds-results-count" id="ds-search-status" aria-live="polite">
            {$_("admin.accessControl.searchResultCount", {
              values: { count: departmentSearchResults.length },
            })}
          </p>
          <ul class="ds-results" aria-label={$_("admin.accessControl.searchDepartments")}>
            {#each departmentSearchResults as department (department.id)}
              {@const added = isInDesired(department.id)}
              {@const parts = highlightParts(department.name, departmentSearchQuery)}
              <li class="ds-result">
                <span class="ds-tile ds-tile--sm" aria-hidden="true">{initials(department.name)}</span>
                <div class="ds-grow">
                  <div class="ds-nm">
                    {parts.before}{#if parts.match}<mark>{parts.match}</mark>{/if}{parts.after}
                  </div>
                  {#if department.description}
                    <div class="ds-ds">{department.description}</div>
                  {/if}
                </div>
                <button
                  type="button"
                  class="ds-btn-sm"
                  disabled={added}
                  onclick={() => addDepartment(department)}
                >
                  {#if added}
                    {$_("admin.accessControl.departmentAddedLabel")}
                  {:else}
                    {$_("admin.accessControl.addDepartmentScope")}
                  {/if}
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/if}

    {#if assignmentsLoading}
      <div class="ds-search-status ds-assigned-loading">
        <LoadingSpinner />
        <span>{$_("admin.accessControl.loadingAssignedDepartments")}</span>
      </div>
    {:else if scopedCount === 0 && removedAssignments.length === 0}
      <p class="ds-empty">{$_("admin.accessControl.noDepartmentsAssigned")}</p>
    {:else}
      <ul class="ds-assigned" aria-label={$_("admin.accessControl.assignedDepartments")}>
        {#each desired as entry (entry.kind === "all" ? "all" : entry.id)}
          {@const global = entry.kind === "all"}
          <li class="ds-dept" class:ds-dept--failed={isFailedAdd(entry)}>
            <span class="ds-tile" class:ds-tile--globe={global} aria-hidden="true">
              {#if global}
                <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <circle cx="9" cy="9" r="6.5" stroke="currentColor" stroke-width="1.4" />
                  <path
                    d="M2.5 9h13M9 2.5c1.8 1.8 2.7 4 2.7 6.5S10.8 13.7 9 15.5C7.2 13.7 6.3 11.5 6.3 9S7.2 4.3 9 2.5z"
                    stroke="currentColor"
                    stroke-width="1.4"
                  />
                </svg>
              {:else}
                {initials(entry.name)}
              {/if}
            </span>
            <div class="ds-grow">
              <div class="ds-nm">
                {global ? $_("admin.accessControl.globalScope") : entry.name}
                {#if !entry.assignmentId}
                  <span class="ds-tag ds-tag--add">{$_("admin.accessControl.pendingAddLabel")}</span>
                {/if}
              </div>
              <div class="ds-ds">
                {global
                  ? $_("admin.accessControl.globalScopeDescription")
                  : entry.description}
              </div>
            </div>
            <button
              type="button"
              class="ds-btn-remove"
              onclick={() => removeEntry(entry)}
            >
              {$_("admin.accessControl.removeDepartmentScope")}
            </button>
          </li>
        {/each}

        {#each removedAssignments as assignment (assignment.id)}
          {@const info = getDepartmentInfo(assignment.scope_department_id)}
          {@const global = !assignment.scope_department_id}
          <li
            class="ds-dept ds-dept--removing"
            class:ds-dept--failed={isFailedRemove(assignment)}
          >
            <span class="ds-tile" class:ds-tile--globe={global} aria-hidden="true">
              {#if global}
                <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                  <circle cx="9" cy="9" r="6.5" stroke="currentColor" stroke-width="1.4" />
                  <path
                    d="M2.5 9h13M9 2.5c1.8 1.8 2.7 4 2.7 6.5S10.8 13.7 9 15.5C7.2 13.7 6.3 11.5 6.3 9S7.2 4.3 9 2.5z"
                    stroke="currentColor"
                    stroke-width="1.4"
                  />
                </svg>
              {:else}
                {initials(info.name)}
              {/if}
            </span>
            <div class="ds-grow">
              <div class="ds-nm">
                {info.name}
                <span class="ds-tag ds-tag--remove"
                  >{$_("admin.accessControl.pendingRemoveLabel")}</span
                >
              </div>
              <div class="ds-ds">{info.description}</div>
            </div>
            <button
              type="button"
              class="ds-btn-undo"
              onclick={() => undoRemove(assignment)}
            >
              {$_("admin.accessControl.undoRemove")}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  {#snippet footer()}
    {#if confirmDiscard}
      <div class="ds-discard">
        <span class="ds-discard-text">{$_("admin.accessControl.discardTitle")}</span>
        <div class="ds-discard-actions">
          <button type="button" class="ds-btn-cancel" onclick={keepEditing}>
            {$_("admin.accessControl.keepEditing")}
          </button>
          <button type="button" class="ds-btn-discard" onclick={discardAndClose}>
            {$_("admin.accessControl.discardConfirm")}
          </button>
        </div>
      </div>
    {:else}
      <button type="button" class="ds-btn-cancel" onclick={requestClose}>
        {$_("common.cancel")}
      </button>
      <button
        type="button"
        class="ds-btn-done"
        disabled={!hasChanges || saving}
        onclick={save}
      >
        {#if saving}
          <LoadingSpinner size="sm" />
        {:else}
          {$_("admin.common.done")}
        {/if}
      </button>
    {/if}
  {/snippet}
</Modal>

<style>
  /* dept-scope.html — every colour comes from a --gx-* token so the dialog
     follows light/dark with the rest of the admin area; the design's own
     palette is light-only. */

  /* Meta chips under the title (".m-meta"). */
  .ds-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .ds-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 25px;
    padding: 0 9px;
    border-radius: 6px;
    background: var(--gx-ring-soft);
    border: 1px solid var(--gx-hair);
    font-family: var(--gx-font);
    font-size: 13px;
    color: var(--gx-slate-500);
  }

  .ds-chip b {
    font-weight: 600;
    color: var(--gx-slate-900);
  }

  /* Banner (".banner"): green by default, neutral when nothing is assigned. */
  .ds-banner {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 40px;
    padding: 9px 14px;
    border-radius: 10px;
    background: var(--gx-ac-green-bg);
    color: var(--gx-ac-slate-700);
    font-family: var(--gx-font);
    font-size: 15px;
    line-height: 21px;
  }

  .ds-banner svg {
    color: var(--gx-ac-dept-fg);
    flex-shrink: 0;
  }

  .ds-banner--empty {
    background: var(--gx-ring-soft);
  }

  /* Section card (".section"). */
  .ds-section {
    border: 1px solid var(--gx-hair);
    border-radius: 14px;
    padding: 16px 18px 18px;
  }

  .ds-sec-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
  }

  .ds-sec-head h3 {
    margin: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    font-family: var(--gx-font-display);
    font-size: 17px;
    font-weight: 700;
    line-height: 22px;
    color: var(--gx-slate-900);
  }

  .ds-count {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 20px;
    height: 18px;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--gx-org-primary-100);
    font-family: var(--gx-font);
    font-size: 12px;
    font-weight: 600;
    color: var(--gx-org-primary-500);
  }

  .ds-sec-head p {
    margin: 2px 0 0;
    font-size: 14px;
    color: var(--gx-slate-500);
  }

  .ds-btn-add {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 39px;
    padding: 0 16px;
    border-radius: 10px;
    background: var(--gx-card);
    border: 1px solid var(--gx-hair);
    box-shadow: none;
    font-family: var(--gx-font);
    font-size: 15px;
    font-weight: 600;
    color: var(--gx-org-primary-500);
    white-space: nowrap;
    flex-shrink: 0;
    cursor: pointer;
    transition:
      background-color 120ms ease,
      border-color 120ms ease;
  }

  .ds-btn-add:hover {
    background: var(--gx-org-track);
  }

  .ds-btn-add.is-active {
    background: var(--gx-org-primary-tint);
    border-color: var(--gx-org-primary-500);
  }

  /* Add panel (".add-panel"). */
  .ds-add-panel {
    margin-top: 18px;
    border: 1px solid var(--gx-org-primary-500);
    border-radius: 14px;
    background: var(--gx-org-primary-tint);
    padding: 18px;
  }

  .ds-add-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 18px;
  }

  .ds-add-head h4 {
    margin: 0;
    font-family: var(--gx-font-display);
    font-size: 16px;
    font-weight: 700;
    line-height: 20px;
    color: var(--gx-slate-900);
  }

  .ds-add-head p {
    margin: 2px 0 0;
    font-size: 13px;
    color: var(--gx-slate-500);
  }

  .ds-btn-close {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 35px;
    padding: 0 13px;
    border-radius: 8px;
    background: var(--gx-card);
    border: 1px solid var(--gx-hair);
    box-shadow: none;
    font-family: var(--gx-font);
    font-size: 14px;
    font-weight: 500;
    color: var(--gx-ac-slate-700);
    margin-top: 2px;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .ds-btn-close:hover {
    background: var(--gx-hover-soft);
  }

  .ds-search {
    display: flex;
    align-items: center;
    gap: 12px;
    height: 48px;
    padding: 0 16px;
    background: var(--gx-card);
    border: 1px solid var(--gx-hair);
    border-radius: 10px;
    color: var(--gx-slate-500);
  }

  .ds-search:focus-within {
    border-color: var(--gx-org-primary-500);
  }

  /* app.css paints every bare <input> as a glass pill (padding, radius,
     background, blur and a box-shadow, plus a 2px ring on focus). Clear all of
     it so the field is just text inside the search box, not a second box. */
  .ds-search input {
    flex: 1;
    width: auto;
    min-width: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    outline: none;
    background: transparent;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    appearance: none;
    -webkit-appearance: none;
    font-family: var(--gx-font);
    font-size: 16px;
    color: var(--gx-slate-900);
  }

  .ds-search input:focus {
    background: transparent;
    box-shadow: none;
    outline: none;
  }

  .ds-search input::placeholder {
    color: var(--gx-slate-500);
    opacity: 1;
  }

  .ds-hint {
    margin: 10px 0 2px;
    font-size: 14px;
    color: var(--gx-slate-500);
  }

  .ds-results-count {
    margin: 10px 0 0;
    font-size: 13px;
    color: var(--gx-slate-500);
  }

  .ds-results {
    list-style: none;
    margin: 12px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .ds-result {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 58px;
    padding: 10px 12px;
    background: var(--gx-card);
    border: 1px solid var(--gx-hair);
    border-radius: 10px;
  }

  .ds-global {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-top: 12px;
    padding: 10px 12px;
    background: var(--gx-card);
    border: 1px solid var(--gx-hair);
    border-radius: 10px;
  }

  .ds-global-text p {
    margin: 1px 0 0;
    font-size: 13px;
    color: var(--gx-slate-500);
  }

  .ds-global-name {
    font-size: 15px;
    font-weight: 600;
    color: var(--gx-slate-900);
  }

  .ds-grow {
    flex: 1;
    min-width: 0;
  }

  .ds-nm {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 15px;
    font-weight: 600;
    line-height: 20px;
    color: var(--gx-slate-900);
  }

  .ds-nm mark {
    background: var(--gx-org-primary-100);
    color: var(--gx-org-primary-500);
    border-radius: 3px;
    padding: 0 1px;
  }

  .ds-ds {
    font-size: 13px;
    color: var(--gx-slate-500);
    margin-top: 1px;
  }

  /* Pending-change tags. */
  .ds-tag {
    display: inline-flex;
    align-items: center;
    height: 18px;
    padding: 0 7px;
    border-radius: 999px;
    font-family: var(--gx-font);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.2px;
  }

  .ds-tag--add {
    background: var(--gx-ac-green-bg);
    color: var(--gx-ac-dept-fg);
  }

  .ds-tag--remove {
    background: var(--gx-org-danger-bg);
    color: var(--gx-org-danger);
  }

  .ds-tile {
    width: 40px;
    height: 40px;
    border-radius: 10px;
    background: var(--gx-org-primary-100);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    font-family: var(--gx-font);
    font-size: 12px;
    font-weight: 700;
    color: var(--gx-org-primary-500);
    letter-spacing: 0.3px;
  }

  .ds-tile--sm {
    width: 36px;
    height: 36px;
    border-radius: 8px;
  }

  .ds-tile--globe svg {
    color: var(--gx-org-primary-500);
  }

  .ds-btn-sm {
    height: 34px;
    padding: 0 14px;
    border-radius: 8px;
    background: var(--gx-card);
    border: 1px solid var(--gx-hair);
    box-shadow: none;
    font-family: var(--gx-font);
    font-size: 15px;
    font-weight: 600;
    color: var(--gx-org-primary-500);
    flex-shrink: 0;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .ds-btn-sm:hover:not(:disabled) {
    background: var(--gx-org-track);
  }

  .ds-btn-sm:disabled {
    color: var(--gx-slate-500);
    cursor: default;
    background: var(--gx-ring-soft);
  }

  /* Assigned rows (".assigned" / ".dept"). */
  .ds-assigned {
    list-style: none;
    margin: 17px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .ds-dept {
    display: flex;
    align-items: center;
    gap: 14px;
    min-height: 69px;
    padding: 14px;
    background: var(--gx-ring-soft);
    border: 1px solid var(--gx-hair);
    border-radius: 12px;
  }

  /* A row staged for removal reads as struck-through and dimmed. */
  .ds-dept--removing {
    background: var(--gx-card);
    border-style: dashed;
    opacity: 0.75;
  }

  .ds-dept--removing .ds-nm,
  .ds-dept--removing .ds-ds {
    text-decoration: line-through;
    text-decoration-color: var(--gx-slate-400);
  }

  .ds-dept--removing .ds-tag {
    text-decoration: none;
  }

  /* The change the server refused on save. */
  .ds-dept--failed {
    border-color: var(--gx-org-danger);
    box-shadow: 0 0 0 1px var(--gx-org-danger);
  }

  .ds-btn-remove {
    height: 39px;
    padding: 0 15px;
    border-radius: 9px;
    background: var(--gx-card);
    border: 1px solid color-mix(in oklch, var(--gx-org-danger) 45%, var(--gx-card));
    box-shadow: none;
    font-family: var(--gx-font);
    font-size: 15px;
    font-weight: 600;
    color: var(--gx-org-danger);
    flex-shrink: 0;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .ds-btn-remove:hover {
    background: var(--gx-org-danger-bg);
  }

  .ds-btn-undo {
    height: 39px;
    padding: 0 15px;
    border-radius: 9px;
    background: var(--gx-card);
    border: 1px solid var(--gx-hair);
    box-shadow: none;
    font-family: var(--gx-font);
    font-size: 15px;
    font-weight: 600;
    color: var(--gx-org-primary-500);
    flex-shrink: 0;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .ds-btn-undo:hover {
    background: var(--gx-org-track);
  }

  .ds-empty {
    margin: 17px 0 0;
    font-size: 14px;
    color: var(--gx-slate-500);
  }

  .ds-search-status {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 14px;
    color: var(--gx-slate-500);
  }

  .ds-assigned-loading {
    margin-top: 17px;
  }

  /* Footer actions (".btn-cancel" / ".btn-done"), and the discard prompt that
     replaces them when closing with unsaved changes. */
  .ds-btn-cancel {
    height: 38px;
    padding: 0 16px;
    border-radius: 8px;
    background: var(--gx-card);
    border: 1px solid var(--gx-hair);
    box-shadow: none;
    font-family: var(--gx-font);
    font-size: 15px;
    font-weight: 500;
    color: var(--gx-ac-slate-700);
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .ds-btn-cancel:hover {
    background: var(--gx-hover-soft);
  }

  .ds-btn-done {
    height: 38px;
    padding: 0 18px;
    border-radius: 8px;
    background: var(--gx-org-primary-500);
    border: none;
    box-shadow: none;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-family: var(--gx-font);
    font-size: 15px;
    font-weight: 600;
    color: #fff;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .ds-btn-done:hover:not(:disabled) {
    background: var(--gx-org-primary-500-hover);
  }

  .ds-btn-done:disabled {
    background: var(--gx-org-primary-500);
    opacity: 0.5;
    cursor: not-allowed;
  }

  .ds-discard {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
  }

  .ds-discard-text {
    font-family: var(--gx-font);
    font-size: 15px;
    font-weight: 600;
    color: var(--gx-slate-900);
  }

  .ds-discard-actions {
    display: flex;
    gap: 12px;
  }

  .ds-btn-discard {
    height: 38px;
    padding: 0 18px;
    border-radius: 8px;
    background: var(--gx-org-danger);
    border: none;
    box-shadow: none;
    font-family: var(--gx-font);
    font-size: 15px;
    font-weight: 600;
    color: #fff;
    cursor: pointer;
    transition: filter 120ms ease;
  }

  .ds-btn-discard:hover {
    filter: brightness(0.94);
  }
</style>
