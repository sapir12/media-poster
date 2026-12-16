import { test } from 'node:test';
import assert from 'node:assert/strict';
import { delimiter, resolve } from 'node:path';
import { applyGlobalArgs, parseGlobalArgs } from '../src/globalArgs.ts';
import { isNewer, parseVersion } from '../src/config/version.ts';

const HOME = resolve('/mp-home');

test('--home and --path before the command; the rest is the command', () => {
  assert.deepEqual(parseGlobalArgs(['--home', HOME, '--path', 'C:\\a;;C:\\b c', 'publish', '--dry-run']),
    { home: HOME, path: ['C:\\a', 'C:\\b c'], rest: ['publish', '--dry-run'] });
  assert.deepEqual(parseGlobalArgs(['serve']), { path: [], rest: ['serve'] });
  // After the command, --home belongs to the command (and is refused there).
  assert.deepEqual(parseGlobalArgs(['plan', '--home', HOME]), { path: [], rest: ['plan', '--home', HOME] });
});

test('bad global options are refused', () => {
  assert.equal(parseGlobalArgs(['--home']), null);
  assert.equal(parseGlobalArgs(['--home', '', 'serve']), null);
  assert.equal(parseGlobalArgs(['--home', 'relative\\dir', 'serve']), null);
  assert.equal(parseGlobalArgs(['--path']), null);
});

test('applyGlobalArgs sets the home and puts --path dirs first', () => {
  const env: NodeJS.ProcessEnv = { Path: 'C:\\old', MEDIA_POSTER_HOME: 'C:\\other' };
  applyGlobalArgs({ home: HOME, path: ['C:\\a', 'C:\\b'], rest: [] }, env);
  assert.equal(env.MEDIA_POSTER_HOME, HOME);
  assert.equal(env.Path, ['C:\\a', 'C:\\b', 'C:\\old'].join(delimiter));
  assert.equal(env.PATH, undefined);
  const empty: NodeJS.ProcessEnv = {};
  applyGlobalArgs({ path: [], rest: [] }, empty);
  assert.deepEqual(empty, {});
});

test('version compare', () => {
  assert.deepEqual(parseVersion('v1.2.3'), [1, 2, 3]);
  assert.equal(parseVersion('1.2'), null);
  assert.equal(isNewer('v1.0.0', '0.9.9'), true);
  assert.equal(isNewer('v0.10.0', '0.9.0'), true);
  assert.equal(isNewer('v1.0.0', '1.0.0'), false);
  assert.equal(isNewer('v0.9.0', '1.0.0'), false);
  assert.equal(isNewer('nightly', '1.0.0'), false);
});
