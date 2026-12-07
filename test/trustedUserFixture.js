import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { createAuthService } from '../src/security/auth.js';

export async function createTrustedUserSession(
  repositories,
  email,
  role,
  password = 'a sufficiently long password',
) {
  const salt = randomBytes(16);
  await repositories.users.save({
    id: randomUUID(),
    email: email.toLowerCase(),
    role,
    passwordSalt: salt.toString('hex'),
    passwordHash: scryptSync(password, salt, 64, {
      N: 16_384,
      r: 8,
      p: 1,
      maxmem: 64 * 1024 * 1024,
    }).toString('hex'),
  });
  return createAuthService(repositories.users).login({ email, password });
}
