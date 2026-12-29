// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import { parseToolPromptResolution, resolveToolPrompt } from '../src/lib/features/chat/toolPromptState';
import { safeHttpsUrl } from '../src/lib/features/chat/toolPromptUrl';
import type { ChatMessage, McpElicitationRequest } from '../src/lib/types/chat';

const question: McpElicitationRequest = {
  prompt_id: 'first', tool_id: 'same-tool', server_id: 'fixture', server_name: 'Fixture',
  mode: 'form', message: 'First question', status: 'pending',
};
const message: ChatMessage = {
  id: 'reply', role: 'assistant', content: '', timestamp: '2026-12-29T00:00:00Z',
  mcpElicitationRequests: [question, { ...question, prompt_id: 'second' }],
};
const resolved = parseToolPromptResolution({ prompt_id: 'first', decision: 'accept' });
assert.ok(resolved);
const replayed = resolveToolPrompt(message, resolved);
assert.deepEqual(replayed.mcpElicitationRequests?.map((prompt) => prompt.status), ['accept', 'pending']);
assert.deepEqual(resolveToolPrompt(replayed, resolved), replayed, 'replaying the same event is harmless');
assert.equal(parseToolPromptResolution({ prompt_id: 'first', decision: 'pending' }), undefined);
assert.equal(parseToolPromptResolution({ tool_id: 'same-tool', decision: 'accept' }), undefined);

for (const invalid of ['javascript:', 'http://example.test', '//example.test', 'https://user@example.test']) {
  assert.equal(safeHttpsUrl(invalid), undefined);
}
assert.equal(safeHttpsUrl('https://example.test/file'), 'https://example.test/file');
console.log('MCP prompt replay and HTTPS resource URL checks passed');
