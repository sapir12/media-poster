import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SHARED_DIR } from '../src/web/static.ts';
import { start } from './web.helpers.ts';

test('every module the browser loads is served, starting from /app/app.ts', async (t) => {
  const s = await start(t);
  const cookie = await s.login();
  const seen = new Set<string>();
  const queue = ['/app/app.ts'];
  while (queue.length > 0) {
    const path = queue.shift()!;
    if (seen.has(path)) continue;
    seen.add(path);
    const res = await s.fetch(path, { headers: { Cookie: cookie } });
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get('content-type') ?? '', /javascript/, path);
    const code = await res.text();
    for (const m of code.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+'([^']+)'/gm)) {
      queue.push(new URL(m[1], `http://x${path}`).pathname);
    }
  }
  assert.ok(seen.has('/shared/draft.ts'));
  assert.ok(seen.has('/app/wizard/wizard.ts'));
});

test('shared code uses no Node APIs and imports only shared files', () => {
  for (const name of readdirSync(SHARED_DIR)) {
    const src = readFileSync(join(SHARED_DIR, name), 'utf8');
    assert.doesNotMatch(src, /from 'node:|\bBuffer\b|\bprocess\./, name);
    for (const m of src.matchAll(/from '([^']+)'/g)) assert.match(m[1], /^\.\/[\w.]+\.ts$/, `${name}: ${m[1]}`);
  }
});
