import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { TABLES } from '../src/web/client/strings.ts';
import { CLIENT_DIR } from '../src/web/static.ts';

test('every key exists in all 3 tables', () => {
  const keys = Object.keys(TABLES.en).sort();
  for (const [lang, table] of Object.entries(TABLES)) {
    assert.deepEqual(Object.keys(table).sort(), keys, lang);
    for (const [k, v] of Object.entries(table)) assert.ok(typeof v === 'string' && v.trim() !== '', `${lang} ${k}`);
  }
});

function clientFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? clientFiles(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []);
}

test('client code: keys used exist, text inputs have dir=auto, types strip', () => {
  const files = clientFiles(CLIENT_DIR);
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    assert.doesNotThrow(() => stripTypeScriptTypes(src), file);
    for (const m of src.matchAll(/\btf?\('([\w.]+)'[,)]/g)) assert.ok(m[1] in TABLES.en, `${file}: ${m[1]}`);
    assert.doesNotMatch(src, /h\('(input|textarea)', \{ type: 'text'(?![^}]*dir: 'auto')/, file);
    assert.doesNotMatch(src, /h\('textarea'(?![^)]*dir: 'auto')/, file);
  }
});

test('keys built at run time exist', async () => {
  const { NEW_STEPS } = await import('../src/web/client/wizard/model.ts');
  const { YT_CATEGORIES } = await import('../src/shared/draft.ts');
  const { FIT_MODES } = await import('../src/shared/fit.ts');
  const keys = [
    ...NEW_STEPS.map((s) => `wizard.step.${s}`),
    ...YT_CATEGORIES.map((c) => `cat.${c}`),
    ...FIT_MODES.map((m) => `fit.${m}`),
    ...['reel', 'story', 'image', 'carousel', 'short', 'video'].map((x) => `type.${x}`),
    ...['chars', 'hashtags', 'bytes', 'angle', 'empty'].map((x) => `issue.${x}`),
    ...['chars', 'hashtags', 'bytes'].map((x) => `count.${x}`),
    ...['tickTwo', 'needInstagram', 'tooMany', 'notConnected', 'ytVideoOnly', 'ytMulti', 'splitFirst'].map((x) => `wizard.${x}`),
    ...['noProfile', 'noUpload', 'uploading', 'uploadFailed', 'noFiles', 'tooManyFiles', 'fileTwice', 'slug', 'noPlatform',
      'multiNeedsInstagram', 'multiYoutube', 'imageYoutube', 'notConnected', 'badType', 'duration', 'badFit', 'badPrivacy',
      'badCategory', 'thumbnailType', 'badTemplate', 'text'].map((x) => `rule.${x}`),
    ...['badFileType', 'fileTooLarge', 'badMedia', 'batchGone', 'uploadBroken', 'frozen', 'filesFixed', 'fileMissing',
      'badThumbnail', 'noPreview', 'busy'].map((x) => `err.${x}`),
  ];
  for (const k of keys) assert.ok(k in TABLES.en, k);
});
