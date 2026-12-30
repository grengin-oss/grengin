// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0
import type { UploadedFile } from './chatApi';

/** Every generation must use the explicit model/provider pair selected by the UI. */
export interface ChatStreamInput {
  message: string;
  provider: string;
  modelName: string;
  uploadedFiles?: UploadedFile[];
  webSearch?: boolean;
  selectedMcpServers?: string[];
  /** Project the chat was started from; the API links it before the first turn (API 1.0.3+). */
  projectId?: string | null;
  /**
   * Skills to apply to this turn on top of the ones linked to the conversation.
   * Needed for a new chat's first message: there is no conversation to link to
   * until the stream has started, so links alone only take effect from turn two.
   */
  selectedSkills?: string[];
}

export function requireChatProvider(provider: string): string {
  if (!provider?.trim()) throw new Error('Select an available provider before continuing.');
  return provider;
}

/** Shared by send, edit and regenerate; never invent a provider or model. */
export function buildChatInput(input: ChatStreamInput) {
  const provider = requireChatProvider(input.provider);
  if (!input.modelName?.trim()) throw new Error('Select an available model before sending a message.');
  return {
    provider,
    model_name: input.modelName,
    config: {},
    web_search: input.webSearch || false,
    selected_tools: [] as string[],
    selected_mcp_servers: input.selectedMcpServers || [],
    messages: [{ role: 'user', content: input.message, files: input.uploadedFiles || [] }],
    ...(input.projectId ? { project_id: input.projectId } : {}),
    ...(input.selectedSkills?.length ? { selected_skills: input.selectedSkills } : {}),
  };
}
