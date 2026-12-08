import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, signJwt, verifyJwt, verifyPassword } from './auth.mjs';

test('stateless JWT signs and verifies payload', () => {
  const token = signJwt({ sub: 'inst_123', email: 'ops@venue.org' }, 300);
  const decoded = verifyJwt(token);
  assert.ok(decoded);
  assert.equal(decoded.sub, 'inst_123');
  assert.equal(decoded.email, 'ops@venue.org');
});

test('tampered or expired JWT is rejected', () => {
  const token = signJwt({ sub: 'inst_123' }, 300);
  const parts = token.split('.');
  const tampered = `${parts[0]}.${parts[1]}.invalid_signature`;
  assert.equal(verifyJwt(tampered), null);

  const expired = signJwt({ sub: 'inst_123' }, -10);
  assert.equal(verifyJwt(expired), null);
});

test('scrypt password hashing verifies correct and rejects wrong passwords', () => {
  const stored = hashPassword('super-secret-pass');
  assert.equal(verifyPassword('super-secret-pass', stored), true);
  assert.equal(verifyPassword('wrong-pass', stored), false);
});
