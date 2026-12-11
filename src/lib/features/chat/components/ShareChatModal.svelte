<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import { onMount } from 'svelte';
  import { _, locale } from 'svelte-i18n';
  import Modal from '$lib/admin/components/Modal.svelte';
  import { toast } from '../../../components/Toaster.svelte';
  import { copyToClipboard } from '../../../utils/markdown';
  import { ApiError } from '../../../api/client';
  import { getLocalizedError } from '../../../utils/errorLocalization';
  import { getDepartments } from '../../../api/admin/departments';
  import {
    listChatShares,
    createChatShare,
    updateChatShare,
    revokeChatShare,
  } from '../../../api/sharesApi';
  import {
    shareState,
    MAX_SHARES_PER_CHAT,
    type ChatShare,
    type ShareAccess,
  } from '../../../types/shares';

  interface Props {
    conversationId: string;
    conversationTitle?: string | null;
    onclose: () => void;
  }

  let { conversationId, conversationTitle = null, onclose }: Props = $props();

  let isOpen = $state(true);

  // --- data ---
  let shares = $state<ChatShare[]>([]);
  let loadingShares = $state(true);
  let loadError = $state(false);

  let departments = $state<{ id: string; name: string }[]>([]);
  let departmentNames = $derived(new Map(departments.map((d) => [d.id, d.name])));

  // The server is the sole authority on who may share (owner-only + the
  // `chats:share` grant) and enforces it on every create/update. The client does
  // NOT gate the UI on a local permission check: that grant is not always present
  // in the chat view's permissions payload, so gating here wrongly blocked owners
  // who can in fact share. The create form is always shown; a denied create
  // surfaces the server's precise error instead.

  // --- create form ---
  let newAccess = $state<ShareAccess>('organization');
  let selectedDeptIds = $state<string[]>([]);
  let notify = $state(false);
  let expiryEnabled = $state(false);
  let expiryValue = $state(''); // datetime-local string
  let createExpiryTouched = $state(false);
  let creating = $state(false);

  // Department notifications default on; organization notifications default off
  // (and need a Super Admin to enable).
  $effect(() => {
    notify = newAccess === 'department';
  });

  const activeShares = $derived(
    shares.filter((s) => shareState(s) !== 'revoked'),
  );
  const revokedShares = $derived(
    shares.filter((s) => shareState(s) === 'revoked'),
  );
  const atLimit = $derived(shares.length >= MAX_SHARES_PER_CHAT);

  const canSubmitCreate = $derived(
    !creating &&
      !atLimit &&
      (newAccess === 'organization' ||
        (newAccess === 'department' && selectedDeptIds.length > 0)),
  );

  // --- per-row edit / action state ---
  let editingId = $state<string | null>(null);
  let editExpiryEnabled = $state(false);
  let editExpiryValue = $state('');
  let editExpiryTouched = $state(false);
  let editRefreshSnapshot = $state(false);
  let savingEdit = $state(false);
  let confirmRevokeId = $state<string | null>(null);
  let busyRowId = $state<string | null>(null);

  onMount(() => {
    void loadShares();
    void loadDepartments();
  });

  async function loadShares() {
    loadingShares = true;
    loadError = false;
    try {
      shares = await listChatShares(conversationId);
    } catch (error) {
      loadError = true;
      reportError(error, 'chat.share.loadError');
    } finally {
      loadingShares = false;
    }
  }

  async function loadDepartments() {
    try {
      const res = await getDepartments();
      departments = res.departments.map((d) => ({ id: d.id, name: d.name }));
    } catch {
      // Non-fatal: the department picker degrades to "none available" and
      // organization scope still works.
      departments = [];
    }
  }

  function reportError(error: unknown, fallbackKey: string) {
    const message =
      error instanceof ApiError
        ? getLocalizedError(error, 'description', $_) || $_(fallbackKey)
        : $_(fallbackKey);
    toast.error(message);
  }

  // datetime-local <-> ISO helpers
  function toIso(local: string): string | undefined {
    if (!local) return undefined;
    const d = new Date(local);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }

  function toLocalInput(iso?: string | null): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    // Trim to minutes in the viewer's local time for the datetime-local input.
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function formatDate(iso: string | null): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    try {
      return d.toLocaleString($locale ?? undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
    } catch {
      return d.toLocaleString();
    }
  }

  function toggleDept(id: string) {
    selectedDeptIds = selectedDeptIds.includes(id)
      ? selectedDeptIds.filter((d) => d !== id)
      : [...selectedDeptIds, id];
  }

  async function handleCreate() {
    if (!canSubmitCreate) return;
    // A checked expiry with no date would otherwise create a link that never expires.
    if (expiryEnabled && !expiryValue) {
      createExpiryTouched = true;
      return;
    }
    creating = true;
    try {
      const share = await createChatShare(conversationId, {
        access: newAccess,
        ...(newAccess === 'department' ? { department_ids: selectedDeptIds } : {}),
        notify,
        ...(expiryEnabled ? { expires_at: toIso(expiryValue) } : {}),
      });
      // Prepend (newest first), replacing any entry the server may have merged.
      shares = [share, ...shares.filter((s) => s.id !== share.id)];
      toast.success($_('chat.share.createSuccess'));
      // Offer the fresh link right away.
      await copyLink(share, true);
      resetCreateForm();
    } catch (error) {
      reportError(error, 'chat.share.createError');
    } finally {
      creating = false;
    }
  }

  function resetCreateForm() {
    newAccess = 'organization';
    selectedDeptIds = [];
    expiryEnabled = false;
    expiryValue = '';
    createExpiryTouched = false;
  }

  async function copyLink(share: ChatShare, silentOnFail = false) {
    if (!share.share_url) return;
    const ok = await copyToClipboard(share.share_url);
    if (ok) {
      toast.success($_('chat.share.copied'));
    } else if (!silentOnFail) {
      toast.error($_('chat.share.copyError'));
    }
  }

  function startEdit(share: ChatShare) {
    editingId = share.id;
    confirmRevokeId = null;
    editExpiryEnabled = !!share.expires_at;
    editExpiryValue = toLocalInput(share.expires_at);
    editExpiryTouched = false;
    editRefreshSnapshot = false;
  }

  function cancelEdit() {
    editingId = null;
    savingEdit = false;
  }

  async function saveEdit(share: ChatShare) {
    if (editExpiryEnabled && !editExpiryValue) {
      editExpiryTouched = true;
      return;
    }
    savingEdit = true;
    try {
      // clear_expiry and expires_at are mutually exclusive.
      const expiryPatch =
        editExpiryEnabled
          ? { expires_at: toIso(editExpiryValue) }
          : !editExpiryEnabled && share.expires_at
            ? { clear_expiry: true }
            : {};
      const updated = await updateChatShare(conversationId, share.id, {
        ...expiryPatch,
        ...(editRefreshSnapshot ? { refresh_snapshot: true } : {}),
      });
      shares = shares.map((s) => (s.id === share.id ? updated : s));
      toast.success($_('chat.share.updateSuccess'));
      editingId = null;
    } catch (error) {
      reportError(error, 'chat.share.updateError');
    } finally {
      savingEdit = false;
    }
  }

  async function handleRevoke(share: ChatShare) {
    busyRowId = share.id;
    try {
      await revokeChatShare(conversationId, share.id);
      // Reflect revocation locally (the server marks revoked_at).
      shares = shares.map((s) =>
        s.id === share.id
          ? { ...s, revoked_at: s.revoked_at ?? new Date().toISOString() }
          : s,
      );
      toast.success($_('chat.share.revokeSuccess'));
    } catch (error) {
      reportError(error, 'chat.share.revokeError');
    } finally {
      busyRowId = null;
      confirmRevokeId = null;
    }
  }

  function handleClose() {
    isOpen = false;
    onclose();
  }

  function scopeLabel(access: ShareAccess): string {
    return access === 'organization'
      ? $_('chat.share.scopeOrg')
      : $_('chat.share.scopeDept');
  }

  function deptChipLabel(share: ChatShare): string {
    const names = share.department_ids
      .map((id) => departmentNames.get(id))
      .filter((n): n is string => !!n);
    if (names.length === 0) {
      return $_('chat.share.departmentsCount', {
        values: { count: share.department_ids.length },
      });
    }
    return names.join(', ');
  }
