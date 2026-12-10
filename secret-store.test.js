import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { protectPassword, unprotectPassword } from './secret-store.js';

if (process.platform === 'win32') {
  test('DPAPI round-trip preserves Unicode and whitespace without exposing plaintext', async () => {
    const secret = `  虚构测试密码-${randomBytes(12).toString('hex')}\n  `;
    const encrypted = await protectPassword(secret);
    assert.ok(encrypted.startsWith('win-dpapi:v1:'));
    assert.ok(!encrypted.includes(secret));
    assert.equal(await unprotectPassword(encrypted), secret);
    const again = await protectPassword(secret);
    assert.notEqual(encrypted, again);
    assert.equal(await unprotectPassword(again), secret);
  });

  test('DPAPI rejects corrupted or unrecognized ciphertext with a generic error', async () => {
    await assert.rejects(unprotectPassword('plaintext'), /格式不支持/);
    await assert.rejects(unprotectPassword('win-dpapi:v1:AAAAAAAA'), /凭据保护操作失败/);
  });
} else {
  test('unsupported systems refuse to persist credentials as plaintext', async () => {
    await assert.rejects(protectPassword('fake-secret'), /仅支持 Windows/);
  });
}
