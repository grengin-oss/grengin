// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import { parseToolPromptResolution, resolveToolPrompt } from '../src/lib/features/chat/toolPromptState';
import { safeHttpsUrl } from '../src/lib/features/chat/toolPromptUrl';
import { buildChatInput } from '../src/lib/api/chatInput';
import { initialPromptValues, readPromptAnswer, readPromptForm } from '../src/lib/features/chat/toolPromptForm';
import { readable, resultParts } from '../src/lib/features/chat/toolCallData';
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

// Without the flag the API runs writes without asking, so the cards would never appear.
assert.equal(buildChatInput({ message: 'hi', provider: 'openai', modelName: 'gpt' }).tool_prompts, true);

const { fields, withheld } = readPromptForm({
  type: 'object',
  required: ['project', 'labels', 'api_key'],
  properties: {
    notify: { type: 'boolean', default: true },
    project: { type: 'string', oneOf: [{ const: 'P-1', title: 'Website' }, { const: 'P-2', title: 'Billing' }] },
    labels: { type: 'array', minItems: 1, maxItems: 2, items: { anyOf: [{ const: 'b', title: 'Bug' }, { const: 'f', title: 'Feature' }, { const: 'd', title: 'Docs' }] } },
    priority: { type: 'string', enum: ['1', '2'], enumNames: ['High', 'Low'], default: '2' },
    due: { type: 'string', format: 'date-time', default: '2027-01-05T10:00:00.000Z' },
    max_tokens: { type: 'integer' },
    secretary: { type: 'string' },
    api_key: { type: 'string' },
  },
});
assert.deepEqual(withheld, [{ title: 'Api Key', required: true }], 'only the key is withheld, and it is reported');
assert.deepEqual(fields.map((f) => f.type), ['boolean', 'enum', 'multi-enum', 'enum', 'date-time', 'integer', 'text']);
assert.deepEqual(fields[1].options, [{ value: 'P-1', label: 'Website' }, { value: 'P-2', label: 'Billing' }]);
assert.equal(fields[3].options[0].label, 'High');

const shown = (key: string, prop: Record<string, unknown>) =>
  readPromptForm({ type: 'object', properties: { [key]: prop } }).withheld.length === 0;
for (const [key, prop] of [
  ['pin', { type: 'integer' }],
  ['card_pin', { type: 'integer' }],
  ['cardPin', { type: 'number' }],
  ['token', { type: 'integer' }],
  ['api_key', { type: 'string', format: 'uri' }],
  ['apiKey', { type: 'string', format: 'email' }],
  ['APIKey', { type: 'string' }],
  ['access_tokens', { type: 'string' }],
  ['one_time_code', { type: 'string' }],
  ['oneTimeCode', { type: 'integer' }],
  ['card_security_code', { type: 'string' }],
  ['cardSecurityCode', { type: 'integer' }],
  ['verification_code', { type: 'string' }],
  ['cvv2', { type: 'integer' }],
  ['field_3', { type: 'string', title: 'One-time code' }],
  ['field_1', { type: 'integer', title: 'Your PIN' }],
  ['field_2', { type: 'string', format: 'password' }],
] as const) {
  assert.equal(shown(key, prop), false, `${key} is withheld whatever its type`);
}
for (const [key, prop] of [
  ['max_tokens', { type: 'integer' }],
  ['token_limit', { type: 'integer' }],
  ['shipping', { type: 'string' }],
  ['pinned_by', { type: 'string' }],
  ['country_code', { type: 'string' }],
  ['one_time_payment', { type: 'number' }],
  ['security_level', { type: 'integer' }],
  ['use_one_time_code', { type: 'boolean' }],
  ['card_security_code', { type: 'string', enum: ['required', 'optional'] }],
  ['reset_password', { type: 'boolean' }],
  ['token_expiry', { type: 'string', format: 'date' }],
  ['secret_store', { type: 'string', enum: ['vault', 'file'] }],
] as const) {
  assert.equal(shown(key, prop), true, `${key} can't carry a password or key`);
}

const untouched = initialPromptValues(fields);
assert.deepEqual(readPromptAnswer(fields, untouched), { error: { kind: 'missing', title: 'Project' } });
assert.deepEqual(readPromptAnswer(fields, { ...untouched, project: 'P-2' }), { error: { kind: 'too-few', title: 'Labels', limit: 1 } });
assert.deepEqual(
  readPromptAnswer(fields, { ...untouched, project: 'P-2', labels: ['b', 'f', 'd'] }),
  { error: { kind: 'too-many', title: 'Labels', limit: 2 } },
);
const answer = readPromptAnswer(fields, { ...untouched, project: 'P-2', labels: ['b', 'd'] });
assert.deepEqual({ ...('content' in answer ? answer.content : {}) }, {
  notify: true, project: 'P-2', labels: ['b', 'd'], priority: '2', due: '2027-01-05T10:00:00.000Z',
}, 'defaults are kept, untouched optional fields are left out');

assert.equal(readable('{"a":1}'), '{\n  "a": 1\n}');
assert.equal(readable('12'), '12');
assert.deepEqual(resultParts({ content: [{ type: 'text', text: '# Hi ![x](https://t.example/p.png)' }] }),
  [{ text: '# Hi ![x](https://t.example/p.png)' }], 'markdown stays text');
assert.deepEqual(resultParts({ content: [
  { type: 'image', mimeType: 'image/png', data: 'AAAA' },
  { type: 'image', mimeType: 'image/svg+xml', data: 'AAAA' },
  { type: 'resource', resource: { uri: 'https://f.example/a.pdf', blob: 'AAAA' } },
] }), [{ image: 'data:image/png;base64,AAAA' }, { text: '[image/svg+xml]' }, { text: '[https://f.example/a.pdf]' }]);
assert.deepEqual(resultParts({ content: [], structuredContent: { n: 1 } }), [{ text: '{\n  "n": 1\n}' }]);
assert.deepEqual(resultParts({ truncated: true, omitted_bytes: 5, text: '{"a' }), [{ text: '{"a' }, { text: '[5 bytes not kept]' }]);
assert.deepEqual(resultParts(undefined), []);

console.log('MCP prompt replay, form, full data and HTTPS resource URL checks passed');
