// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

/** Single entry for the user/chat area — keeps Chat, alerts, sidebar chat, projects, and forbidden in one async chunk. */
export { default as Chat } from '$lib/features/chat/components/Chat.svelte';
export { default as SharedChatPage } from '$lib/features/chat/components/SharedChatPage.svelte';
export { default as AlertsPage } from '$lib/features/notifications/AlertsPage.svelte';
export { default as SidebarChatSection } from '$lib/components/layout/SidebarChatSection.svelte';
export { default as SidebarProjectsSection } from '$lib/components/projects/SidebarProjectsSection.svelte';
export { default as ProjectsPage } from '$lib/components/projects/ProjectsPage.svelte';
export { default as ProjectDetailPage } from '$lib/components/projects/ProjectDetailPage.svelte';
export { default as Forbidden } from '$lib/components/Forbidden.svelte';
export { default as NotFound } from '$lib/components/NotFound.svelte';
export { default as UserSettings } from '$lib/pages/UserSettings.svelte';
export { default as McpOAuthCallback } from '$lib/admin/pages/McpOAuthCallback.svelte';
