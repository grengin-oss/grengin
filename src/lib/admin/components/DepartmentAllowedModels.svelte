<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import type { Department } from "../types.js";
  import { departmentsStore } from "../stores/index.js";
  import { toast } from "../../components/Toaster.svelte";
  import { ApiError } from "../../api/client.js";
  import { getLocalizedError } from "../../utils/errorLocalization.js";
  import { _ } from "svelte-i18n";
  import { getModels, type ModelsResponse } from "../../api/models.js";
  import { updateDepartmentAllowedModels } from "../../api/admin/departments.js";
  import LoadingSpinner from "./LoadingSpinner.svelte";
  import Modal from "./Modal.svelte";

  interface Props {
    department: Department;
    /** When false, hide edit UI (typically same permission as budget allocation). */
    canEditModels?: boolean;
  }

  let { department, canEditModels = true }: Props = $props();

  let showEditModal = $state(false);
  let isSubmitting = $state(false);
  let isLoadingModels = $state(false);
  let isLoadingAllowedModels = $state(false);
  let modelsResponse = $state<ModelsResponse | null>(null);
  let selectedAllowedModels = $state<Array<{ model: string; provider: string }>>([]);
  let requestedDepartmentId = $state<string | null>(null);
  let fetchedCatalog = $state(false);
  const selectedDepartment = $derived($departmentsStore.selectedDepartment?.id === department.id
    ? $departmentsStore.selectedDepartment
    : null);
  const resolvedAllowedModels = $derived(selectedDepartment?.allowed_models ?? null);
  const groupedAllowedModels = $derived.by(() => {
    const grouped = new Map<string, string[]>();
    for (const item of resolvedAllowedModels ?? []) {
      const existing = grouped.get(item.provider) ?? [];
      existing.push(item.model);
      grouped.set(item.provider, existing);
    }
    return Array.from(grouped.entries()).map(([provider, models]) => ({ provider, models }));
  });

  $effect(() => {
    if (!showEditModal) {
      selectedAllowedModels = resolvedAllowedModels ? [...resolvedAllowedModels] : [];
    }
  });

  $effect(() => {
    if (!fetchedCatalog) {
      fetchedCatalog = true;
      void fetchModels();
    }
  });

  $effect(() => {
    if (requestedDepartmentId === department.id) return;
    requestedDepartmentId = department.id;
    isLoadingAllowedModels = true;
    void departmentsStore.fetchDepartment(department.id).finally(() => {
      isLoadingAllowedModels = false;
    });
  });

  async function fetchModels() {
    isLoadingModels = true;
    try {
      modelsResponse = await getModels();
    } catch (error) {
      const errorMessage = error instanceof ApiError
        ? getLocalizedError(error, 'description', $_)
        : $_('admin.departments.allowedModels.failedToLoadModelsCatalog');
      toast.error(errorMessage);
    } finally {
      isLoadingModels = false;
    }
  }

  function startEditing() {
    if (!canEditModels) return;
    selectedAllowedModels = resolvedAllowedModels ? [...resolvedAllowedModels] : [];
    showEditModal = true;
  }

  function cancelEditing() {
    selectedAllowedModels = selectedDepartment?.allowed_models
      ? [...selectedDepartment.allowed_models]
      : (department.allowed_models ? [...department.allowed_models] : []);
    showEditModal = false;
  }

  function toggleAllowedModel(provider: string, model: string) {
    const exists = selectedAllowedModels.some((entry) => entry.provider === provider && entry.model === model);
    selectedAllowedModels = exists
      ? selectedAllowedModels.filter((entry) => !(entry.provider === provider && entry.model === model))
      : [...selectedAllowedModels, { provider, model }];
  }

  function isAllowedModel(provider: string, model: string) {
    return selectedAllowedModels.some((entry) => entry.provider === provider && entry.model === model);
  }

  function selectAllModels() {
    if (!modelsResponse?.providers) return;
    selectedAllowedModels = modelsResponse.providers.flatMap((provider) =>
      provider.models.map((model) => ({ provider: provider.key, model: model.key }))
    );
  }

  function clearAllModels() {
    selectedAllowedModels = [];
  }

  function selectAllForProvider(providerKey: string) {
    const provider = modelsResponse?.providers.find((item) => item.key === providerKey);
    if (!provider) return;

    const withoutProvider = selectedAllowedModels.filter((entry) => entry.provider !== providerKey);
    const providerModels = provider.models.map((model) => ({ provider: provider.key, model: model.key }));
    selectedAllowedModels = [...withoutProvider, ...providerModels];
  }

  function clearAllForProvider(providerKey: string) {
    selectedAllowedModels = selectedAllowedModels.filter((entry) => entry.provider !== providerKey);
  }

  async function saveAllowedModels() {
    isSubmitting = true;
    try {
      await updateDepartmentAllowedModels(
        department.id,
        selectedAllowedModels
      );
      await departmentsStore.fetchDepartment(department.id);
      toast.success($_('admin.departments.allowedModels.updatedSuccess'));
      showEditModal = false;
    } catch (error) {
      const errorMessage = error instanceof ApiError
        ? getLocalizedError(error, "description", $_)
        : $_('admin.departments.allowedModels.updateFailed');
      toast.error(errorMessage);
    } finally {
      isSubmitting = false;
    }
  }
