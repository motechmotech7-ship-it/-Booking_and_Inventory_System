import { randomBytes } from 'node:crypto';

if (!process.env.AUTH_SECRET) {
  process.env.AUTH_SECRET = randomBytes(48).toString('base64url');
}
