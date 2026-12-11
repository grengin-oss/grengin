<!--
  SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
  SPDX-License-Identifier: Apache-2.0

  "Who can use {name}?" — shown to an admin right after they add a connector.

  A new connector is created for admins only. This asks who else should get
  it, with the recommended choice (connectorAccess.ts) already picked. Only
  Save changes anything: closing or "Decide later" leaves it admins-only, and
  "Some teams" hands off to Advanced → Access rules without saving.
-->
<script lang="ts">
  import { _ } from "svelte-i18n";
  import Modal from "../Modal.svelte";
  import ConnectorAccessChoices from "./ConnectorAccessChoices.svelte";
  import { toast } from "../../../components/Toaster.svelte";
  import {
    getMcpServerOverview,
    updateServerDefaultAccess,
  } from "../../../api/admin/mcpServers.js";
  import { ApiError } from "../../../api/client.js";
  import { getLocalizedError } from "../../../utils/errorLocalization.js";
  import { recommendedAccess } from "../../connectorAccess.js";
  import type { MCPServer, McpDefaultAccess } from "../../types.js";

  type Props = {
    /** The connector just added; the modal is open while this is set. */
    server: MCPServer | null;
    /** Display name for the title (catalog name when there is one). */
    name: string;
    /** Closed without saving ("Decide later" or the close button). */
    onClose: () => void;
    /** Access saved. */
    onSaved: () => void;
    /** "Some teams" — nothing saved; open Advanced → Access rules. */
    onPickTeams: () => void;
  };

  let { server, name, onClose, onSaved, onPickTeams }: Props = $props();

  let value = $state<McpDefaultAccess>("all_users");
  let recommended = $state<McpDefaultAccess | null>(null);
  let memberCount = $state<number | null>(null);
  let saving = $state(false);

  // Each time a new server opens the modal, start from its recommendation and
  // look up how many people "Everyone" means. The count is only a nicety, so a
  // failed lookup just drops it from the line.
  let openedFor: string | null = null;
  $effect(() => {
    const current = server;
    if (!current || current.id === openedFor) return;
    openedFor = current.id;
    const suggested = recommendedAccess(current);
    recommended = suggested;
    value = suggested;
    memberCount = null;
    saving = false;
    getMcpServerOverview(current.id)
      .then((ov) => {
        if (server?.id === current.id) memberCount = ov.active_user_count;
      })
      .catch(() => {});
  });

  function close() {
    if (saving) return;
    openedFor = null;
    onClose();
  }

  function pickTeams() {
    if (saving) return;
    openedFor = null;
    onPickTeams();
  }

  async function save() {
    if (!server || saving) return;
    saving = true;
    try {
      // Created as admins only, so that choice needs no request.
      if (value !== "admin_only") {
        await updateServerDefaultAccess(server.id, value);
      }
      toast.success($_("admin.connectorOverview.accessSaved"));
      openedFor = null;
      onSaved();
    } catch (err: any) {
      const message =
        err instanceof ApiError ? getLocalizedError(err, "description", $_) : err?.message;
      toast.error(message || $_("admin.connectorOverview.saveFailed"));
    } finally {
      saving = false;
    }
  }
</script>

<Modal
  variant="mcp-servers"
  title={$_("admin.connectorOverview.accessModal.title", { values: { name } })}
  subtitle={$_("admin.connectorOverview.whoCanUseIntro")}
  isOpen={server !== null}
  onclose={close}
>
  {#snippet children()}
    <div class="cam-body">
      <ConnectorAccessChoices
        {value}
        {recommended}
        {memberCount}
        layout="stack"
        disabled={saving}
        onSelect={(next) => (value = next)}
        onPickTeams={pickTeams}
      />
      <p class="cam-note">{$_("admin.connectorOverview.accessModal.note")}</p>
    </div>
  {/snippet}

  {#snippet footer()}
    <div class="cam-actions">
      <button class="cam-btn cam-btn--ghost" type="button" onclick={close} disabled={saving}>
        {$_("admin.connectorOverview.accessModal.decideLater")}
      </button>
      <button class="cam-btn cam-btn--primary" type="button" onclick={save} disabled={saving}>
        {saving
          ? $_("admin.connectorOverview.saving")
          : $_("admin.connectorOverview.accessModal.save")}
      </button>
    </div>
  {/snippet}
</Modal>

<style>
  .cam-body {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 14px 0 4px;
  }
  .cam-note {
    margin: 0;
    font-size: 13px;
    line-height: 19px;
    color: var(--gx-an-sub, #868c99);
  }
  .cam-actions {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
    padding: 16px 24px 24px;
  }
  /* app.css paints bare buttons as glass pills; these follow the connector
     page's flat buttons instead. */
  .cam-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 38px;
    padding: 0 16px;
    border-radius: 9px;
    border: 1px solid transparent;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    font: 600 14px/1 inherit;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color 120ms ease,
      border-color 120ms ease;
  }
  .cam-btn:hover,
  .cam-btn:active {
    transform: none;
    box-shadow: none;
  }
  .cam-btn--ghost,
  .cam-btn--ghost:disabled {
    background: var(--gx-surface, #fff);
    border-color: var(--gx-hair, #dee1e6);
    color: var(--gx-org-ink, #363b45);
  }
  .cam-btn--ghost:hover {
    background: var(--gx-org-row-hover, #f7f8fa);
  }
  .cam-btn--primary,
  .cam-btn--primary:disabled {
    background: var(--gx-tx-accent, #427ac6);
    color: #fff;
  }
  .cam-btn--primary:hover {
    background: var(--gx-ac-cta-hover, #386ab0);
  }
  .cam-btn:disabled {
    opacity: 0.6;
    cursor: default;
  }
</style>
