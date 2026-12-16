// install.ps1 / uninstall.ps1 / pack.ps1 (DESIGN §19). Only checks that change nothing on the PC:
// ASCII, parse in Windows PowerShell 5.1 and PowerShell 7, dry runs into a temp root, task XML read
// into an in-memory task definition (never registered).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './helpers.ts';

const SCRIPTS = fileURLToPath(new URL('../scripts/', import.meta.url));
const NAMES = ['install.ps1', 'uninstall.ps1', 'pack.ps1'];
const win = process.platform === 'win32';

function shells(): string[] {
  return ['powershell.exe', 'pwsh.exe'].filter((sh) => spawnSync(sh, ['-NoProfile', '-Command', 'exit 0']).status === 0);
}

function ps(sh: string, args: string[], env: NodeJS.ProcessEnv = {}): { code: number; out: string } {
  const r = spawnSync(sh, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', ...args], {
    encoding: 'utf8', env: { ...process.env, ...env }, timeout: 120_000, windowsHide: true,
  });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}

test('scripts are ASCII only, without BOM (irm | iex in Windows PowerShell 5.1)', () => {
  for (const name of NAMES) {
    const bytes = readFileSync(join(SCRIPTS, name));
    assert.ok(bytes.every((b) => b < 128), name);
  }
});

test('scripts parse in Windows PowerShell 5.1 and PowerShell 7', { skip: !win }, () => {
  const found = shells();
  assert.ok(found.includes('powershell.exe'), 'Windows PowerShell 5.1');
  for (const sh of found) {
    for (const name of NAMES) {
      const cmd = `$e=$null; [void][Management.Automation.Language.Parser]::ParseFile('${join(SCRIPTS, name)}', [ref]$null, [ref]$e); $e.Count`;
      assert.equal(execFileSync(sh, ['-NoProfile', '-Command', cmd], { encoding: 'utf8' }).trim(), '0', `${sh} ${name}`);
    }
  }
});

function fakeRelease(dir: string, hash?: string): string {
  const zip = join(dir, 'media-poster-v9.8.7.zip');
  writeFileSync(zip, 'not a real zip; a dry run only checks the hash');
  const sum = hash ?? createHash('sha256').update(readFileSync(zip)).digest('hex');
  writeFileSync(join(dir, 'SHA256SUMS'), `${sum}  media-poster-v9.8.7.zip\n`);
  return zip;
}

const OFF = ['-NoTasks', '-NoShortcuts', '-NoWinget', '-NoStart'];

test('install dry run (as a file): prints the actions, creates nothing', { skip: !win }, (t) => {
  const dir = tempDir(t);
  const zip = fakeRelease(dir);
  const root = join(dir, 'root');
  for (const sh of shells()) {
    const r = ps(sh, ['-File', join(SCRIPTS, 'install.ps1'), '-ZipPath', zip, '-InstallRoot', root, '-DryRun', ...OFF]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /SHA-256 ok: media-poster-v9\.8\.7\.zip/);
    assert.match(r.out, /\[dry-run\] unzip media-poster-v9\.8\.7\.zip/);
    assert.match(r.out, /\[dry-run\] create .*settings\.yaml/);
    assert.match(r.out, /\[dry-run\] end: 9\.8\.7 would be installed; nothing was changed\./);
    assert.equal(existsSync(root), false, sh);
  }
});

test('install as "irm | iex": options from environment variables; no exit, nothing created', { skip: !win }, (t) => {
  const dir = tempDir(t);
  const zip = fakeRelease(dir);
  const root = join(dir, 'root');
  const env = {
    MEDIA_POSTER_ZIP: zip, MEDIA_POSTER_INSTALL_ROOT: root, MEDIA_POSTER_DRY_RUN: '1', MEDIA_POSTER_NO_TASKS: '1',
    MEDIA_POSTER_NO_SHORTCUTS: '1', MEDIA_POSTER_NO_WINGET: '1', MEDIA_POSTER_NO_START: '1',
  };
  const script = join(SCRIPTS, 'install.ps1');
  for (const sh of shells()) {
    // Same text an "irm" of the release asset gives; "after" proves the window would stay open.
    const r = ps(sh, ['-Command', `[IO.File]::ReadAllText('${script}') | iex; 'after'`], env);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /nothing was changed\.\s+after/);
    assert.equal(existsSync(root), false, sh);
  }
});

