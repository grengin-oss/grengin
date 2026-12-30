// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { buildChatInput } from '../src/lib/api/chatInput.js';
import {
  hasMoreRows,
  initialToolRowLimits,
  loadMoreRows,
  visibleRows,
} from '../src/lib/features/chat/toolRows.js';

// Skills turned on in a new chat travel with its first message.
const input = { message: 'Hi', provider: 'openai', modelName: 'gpt-5' };
assert.deepEqual(
  buildChatInput({ ...input, selectedSkills: ['skill-a', 'skill-b'] }).selected_skills,
  ['skill-a', 'skill-b'],
);
assert.ok(!('selected_skills' in buildChatInput(input)));
assert.ok(!('selected_skills' in buildChatInput({ ...input, selectedSkills: [] })));

// The Tools popup opens with 5 connectors and 5 skills.
const connectors = Array.from({ length: 6 }, (_, i) => `connector-${i + 1}`);
const skills = Array.from({ length: 11 }, (_, i) => `skill-${i + 1}`);
let limits = initialToolRowLimits();
assert.deepEqual(visibleRows(connectors, limits.connectors), connectors.slice(0, 5));
assert.deepEqual(visibleRows(skills, limits.skills), skills.slice(0, 5));

// Each "Load more" adds 5 rows, in order, to its own section only.
limits = loadMoreRows(limits, 'skills');
assert.deepEqual(visibleRows(skills, limits.skills), skills.slice(0, 10));
assert.equal(visibleRows(connectors, limits.connectors).length, 5);
assert.ok(hasMoreRows(skills.length, limits.skills), 'one skill is still hidden');

limits = loadMoreRows(limits, 'connectors');
assert.deepEqual(visibleRows(connectors, limits.connectors), connectors);
assert.equal(visibleRows(skills, limits.skills).length, 10);

// The button goes away once every row is showing.
limits = loadMoreRows(limits, 'skills');
assert.deepEqual(visibleRows(skills, limits.skills), skills);
assert.ok(!hasMoreRows(skills.length, limits.skills));
assert.ok(!hasMoreRows(connectors.length, limits.connectors));
assert.ok(!hasMoreRows(5, initialToolRowLimits().skills), 'exactly 5 rows need no button');
assert.ok(!hasMoreRows(0, initialToolRowLimits().skills));

// Reopening the popup starts both sections over at 5.
assert.deepEqual(initialToolRowLimits(), { connectors: 5, skills: 5 });

console.log('Chat tools: first-message skills and Tools popup Load more passed');
