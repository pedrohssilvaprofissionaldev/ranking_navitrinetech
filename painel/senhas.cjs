const { randomBytes, scryptSync, timingSafeEqual } = require('node:crypto');

function hash(password, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}

function matches(password, stored) {
  const [salt] = stored.split(':');
  const candidate = Buffer.from(hash(password, salt));
  const expected = Buffer.from(stored);
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

module.exports = { hash, matches };
