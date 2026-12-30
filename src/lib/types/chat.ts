// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import type { components } from '../../../mock/types/api';
import type { MergedToolResult, ToolCall, ToolResult } from './toolCall';

// Re-export API types
export type Message = components['schemas']['Message'];
export type MessageRole = components['schemas']['MessageRole'];
export type MessagePart = components['schemas']['MessagePart'];
export type Conversation = components['schemas']['Conversation'];
export type ConversationDetail = components['schemas']['ConversationDetail'];
export type ConversationList = components['schemas']['ConversationList'];
export type FileAttachment = components['schemas']['FileAttachment'];

// UI-specific types
export interface BudgetWarningMessage {
  department_id: string;
  budget_available: string;
  action: 'warn' | 'block';
  message: string;
}

export interface McpAuthRequest {
  server_id: string;
  server_name: string;
  tool_name: string;
  authorization_url?: string;
  scopes?: string[];
  status: 'pending' | 'connecting' | 'connected' | 'error';
  error?: string;
  connected_as?: string;
  /**
   * True when this prompt came from `mcp_reconnect_required` — the user was
   * connected but the sign-in stopped working — rather than `mcp_oauth_required`
   * (never connected). It changes the copy ("Reconnect" vs "Connect") and makes
   * the authorize call resume the existing installation. `mcp_reconnect_required`
   * carries no `authorization_url`; the URL is fetched when the user clicks.
   */
  reconnect?: boolean;
  tool_call_id?: string;
}

/**
 * One write step waiting for the user's approval, from the `mcp_approval_required`
 * stream event. The user is reviewing their own pending action, so `arguments`
 * is shown — it lets them see exactly what will be sent. Answered with
 * POST /chat/stream/{messageId}/tool-decision.
 */
export interface McpApprovalRequest {
  prompt_id: string;
  tool_id: string;
  server_id: string;
  server_name: string;
  /** The tool's readable action, e.g. "Send message". */
  action: string;
  /** Short access label from the tool's hints: "Changes data" or "Deletes data". */
  access: string;
  arguments: Record<string, unknown>;
  /** UI state: `pending` until the user answers, then the decision taken. */
  status: 'pending' | 'allow_once' | 'allow_always' | 'deny' | 'closed';
}

/**
 * One MCP elicitation prompt, from the `mcp_elicitation_required` stream event:
 * a tool paused to ask the user for structured input. `mode` is `form` (render
 * `requested_schema` as fields) or `url` (open `url` to complete it). Answered
 * with POST /chat/stream/{messageId}/elicitation.
 */
export interface McpElicitationRequest {
  prompt_id: string;
  tool_id: string;
  server_id: string;
  server_name: string;
  mode: 'form' | 'url';
  message: string;
  /** For a form prompt: the JSON schema of the fields to collect. */
  requested_schema?: Record<string, unknown>;
  /** For a url prompt: where the user completes the input. */
  url?: string;
  /** UI state: `pending` until the user answers, then the decision taken. */
  status: 'pending' | 'accept' | 'decline' | 'cancel' | 'closed';
}

/** Live progress for a running MCP tool, from the `mcp_tool_progress` event. */
export interface ToolProgress {
  /** Progress so far; rises over the call even when `total` is unknown. */
  progress: number;
  /** The total to reach, when the server knows it (gives a fraction/percent). */
  total?: number;
  /** An optional human-readable description of the current step. */
  message?: string;
}

/**
 * Server-declared artifact reference, as returned in `parts.artifacts`. This is
 * metadata only — the actual content is fetched from the backend by `id`
 * (GET /artifacts/{id}). The client never derives artifacts by parsing text.
 */
export interface MessageArtifact {
  id: string;
  file_id?: string;
  title?: string;
  content_type?: string;
}

/**
 * Version metadata for a message that has sibling versions (ENGG-459). The
 * backend attaches it to any message that editing or regenerating has branched:
 * `current` is the 0-based index of the shown version, `total` the count, and
 * `message_ids` the ordered ids of every version. To switch, send one of
 * `message_ids` to `PUT /chat/{chatId}/branch` (see `switchBranch`).
 */
export interface MessageVersions {
  current: number;
  total: number;
  message_ids: string[];
}

export interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  files?: FileAttachment[];
  timestamp: string;
  isStreaming?: boolean;
  generating?: boolean;
  error?: string;
  isEditing?: boolean;
  model?: string | null;
  toolCalls?: ToolCall[];
  toolsResults?: ToolResult[];
  mergedWebSearch?: MergedToolResult | null;
  mcpAuthRequests?: McpAuthRequest[];
  /** Write steps waiting for approval (from `mcp_approval_required`). */
  mcpApprovalRequests?: McpApprovalRequest[];
  /** MCP elicitation prompts waiting for input (from `mcp_elicitation_required`). */
  mcpElicitationRequests?: McpElicitationRequest[];
  /** Live progress by tool_id, from `mcp_tool_progress`. */
  toolProgress?: Record<string, ToolProgress>;
  /** Server-declared artifacts attached to this message (from parts.artifacts). */
  artifacts?: MessageArtifact[];
  /**
   * Sibling versions of this message, present once an edit or regenerate has
   * branched it (ENGG-459). Drives the `< 1 / 2 >` switcher; absent or
   * `total <= 1` means a single version, so no switcher is shown.
   */
  versions?: MessageVersions;
  /**
   * Extended-thinking text accumulated from `thinking_delta` stream events.
   * Present only while/after a model that exposes its reasoning has streamed;
   * it is never persisted by the client, so a reloaded conversation has none.
   */
  thinking?: string;
  /**
   * Token accounting for this message, as GET /chat/{id} returns it. The most
   * recent message's `input_tokens + output_tokens` approximates how full the
   * model's context window is right now (what the next prompt carries), which
   * the usage meter shows separately from the session's cumulative total.
   */
  usage?: { input_tokens?: number; output_tokens?: number } | null;
  /** The user stopped this response before it finished. */
  cancelled?: boolean;
  /**
   * Why the turn ended early, as the backend reports it (`stop_reason` on a
   * MessageResponse, or the `response_stopped` stream event): `user_cancelled`,
   * `user_edited`, `provider_error`, `network_error`, `server_error`. Drives the
   * "response was interrupted" banner, and unlike `cancelled` it survives a
   * reload because it comes back from GET /chat/{id}.
   */
  stopReason?: string;
}

export interface StreamEvent {
  event: 'conversation' | 'delta' | 'done' | 'event' | 'message_end' | 'message_start' | 'tool_call' | 'tool_status' | 'tool_result' | 'artifact' | 'image_generated' | 'mcp_oauth_required' | 'mcp_reconnect_required' | 'mcp_approval_required' | 'mcp_elicitation_required' | 'mcp_prompt_resolved' | 'mcp_tool_progress' | 'cancelled' | 'error';
  data: any;
}

export interface ChatState {
  messages: ChatMessage[];
  isLoading: boolean;
  error: string | null;
  conversationId: string | null;
  isTyping: boolean;
}