</script>

<div class="section">
  <div class="section-header">
    <h3>{$_('admin.departments.allowedModels.title')}</h3>
    {#if canEditModels}
      <button type="button" class="btn-secondary" onclick={startEditing}>{$_('admin.departments.allowedModels.editModels')}</button>
    {/if}
  </div>

  <div class="models-view">
    {#if isLoadingAllowedModels}
      <div class="models-loading-state">
        <LoadingSpinner size="md" text={$_('admin.departments.allowedModels.loadingSelectedModels')} />
      </div>
    {:else if resolvedAllowedModels === null || (resolvedAllowedModels?.length ?? 0) === 0}
      <p class="models-summary">{$_('admin.departments.allowedModels.allModelsAllowed')}</p>
    {:else}
      <p class="models-summary">{$_('admin.departments.allowedModels.modelsAllowedCount', { values: { count: resolvedAllowedModels?.length ?? 0 } })}</p>
      <div class="allowed-models-list">
        {#each groupedAllowedModels as group}
          <div class="allowed-provider-group">
            <div class="allowed-provider-title">{group.provider}</div>
            <div class="allowed-model-chips">
              {#each group.models as model}
                <span class="allowed-model-chip">{model}</span>
              {/each}
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>

{#if showEditModal}
  <Modal
    isOpen={showEditModal}
    onclose={cancelEditing}
    title={$_('admin.departments.allowedModels.editModalTitle')}
    subtitle={department.name}
    variant="organization"
  >
    {#snippet headerIcon()}
      <span class="am-hicon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 3 4 7l8 4 8-4-8-4Z" />
          <path d="M4 12l8 4 8-4" />
          <path d="M4 16.5l8 4 8-4" />
        </svg>
      </span>
    {/snippet}

    <div class="am-form">
      <div class="am-top">
        <p class="am-hint">{$_('admin.departments.allowedModels.hintUncheckedAllowsAll')}</p>
        <div class="am-bulk">
          <button type="button" class="am-chip-btn" onclick={selectAllModels} disabled={isSubmitting || isLoadingModels}>
            {$_('admin.departments.allowedModels.selectAll')}
          </button>
          <button type="button" class="am-chip-btn am-chip-btn--danger" onclick={clearAllModels} disabled={isSubmitting || isLoadingModels}>
            {$_('admin.departments.allowedModels.clear')}
          </button>
        </div>
      </div>

      <div class="am-list">
        {#if isLoadingModels}
          <div class="am-state">
            <LoadingSpinner size="md" text={$_('admin.departments.allowedModels.loadingModelsCatalog')} />
          </div>
        {:else if modelsResponse?.providers?.length}
          {#each modelsResponse.providers as provider}
            <div class="am-provider">
              <div class="am-provider__head">
                <span class="am-provider__name">{provider.name}</span>
                <div class="am-provider__actions">
                  <button
                    type="button"
                    class="am-link"
                    onclick={() => selectAllForProvider(provider.key)}
                    disabled={isSubmitting}
                  >
                    {$_('admin.departments.allowedModels.selectAll')}
                  </button>
                  <span class="am-link__sep" aria-hidden="true"></span>
                  <button
                    type="button"
                    class="am-link"
                    onclick={() => clearAllForProvider(provider.key)}
                    disabled={isSubmitting}
                  >
                    {$_('admin.departments.allowedModels.clear')}
                  </button>
                </div>
              </div>
              <div class="am-chips">
                {#each provider.models as model}
                  <label class="am-chip" class:am-chip--on={isAllowedModel(provider.key, model.key)}>
                    <input
                      type="checkbox"
                      checked={isAllowedModel(provider.key, model.key)}
                      onchange={() => toggleAllowedModel(provider.key, model.key)}
                      disabled={isSubmitting}
                    />
                    <span class="am-chip__box" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                    </span>
                    <span class="am-chip__label">{model.name}</span>
                  </label>
                {/each}
              </div>
            </div>
          {/each}
        {:else}
          <div class="am-empty">{$_('admin.departments.allowedModels.noModelsAvailable')}</div>
        {/if}
      </div>

      <div class="am-actions">
        <button type="button" class="am-btn am-btn--ghost" onclick={cancelEditing} disabled={isSubmitting}>
          {$_('common.cancel')}
        </button>
        <button type="button" class="am-btn am-btn--primary" onclick={saveAllowedModels} disabled={isSubmitting}>
          {isSubmitting ? $_('admin.common.saving') : $_('common.save')}
        </button>
      </div>
    </div>
  </Modal>
{/if}

<style>
  /* app.css gives every button backdrop-filter: blur(); on the flat
     Organization surfaces that repaints the 1px hairlines behind them
     (the tab-row ring, the tree's branch rails), so switch it off. */
  button {
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }

  .section {
    border-radius: 12px;
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    padding: 20px;
    display: flex;
    flex-direction: column;
    gap: 16px;
    align-self: stretch;
    font-family: var(--gx-font);
  }

  .section-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
  }

  .section-header h3 {
    margin: 0;
    font-weight: 700;
    font-size: 14px;
    line-height: 100%;
    color: var(--gx-slate-900);
  }

  .models-summary {
    color: var(--gx-slate-500);
    font-size: 13px;
    font-weight: 400;
    line-height: 100%;
    margin: 0;
  }

  .models-loading-state {
    padding: 12px 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .allowed-models-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 10px;
  }

  .allowed-provider-group {
    background: var(--button-bg);
    border-radius: var(--radius-sm);
    padding: 10px;
  }

  .allowed-provider-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.4px;
    margin-bottom: 8px;
  }

  .allowed-model-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .allowed-model-chip {
    display: inline-flex;
    align-items: center;
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    background: var(--btn-quaternary);
    color: var(--text-primary);
    font-size: 12px;
  }

  /* Card header action follows the Organization design's secondary button. */
  .section-header .btn-secondary {
    height: 33px;
    padding: 0 14px;
    border: 0;
    border-radius: 8px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 13px;
    font-weight: 600;
    color: var(--gx-slate-500);
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .section-header .btn-secondary:hover {
    background: var(--gx-org-track);
    transform: none;
  }

  /* ===== Edit allowed models modal (redesigned — Organization card) ===== */
  .am-hicon {
    width: 36px;
    height: 36px;
    border-radius: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--gx-org-primary-100);
    color: var(--gx-org-primary-500);
    flex-shrink: 0;
  }

  .am-hicon svg {
    width: 19px;
    height: 19px;
  }

  .am-form {
    display: flex;
    flex-direction: column;
    gap: 16px;
    font-family: var(--gx-font);
    min-height: 0;
  }

  .am-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .am-hint {
    margin: 0;
    flex: 1;
    min-width: 150px;
    font-size: 12.5px;
    line-height: 1.4;
    color: var(--gx-slate-500);
  }

  .am-bulk {
    display: flex;
    gap: 8px;
    flex-shrink: 0;
  }

  .am-chip-btn {
    height: 30px;
    padding: 0 12px;
    border: 0;
    border-radius: 8px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    font-family: inherit;
    font-size: 12px;
    font-weight: 600;
    color: var(--gx-slate-500);
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 120ms ease;
  }

  .am-chip-btn:hover:not(:disabled) {
    background: var(--gx-org-track);
  }

  .am-chip-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .am-chip-btn--danger {
    color: var(--gx-org-danger);
    box-shadow: inset 0 0 0 1px
      color-mix(in oklch, var(--gx-org-danger) 32%, var(--gx-hair));
  }

  .am-chip-btn--danger:hover:not(:disabled) {
    background: var(--gx-org-danger-bg);
  }

  .am-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
    max-height: min(48vh, 420px);
    overflow-y: auto;
    margin: 0 -4px;
    padding: 2px 4px;
  }

  .am-provider {
    border-radius: 12px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    padding: 12px;
  }

  .am-provider__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 10px;
  }

  .am-provider__name {
    font-size: 13px;
    font-weight: 700;
    color: var(--gx-slate-900);
  }

  .am-provider__actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .am-link {
    border: 0;
    background: transparent;
    padding: 0;
    cursor: pointer;
    font-family: inherit;
    font-size: 12px;
    font-weight: 600;
    color: var(--gx-org-brand);
  }

  .am-link:hover:not(:disabled) {
    text-decoration: underline;
  }

  .am-link:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .am-link__sep {
    width: 1px;
    height: 12px;
    background: var(--gx-hair);
  }

  .am-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .am-chip {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 7px 11px 7px 9px;
    border-radius: 9px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    cursor: pointer;
    font-size: 13px;
    color: var(--gx-slate-900);
    transition:
      background-color 120ms ease,
      box-shadow 120ms ease;
  }

  .am-chip:hover {
    background: var(--gx-org-track);
  }

  .am-chip input {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
    border: 0;
  }

  .am-chip__box {
    width: 16px;
    height: 16px;
    border-radius: 5px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1.5px var(--gx-hair);
    color: #fff;
    transition:
      background-color 120ms ease,
      box-shadow 120ms ease;
  }

  .am-chip__box svg {
    width: 11px;
    height: 11px;
    opacity: 0;
    transition: opacity 120ms ease;
  }

  .am-chip--on {
    background: color-mix(in oklch, var(--gx-org-brand) 8%, var(--gx-card));
    box-shadow: inset 0 0 0 1.5px var(--gx-org-brand);
  }

  .am-chip--on .am-chip__box {
    background: var(--gx-org-brand);
    box-shadow: inset 0 0 0 1.5px var(--gx-org-brand);
  }

  .am-chip--on .am-chip__box svg {
    opacity: 1;
  }

  .am-chip:has(input:focus-visible) {
    outline: 2px solid var(--gx-org-brand);
    outline-offset: 2px;
  }

  .am-state,
  .am-empty {
    padding: 28px 16px;
    text-align: center;
    color: var(--gx-slate-500);
    font-size: 13px;
  }

  .am-empty {
    border-radius: 12px;
    background: var(--gx-org-track);
  }

  .am-actions {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
    margin: 2px -24px 0;
    padding: 18px 24px 0;
    border-top: 1px solid var(--gx-hair);
  }

  .am-btn {
    height: 38px;
    padding: 0 18px;
    border: 0;
    border-radius: 10px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-family: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 120ms ease;
  }

  .am-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .am-btn--ghost {
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    color: var(--gx-slate-500);
  }

  .am-btn--ghost:hover:not(:disabled) {
    background: var(--gx-org-track);
  }

  .am-btn--primary {
    background: var(--gx-org-brand);
    color: #fff;
  }

  .am-btn--primary:hover:not(:disabled) {
    background: var(--gx-org-brand-hover);
  }
</style>
