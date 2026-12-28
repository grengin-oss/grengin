<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import { untrack } from "svelte";
  import type { Department, BudgetPeriod, BudgetOverview, ActionOnExceed } from "../types.js";
  import { departmentsStore } from "../stores/index.js";
  import { toast } from "../../components/Toaster.svelte";
  import { ApiError } from "../../api/client.js";
  import { getLocalizedError } from "../../utils/errorLocalization.js";
  import { _ } from "svelte-i18n";
  import { getBudgetOverview } from "../../api/admin/departments.js";
  import LoadingSpinner from "./LoadingSpinner.svelte";
  import DepartmentAllowedModels from "./DepartmentAllowedModels.svelte";
  import Modal from "./Modal.svelte";
  
  interface Props {
    department: Department;
    canEditBudget?: boolean;
  }
  
  let { department, canEditBudget = true }: Props = $props();
  
  let isEditingBudget = $state(false);
  let budgetAmount = $state(untrack(() => department.budget_allocated));
  let budgetPeriod = $state<BudgetPeriod>(untrack(() => department.budget_period));
  let actionOnExceed = $state<ActionOnExceed>(
    untrack(() => department.action_on_exceed || 'warn'),
  );
  let isSubmitting = $state(false);
  let budgetOverview = $state<BudgetOverview | null>(null);
  let isLoadingOverview = $state(false);
  let showSaveBudgetConfirmation = $state(false);
  
  // Reactively fetch budget overview whenever department changes
  $effect(() => {
    isEditingBudget = false;
    showSaveBudgetConfirmation = false;
    fetchBudgetOverview();
  });
   
  async function fetchBudgetOverview() {
    isLoadingOverview = true;
    try {
      budgetOverview = await getBudgetOverview(department.id);
    } catch (error) {
      const errorMessage = error instanceof ApiError 
        ? getLocalizedError(error, 'description', $_) 
        : $_('admin.departments.failedToLoadBudget');
      toast.error(errorMessage);
    } finally {
      isLoadingOverview = false;
    }
  }
  
  const usagePercent = $derived(
    budgetOverview && budgetOverview.budget_allocated > 0 
      ? (budgetOverview.budget_used / budgetOverview.budget_allocated) * 100 
      : 0
  );
  
  const usageTotalPercent = $derived(
    budgetOverview && budgetOverview.budget_allocated > 0 
      ? (budgetOverview.budget_used_total / budgetOverview.budget_allocated) * 100 
      : 0
  );
  
  const availablePercent = $derived(
    budgetOverview && budgetOverview.budget_allocated > 0 
      ? (budgetOverview.budget_available / budgetOverview.budget_allocated) * 100 
      : 0
  );
  
  const distributedPercent = $derived(
    budgetOverview && budgetOverview.budget_allocated > 0 
      ? (budgetOverview.budget_distributed / budgetOverview.budget_allocated) * 100 
      : 0
  );
  
  // Helper to get status color classes based on usage percentage
  const getUsageColorClass = (percent: number) => {
    if (percent >= 80) return 'danger';
    if (percent >= 60) return 'warning';
    return 'ok';
  };
  
  function startEditing() {
    if (!canEditBudget) return;
    // Use budgetOverview data if available (most recent), otherwise fall back to department data
    if (budgetOverview) {
      budgetAmount = budgetOverview.budget_allocated;
      budgetPeriod = budgetOverview.period;
    } else {
      budgetAmount = department.budget_allocated;
      budgetPeriod = department.budget_period;
    }
    actionOnExceed = department.action_on_exceed || 'warn';
    isEditingBudget = true;
  }
  
  function cancelEditing() {
    isEditingBudget = false;
    showSaveBudgetConfirmation = false;
  }
  
  function saveBudget() {
    if (budgetAmount < 0) {
      toast.error($_('admin.departments.budgetMustBePositive'));
      return;
    }
    
    if (budgetOverview && budgetAmount < budgetOverview.budget_distributed) {
      toast.error($_('admin.departments.budgetCannotBeLessThanDistributed'));
      return;
    }
    
    // Show confirmation UI
    showSaveBudgetConfirmation = true;
  }
  
  function cancelSaveConfirmation() {
    showSaveBudgetConfirmation = false;
  }
  
  async function confirmSave() {
    isSubmitting = true;
    try {
      await departmentsStore.setBudget(department.id, {
        budget_allocated: budgetAmount,
        budget_period: budgetPeriod,
        action_on_exceed: actionOnExceed,
      });
      toast.success($_('admin.departments.budgetUpdated'));
      isEditingBudget = false;
      showSaveBudgetConfirmation = false;
    } catch (error) {
      const errorMessage = error instanceof ApiError 
        ? getLocalizedError(error, 'description', $_) 
        : $_('admin.departments.failedToUpdateBudget');
      toast.error(errorMessage);
    } finally {
      isSubmitting = false;
    }
  }
  
  function formatCurrency(amount: number): string {
    return `$${amount.toFixed(2)}`;
  }
