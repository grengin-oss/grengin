// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

/**
 * Chat sharing API.
 *
 * Owner-only management (list / create / update / revoke) plus the viewer-side
 * endpoints used once a recipient opens a shared link (resolve, snapshot, file
 * download, fork). All authenticated calls go through the shared `request()`
 * helper, except the binary file download which needs a raw `fetch()` (same
 * CLAUDE.md exception the streaming endpoints use) to read a Blob.
 *
 * SECURITY: `share_url` / `share_url`-bearing payloads carry link tokens. This
 * module never logs them, and callers must not cache them.
 */

import { API_BASE, request, ApiError, parseErrorDetail, handleUnauthorized } from './client';
import { getAccessToken } from '../features/auth/state.svelte';
import type {
  ChatShare,
  CreateShareRequest,
  UpdateShareRequest,
  SharedChatLink,
  SharedChatView,
  ForkSharedChatResponse,
} from '../types/shares';

// ---------------------------------------------------------------------------
// Owner-only management
// ---------------------------------------------------------------------------

/**
 * List every share link for a conversation (owner only). Returns stable links,
 * department targets, expiry and revocation state, newest first. The response
 * includes link tokens in `share_url` — do not log or cache it.
 */
export async function listChatShares(conversationId: string): Promise<ChatShare[]> {
  const res = await request<ChatShare[] | { shares: ChatShare[] }>(
    `/chat/${encodeURIComponent(conversationId)}/shares`,
  );
  // Tolerate either a bare array or a `{ shares: [...] }` envelope.
  return Array.isArray(res) ? res : res?.shares ?? [];
}

/**
 * Create a share link (owner only; requires `chats:share`).
 *
 * - `organization` scope includes every active account in the deployment.
 * - `department` scope targets exact primary membership of `department_ids`.
 *
 * Organization notifications are silent by default; `notify: true` there
 * requires an org-wide Super Admin. Department notifications default on. A chat
 * may hold at most 100 links.
 */
export async function createChatShare(
  conversationId: string,
  payload: CreateShareRequest,
): Promise<ChatShare> {
  return request<ChatShare>(`/chat/${encodeURIComponent(conversationId)}/shares`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/**
 * Update a share link (owner only; requires `chats:share`). Keeps the same URL.
 *
 * `clear_expiry` and `expires_at` cannot be combined. `refresh_snapshot`
 * re-captures the thread currently shown. Scope toggles do not re-notify
 * existing recipients or reset read state. Revoked links cannot be reopened.
 */
export async function updateChatShare(
  conversationId: string,
  shareId: string,
  payload: UpdateShareRequest,
): Promise<ChatShare> {
  return request<ChatShare>(
    `/chat/${encodeURIComponent(conversationId)}/shares/${encodeURIComponent(shareId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
  );
}

/**
 * Revoke a share link (owner only). Idempotent for an existing owner link, and
 * still allowed if `chats:share` was removed. Revocation removes sharing
 * notifications and stops future access/forks; existing independent copies
 * remain. Uses a separate revoke budget from link-change limits.
 */
export async function revokeChatShare(
  conversationId: string,
  shareId: string,
): Promise<void> {
  return request<void>(
    `/chat/${encodeURIComponent(conversationId)}/shares/${encodeURIComponent(shareId)}`,
    { method: 'DELETE' },
  );
}

// ---------------------------------------------------------------------------
// Viewer-side (a recipient who opened a shared link)
// ---------------------------------------------------------------------------

/**
 * Resolve a share link from a `chat.shared` notification's `payload.share_id`.
 * The notification is not authorization — the server rechecks current account,
 * owner, department, expiry and revocation before returning a URL. Do not cache
 * or log the returned token.
 */
export async function resolveSharedChatLink(shareId: string): Promise<SharedChatLink> {
  return request<SharedChatLink>(`/me/shared-chats/${encodeURIComponent(shareId)}/link`);
}

/**
 * Fetch the read-only snapshot of a shared chat (active signed-in viewers
 * only). `token` is the last segment of the link (`/share/<token>`), not the
 * share's id. Returns visible user/assistant text, safe attachment metadata and
 * artifacts — not tool data, system prompts or hidden branches. Missing and
 * denied links are indistinguishable (both 404).
 */
export async function getSharedChat(token: string): Promise<SharedChatView> {
  return request<SharedChatView>(`/share/${encodeURIComponent(token)}`);
}

/**
 * Download a file present in a shared snapshot as a Blob. Requires current
 * share access and a file id present in that snapshot. Deleted source files
 * return 404; inline snapshot files remain available. Downloads have a separate
 * per-user budget from chat views.
 *
 * Uses a raw `fetch()` (not `request()`) so the binary body is read as a Blob,
 * with the same one-shot 401 refresh the rest of the app uses.
 */
export async function downloadSharedChatFile(token: string, fileId: string): Promise<Blob> {
  const url = `${API_BASE}/share/${encodeURIComponent(token)}/files/${encodeURIComponent(fileId)}`;
  const buildHeaders = (bearer: string | null): HeadersInit => ({
    Accept: 'application/octet-stream',
    ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
  });

  let response = await fetch(url, { headers: buildHeaders(getAccessToken()) });

  if (response.status === 401) {
    const newToken = await handleUnauthorized();
    if (!newToken) {
      throw new ApiError(401, 'Active sign-in required');
    }
    response = await fetch(url, { headers: buildHeaders(newToken) });
  }

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(response.status, parseErrorDetail(body));
  }

  return response.blob();
}

/**
 * Fork a shared chat into a fresh, viewer-owned private conversation. Copies
 * messages and available attachments under new identifiers; unavailable
 * files/artifacts are omitted, not fatal. Usage resets to zero. Not idempotent:
 * each successful call creates a new copy. A 409 means the snapshot changed
 * during preparation — retry.
 */
export async function forkSharedChat(token: string): Promise<ForkSharedChatResponse> {
  return request<ForkSharedChatResponse>(`/share/${encodeURIComponent(token)}/fork`, {
    method: 'POST',
  });
}
