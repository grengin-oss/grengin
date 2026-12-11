// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';

// API tests do not mount Svelte; auth state only stores values here.
(globalThis as any).$state = <T>(value: T): T => value;
const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.delete(key),
};
const { setAuth, initAuth } = await import('../src/lib/features/auth/state.svelte.js');
const { listProjects, enableProjectMcpServer, contributeArtifact } = await import('../src/lib/api/projectsApi.js');
setAuth('fixture-token', 'fixture-refresh', { id: 'fixture-user' } as any);
initAuth();

const originalFetch = globalThis.fetch;
const calls: { url: string; method: string; body: any }[] = [];
const allProjects = Array.from({ length: 230 }, (_, i) => ({ id: `p${i}`, name: `Project ${i}` }));
try {
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input), 'http://api.test');
    calls.push({ url: url.toString(), method: options?.method ?? 'GET', body: options?.body ? JSON.parse(String(options.body)) : null });
    if (url.pathname.endsWith('/projects') && (options?.method ?? 'GET') === 'GET') {
      const limit = Number(url.searchParams.get('limit') ?? 20);
      const offset = Number(url.searchParams.get('offset') ?? 0);
      return Response.json({ projects: allProjects.slice(offset, offset + Math.min(limit, 100)), total: allProjects.length, limit, offset });
    }
    if (url.pathname.endsWith('/artifacts')) {
      return Response.json({ id: 's1', project_id: 'p1', file_name: 'Notes', processing_status: 'ready' });
    }
    return new Response(null, { status: 204 });
  };

  const listed = await listProjects();
  assert.equal(listed.projects.length, 230, 'projects past the first page are listed');
  assert.equal(listed.total, 230);
  assert.equal(new Set(listed.projects.map((p) => p.id)).size, 230, 'no project is listed twice');
  assert.equal(calls.length, 3, '230 projects take three pages of 100');

  await enableProjectMcpServer('p1', 'server-1');
  assert.deepEqual(calls.at(-1)?.body, { server_id: 'server-1' });

  const source = await contributeArtifact('p1', { title: 'Notes', content: '# Notes', contentType: 'text/markdown' });
  assert.deepEqual(calls.at(-1)?.body, { title: 'Notes', content: '# Notes', content_type: 'text/markdown' });
  assert.equal(source.processingStatus, 'ready');
  console.log('Projects API: paging past 20, snake_case connector and Save to Project bodies passed');
} finally {
  globalThis.fetch = originalFetch;
}