</script>

<div class="budget-management">
  <div class="panel-header">
    <span class="panel-title">{$_('admin.departments.budgetOverview')}</span>
    {#if !isEditingBudget && canEditBudget}
      <button type="button" class="btn-secondary" onclick={startEditing}>
        {$_('admin.departments.editBudget')}
      </button>
    {/if}
  </div>

  {#if isLoadingOverview}
    <div class="budget-state">
      <LoadingSpinner size="md" text={$_('admin.departments.loadingBudgets')} />
    </div>
  {:else if budgetOverview}
    <div class="budget-kpis">
      <div class="kpi-budget">
        <span class="kpi-budget__label">{$_('admin.departments.budgetAllocated')}</span>
        <span class="kpi-budget__value">{formatCurrency(budgetOverview.budget_allocated)}</span>
        <span class="kpi-budget__unit">
          {$_('admin.departments.budgetPer')} {$_(`admin.departments.budgetPeriods.${budgetOverview.period}`)}
        </span>
      </div>
      <div class="kpi-budget">
        <span class="kpi-budget__label">{$_('admin.departments.budgetUsedDirect')}</span>
        <span class="kpi-budget__value {getUsageColorClass(usagePercent)}">
          {formatCurrency(budgetOverview.budget_used)}
        </span>
        <span class="kpi-budget__unit">{usagePercent.toFixed(1)}%</span>
      </div>
      <div class="kpi-budget">
        <span class="kpi-budget__label">{$_('admin.departments.budgetUsedTotal')}</span>
        <span class="kpi-budget__value {getUsageColorClass(usageTotalPercent)}">
          {formatCurrency(budgetOverview.budget_used_total)}
        </span>
        <span class="kpi-budget__unit">{usageTotalPercent.toFixed(1)}%</span>
      </div>
      <div class="kpi-budget">
        <span class="kpi-budget__label">{$_('admin.departments.budgetDistributed')}</span>
        <span class="kpi-budget__value">{formatCurrency(budgetOverview.budget_distributed)}</span>
        <span class="kpi-budget__unit">{distributedPercent.toFixed(1)}%</span>
      </div>
      <div class="kpi-budget">
        <span
          class="kpi-budget__label"
          title={$_('admin.departments.budgetAvailableTooltip')}
        >{$_('admin.departments.budgetAvailable')}</span>
        <span class="kpi-budget__value positive">{formatCurrency(budgetOverview.budget_available)}</span>
        <span class="kpi-budget__unit">{availablePercent.toFixed(1)}%</span>
      </div>
    </div>

    <div class="budget-meta">
      <span class="budget-period">
        {$_('admin.departments.budgetPeriodLabel')}:
        {new Date(budgetOverview.period_start).toLocaleDateString()}
        &mdash;
        {new Date(budgetOverview.period_end).toLocaleDateString()}
      </span>
      {#if department.action_on_exceed}
        <span
          class="exceed-badge"
          class:exceed-badge--block={department.action_on_exceed === 'block'}
        >
          {$_('admin.departments.actionOnExceed')}:
          {department.action_on_exceed === 'warn'
            ? $_('admin.departments.actionOnExceedWarn')
            : $_('admin.departments.actionOnExceedBlock')}
        </span>
      {/if}
    </div>

    <div
      class="progress-stack"
      role="img"
      aria-label={$_('admin.departments.progressBarTooltipUsedDirect', {
        values: {
          amount: formatCurrency(budgetOverview.budget_used),
          percent: usagePercent.toFixed(1),
        },
      })}
    >
      <span
        class="progress-stack__used"
        style="width: {Math.min(usagePercent, 100)}%"
        title={$_('admin.departments.progressBarTooltipUsedDirect', {
          values: {
            amount: formatCurrency(budgetOverview.budget_used),
            percent: usagePercent.toFixed(1),
          },
        })}
      ></span>
      <span
        class="progress-stack__dist"
        style="width: {Math.max(0, Math.min(distributedPercent, 100 - usagePercent))}%"
        title={$_('admin.departments.progressBarTooltipDistributed', {
          values: { amount: formatCurrency(budgetOverview.budget_distributed) },
        })}
      ></span>
    </div>

    <div class="legend">
      <span class="legend-item">
        <span class="legend-dot legend-dot--used"></span>
        <span class="legend-label">{$_('admin.departments.legendUsedDirect')}</span>
      </span>
      <span class="legend-item">
        <span class="legend-dot legend-dot--dist"></span>
        <span class="legend-label">{$_('admin.departments.legendDistributed')}</span>
      </span>
      <span class="legend-item">
        <span class="legend-dot legend-dot--avail"></span>
        <span class="legend-label">{$_('admin.departments.legendAvailable')}</span>
      </span>
    </div>
  {:else}
    <div class="budget-state">
      <p>{$_('admin.departments.noBudgetData')}</p>
    </div>
  {/if}

  {#if budgetOverview && budgetOverview.sub_department_budgets.length > 0}
    <div class="card-block">
      <span class="panel-title">{$_('admin.departments.childBudgets')}</span>
      {#each budgetOverview.sub_department_budgets as subDept (subDept.name)}
        {@const subDeptPercent = subDept.allocated > 0 ? (subDept.used / subDept.allocated) * 100 : 0}
        <div class="subdept-row">
          <div class="subdept-text">
            <span class="subdept-name">{subDept.name}</span>
            <span class="subdept-alloc">{formatCurrency(subDept.allocated)}</span>
          </div>
          <div class="subdept-meter">
            <span class="meter-track">
              <span
                class="meter-fill {getUsageColorClass(subDeptPercent)}"
                style="width: {Math.min(subDeptPercent, 100)}%"
              ></span>
            </span>
            <span class="subdept-value">
              {formatCurrency(subDept.used)} &middot; {subDeptPercent.toFixed(1)}%
            </span>
          </div>
        </div>
      {/each}
    </div>
  {/if}

  <DepartmentAllowedModels {department} canEditModels={canEditBudget} />

  {#if isEditingBudget}
    <Modal
      isOpen={isEditingBudget}
      onclose={cancelEditing}
      title={$_('admin.departments.editBudget')}
      subtitle={department.name}
      variant="organization"
    >
      {#snippet headerIcon()}
        <span class="bm-hicon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 8a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2" />
            <path d="M3 8v9a2 2 0 0 0 2 2h13a1.5 1.5 0 0 0 1.5-1.5V11A1.5 1.5 0 0 0 18 9.5H5A2 2 0 0 1 3 8Z" />
            <circle cx="16.5" cy="13.5" r="1.1" fill="currentColor" stroke="none" />
          </svg>
        </span>
      {/snippet}

      <div class="bm-form">
        {#if !showSaveBudgetConfirmation}
          <div class="bm-field">
            <label class="bm-label" for="budget-amount">{$_('admin.departments.budgetAmount')}</label>
            <div class="bm-amount">
              <span class="bm-amount__sym" aria-hidden="true">$</span>
              <input
                id="budget-amount"
                class="bm-amount__input"
                type="number"
                step="0.01"
                min="0"
                inputmode="decimal"
                bind:value={budgetAmount}
                disabled={isSubmitting}
              />
              <span class="bm-amount__suffix">/ {$_(`admin.departments.budgetPeriods.${budgetPeriod}`)}</span>
            </div>
          </div>

          <div class="bm-field">
            <label class="bm-label" for="budget-period">{$_('admin.departments.budgetPeriod')}</label>
            <div class="bm-select">
              <select id="budget-period" bind:value={budgetPeriod} disabled={isSubmitting}>
                <option value="daily">{$_('admin.departments.budgetPeriods.daily')}</option>
                <option value="weekly">{$_('admin.departments.budgetPeriods.weekly')}</option>
                <option value="monthly">{$_('admin.departments.budgetPeriods.monthly')}</option>
                <option value="quarterly">{$_('admin.departments.budgetPeriods.quarterly')}</option>
                <option value="yearly">{$_('admin.departments.budgetPeriods.yearly')}</option>
              </select>
              <span class="bm-select__chev" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9" /></svg>
              </span>
            </div>
          </div>

          <div class="bm-field">
            <span class="bm-label">{$_('admin.departments.actionOnExceed')}</span>
            <div class="bm-opts" role="group" aria-label={$_('admin.departments.actionOnExceed')}>
              <button
                type="button"
                class="bm-opt bm-opt--warn"
                class:bm-opt--active={actionOnExceed === 'warn'}
                aria-pressed={actionOnExceed === 'warn'}
                onclick={() => (actionOnExceed = 'warn')}
                disabled={isSubmitting}
              >
                <span class="bm-opt__icon bm-opt__icon--warn" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>
                </span>
                <span class="bm-opt__title">{$_('admin.departments.actionOnExceedWarn')}</span>
                <span class="bm-opt__check" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                </span>
              </button>
              <button
                type="button"
                class="bm-opt bm-opt--block"
                class:bm-opt--active={actionOnExceed === 'block'}
                aria-pressed={actionOnExceed === 'block'}
                onclick={() => (actionOnExceed = 'block')}
                disabled={isSubmitting}
              >
                <span class="bm-opt__icon bm-opt__icon--block" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><line x1="5.64" y1="5.64" x2="18.36" y2="18.36" /></svg>
                </span>
                <span class="bm-opt__title">{$_('admin.departments.actionOnExceedBlock')}</span>
                <span class="bm-opt__check" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                </span>
              </button>
            </div>
          </div>

          <div class="bm-actions">
            <button class="bm-btn bm-btn--ghost" onclick={cancelEditing} disabled={isSubmitting}>
              {$_('common.cancel')}
            </button>
            <button class="bm-btn bm-btn--primary" onclick={saveBudget} disabled={isSubmitting}>
              {$_('admin.departments.saveBudget')}
            </button>
          </div>
        {:else}
          <div class="bm-confirm">
            <h4 class="bm-confirm__title">{$_('admin.departments.confirmBudgetUpdate')}</h4>
            <p class="bm-confirm__msg">{$_('admin.departments.confirmBudgetMessage')}</p>
            <div class="bm-summary">
              <div class="bm-summary__row">
                <span class="bm-summary__k">{$_('admin.departments.budgetAmount')}</span>
                <span class="bm-summary__v">{formatCurrency(budgetAmount)} / {$_(`admin.departments.budgetPeriods.${budgetPeriod}`)}</span>
              </div>
              <div class="bm-summary__row">
                <span class="bm-summary__k">{$_('admin.departments.actionOnExceed')}</span>
                <span class="bm-summary__v">{actionOnExceed === 'warn' ? $_('admin.departments.actionOnExceedWarn') : $_('admin.departments.actionOnExceedBlock')}</span>
              </div>
            </div>
          </div>

          <div class="bm-actions">
            <button class="bm-btn bm-btn--ghost" onclick={cancelSaveConfirmation} disabled={isSubmitting}>
              {$_('common.cancel')}
            </button>
            <button class="bm-btn bm-btn--danger" onclick={confirmSave} disabled={isSubmitting}>
              {isSubmitting ? $_('admin.common.saving') : $_('admin.departments.confirmAndSave')}
            </button>
          </div>
        {/if}
      </div>
    </Modal>
  {/if}
</div>

<style>
  /* app.css gives every button backdrop-filter: blur(); on the flat
     Organization surfaces that repaints the 1px hairlines behind them
     (the tab-row ring, the tree's branch rails), so switch it off. */
  button {
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }

  .budget-management {
    display: flex;
    flex-direction: column;
    gap: 20px;
    align-self: stretch;
    width: 100%;
    font-family: var(--gx-font);
  }

  .panel-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    align-self: stretch;
    gap: 12px;
  }

  .panel-title {
    font-weight: 700;
    font-size: 14px;
    line-height: 100%;
    color: var(--gx-slate-900);
  }

  .btn-secondary {
    height: 33px;
    border: 0;
    border-radius: 8px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    padding: 0 14px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    font-family: inherit;
    font-weight: 600;
    font-size: 13px;
    color: var(--gx-slate-500);
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .btn-secondary:hover:not(:disabled) {
    background: var(--gx-org-track);
    transform: none;
  }

  .budget-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 40px 20px;
    align-self: stretch;
  }

  .budget-state p {
    margin: 0;
    font-size: 13px;
    color: var(--gx-slate-500);
  }

  /* ---------------- KPI cards ---------------- */
  .budget-kpis {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 16px;
    align-self: stretch;
  }

  .kpi-budget {
    min-height: 99px;
    border-radius: 12px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 16px;
    align-items: flex-start;
    justify-content: center;
  }

  .kpi-budget__label {
    font-weight: 700;
    font-size: 11px;
    line-height: 100%;
    letter-spacing: 0.4px;
    text-transform: uppercase;
    color: var(--gx-slate-400);
  }

  .kpi-budget__value {
    font-weight: 700;
    font-size: 24px;
    line-height: 100%;
    color: var(--gx-slate-900);
    white-space: nowrap;
  }

  .kpi-budget__value.positive {
    color: var(--gx-an-green);
  }

  .kpi-budget__value.warning {
    color: var(--gx-org-warn);
  }

  .kpi-budget__value.danger {
    color: var(--gx-org-danger);
  }

  .kpi-budget__unit {
    font-weight: 400;
    font-size: 12px;
    line-height: 100%;
    color: var(--gx-slate-500);
    white-space: nowrap;
  }

  /* ---------------- period + progress ---------------- */
  .budget-meta {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    align-self: stretch;
  }

  .budget-period {
    font-weight: 400;
    font-size: 12px;
    line-height: 100%;
    color: var(--gx-slate-400);
  }

  .exceed-badge {
    display: inline-flex;
    align-items: center;
    height: 22px;
    padding: 0 10px;
    border-radius: 6px;
    background: var(--gx-amber-soft);
    color: var(--gx-amber);
    font-size: 11px;
    font-weight: 600;
  }

  .exceed-badge--block {
    background: var(--gx-org-danger-bg);
    color: var(--gx-org-danger);
  }

  .progress-stack {
    height: 10px;
    overflow: hidden;
    border-radius: 5px;
    background: var(--gx-org-track);
    display: flex;
    align-self: stretch;
    flex-shrink: 0;
  }

  .progress-stack__used {
    background: var(--gx-an-green);
    flex-shrink: 0;
  }

  .progress-stack__dist {
    background: var(--gx-nav-accent);
    flex-shrink: 0;
  }

  .legend {
    display: flex;
    gap: 24px;
    align-items: center;
    align-self: stretch;
    flex-wrap: wrap;
  }

  .legend-item {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .legend-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .legend-dot--used {
    background: var(--gx-an-green);
  }

  .legend-dot--dist {
    background: var(--gx-nav-accent);
  }

  .legend-dot--avail {
    background: var(--gx-hair);
  }

  .legend-label {
    font-weight: 400;
    font-size: 12px;
    line-height: 100%;
    color: var(--gx-slate-500);
    white-space: nowrap;
  }

  /* ---------------- sub-department budgets ---------------- */
  .card-block {
    border-radius: 12px;
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 20px;
    align-items: flex-start;
    align-self: stretch;
  }

  .subdept-row {
    min-height: 58px;
    border-radius: 8px;
    background: var(--gx-org-track);
    display: flex;
    padding: 12px;
    gap: 12px;
    justify-content: space-between;
    align-items: center;
    align-self: stretch;
    flex-wrap: wrap;
  }

  .subdept-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .subdept-name {
    font-weight: 600;
    font-size: 13px;
    line-height: 100%;
    color: var(--gx-slate-900);
  }

  .subdept-alloc {
    font-weight: 400;
    font-size: 12px;
    line-height: 100%;
    color: var(--gx-slate-500);
  }

  .subdept-meter {
    display: flex;
    gap: 12px;
    align-items: center;
    flex-shrink: 0;
  }

  .meter-track {
    width: 120px;
    height: 6px;
    overflow: hidden;
    border-radius: 3px;
    background: var(--gx-hair);
    display: flex;
    flex-shrink: 0;
  }

  .meter-fill {
    background: var(--gx-an-green);
  }

  .meter-fill.warning {
    background: var(--gx-org-warn);
  }

  .meter-fill.danger {
    background: var(--gx-org-danger);
  }

  .subdept-value {
    font-weight: 600;
    font-size: 13px;
    line-height: 100%;
    color: var(--gx-slate-900);
    white-space: nowrap;
  }

  /* ---------------- edit budget modal (redesigned) ---------------- */
  .btn-secondary:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  /* header budget mark (sits in the organization-variant header) */
  .bm-hicon {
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

  .bm-hicon svg {
    width: 19px;
    height: 19px;
  }

  .bm-form {
    display: flex;
    flex-direction: column;
    gap: 18px;
    font-family: var(--gx-font);
  }

  .bm-field {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .bm-label {
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.01em;
    color: var(--gx-slate-500);
  }

  /* amount field with $ prefix and /period suffix */
  .bm-amount {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 50px;
    padding: 0 14px;
    border-radius: 12px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    transition: box-shadow 120ms ease;
  }

  .bm-amount:focus-within {
    box-shadow:
      inset 0 0 0 1.5px var(--gx-org-brand),
      0 0 0 3px color-mix(in oklch, var(--gx-org-brand) 16%, transparent);
  }

  .bm-amount__sym {
    font-size: 19px;
    font-weight: 700;
    color: var(--gx-slate-400);
    flex-shrink: 0;
  }

  /* The field's shell owns the border and focus ring (see .bm-amount), so the
     input itself is stripped of the global input chrome from app.css — its
     padding, radius, glass background, backdrop blur and brand-ring box-shadow
     — otherwise it paints a second box inside this one. */
  .bm-amount__input {
    flex: 1;
    min-width: 0;
    height: auto;
    padding: 0;
    border: 0;
    border-radius: 0;
    outline: 0;
    background: transparent;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    font-family: inherit;
    font-size: 22px;
    font-weight: 700;
    color: var(--gx-slate-900);
    -moz-appearance: textfield;
    appearance: textfield;
  }

  .bm-amount__input:focus {
    background: transparent;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }

  .bm-amount__input::-webkit-outer-spin-button,
  .bm-amount__input::-webkit-inner-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }

  .bm-amount__suffix {
    font-size: 13px;
    font-weight: 500;
    color: var(--gx-slate-400);
    white-space: nowrap;
    flex-shrink: 0;
  }

  /* period select with custom chevron */
  .bm-select {
    position: relative;
  }

  .bm-select select {
    width: 100%;
    height: 44px;
    padding: 0 40px 0 14px;
    border: 0;
    border-radius: 12px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    font-family: inherit;
    font-size: 14px;
    font-weight: 500;
    color: var(--gx-slate-900);
    appearance: none;
    -webkit-appearance: none;
    outline: 0;
    cursor: pointer;
  }

  /* Override app.css `select:focus` (glass background + brand-ring) for both
     mouse and keyboard focus, keeping the card flat with our own ring. */
  .bm-select select:focus {
    background: var(--gx-card);
    box-shadow:
      inset 0 0 0 1.5px var(--gx-org-brand),
      0 0 0 3px color-mix(in oklch, var(--gx-org-brand) 16%, transparent);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }

  .bm-select__chev {
    position: absolute;
    right: 13px;
    top: 50%;
    transform: translateY(-50%);
    display: flex;
    color: var(--gx-slate-400);
    pointer-events: none;
  }

  .bm-select__chev svg {
    width: 16px;
    height: 16px;
  }

  /* action-on-exceed toggle cards */
  .bm-opts {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }

  .bm-opt {
    position: relative;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px;
    border-radius: 12px;
    text-align: left;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    font-family: inherit;
    cursor: pointer;
    transition:
      background-color 120ms ease,
      box-shadow 120ms ease;
  }

  .bm-opt:hover:not(:disabled) {
    background: var(--gx-org-track);
  }

  .bm-opt:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .bm-opt__icon {
    width: 30px;
    height: 30px;
    border-radius: 8px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .bm-opt__icon svg {
    width: 16px;
    height: 16px;
  }

  .bm-opt__icon--warn {
    background: var(--gx-amber-soft);
    color: var(--gx-amber);
  }

  .bm-opt__icon--block {
    background: var(--gx-org-danger-bg);
    color: var(--gx-org-danger);
  }

  .bm-opt__title {
    font-size: 13px;
    font-weight: 600;
    color: var(--gx-slate-900);
  }

  .bm-opt__check {
    margin-left: auto;
    display: flex;
    opacity: 0;
    transform: scale(0.8);
    transition:
      opacity 120ms ease,
      transform 120ms ease;
  }

  .bm-opt__check svg {
    width: 15px;
    height: 15px;
  }

  .bm-opt--active .bm-opt__check {
    opacity: 1;
    transform: scale(1);
  }

  .bm-opt--warn.bm-opt--active {
    background: color-mix(in oklch, var(--gx-amber) 8%, var(--gx-card));
    box-shadow: inset 0 0 0 1.5px var(--gx-amber);
  }

  .bm-opt--warn.bm-opt--active .bm-opt__check {
    color: var(--gx-amber);
  }

  .bm-opt--block.bm-opt--active {
    background: var(--gx-org-danger-bg);
    box-shadow: inset 0 0 0 1.5px var(--gx-org-danger);
  }

  .bm-opt--block.bm-opt--active .bm-opt__check {
    color: var(--gx-org-danger);
  }

  /* footer actions — full-bleed divider inside the 24px org body */
  .bm-actions {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
    margin: 2px -24px 0;
    padding: 18px 24px 0;
    border-top: 1px solid var(--gx-hair);
  }

  .bm-btn {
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

  .bm-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .bm-btn--ghost {
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    color: var(--gx-slate-500);
  }

  .bm-btn--ghost:hover:not(:disabled) {
    background: var(--gx-org-track);
  }

  .bm-btn--primary {
    background: var(--gx-org-brand);
    color: #fff;
  }

  .bm-btn--primary:hover:not(:disabled) {
    background: var(--gx-org-brand-hover);
  }

  .bm-btn--danger {
    background: var(--gx-org-danger);
    color: #fff;
  }

  .bm-btn--danger:hover:not(:disabled) {
    background: var(--gx-org-danger-hover);
  }

  /* confirmation step */
  .bm-confirm {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .bm-confirm__title {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
    color: var(--gx-slate-900);
  }

  .bm-confirm__msg {
    margin: 0;
    font-size: 13px;
    line-height: 1.5;
    color: var(--gx-slate-500);
  }

  .bm-summary {
    display: flex;
    flex-direction: column;
    padding: 4px 14px;
    border-radius: 12px;
    background: var(--gx-org-track);
  }

  .bm-summary__row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 0;
    font-size: 13px;
  }

  .bm-summary__row + .bm-summary__row {
    border-top: 1px solid var(--gx-hair);
  }

  .bm-summary__k {
    color: var(--gx-slate-500);
  }

  .bm-summary__v {
    font-weight: 600;
    color: var(--gx-slate-900);
  }
</style>
