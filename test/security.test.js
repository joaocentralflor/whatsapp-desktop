const test = require('node:test');
const assert = require('node:assert/strict');
const { derivePinHash, isValidPin, matchesPin } = require('../src/security');

test('PIN hash is salted and accepts only its original PIN', () => {
  const salt = 'test-salt';
  const hash = derivePinHash('123456', salt);

  assert.equal(matchesPin('123456', salt, hash), true);
  assert.equal(matchesPin('123457', salt, hash), false);
  assert.notDeepEqual(derivePinHash('123456', 'different-salt'), hash);
});

test('PIN format is restricted to 4–12 numeric characters', () => {
  assert.equal(isValidPin('1234'), true);
  assert.equal(isValidPin('123456789012'), true);
  assert.equal(isValidPin('123'), false);
  assert.equal(isValidPin('1234567890123'), false);
  assert.equal(isValidPin('12a4'), false);
});

test('each WhatsApp account can use a different PIN hash', () => {
  const firstSalt = 'account-one-salt';
  const secondSalt = 'account-two-salt';
  const firstHash = derivePinHash('1234', firstSalt);
  const secondHash = derivePinHash('9876', secondSalt);

  assert.equal(matchesPin('1234', firstSalt, firstHash), true);
  assert.equal(matchesPin('9876', secondSalt, secondHash), true);
  assert.equal(matchesPin('1234', secondSalt, secondHash), false);
  assert.equal(matchesPin('9876', firstSalt, firstHash), false);
});
