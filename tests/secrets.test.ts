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

// SDDL writes well-known principals as 2-letter aliases. Fixed ones map to fixed SIDs; LA/LG (the built-in
// Administrator / Guest account, RID 500/501) are relative to the machine, taken from the user's own SID prefix.
const ALIASES: Record<string, string> = {
  SY: 'S-1-5-18', BA: 'S-1-5-32-544', BU: 'S-1-5-32-545', BG: 'S-1-5-32-546', PU: 'S-1-5-32-547', AU: 'S-1-5-11',
  WD: 'S-1-1-0', CO: 'S-1-3-0', OW: 'S-1-3-4', LS: 'S-1-5-19', NS: 'S-1-5-20', IU: 'S-1-5-4', AN: 'S-1-5-7',
};
const FULL = new Set(['FA', '0x1f01ff']);

function aceSid(principal: string, me: string): string {
  if (principal.startsWith('S-1-')) return principal;
  if (ALIASES[principal]) return ALIASES[principal];
  const prefix = /^(S-1-5-21-\d+-\d+-\d+)-\d+$/.exec(me)?.[1];
  if (prefix && principal === 'LA') return `${prefix}-500`;
  if (prefix && principal === 'LG') return `${prefix}-501`;
  return principal; // unknown alias: never equal to an allowed SID
}

// Problems with a DACL in SDDL: the user (SID me) must have full access; besides the user only
// SYSTEM (S-1-5-18) and Administrators (S-1-5-32-544) may appear.
function aclProblems(sddl: string, me: string): string[] {
  const out: string[] = [];
  if (!/D:PAI?\(/.test(sddl)) out.push('inheritance not removed');
  const aces = [...sddl.matchAll(/\(([^)]*)\)/g)].map((m) => m[1].split(';'));
  const allowed = new Set([me, 'S-1-5-18', 'S-1-5-32-544']);
  for (const ace of aces) {
    const sid = aceSid(ace[5] ?? '', me);
    if (!allowed.has(sid)) out.push(`unexpected principal ${ace[5]}`);
  }
  if (!aces.some((a) => a[0] === 'A' && FULL.has(a[2]) && aceSid(a[5] ?? '', me) === me)) out.push('current user without full access');
  return out;
}

test('ACL rule by SID: aliases resolve, the built-in Administrator is LA, others fail', () => {
  const me = 'S-1-5-21-111-222-333-1001';
  assert.deepEqual(aclProblems(`D:PAI(A;;FA;;;${me})`, me), []);
  assert.deepEqual(aclProblems(`D:PAI(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;${me})`, me), []);
  // The CI runner runs as the built-in Administrator: its own SID comes back as "LA".
  const admin = 'S-1-5-21-111-222-333-500';
  assert.deepEqual(aclProblems('D:PAI(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;LA)', admin), []);
  assert.deepEqual(aclProblems('D:PAI(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;LA)', me),
    ['unexpected principal LA', 'current user without full access']);
  assert.deepEqual(aclProblems(`D:PAI(A;;FA;;;${me})(A;;FR;;;BU)`, me), ['unexpected principal BU']);
  assert.deepEqual(aclProblems(`D:PAI(A;;FA;;;${me})(A;;FA;;;S-1-5-21-9-9-9-1002)`, me), ['unexpected principal S-1-5-21-9-9-9-1002']);
  assert.deepEqual(aclProblems(`D:PAI(A;;FR;;;${me})`, me), ['current user without full access']);
  assert.deepEqual(aclProblems(`D:AI(A;;FA;;;${me})`, me), ['inheritance not removed']);
});

// Current user: full access. SYSTEM and Administrators may stay: an elevated token (e.g. the CI runner) puts them
// in the new file's default DACL, and both can read any file anyway. Any other principal fails.
// Checked by SID (icacls /save writes SDDL, aliases resolved), not by localized account names.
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
  assert.deepEqual(aclProblems(sddl, me), [], sddl);
});
