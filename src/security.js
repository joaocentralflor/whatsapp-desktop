const { scryptSync, timingSafeEqual } = require('node:crypto');

const PIN_LENGTH_MIN = 4;
const PIN_LENGTH_MAX = 12;

function isValidPin(pin) {
  return typeof pin === 'string'
    && pin.length >= PIN_LENGTH_MIN
    && pin.length <= PIN_LENGTH_MAX
    && /^\d+$/.test(pin);
}

function derivePinHash(pin, salt) {
  return scryptSync(pin, salt, 64);
}

function matchesPin(pin, salt, expectedHash) {
  const actualHash = derivePinHash(pin, salt);
  return actualHash.length === expectedHash.length && timingSafeEqual(actualHash, expectedHash);
}

module.exports = { derivePinHash, isValidPin, matchesPin };