test('install: hash mismatch stops before any change; a test root needs -NoTasks -NoShortcuts', { skip: !win }, (t) => {
  const dir = tempDir(t);
  const zip = fakeRelease(dir, '0'.repeat(64));
  const root = join(dir, 'root');
  let r = ps('powershell.exe', ['-File', join(SCRIPTS, 'install.ps1'), '-ZipPath', zip, '-InstallRoot', root, ...OFF]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /SHA256SUMS says 0{64}\. Nothing was changed\./);
  assert.equal(existsSync(root), false);

  // Not a dry run, tasks on, test root: refused first (and the bad hash would stop it anyway).
  r = ps('powershell.exe', ['-File', join(SCRIPTS, 'install.ps1'), '-ZipPath', zip, '-InstallRoot', root, '-NoWinget', '-NoStart']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /for tests only: add -NoTasks -NoShortcuts/);
  assert.equal(existsSync(root), false);
});

test('install dry run: the 4 task XMLs load into a task definition with the §19.1 options', { skip: !win }, (t) => {
  const dir = tempDir(t);
  const zip = fakeRelease(dir);
  // Test root + dry run: prints the XML, registers nothing. Without -DryRun a test root refuses tasks.
  const root = join(dir, 'root');
  const r = ps('powershell.exe', ['-File', join(SCRIPTS, 'install.ps1'), '-ZipPath', zip, '-InstallRoot', root, '-DryRun', '-NoWinget', '-NoStart']);
  assert.equal(r.code, 0, r.out);
  const xmlFile = join(dir, 'tasks.txt');
  writeFileSync(xmlFile, r.out);
  // NewTask(0) + XmlText only parses and checks the XML; nothing is saved in Task Scheduler.
  const check = `
    $text = [IO.File]::ReadAllText('${xmlFile}')
    $svc = New-Object -ComObject Schedule.Service; $svc.Connect()
    foreach ($m in [regex]::Matches($text, '(?s)<\\?xml.*?</Task>')) {
      $d = $svc.NewTask(0); $d.XmlText = $m.Value
      $tr = $d.Triggers.Item(1); $s = $d.Settings; $a = $d.Actions.Item(1)
      '{0}|{1}|{2}|{3}|{4}|{5}|{6}|{7}|{8}' -f $tr.Type, $tr.Repetition.Interval, $tr.Repetition.Duration, $s.ExecutionTimeLimit,
        $s.WakeToRun, $s.StartWhenAvailable, $s.MultipleInstances, $s.DisallowStartIfOnBatteries, $s.StopIfGoingOnBatteries
      if (-not $a.Path.EndsWith('conhost.exe') -or -not $a.Arguments.StartsWith('--headless "')) { throw 'action' }
      if ($a.Arguments -notmatch '--home "[^"]+MediaPoster" --path "[^"]*" ') { throw 'home/path' }
    }`;
  const lines = execFileSync('powershell.exe', ['-NoProfile', '-Command', check], { encoding: 'utf8' }).trim().split(/\r?\n/);
  // Trigger types: 9 logon, 1 time, 2 daily. MultipleInstances 2 = IgnoreNew. Empty duration = no end.
  assert.deepEqual(lines, [
    '9|||PT0S|False|True|2|False|False',
    '1|PT10M||PT1H|True|True|2|False|False',
    '1|PT5M||PT2H|True|True|2|False|False',
    '2|||PT1H|False|True|2|False|False',
  ]);
  for (const cmd of ['serve', 'plan', 'publish', 'refresh-tokens']) assert.ok(r.out.includes(`[dry-run] register task 'Media Poster - ${cmd}'`));
  assert.equal(existsSync(root), false);
});

test('uninstall dry run: finds the root from its own folder, asks nothing, deletes nothing', { skip: !win }, (t) => {
  // Long path: TEMP may be an 8.3 name (CI: C:\Users\RUNNER~1\...), while the script prints $PSScriptRoot in full.
  const dir = realpathSync.native(tempDir(t));
  const prog = join(dir, 'Programs', 'MediaPoster');
  const home = join(dir, 'MediaPoster');
  const copy = join(prog, 'uninstall.ps1');
  execFileSync('powershell.exe', ['-NoProfile', '-Command',
    `New-Item -ItemType Directory -Force '${join(prog, 'app')}','${join(home, 'data')}' | Out-Null; Copy-Item '${join(SCRIPTS, 'uninstall.ps1')}' '${copy}'`]);
  writeFileSync(join(home, 'settings.yaml'), "paths:\n  data: ./data\n  media: 'D:\\Media Poster''s files'\n");
  const r = ps('powershell.exe', ['-File', copy, '-DryRun', '-NoTasks', '-NoShortcuts']);
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.includes(`[dry-run] delete ${prog}`), r.out);
  assert.ok(r.out.includes("Media:   D:\\Media Poster's files"), r.out);
  assert.match(r.out, /would ask: Delete .*MediaPoster \(settings, database, tokens\)\? default No/);
  assert.match(r.out, /nothing was changed/);
  assert.ok(existsSync(copy) && existsSync(join(home, 'settings.yaml')));
});
