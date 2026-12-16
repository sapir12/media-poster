import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { secretsPath, setAclRunner, writeSecrets } from '../src/config/secrets.ts';
import { tempDir } from './helpers.ts';

const TOKEN = 'IGAAaclTOKEN0123456789abcdefSECRET';
const file = { version: 1 as const, profiles: { p: { instagram: { token: TOKEN, user_id: '1', username: 'u', saved_at: '', expires_at: null } } } };

test('writeSecrets runs the ACL step on the written file; a failure is a warning without token text', (t) => {
  const data = tempDir(t);
  const calls: string[] = [];
  const prev = setAclRunner((f) => { calls.push(f); });
  t.after(() => { setAclRunner(prev); });
  const warnings: string[] = [];
  writeSecrets(data, file, (m) => warnings.push(m));
  assert.deepEqual(calls, [secretsPath(data)]);
  assert.equal(warnings.length, 0);
  setAclRunner(() => { throw Object.assign(new Error('failed'), { stderr: Buffer.from(`Access is denied. ${TOKEN}\r\nmore`) }); });
  writeSecrets(data, file, (m) => warnings.push(m));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^secrets\.json: could not limit access to your Windows user \(icacls: Access is denied\. \[token\]\)$/);
});

// Current user: full access. SYSTEM (S-1-5-18, SDDL "SY") and Administrators (S-1-5-32-544, "BA") may stay:
// an elevated token (e.g. the CI runner) puts them in the new file's default DACL, and both can read any file anyway.
// Any other principal fails. Checked by SID (icacls /save writes SDDL), not by localized account names.
test('Windows: the real icacls call leaves only the current user (plus SYSTEM, Administrators) on secrets.json', { skip: process.platform !== 'win32' }, (t) => {
  const data = tempDir(t);
  const warnings: string[] = [];
  writeSecrets(data, file, (m) => warnings.push(m));
  assert.equal(warnings.length, 0);
  const sys32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  const csv = execFileSync(join(sys32, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' });
  const me = /"(S-1-[\d-]+)"/.exec(csv)?.[1];
  assert.ok(me, csv);
  const saved = join(data, 'acl.txt');
  execFileSync(join(sys32, 'icacls.exe'), [secretsPath(data), '/save', saved]);
  const sddl = readFileSync(saved, 'utf16le');
  assert.match(sddl, /D:PAI?\(/, 'inheritance removed (P)');
  const aces = [...sddl.matchAll(/\(([^)]*)\)/g)].map((m) => m[1].split(';'));
  const allowed = new Set([me, 'SY', 'S-1-5-18', 'BA', 'S-1-5-32-544']);
  for (const ace of aces) assert.ok(allowed.has(ace[5]), `unexpected principal ${ace[5]} in ${sddl}`);
  assert.ok(aces.some((a) => a[0] === 'A' && a[2] === 'FA' && a[5] === me), `current user without F: ${sddl}`);
});
