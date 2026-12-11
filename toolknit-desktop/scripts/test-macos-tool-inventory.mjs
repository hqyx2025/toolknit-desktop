import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { LAZY_TOOL_SPECS } from '../src/features/lazy-tools.js';

const [catalog, todo] = await Promise.all([
  readFile(new URL('../index.html', import.meta.url), 'utf8'),
  readFile(new URL('../../docs/MACOS_PORT_TODO.zh-CN.md', import.meta.url), 'utf8')
]);
const cardIds = [...catalog.matchAll(/\bdata-tool="([\w-]+)"/g)].map(match => match[1]);
const checklistIds = [...todo.matchAll(/^\| \[[ x]\] \| `([\w-]+)` \| .+ \|$/gm)].map(match => match[1]);

assert.ok(cardIds.length, 'Desktop tool catalog should contain tool cards');
assert.equal(new Set(cardIds).size, cardIds.length, 'Desktop card IDs must be unique');
assert.equal(new Set(checklistIds).size, checklistIds.length, 'macOS checklist must track each tool once');
assert.deepEqual([...checklistIds].sort(), [...cardIds].sort(), 'macOS checklist must track every tool card');
assert.deepEqual([...cardIds].sort(), Object.keys(LAZY_TOOL_SPECS).sort(), 'Verify all desktop tool entry points are tracked');

console.log(`macOS checklist tracks ${checklistIds.length} desktop tools.`);
