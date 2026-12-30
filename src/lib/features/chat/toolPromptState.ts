// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import type { ChatMessage } from '../../types/chat';

export type ToolPromptResolution = {
  prompt_id: string;
  decision: 'allow_once' | 'allow_always' | 'deny' | 'accept' | 'decline' | 'cancel';
};

export function parseToolPromptResolution(data: unknown): ToolPromptResolution | undefined {
  if (!data || typeof data !== 'object' || !('prompt_id' in data) ||
      typeof data.prompt_id !== 'string' || !('decision' in data)) return;
  const { prompt_id, decision } = data;
  switch (decision) {
    case 'allow_once':
    case 'allow_always':
    case 'deny':
    case 'accept':
    case 'decline':
    case 'cancel':
      return { prompt_id, decision };
  }
}

export function resolveToolPrompt(
  message: ChatMessage, { prompt_id, decision }: ToolPromptResolution,
): ChatMessage {
  if (decision === 'allow_once' || decision === 'allow_always' || decision === 'deny') {
    return {
      ...message,
      mcpApprovalRequests: message.mcpApprovalRequests?.map((prompt) =>
        prompt.prompt_id === prompt_id ? { ...prompt, status: decision } : prompt),
    };
  }
  return {
    ...message,
    mcpElicitationRequests: message.mcpElicitationRequests?.map((prompt) =>
      prompt.prompt_id === prompt_id ? { ...prompt, status: decision } : prompt),
  };
}