</script>

<Modal
  {isOpen}
  title={$_('chat.share.title')}
  subtitle={conversationTitle || $_('chat.share.subtitle')}
  onclose={handleClose}
  variant="access-control"
>
  {#snippet headerIcon()}
    <span class="sc-tile" aria-hidden="true">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="18" cy="5" r="3" />
        <circle cx="6" cy="12" r="3" />
        <circle cx="18" cy="19" r="3" />
        <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
        <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
      </svg>
    </span>
  {/snippet}

  <div class="sc-body">
    <!-- token privacy note -->
    <p class="sc-note">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
      <span>{$_('chat.share.tokenNote')}</span>
    </p>

    <!-- ===================== Create ===================== -->
    <section class="sc-section">
        <h3 class="sc-section__title">{$_('chat.share.createHeading')}</h3>

        {#if atLimit}
          <div class="sc-banner" role="status">
            {$_('chat.share.limitReached', { values: { max: MAX_SHARES_PER_CHAT } })}
          </div>
        {/if}

        <div class="field">
          <span class="field-label">{$_('chat.share.accessLabel')}</span>
          <div class="access-grid">
            <button
              type="button"
              class="access-card"
              class:access-card--on={newAccess === 'organization'}
              aria-pressed={newAccess === 'organization'}
              onclick={() => (newAccess = 'organization')}
              disabled={creating || atLimit}
            >
              <span class="access-card__icon" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M3 21h18" /><path d="M5 21V7l8-4v18" /><path d="M19 21V11l-6-4" />
                </svg>
              </span>
              <span class="access-card__text">
                <span class="access-card__name">{$_('chat.share.accessOrg')}</span>
                <span class="access-card__desc">{$_('chat.share.accessOrgHint')}</span>
              </span>
            </button>

            <button
              type="button"
              class="access-card"
              class:access-card--on={newAccess === 'department'}
              aria-pressed={newAccess === 'department'}
              onclick={() => (newAccess = 'department')}
              disabled={creating || atLimit}
            >
              <span class="access-card__icon" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
              </span>
              <span class="access-card__text">
                <span class="access-card__name">{$_('chat.share.accessDept')}</span>
                <span class="access-card__desc">{$_('chat.share.accessDeptHint')}</span>
              </span>
            </button>
          </div>
        </div>

        {#if newAccess === 'department'}
          <div class="field">
            <span class="field-label">{$_('chat.share.departmentsLabel')}</span>
            {#if departments.length === 0}
              <div class="sc-banner sc-banner--muted" role="status">
                {$_('chat.share.departmentsEmpty')}
              </div>
            {:else}
              <div class="dept-list">
                {#each departments as dept (dept.id)}
                  <label class="dept-option" class:dept-option--on={selectedDeptIds.includes(dept.id)}>
                    <input
                      type="checkbox"
                      checked={selectedDeptIds.includes(dept.id)}
                      onchange={() => toggleDept(dept.id)}
                      disabled={creating}
                    />
                    <span class="dept-option__name">{dept.name}</span>
                  </label>
                {/each}
              </div>
            {/if}
          </div>
        {/if}

        <!-- expiry -->
        <div class="field">
          <label class="sc-check">
            <input type="checkbox" bind:checked={expiryEnabled} disabled={creating} />
            <span>{$_('chat.share.expirySet')}</span>
          </label>
          {#if expiryEnabled}
            <div class="input-wrap">
              <input
                type="datetime-local"
                bind:value={expiryValue}
                disabled={creating}
                aria-label={$_('chat.share.expiryLabel')}
                aria-invalid={createExpiryTouched && !expiryValue}
              />
            </div>
            {#if createExpiryTouched && !expiryValue}
              <span class="field-error" role="alert">{$_('chat.share.expiryRequired')}</span>
            {/if}
          {/if}
        </div>

        <!-- notify -->
        <div class="field">
          <label class="sc-check">
            <input type="checkbox" bind:checked={notify} disabled={creating} />
            <span>{$_('chat.share.notifyLabel')}</span>
          </label>
          {#if newAccess === 'organization'}
            <span class="field-hint">{$_('chat.share.notifyOrgHint')}</span>
          {/if}
        </div>

        <div class="create-actions">
          <button class="btn-primary" type="button" onclick={handleCreate} disabled={!canSubmitCreate}>
            {#if creating}<span class="spinner spinner--on-brand" aria-hidden="true"></span>{/if}
            <span>{creating ? $_('chat.share.creating') : $_('chat.share.createButton')}</span>
          </button>
        </div>
    </section>

    <!-- ===================== Existing ===================== -->
    <section class="sc-section">
      <h3 class="sc-section__title">{$_('chat.share.existingHeading')}</h3>

      {#if loadingShares}
        <div class="list-note" role="status">
          <span class="spinner" aria-hidden="true"></span>
          <span>{$_('chat.share.loading')}</span>
        </div>
      {:else if loadError}
        <div class="list-note">
          <span>{$_('chat.share.loadError')}</span>
          <button class="btn-link" type="button" onclick={loadShares}>{$_('chat.share.retry')}</button>
        </div>
      {:else if shares.length === 0}
        <div class="list-note"><span>{$_('chat.share.empty')}</span></div>
      {:else}
        <div class="share-list">
          {#each [...activeShares, ...revokedShares] as share (share.id)}
            {@const state = shareState(share)}
            <div class="share-row" class:share-row--revoked={state === 'revoked'}>
              <div class="share-row__head">
                <span class="scope-badge scope-badge--{share.access}">{scopeLabel(share.access)}</span>
                <span class="state-pill state-pill--{state}">
                  {$_(`chat.share.state.${state}`)}
                </span>
              </div>

              {#if share.access === 'department'}
                <p class="share-row__depts" title={deptChipLabel(share)}>{deptChipLabel(share)}</p>
              {/if}

              <p class="share-row__meta">
                <span>{$_('chat.share.createdOn', { values: { date: formatDate(share.created_at) } })}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {share.expires_at
                    ? $_('chat.share.expiresOn', { values: { date: formatDate(share.expires_at) } })
                    : $_('chat.share.noExpiry')}
                </span>
              </p>

              {#if state !== 'revoked'}
                {#if editingId === share.id}
                  <div class="edit-panel">
                    <label class="sc-check">
                      <input type="checkbox" bind:checked={editExpiryEnabled} />
                      <span>{$_('chat.share.expirySet')}</span>
                    </label>
                    {#if editExpiryEnabled}
                      <div class="input-wrap">
                        <input
                          type="datetime-local"
                          bind:value={editExpiryValue}
                          aria-label={$_('chat.share.expiryLabel')}
                          aria-invalid={editExpiryTouched && !editExpiryValue}
                        />
                      </div>
                      {#if editExpiryTouched && !editExpiryValue}
                        <span class="field-error" role="alert">{$_('chat.share.expiryRequired')}</span>
                      {/if}
                    {/if}
                    <label class="sc-check">
                      <input type="checkbox" bind:checked={editRefreshSnapshot} />
                      <span>{$_('chat.share.refreshSnapshot')}</span>
                    </label>
                    <span class="field-hint">{$_('chat.share.refreshSnapshotHint')}</span>
                    <div class="edit-actions">
                      <button class="btn-cancel" type="button" onclick={cancelEdit} disabled={savingEdit}>
                        {$_('common.cancel')}
                      </button>
                      <button class="btn-primary" type="button" onclick={() => saveEdit(share)} disabled={savingEdit}>
                        {#if savingEdit}<span class="spinner spinner--on-brand" aria-hidden="true"></span>{/if}
                        <span>{savingEdit ? $_('chat.share.saving') : $_('chat.share.save')}</span>
                      </button>
                    </div>
                  </div>
                {:else if confirmRevokeId === share.id}
                  <div class="confirm-row">
                    <span class="confirm-row__text">{$_('chat.share.revokeConfirm')}</span>
                    <div class="confirm-row__actions">
                      <button class="btn-cancel" type="button" onclick={() => (confirmRevokeId = null)} disabled={busyRowId === share.id}>
                        {$_('common.cancel')}
                      </button>
                      <button class="btn-danger" type="button" onclick={() => handleRevoke(share)} disabled={busyRowId === share.id}>
                        {#if busyRowId === share.id}<span class="spinner spinner--on-brand" aria-hidden="true"></span>{/if}
                        <span>{$_('chat.share.revoke')}</span>
                      </button>
                    </div>
                  </div>
                {:else}
                  <div class="row-actions">
                    <button class="row-btn row-btn--primary" type="button" onclick={() => copyLink(share)}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                      </svg>
                      {$_('chat.share.copy')}
                    </button>
                    <button class="row-btn" type="button" onclick={() => startEdit(share)}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                      </svg>
                      {$_('chat.share.edit')}
                    </button>
                    <button class="row-btn row-btn--danger" type="button" onclick={() => (confirmRevokeId = share.id)}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M18 6 6 18M6 6l12 12" />
                      </svg>
                      {$_('chat.share.revoke')}
                    </button>
                  </div>
                {/if}
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </section>
  </div>

  {#snippet footer()}
    <span></span>
    <div class="footer-actions">
      <button class="btn-cancel" type="button" onclick={handleClose}>{$_('chat.share.done')}</button>
    </div>
  {/snippet}
</Modal>

<style>
  /* app.css paints bare controls as glass pills; strip that once here. */
  button {
    padding: 0;
    border: 0;
    border-radius: 0;
    background: none;
    box-shadow: none;
    color: inherit;
    font: inherit;
    line-height: normal;
    text-align: start;
    cursor: pointer;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    transition: none;
  }
  button:hover,
  button:active {
    transform: none;
    box-shadow: none;
  }
  button:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  input {
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: 0;
    outline: none;
    background: transparent;
    box-shadow: none;
    font-family: var(--gx-font);
    line-height: 100%;
  }
  input:focus {
    background: transparent;
    box-shadow: none;
  }
  input[type='checkbox'] {
    width: 16px;
    height: 16px;
    flex-shrink: 0;
    accent-color: var(--gx-tx-chip-icon-fg);
    cursor: pointer;
  }

  .sc-tile {
    width: 40px;
    height: 40px;
    border-radius: 12px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--gx-ring-soft);
    color: var(--gx-tx-chip-icon-fg);
  }

  .sc-body {
    display: flex;
    flex-direction: column;
    gap: 22px;
    width: 100%;
    min-width: 0;
    max-width: 100%;
    align-self: stretch;
  }

  .sc-note {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 10px 12px;
    border-radius: 10px;
    background: var(--gx-ring-soft);
    color: var(--gx-slate-500);
    font-size: 12.5px;
    line-height: 1.45;
  }
  .sc-note svg {
    flex-shrink: 0;
    color: var(--gx-tx-chip-icon-fg);
  }

  .sc-section {
    display: flex;
    flex-direction: column;
    gap: 14px;
    align-self: stretch;
  }

  .sc-section__title {
    margin: 0;
    font-family: var(--gx-font);
    font-weight: 700;
    font-size: 13px;
    letter-spacing: 0.02em;
    text-transform: uppercase;
    color: var(--gx-slate-500);
  }

  .sc-banner {
    padding: 10px 12px;
    border-radius: 10px;
    background: var(--gx-warn-bg, var(--gx-ring-soft));
    color: var(--gx-slate-600, var(--gx-slate-500));
    font-size: 13px;
    line-height: 1.4;
    box-shadow: inset 0 0 0 1px var(--gx-hair);
  }
  .sc-banner--muted {
    background: var(--gx-ring-soft);
    box-shadow: none;
    color: var(--gx-slate-500);
    text-align: center;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: flex-start;
    align-self: stretch;
  }

  .field-label {
    font-family: var(--gx-font);
    font-weight: 700;
    font-size: 14px;
    line-height: 100%;
    color: var(--gx-org-ink);
  }

  .field-hint {
    font-size: 12px;
    line-height: 1.4;
    color: var(--gx-slate-400);
  }

  .field-error {
    font-size: 12px;
    line-height: 1.4;
    color: var(--gx-danger, #c23030);
  }

  /* ---- access cards ---- */
  .access-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 10px;
    align-self: stretch;
    width: 100%;
    min-width: 0;
  }

  .access-card {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    min-width: 0;
    padding: 12px;
    border-radius: 12px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    transition: background-color 120ms ease, box-shadow 120ms ease;
  }
  .access-card:hover:not(:disabled) {
    background: var(--gx-ring-soft);
  }
  .access-card--on {
    background: var(--gx-ring-soft);
    box-shadow: inset 0 0 0 1.5px var(--gx-tx-chip-icon-fg);
  }
  .access-card:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }
  .access-card__icon {
    flex-shrink: 0;
    width: 32px;
    height: 32px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 9px;
    background: var(--gx-ring-soft);
    color: var(--gx-tx-chip-icon-fg);
  }
  .access-card--on .access-card__icon {
    background: var(--gx-card);
  }
  .access-card__text {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }
  .access-card__name {
    font-weight: 600;
    font-size: 13px;
    line-height: 1.25;
    color: var(--gx-org-ink);
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .access-card__desc {
    font-size: 11.5px;
    line-height: 1.35;
    color: var(--gx-slate-500);
    white-space: normal;
    overflow-wrap: anywhere;
  }

  /* ---- department picker ---- */
  .dept-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    align-self: stretch;
    max-height: 180px;
    overflow-y: auto;
    width: 100%;
  }
  .dept-option {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 9px 12px;
    border-radius: 10px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    cursor: pointer;
    transition: background-color 120ms ease, box-shadow 120ms ease;
  }
  .dept-option:hover {
    background: var(--gx-ring-soft);
  }
  .dept-option--on {
    background: var(--gx-ring-soft);
    box-shadow: inset 0 0 0 1.5px var(--gx-tx-chip-icon-fg);
  }
  .dept-option__name {
    font-size: 13.5px;
    color: var(--gx-org-ink);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* ---- checkbox rows ---- */
  .sc-check {
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
    font-size: 13.5px;
    color: var(--gx-org-ink);
  }

  .input-wrap {
    position: relative;
    min-height: 42px;
    border-radius: 10px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    display: flex;
    gap: 8px;
    padding-inline: 14px;
    align-items: center;
    align-self: stretch;
    width: 100%;
    box-sizing: border-box;
    transition: box-shadow 120ms ease;
  }
  .input-wrap:focus-within {
    box-shadow: inset 0 0 0 1.5px var(--gx-tx-chip-icon-fg);
  }
  .input-wrap input {
    flex-grow: 1;
    padding-block: 11px;
    font-size: 14px;
    color: var(--gx-slate-900);
  }

  .create-actions {
    display: flex;
    justify-content: flex-end;
    align-self: stretch;
  }

  /* ---- existing links list ---- */
  .list-note {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    align-self: stretch;
    padding: 22px;
    border-radius: 10px;
    background: var(--gx-ring-soft);
    font-size: 13px;
    color: var(--gx-slate-500);
  }

  .share-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
    align-self: stretch;
  }

  .share-row {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 14px;
    border-radius: 12px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
  }
  .share-row--revoked {
    opacity: 0.7;
    background: var(--gx-ring-soft);
  }

  .share-row__head {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .scope-badge {
    display: inline-flex;
    align-items: center;
    height: 22px;
    padding: 0 9px;
    border-radius: 7px;
    font-size: 11.5px;
    font-weight: 600;
    background: var(--gx-ring-soft);
    color: var(--gx-tx-chip-icon-fg);
  }
  .scope-badge--department {
    background: var(--gx-ok-bg, var(--gx-ring-soft));
    color: var(--gx-ok-text, var(--gx-tx-chip-icon-fg));
  }

  .state-pill {
    display: inline-flex;
    align-items: center;
    height: 22px;
    padding: 0 9px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    margin-inline-start: auto;
  }
  .state-pill--active {
    background: var(--gx-ok-bg, #e6f6ec);
    color: var(--gx-ok-text, #1a7f45);
  }
  .state-pill--expired {
    background: var(--gx-warn-bg, #fdf2e3);
    color: var(--gx-warn-text, #a35b12);
  }
  .state-pill--revoked {
    background: var(--gx-danger-soft, #fbe9e9);
    color: var(--gx-danger, #c23030);
  }

  .share-row__depts {
    margin: 0;
    font-size: 12.5px;
    color: var(--gx-slate-600, var(--gx-slate-500));
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .share-row__meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 0;
    font-size: 12px;
    color: var(--gx-slate-400);
  }

  .row-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    margin-top: 2px;
  }

  .row-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 12px;
    border-radius: 8px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--gx-ac-slate-600, var(--gx-slate-500));
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    transition: background-color 120ms ease;
  }
  .row-btn:hover:not(:disabled) {
    background: var(--gx-ring-soft);
  }
  .row-btn--primary {
    color: var(--gx-tx-chip-icon-fg);
  }
  .row-btn--danger {
    color: var(--gx-danger, #c23030);
  }
  .row-btn:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  .edit-panel,
  .confirm-row {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
    border-radius: 10px;
    background: var(--gx-ring-soft);
    margin-top: 2px;
  }

  .confirm-row {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px;
  }
  .confirm-row__text {
    font-size: 13px;
    color: var(--gx-org-ink);
    font-weight: 600;
  }
  .confirm-row__actions,
  .edit-actions {
    display: flex;
    gap: 8px;
    margin-inline-start: auto;
  }

  .footer-actions {
    display: flex;
    gap: 12px;
    margin-inline-start: auto;
  }

  .btn-cancel,
  .btn-primary,
  .btn-danger {
    height: 37px;
    border-radius: 10px;
    padding: 10px 16px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-family: var(--gx-font);
    font-weight: 600;
    font-size: 14px;
    line-height: 100%;
    transition: background-color 120ms ease;
  }
  .btn-cancel {
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    color: var(--gx-ac-slate-600, var(--gx-slate-500));
  }
  .btn-cancel:hover:not(:disabled) {
    background: var(--gx-org-track, var(--gx-ring-soft));
  }
  .btn-primary {
    background: var(--gx-tx-chip-icon-fg);
    color: #fff;
  }
  .btn-primary:hover:not(:disabled) {
    background: var(--gx-ac-cta-hover, var(--gx-tx-chip-icon-fg));
  }
  .btn-danger {
    background: var(--gx-danger, #c23030);
    color: #fff;
  }
  .btn-danger:hover:not(:disabled) {
    filter: brightness(0.95);
  }
  .btn-cancel:focus-visible,
  .btn-primary:focus-visible,
  .btn-danger:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  .btn-link {
    color: var(--gx-tx-chip-icon-fg);
    font-weight: 600;
    font-size: 13px;
    text-decoration: underline;
  }

  .spinner {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
    border: 2px solid var(--gx-hair);
    border-top-color: var(--gx-tx-chip-icon-fg);
    border-radius: 50%;
    animation: spin 0.6s linear infinite;
  }
  .spinner--on-brand {
    border-color: rgba(255, 255, 255, 0.35);
    border-top-color: #fff;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (max-width: 560px) {
    .access-grid {
      grid-template-columns: 1fr;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .spinner {
      animation: none;
    }
  }
</style>
