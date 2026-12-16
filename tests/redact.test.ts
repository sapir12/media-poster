import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addSecret, MASK, redact } from '../src/config/redact.ts';

test('Meta tokens are masked anywhere, also before they are saved: EAA… (Unified login / Facebook), IGAA…, IGQV…', () => {
  const eaa = `EAAB${'x1Y2_z-'.repeat(30)}`;
  const igaa = `IGAA${'k9'.repeat(40)}`;
  const igqv = `IGQVJ${'q'.repeat(60)}`;
  assert.equal(redact(`Invalid OAuth access token - Cannot parse access token ${eaa}`),
    `Invalid OAuth access token - Cannot parse access token ${MASK}`);
  assert.equal(redact(`{"token": "${eaa}", "other": "${igaa}"}`), `{"token": "${MASK}", "other": "${MASK}"}`);
  assert.equal(redact(`(${igqv}).`), `(${MASK}).`);
  assert.equal(redact(`Authorization: Bearer ${eaa}`), `Authorization: Bearer ${MASK}`);
  assert.equal(redact(`/debug_token?input_token=${eaa}&access_token=abc123`), `/debug_token?input_token=${MASK}&access_token=${MASK}`);
  assert.equal(redact(`a\n${eaa}\nb`), `a\n${MASK}\nb`);
});

test('a saved token of any form is masked; plain words and IDs stay', () => {
  const odd = 'plainTOKEN0123456789abcdefSECRET';
  addSecret(odd);
  assert.equal(redact(`token ${odd} refused`), `token ${MASK} refused`);
  for (const plain of [
    'EAA', 'EAAshort', 'OAuthException', 'Invalid OAuth access token', 'XEAAabcdefghijklmnopqrstuvwxyz', '17841400000000178',
    'IGTV video', 'token saved for @cook', 'API setup with Unified login · graph.facebook.com',
  ]) {
    assert.equal(redact(plain), plain);
  }
});
