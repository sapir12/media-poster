import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OFF_REASONS } from '../src/plan/build.ts';
import { translateMessage } from '../src/web/client/messages.ts';
import { DAYS, slotForm, slotsBody } from '../src/web/client/slotRules.ts';

test('known messages translate; unknown stay as stored', () => {
  assert.equal(translateMessage('he', 'planned'), 'תוכנן');
  assert.equal(translateMessage('ar', 'planned'), 'مُجدول');
  assert.equal(translateMessage('en', 'planned'), 'planned');
  assert.equal(translateMessage('he', 'moved loose file a.mp4 into 2026-12-15_143005-01'),
    'הקובץ a.mp4 הועבר לקבוצה 2026-12-15_143005-01');
  assert.equal(translateMessage('en', 'moved x_1 to .trash/x_1~2'), 'moved x_1 to .trash/x_1~2');
  assert.equal(translateMessage('he', 'moved x_1 to .trash/x_1~2'), 'x_1 הועבר ל-.trash/x_1~2');
  assert.equal(translateMessage('he', 'youtube.title is empty'), 'youtube.title is empty');
  assert.equal(translateMessage('en', OFF_REASONS.notConnected), 'not connected');
});

test('tunnel hold and back-off messages translate, nested parts too', () => {
  const wait = 'tunnel failed (tunnel did not start); uploads that need it wait until 2026-12-16 14:30; queue skipped';
  assert.equal(translateMessage('he', wait), 'המנהרה נכשלה (המנהרה לא עלתה); העלאות שצריכות אותה ממתינות עד 2026-12-16 14:30; התור דולג');
  assert.equal(translateMessage('he', 'error, not counted as an attempt: tunnel did not start'), 'שגיאה, לא נספרת כניסיון: המנהרה לא עלתה');
  assert.equal(translateMessage('he', 'error on attempt 1 of 3: upload lost: Instagram upload state unknown').includes('מצב ההעלאה ל-Instagram לא ידוע'), true);
});

test('every plan off reason has a translation', () => {
  for (const reason of Object.values(OFF_REASONS)) {
    assert.notEqual(translateMessage('he', reason), reason, reason);
    assert.notEqual(translateMessage('ar', reason), reason, reason);
  }
});

test('slot form defaults and body', () => {
  assert.deepEqual(slotForm(null), { mode: 'at', hours: 24, times: ['18:00'], days: [...DAYS] });
  assert.deepEqual(slotForm({ every: '8h' }), { mode: 'every', hours: 8, times: ['18:00'], days: [...DAYS] });
  assert.equal(slotForm({ every: '90m' }).hours, 2);
  const at = slotForm({ at: ['09:00', '18:00'], days: ['sun'] });
  assert.deepEqual(at, { mode: 'at', hours: 24, times: ['09:00', '18:00'], days: ['sun'] });

  assert.deepEqual(slotsBody({ ...at, mode: 'every', hours: 12 }), { every: '12h' });
  assert.deepEqual(slotsBody({ ...at, times: ['09:00', '', '18:00'] }), { at: ['09:00', '18:00'], days: ['sun'] });
});
