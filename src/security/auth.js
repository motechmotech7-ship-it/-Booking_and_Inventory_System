import {
  createHmac,
  randomBytes,
  randomUUID,
  scrypt as scryptCallback,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';
import { createSystemClock, timestampToISOString } from '../clock.js';
import {
  AUTHENTICATION_REQUIRED,
  EMAIL_ALREADY_REGISTERED,
  FORBIDDEN,
  INVALID_ARGUMENT,
  INVALID_CREDENTIALS,
} from '../domain/errors.js';

const scrypt = promisify(scryptCallback);
const HASH_BYTES = 64;
const SALT_BYTES = 16;
const SCRYPT_OPTIONS = { N: 16_384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const TOKEN_LIFETIME_SECONDS = 60 * 60;
const ROLES = new Set(['organizer', 'attendee', 'staff']);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INVALID_LOGIN = 'Invalid email or password.';

export class AuthenticationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AuthenticationError';
    this.code = code;
  }
}

function publicUser(user) {
  return { id: user.id, email: user.email, role: user.role };
}

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

async function derivePasswordHash(password, salt) {
  return scrypt(password, salt, HASH_BYTES, SCRYPT_OPTIONS);
}

export function createAuthService(
  userRepository,
  secret = process.env.AUTH_SECRET,
  { clock = createSystemClock() } = {},
) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error('AUTH_SECRET must be set to at least 32 bytes in the environment.');
  }
  if (!clock || typeof clock.now !== 'function') {
    throw new TypeError('Auth service requires a Clock with now().');
  }

  const dummySalt = randomBytes(SALT_BYTES);
  const dummyHash = randomBytes(HASH_BYTES);

  function sign(encodedClaims) {
    return createHmac('sha256', secret).update(encodedClaims).digest();
  }

  function issueToken(user) {
    const timestamp = clock.now();
    if (!Number.isSafeInteger(timestamp)) {
      throw new TypeError('Clock now() must return a safe integer timestamp.');
    }
    const issuedAt = Math.floor(timestamp / 1000);
    const claims = {
      sub: user.id,
      role: user.role,
      iat: issuedAt,
      exp: issuedAt + TOKEN_LIFETIME_SECONDS,
    };
    const encodedClaims = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const signature = sign(encodedClaims).toString('base64url');
    return {
      token: `${encodedClaims}.${signature}`,
      expiresAt: timestampToISOString(claims.exp * 1000),
    };
  }

  async function signup(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new AuthenticationError(INVALID_ARGUMENT, 'Signup body must be an object.');
    }

    const email = normalizeEmail(input.email);
    if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
      throw new AuthenticationError(INVALID_ARGUMENT, 'Enter a valid email address.');
    }
    if (typeof input.password !== 'string'
      || input.password.length < 12
      || input.password.length > 256) {
      throw new AuthenticationError(INVALID_ARGUMENT, 'Password must be between 12 and 256 characters.');
    }

    if (input.role !== undefined) {
      throw new AuthenticationError(INVALID_ARGUMENT, 'Account role cannot be selected during signup.');
    }
    const role = 'attendee';
    if (await userRepository.findByEmail(email)) {
      throw new AuthenticationError(EMAIL_ALREADY_REGISTERED, 'An account with this email already exists.');
    }

    const salt = randomBytes(SALT_BYTES);
    const hash = await derivePasswordHash(input.password, salt);
    const user = {
      id: randomUUID(),
      email,
      role,
      passwordSalt: salt.toString('hex'),
      passwordHash: hash.toString('hex'),
    };
    let savedUser;
    try {
      savedUser = await userRepository.save(user);
    } catch (error) {
      if (error.code === 'ERR_SQLITE_CONSTRAINT_UNIQUE'
        || error.message?.includes('UNIQUE constraint failed: users.email')) {
        throw new AuthenticationError(EMAIL_ALREADY_REGISTERED, 'An account with this email already exists.');
      }
      throw error;
    }
    const session = issueToken(savedUser);
    return { user: publicUser(savedUser), ...session };
  }

  async function login(input) {
    const email = normalizeEmail(input?.email);
    const password = typeof input?.password === 'string' && input.password.length <= 256
      ? input.password
      : '';
    const validEmail = email.length <= 254 && EMAIL_PATTERN.test(email);
    const user = validEmail ? await userRepository.findByEmail(email) : null;
    const salt = user ? Buffer.from(user.passwordSalt, 'hex') : dummySalt;
    const expectedHash = user ? Buffer.from(user.passwordHash, 'hex') : dummyHash;
    const candidateHash = await derivePasswordHash(password, salt);
    const comparableHash = expectedHash.length === HASH_BYTES ? expectedHash : dummyHash;
    const passwordMatches = timingSafeEqual(candidateHash, comparableHash);

    if (!user || !passwordMatches || typeof input?.password !== 'string' || input.password.length > 256) {
      throw new AuthenticationError(INVALID_CREDENTIALS, INVALID_LOGIN);
    }

    const session = issueToken(user);
    return { user: publicUser(user), ...session };
  }

  function verifyToken(token) {
    if (typeof token !== 'string') {
      throw new AuthenticationError(AUTHENTICATION_REQUIRED, 'A valid bearer token is required.');
    }
    const parts = token.split('.');
    if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]+$/.test(parts[1])) {
      throw new AuthenticationError(AUTHENTICATION_REQUIRED, 'A valid bearer token is required.');
    }

    const providedSignature = Buffer.from(parts[1], 'base64url');
    const expectedSignature = sign(parts[0]);
    const comparableSignature = providedSignature.length === expectedSignature.length
      ? providedSignature
      : Buffer.alloc(expectedSignature.length);
    const signatureMatches = timingSafeEqual(expectedSignature, comparableSignature);
    if (!signatureMatches || providedSignature.length !== expectedSignature.length) {
      throw new AuthenticationError(AUTHENTICATION_REQUIRED, 'A valid bearer token is required.');
    }

    let claims;
    try {
      claims = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    } catch {
      throw new AuthenticationError(AUTHENTICATION_REQUIRED, 'A valid bearer token is required.');
    }
    const timestamp = clock.now();
    if (!Number.isSafeInteger(timestamp)) {
      throw new TypeError('Clock now() must return a safe integer timestamp.');
    }
    const now = Math.floor(timestamp / 1000);
    if (!claims
      || typeof claims.sub !== 'string'
      || claims.sub.length === 0
      || !ROLES.has(claims.role)
      || !Number.isSafeInteger(claims.iat)
      || !Number.isSafeInteger(claims.exp)
      || claims.iat > now
      || claims.exp <= now
      || claims.exp <= claims.iat
      || claims.exp - claims.iat > TOKEN_LIFETIME_SECONDS) {
      throw new AuthenticationError(AUTHENTICATION_REQUIRED, 'A valid bearer token is required.');
    }
    return { id: claims.sub, role: claims.role, expiresAt: claims.exp };
  }

  function authenticateRequest(request) {
    const authorization = request.headers.authorization;
    const match = typeof authorization === 'string'
      ? authorization.match(/^Bearer ([A-Za-z0-9_.-]+)$/)
      : null;
    if (!match) {
      throw new AuthenticationError(AUTHENTICATION_REQUIRED, 'A valid bearer token is required.');
    }
    return verifyToken(match[1]);
  }

  function requireRole(request, allowedRoles) {
    const user = authenticateRequest(request);
    if (!allowedRoles.includes(user.role)) {
      throw new AuthenticationError(FORBIDDEN, 'Your role is not allowed to perform this action.');
    }
    return user;
  }

  return { signup, login, verifyToken, authenticateRequest, requireRole };
}
