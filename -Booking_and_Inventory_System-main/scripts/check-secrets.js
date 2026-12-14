import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const PLACEHOLDER_PATTERN = /^(?:change[-_ ]?me|example|placeholder|your[-_ ]|<|process\.env\b|\$\{)/i;
const NAMED_SECRET_PATTERN = /\b(?:auth[_-]?secret|signing[_-]?secret|ticket[_-]?signing[_-]?secret|client[_-]?secret|api[_-]?key|private[_-]?key|access[_-]?token)\b\s*[:=]\s*(['"])([^'"\r\n]{8,})\1/i;
const GENERIC_SECRET_PATTERN = /\b(?:secret|token|password|api[_-]?key)\b\s*[:=]\s*(['"])([A-Za-z0-9+/_=-]{32,})\1/i;
const PRIVATE_KEY_PATTERN = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/;

function isEnvironmentFile(path) {
  const name = basename(path).toLowerCase();
  return name === '.env' || (name.startsWith('.env.') && name !== '.env.example');
}

function looksSecretLike(content) {
  if (PRIVATE_KEY_PATTERN.test(content)) return true;
  const named = content.match(NAMED_SECRET_PATTERN);
  if (named && !PLACEHOLDER_PATTERN.test(named[2])) return true;
  const generic = content.match(GENERIC_SECRET_PATTERN);
  return Boolean(generic && !PLACEHOLDER_PATTERN.test(generic[2]));
}

export function inspectTrackedFiles(paths, readContent = (path) => readFileSync(path, 'utf8')) {
  const findings = [];
  for (const path of paths) {
    const normalizedPath = path.replaceAll('\\', '/');
    if (normalizedPath.startsWith('test/') || normalizedPath.startsWith('node_modules/')) {
      continue;
    }
    if (isEnvironmentFile(path)) {
      findings.push({ path, reason: 'environment file must not be committed' });
      continue;
    }

    let content;
    try {
      content = readContent(path);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    if (Buffer.isBuffer(content)) {
      if (content.includes(0)) continue;
      content = content.toString('utf8');
    }
    if (looksSecretLike(content)) {
      findings.push({ path, reason: 'secret-looking string detected' });
    }
  }
  return findings;
}

export function checkTrackedSecrets() {
  const paths = execFileSync('git', ['ls-files', '--cached', '-z'], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
  const findings = inspectTrackedFiles(paths);
  if (findings.length > 0) {
    for (const finding of findings) {
      console.error(`Security build check failed: ${finding.path}: ${finding.reason}.`);
    }
    process.exitCode = 1;
    return false;
  }
  console.log(`Security build check passed (${paths.length} tracked files checked).`);
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  checkTrackedSecrets();
}
