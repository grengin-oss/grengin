<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import { Route } from 'svelte-routing';
  import PermissionGuard from '$lib/components/PermissionGuard.svelte';
  import { PERMISSIONS } from '$lib/features/auth/permissions.js';
  import { PROMPTS_FEATURE_ENABLED } from '$lib/config/features.js';
  import Redirect from '$lib/components/Redirect.svelte';
  import {
    Overview,
    Users,
    Departments,
    AccessControl,
    Settings,
    AIEngines,
    Analytics,
    AlertsPage,
    MCPServers,
    AdminSkills,
    McpOAuthCallback,
    PromptLibrary,
    PromptEffectiveness,
    AuditLogs,
    SystemMetrics,
    NotFound,
      } from './admin-chunk';
</script>

<Route path="/admin/alerts"><AlertsPage /></Route>
<Route path="/admin/overview">
  <PermissionGuard permission={PERMISSIONS.analytics.view} requireGlobal={true}>
    {#snippet children()}
      <Overview />
    {/snippet}
  </PermissionGuard>
</Route>
<!-- Legacy User Management route — redirects to Organization › Users tab (ENGG-388). -->
<Route path="/admin/users"><Users /></Route>
<!-- The Organization page renders Teams and/or Users per the viewer's grants, so
     a department admin with only `users:view` (and no `departments:view`) must be
     let in — otherwise the admin landing bounces them straight to Forbidden. -->
<Route path="/admin/departments">
  <PermissionGuard permission={[PERMISSIONS.departments.view, PERMISSIONS.users.view]}>
    {#snippet children()}
      <Departments />
    {/snippet}
  </PermissionGuard>
</Route>
<Route path="/admin/access-control">
  <PermissionGuard permission={PERMISSIONS.roles.view}>
    {#snippet children()}
      <AccessControl />
    {/snippet}
  </PermissionGuard>
</Route>
<Route path="/admin/settings">
  <PermissionGuard permission={PERMISSIONS.ssoProviders.view}>
    {#snippet children()}
      <Settings />
    {/snippet}
  </PermissionGuard>
</Route>
<Route path="/admin/ai-engines">
  <PermissionGuard permission={PERMISSIONS.aiPlatform.view}>
    {#snippet children()}
      <AIEngines />
    {/snippet}
  </PermissionGuard>
</Route>
<Route path="/admin/analytics" primary={false}>
  <PermissionGuard permission={PERMISSIONS.analytics.view}>
    {#snippet children()}
      <Analytics />
    {/snippet}
  </PermissionGuard>
</Route>
<!-- Department admins reach connectors with `mcp_servers:delegate` (to add
     credentials for connectors delegated to their department), so the guard
     accepts any connector grant, not just the org-wide `view`. -->
<Route path="/admin/mcp-servers">
  <PermissionGuard
    permission={[
      PERMISSIONS.mcpServers.view,
      PERMISSIONS.mcpServers.manage,
      PERMISSIONS.mcpServers.admin,
      PERMISSIONS.mcpServers.delegate,
    ]}
  >
    {#snippet children()}
      <MCPServers />
    {/snippet}
  </PermissionGuard>
</Route>
<Route path="/admin/skills">
  <PermissionGuard permission={PERMISSIONS.skills.manage}>
    {#snippet children()}
      <AdminSkills />
    {/snippet}
  </PermissionGuard>
</Route>
<!-- Prompts is hidden for the v1.0.0 launch (ENGG-423); while it is off the
     routes stay registered and bounce to Overview so bookmarks and in-product
     links do not land on an empty shell. -->
<Route path="/admin/prompt-library">
  {#if PROMPTS_FEATURE_ENABLED}
    <PermissionGuard permission={PERMISSIONS.roles.view}>
      {#snippet children()}
        <PromptLibrary />
      {/snippet}
    </PermissionGuard>
  {:else}
    <Redirect to="/admin/overview" />
  {/if}
</Route>
<Route path="/admin/prompt-effectiveness">
  {#if PROMPTS_FEATURE_ENABLED}
    <PermissionGuard permission={PERMISSIONS.roles.view}>
      {#snippet children()}
        <PromptEffectiveness />
      {/snippet}
    </PermissionGuard>
  {:else}
    <Redirect to="/admin/overview" />
  {/if}
</Route>
<Route path="/admin/audit-logs">
  <PermissionGuard permission={PERMISSIONS.auditLogs.view}>
    {#snippet children()}
      <AuditLogs />
    {/snippet}
  </PermissionGuard>
</Route>
<Route path="/admin/system-metrics">
  <PermissionGuard permission={PERMISSIONS.system.maintain}>
    {#snippet children()}
      <SystemMetrics />
    {/snippet}
  </PermissionGuard>
</Route>
<Route path="/mcp/oauth/callback">
  <McpOAuthCallback />
</Route>
<!-- Bare /admin renders nothing here: App redirects it to the first admin page
     the user may open, and without this route the catch-all below would flash
     a 404 while permissions load. -->
<Route path="/admin" />
<!-- Catch-all: the router ranks it below every concrete path above. -->
<Route path="*"><NotFound admin /></Route>
