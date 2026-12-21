// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

// GET /mcp-servers
export interface McpServerTool {
  description: string;
  name: string;
}

// The `integration` object the member catalog returns alongside each server.
// Only `suggested_prompts` is consumed here; other fields are kept for shape
// fidelity with the real /mcp-servers contract.
export interface McpServerIntegration {
  suggested_prompts?: string[];
  plugin_id?: string;
  plugin_version?: string;
  authentication?: string;
  supported_authentication?: string[];
  per_user_credentials?: boolean;
}

export interface McpServer {
  connected: boolean;
  description: string;
  icon: string | null;
  id: string;
  name: string;
  integration?: McpServerIntegration;
  connection_state?: string;
  tools: McpServerTool[];
  transport_type: string;
}

export interface McpServerListResponse {
  servers: McpServer[];
}

// GET /mcp-servers?chat_tools=true
// The backend pre-filters this feed to the user's working connectors plus the
// ones that stopped working without the user disconnecting them, and stamps the
// per-user chat switch (`enabled_in_chat`) and `connection_state` on each. The
// composer shows every entry as-is — no client-side filtering.
export type ChatConnectionState = 'connected' | 'needs_reconnect';

export interface ChatToolEntry {
  id: string;
  name: string;
  icon: string | null;
  description: string | null;
  connection_state: ChatConnectionState;
  /** The user's on/off switch; true unless they turned it off. */
  enabled_in_chat: boolean;
  /** true only for 'connected'; prefer connection_state. */
  connected: boolean;
  tools: McpServerTool[];
  transport_type: string;
  integration: McpServerIntegration;
}

export interface ChatToolsResponse {
  servers: ChatToolEntry[];
}

// PUT /mcp-servers/{server_id}/chat-preference
export interface ChatPreferenceResponse {
  server_id: string;
  enabled_in_chat: boolean;
}

// The connector shape the composer (MessageInput) renders. The chat Tools popup
// feeds it full ChatToolEntry rows (with connection_state / enabled_in_chat);
// the project workspace composer feeds it the older unfiltered /mcp-servers
// rows, where those fields are absent and the composer falls back to `connected`
// / `status` and the local selection. Keeping the chat-tools fields optional
// lets one component serve both without widening either feed's own type.
export interface ComposerConnector {
  id: string;
  name: string;
  icon?: string | null;
  description?: string | null;
  tools?: { name: string; description?: string | null }[];
  transport_type?: string;
  integration?: McpServerIntegration;
  /** Legacy /mcp-servers fields (project composer). */
  connected?: boolean;
  status?: string;
  /** chat_tools=true feed fields (main chat composer). */
  connection_state?: ChatConnectionState;
  enabled_in_chat?: boolean;
}

// GET /mcp/connections
export interface McpConnection {
  account_email: string | null;
  connected: boolean;
  connected_at: string;
  description: string;
  expires_at: string | null;
  scopes: string[];
  server_id: string;
  server_name: string;
  status: 'connected' | 'expired' | 'error' | 'disconnected';
}

export interface McpConnectionListResponse {
  connections: McpConnection[];
}

// POST /mcp/connections/{id}/authorize
export interface McpAuthorizeResponse {
  /** Absent when a broker connection is already connected or awaiting confirmation. */
  authorization_url?: string | null;
  message?: string;
  success: boolean;
  /** Set for native plugin servers whose OAuth runs through the Grengin broker. */
  broker_connection_id?: string | null;
  status?: 'pending' | 'awaiting_confirmation' | 'connected' | 'expired' | 'revoked' | 'failed' | null;
}

// POST /mcp/connections/{id}/disconnect
export interface McpDisconnectResponse {
  revocation_pending?: boolean;
  message: string;
  success: boolean;
}

// GET /mcp/oauth/callback
export interface McpOAuthCallbackResponse {
  server_id: string;
  status: string;
  success: boolean;
}

// GET /mcp/tools
export interface McpToolDetail {
  description: string;
  enabled: boolean;
  id: string;
  inherit_access_from_server: boolean;
  input_schema: Record<string, unknown>;
  is_read_only: boolean;
  last_synced_at: string;
  name: string;
  original_name: string;
  parameters: Record<string, unknown>;
  server_id: string;
  server_name: string;
}

export interface McpToolListResponse {
  tools: McpToolDetail[];
  total: number;
}
