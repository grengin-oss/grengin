// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import { request, ApiError } from '../client.js';
import type {
  MCPServer,
  MCPServerListResponse,
  McpServerAccessResponse,
  McpAccessRuleCreatePayload,
  McpToolAccess,
  McpToolAccessUpdatePayload,
  McpBulkToolAccessUpdatePayload,
  McpBulkToolAccessResponse,
  McpDefaultAccess,
  McpAuthType,
  McpAuthMode,
  McpOAuthProvider,
  McpOrgConnection,
  McpServerOverview,
  McpServerPeopleResponse,
  McpExecutionListResponse,
  McpOverviewTool,
  McpToolUpdatePayload,
  McpPaginationParams,
} from '../../admin/types.js';

export type McpAuthorizeConnectionResponse = import('../../types/integrations.js').McpAuthorizeResponse;

export async function getMcpServers(): Promise<MCPServerListResponse> {
  return request<MCPServerListResponse>('/admin/mcp-servers', {
    method: 'GET',
  });
}

export async function getMcpServer(serverId: string): Promise<MCPServer> {
  return request<MCPServer>(`/admin/mcp-servers/${serverId}`, {
    method: 'GET',
  });
}

export async function createMcpServer(payload: {
  client_id: string;
  client_secret: string;
  connection_config: Record<string, unknown>;
  default_access: McpDefaultAccess | null;
  description: string;
  enabled: boolean;
  name: string;
  transport_type: string;
  url: string | null;
  auth_type?: McpAuthType;
  auth_mode?: McpAuthMode | null;
  oauth_provider?: McpOAuthProvider | null;
  scopes?: string[] | null;
  auth_url?: string | null;
  token_url?: string | null;
}): Promise<MCPServer> {
  return request<MCPServer>('/admin/mcp-servers', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateMcpServer(
  serverId: string,
  payload: Partial<{
    client_id: string | null;
    client_secret: string | null;
    connection_config: Record<string, unknown>;
    default_access: McpDefaultAccess | null;
    description: string | null;
    enabled: boolean;
    name: string;
    transport_type: string;
    url: string | null;
    auth_type: McpAuthType;
    auth_mode: McpAuthMode | null;
    oauth_provider: McpOAuthProvider | null;
    scopes: string[] | null;
    auth_url: string | null;
    token_url: string | null;
  }>
): Promise<MCPServer> {
  return request<MCPServer>(`/admin/mcp-servers/${serverId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function deleteMcpServer(serverId: string): Promise<void> {
  await request<void>(`/admin/mcp-servers/${serverId}`, {
    method: 'DELETE',
  });
}

export async function syncMcpServerTools(serverId: string): Promise<void> {
  await request<void>(`/admin/mcp-servers/${serverId}/sync-tools`, {
    method: 'POST',
  });
}

/**
 * Failure codes from `POST /admin/mcp-servers/{id}/test` (grengin-api 0.9.14,
 * which now runs a real connection test). Unknown codes fall back to `message`.
 */
export type McpTestErrorCode =
  | 'server_disabled'
  | 'authentication_required'
  | 'connection_test_unavailable'
  | 'invalid_configuration'
  | 'connection_failed'
  | 'connection_timeout';

export type McpTestConnectionResponse = {
  success: boolean;
  /** Human-readable English message (shown as-is for codes without specific UI). */
  message?: string;
  latency_ms?: number;
  /** Tools discovered on a successful connection test (0.9.14). */
  available_tools?: Array<{ name: string; description?: string }> | string[];
  /** A failure code (0.9.14); absent on success. */
  error?: McpTestErrorCode | string;
};

export async function testMcpConnection(
  serverId: string
): Promise<McpTestConnectionResponse> {
  return request<McpTestConnectionResponse>(
    `/admin/mcp-servers/${serverId}/test`,
    { method: 'POST' }
  );
}

export async function authorizeMcpConnection(
  serverId: string
): Promise<McpAuthorizeConnectionResponse> {
  return request<McpAuthorizeConnectionResponse>(
    `/mcp/connections/${serverId}/authorize`,
    {
      method: 'POST',
    }
  );
}

export async function completeMcpOAuth(
  code: string,
  state: string
): Promise<{ success: boolean; message?: string }> {
  const params = new URLSearchParams({ code, state });
  return request<{ success: boolean; message?: string }>(
    `/mcp/oauth/callback?${params.toString()}`,
    {
      method: 'GET',
    }
  );
}

export async function getOrgConnection(
  serverId: string
): Promise<McpOrgConnection> {
  return request<McpOrgConnection>(
    `/admin/mcp-servers/${serverId}/connection`,
    { method: 'GET' }
  );
}

export async function disconnectOrgConnection(
  serverId: string
): Promise<{ success: boolean; revocation_pending?: boolean }> {
  return request<{ success: boolean; revocation_pending?: boolean }>(
    `/admin/mcp-servers/${serverId}/connection/disconnect`,
    { method: 'POST' }
  );
}

export async function getConnectedUsersCount(
  serverId: string
): Promise<{ count: number }> {
  return request<{ count: number }>(
    `/admin/mcp-servers/${serverId}/connections/count`,
    { method: 'GET' }
  );
}

export async function getServerAccess(serverId: string): Promise<McpServerAccessResponse> {
  return request<McpServerAccessResponse>(`/admin/mcp-servers/${serverId}/access`, {
    method: 'GET',
  });
}

export async function updateServerDefaultAccess(
  serverId: string,
  defaultAccess: McpDefaultAccess | null
): Promise<McpServerAccessResponse> {
  return request<McpServerAccessResponse>(`/admin/mcp-servers/${serverId}/access/default`, {
    method: 'PUT',
    body: JSON.stringify({ default_access: defaultAccess }),
  });
}

export async function createServerAccessRule(
  serverId: string,
  rule: McpAccessRuleCreatePayload
): Promise<McpServerAccessResponse> {
  return request<McpServerAccessResponse>(`/admin/mcp-servers/${serverId}/access/rules`, {
    method: 'POST',
    body: JSON.stringify(rule),
  });
}

export async function deleteServerAccessRule(
  serverId: string,
  ruleId: string
): Promise<void> {
  await request<void>(`/admin/mcp-servers/${serverId}/access/rules/${ruleId}`, {
    method: 'DELETE',
  });
}

export async function getServerToolsAccess(serverId: string): Promise<McpToolAccess[]> {
  return request<McpToolAccess[]>(`/admin/mcp-servers/${serverId}/tools/access`, {
    method: 'GET',
  });
}

export class ToolListChangedError extends ApiError {
  constructor() { super(404, 'The tool list changed; review and save again.'); }
}

export async function updateServerToolsAccess(
  serverId: string,
  payload: McpBulkToolAccessUpdatePayload
): Promise<McpBulkToolAccessResponse> {
  // One entry per tool. Never interpret an error response as partial success.
  const tools = [...new Map(payload.tools.map((tool) => [tool.tool_id, tool])).values()];
  try {
    return await request<McpBulkToolAccessResponse>(`/admin/mcp-servers/${serverId}/tools/access`, {
      method: 'PUT',
      body: JSON.stringify({ ...payload, tools }),
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) throw new ToolListChangedError();
    throw error;
  }
}

/**
 * GET /admin/mcp-servers/{server_id}/overview
 * Full connector detail: identity, per-user connection state, usage, tools,
 * topic groups and access. Requires org-wide `mcp_servers:view`.
 */
export async function getMcpServerOverview(
  serverId: string
): Promise<McpServerOverview> {
  return request<McpServerOverview>(
    `/admin/mcp-servers/${serverId}/overview`,
    { method: 'GET' }
  );
}

/**
 * GET /admin/mcp-servers/{server_id}/people?limit=&offset=
 * Paginated workspace roster with per-user connection state.
 */
export async function getMcpServerPeople(
  serverId: string,
  { limit = 20, offset = 0 }: McpPaginationParams = {}
): Promise<McpServerPeopleResponse> {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  return request<McpServerPeopleResponse>(
    `/admin/mcp-servers/${serverId}/people?${params.toString()}`,
    { method: 'GET' }
  );
}

/**
 * GET /admin/mcp-servers/{server_id}/executions?limit=&offset=
 * Audit log of recorded tool executions.
 */
export async function getMcpServerExecutions(
  serverId: string,
  { limit = 20, offset = 0 }: McpPaginationParams = {}
): Promise<McpExecutionListResponse> {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  return request<McpExecutionListResponse>(
    `/admin/mcp-servers/${serverId}/executions?${params.toString()}`,
    { method: 'GET' }
  );
}

/**
 * PUT /admin/mcp-servers/{server_id}/tools/{tool_id}
 * Enable or disable a single tool. Preserves tool id, description and access
 * policy; the change is audited server-side. Requires `mcp_servers:admin`.
 */
export async function updateMcpServerTool(
  serverId: string,
  toolId: string,
  payload: McpToolUpdatePayload
): Promise<McpOverviewTool> {
  return request<McpOverviewTool>(
    `/admin/mcp-servers/${serverId}/tools/${toolId}`,
    { method: 'PUT', body: JSON.stringify(payload) }
  );
}

export async function getToolAccess(toolId: string): Promise<McpToolAccess> {
  return request<McpToolAccess>(`/admin/mcp-tools/${toolId}/access`, {
    method: 'GET',
  });
}

export async function updateToolAccess(
  toolId: string,
  payload: McpToolAccessUpdatePayload
): Promise<McpToolAccess> {
  return request<McpToolAccess>(`/admin/mcp-tools/${toolId}/access`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}
