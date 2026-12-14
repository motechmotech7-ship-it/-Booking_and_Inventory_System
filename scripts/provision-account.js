import { existsSync } from 'node:fs';
import { randomUUID, randomBytes, scryptSync } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSqliteRepositories } from '../src/repository/sqliteRepositories.js';

const envPath = resolve(dirname(fileURLToPath(import.meta.url)), '../.env');
if (existsSync(envPath)) process.loadEnvFile(envPath);

const [role, email, password] = process.argv.slice(2);
if (!['organizer', 'staff'].includes(role)) {
  console.error('Usage: node scripts/provision-account.js <organizer|staff> <email> <password>');
  process.exit(1);
}
if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
  console.error('A valid email address is required.');
  process.exit(1);
}
if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
  console.error('Password must contain 12 to 256 characters.');
  process.exit(1);
}

const dbPath = process.env.DB_PATH
  ?? resolve(dirname(fileURLToPath(import.meta.url)), '../data/ticketing.sqlite');
const repositories = createSqliteRepositories(dbPath);

try {
  const normalizedEmail = email.trim().toLowerCase();
  const existing = await repositories.users.findByEmail(normalizedEmail);
  if (existing) {
    console.error(`An account already exists for ${normalizedEmail}.`);
    process.exitCode = 1;
  } else {
    const salt = randomBytes(16);
    await repositories.users.save({
      id: randomUUID(),
      email: normalizedEmail,
      role,
      passwordSalt: salt.toString('hex'),
      passwordHash: scryptSync(password, salt, 64, {
        N: 16_384,
        r: 8,
        p: 1,
        maxmem: 64 * 1024 * 1024,
      }).toString('hex'),
    });
    console.log(`Created ${role} account: ${normalizedEmail}`);
  }
} finally {
  repositories.close?.();
}
