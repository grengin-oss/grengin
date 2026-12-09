// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

/**
 * Types for the chat-sharing feature.
 *
 * A chat owner can publish stable, revocable links that give other signed-in
 * members of the deployment access to a read-only snapshot of a conversation.
 * Two scopes exist:
 *   - `organization` — every active account in the deployment.
 *   - `department`   — the members whose *primary* department is one of
 *                      `department_ids` (exact membership, not descendants).
 *
 * Public links and individual recipients are not supported by the API.
 *
 * SECURITY: `share_url` embeds a link token. It must never be written to logs,
 * analytics, or any client-side persistent cache. The owner-only list and the
 * create/update responses are the only places a token is returned.
 */

/** Scope a share link grants. */
export type ShareAccess = 'organization' | 'department';

/**
 * A single share link for a conversation, as returned by the owner-only list
 * and the create/update endpoints. Newest first in list responses.
 */
export interface ChatShare {
  /** Share link identifier. */
  id: string;
  /** Conversation this link points at. */
  conversation_id: string;
  /** Who the link grants access to. */
  access: ShareAccess;
  /**
   * Target departments for a `department`-scoped link. Empty (or ignored) for
   * `organization` scope.
   */
  department_ids: string[];
  /**
   * The shareable URL — carries a link token. Do NOT log or cache it.
   * Present only in owner-only responses.
   */
  share_url: string;
  /** ISO timestamp when the link expires; absent for no expiry. */
  expires_at?: string | null;
  /** ISO timestamp when the link was revoked; absent while active. */
  revoked_at?: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Body for POST /chat/{id}/shares.
 *
 * - `department_ids` is required (and meaningful) only for `department` scope.
 * - `notify` controls recipient notification. Department notifications default
 *   on; organization notifications are silent by default and `notify: true`
 *   there requires an org-wide Super Admin.
 */
export interface CreateShareRequest {
  access: ShareAccess;
  department_ids?: string[];
  notify?: boolean;
  /** Optional ISO expiry for the new link. */
  expires_at?: string;
}

/**
 * Body for PUT /chat/{id}/shares/{shareId}.
 *
 * The same URL is kept. `clear_expiry` and `expires_at` are mutually exclusive
 * — send one or neither, never both. `refresh_snapshot` explicitly re-captures
 * the thread currently on screen; ordinary chat edits never alter a snapshot.
 * Organization notification requests require a Super Admin. Revoked links
 * cannot be reopened.
 */
export interface UpdateShareRequest {
  access?: ShareAccess;
  department_ids?: string[];
  /** Remove any existing expiry. Cannot be combined with `expires_at`. */
  clear_expiry?: boolean;
  /** Set a new ISO expiry. Cannot be combined with `clear_expiry`. */
  expires_at?: string;
  /** Re-capture the thread currently shown as the shared snapshot. */
  refresh_snapshot?: boolean;
  /** Notify recipients of the change. */
  notify?: boolean;
}

/** Response of GET /me/shared-chats/{share_id}/link, with the share id from a `chat.shared` notification. */
export interface SharedChatLink {
  share_id: string;
  /** Carries a link token — do NOT log or cache it. */
  share_url: string;
}

/** An artifact attached to a message in a shared snapshot. */
export interface SharedChatArtifact {
  id: string;
  title: string;
  /** Absent when the artifact is no longer available. */
  content?: string;
  content_type: string;
  file_id: string;
}

/** A file attached to a message in a shared snapshot. */
export interface SharedChatFile {
  id: string;
  name: string;
  size?: number;
  content_type: string;
  /** API-relative download path; absent when the file can't be downloaded. */
  download_url?: string;
}

/** A single message in a shared snapshot (visible user/assistant text only). */
export interface SharedChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  created_at: string;
  model_name: string;
  model_provider: string;
  files: SharedChatFile[];
  artifacts: SharedChatArtifact[];
}

/** The read-only snapshot returned by GET /share/{token}. */
export interface SharedChatView {
  share_id: string;
  access: ShareAccess;
  chat: {
    title?: string;
    model_name: string;
    model_provider: string;
    messages: SharedChatMessage[];
  };
  created_at: string;
  updated_at: string;
  expires_at?: string;
}

/** Response of POST /share/{token}/fork. */
export interface ForkSharedChatResponse {
  conversation_id: string;
}

/** The lifecycle state a link is in, derived for display. */
export type ShareState = 'active' | 'expired' | 'revoked';

/** Derive the display state of a link from its timestamps. */
export function shareState(share: Pick<ChatShare, 'revoked_at' | 'expires_at'>): ShareState {
  if (share.revoked_at) return 'revoked';
  if (share.expires_at && new Date(share.expires_at).getTime() <= Date.now()) {
    return 'expired';
  }
  return 'active';
}

/** The API caps a conversation at this many links. */
export const MAX_SHARES_PER_CHAT = 100;
