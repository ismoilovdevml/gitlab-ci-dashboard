import { randomBytes, createCipheriv, createDecipheriv, scryptSync } from 'crypto';
import prisma from '@/lib/db/prisma';
import { logger } from '@/lib/logger';
import { GitLabUrlError, normalizeGitLabBaseUrl } from './url';

const ALGORITHM = 'aes-256-gcm';
const TOKEN_SALT = 'gitlab-ci-dashboard-token-v1';

let legacyKeyWarned = false;

// scrypt is deliberately slow (tens of ms of blocking CPU). The key only depends on the
// secret, so derive it once per secret value instead of on every encrypt/decrypt.
const derivedKeys = new Map<string, Buffer>();

function deriveKey(secret: string): Buffer {
  let key = derivedKeys.get(secret);
  if (!key) {
    key = scryptSync(secret, TOKEN_SALT, 32);
    derivedKeys.set(secret, key);
  }
  return key;
}

function getTokenEncryptionKey(): Buffer | null {
  let secret = process.env.TOKEN_ENCRYPTION_KEY;
  if (!secret && process.env.LICENSE_ENCRYPTION_KEY) {
    // Older installs encrypted tokens with LICENSE_ENCRYPTION_KEY; keep reading them.
    secret = process.env.LICENSE_ENCRYPTION_KEY;
    if (!legacyKeyWarned) {
      legacyKeyWarned = true;
      logger.warn(
        'LICENSE_ENCRYPTION_KEY is deprecated for GitLab token encryption; set TOKEN_ENCRYPTION_KEY to the same value'
      );
    }
  }
  if (!secret) return null;
  return deriveKey(secret);
}

/** Prefix of encrypted GitLab tokens. */
const TOKEN_PREFIX = 'tok';
/** Prefix of other encrypted secrets (alert channel bot tokens and webhook URLs). */
const SECRET_PREFIX = 'sec';

function encryptWithPrefix(plaintext: string, prefix: string): string {
  const key = getTokenEncryptionKey();
  if (!key) return plaintext;

  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, iv);

  let encrypted = cipher.update(plaintext, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag();

  return `${prefix}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted}`;
}

function decryptWithPrefix(stored: string, prefix: string, what: string): string {
  if (!stored.startsWith(`${prefix}:`)) return stored;

  const key = getTokenEncryptionKey();
  if (!key) {
    throw new Error(`TOKEN_ENCRYPTION_KEY required to decrypt stored ${what}`);
  }

  const parts = stored.split(':');
  if (parts.length !== 4) {
    throw new Error(`Invalid encrypted ${what} format`);
  }

  const iv = Buffer.from(parts[1], 'hex');
  const authTag = Buffer.from(parts[2], 'hex');
  const ciphertext = parts[3];

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  let decrypted = decipher.update(ciphertext, 'hex', 'utf8');
  decrypted += decipher.final('utf8');

  return decrypted;
}

/** Encrypt a GitLab token (AES-256-GCM, `tok:` prefix). Plain text when no key is configured. */
export function encryptToken(plaintext: string): string {
  return encryptWithPrefix(plaintext, TOKEN_PREFIX);
}

/** Decrypt a stored GitLab token; values without the `tok:` prefix are returned as-is. */
export function decryptToken(stored: string): string {
  return decryptWithPrefix(stored, TOKEN_PREFIX, 'GitLab token');
}

/**
 * Encrypt any other secret at rest with the same key (`sec:` prefix). Plain
 * text when no key is configured, like encryptToken.
 */
export function encryptSecret(plaintext: string): string {
  return encryptWithPrefix(plaintext, SECRET_PREFIX);
}

/** Whether a stored value was produced by encryptSecret. */
export function isEncryptedSecret(stored: string): boolean {
  return stored.startsWith(`${SECRET_PREFIX}:`);
}

/** Decrypt a value from encryptSecret; values without the `sec:` prefix are returned as-is. */
export function decryptSecret(stored: string): string {
  return decryptWithPrefix(stored, SECRET_PREFIX, 'secret');
}

/**
 * Thrown when a GitLab config id does not exist in the caller's organization.
 * Configs of other organizations are reported the same way as missing ones.
 */
export class GitLabConfigNotFoundError extends Error {
  constructor() {
    super('GitLab config not found');
    this.name = 'GitLabConfigNotFoundError';
  }
}

/**
 * Store a GitLab token for an organization.
 * Encrypts the token at rest. Updating `configId` only matches a config owned
 * by `organizationId`; otherwise GitLabConfigNotFoundError is thrown and
 * nothing is changed.
 */
export async function storeOrgGitLabToken(opts: {
  organizationId: string;
  url: string;
  token: string;
  configId?: string;
}) {
  if (!opts.organizationId) {
    throw new Error('organizationId is required');
  }

  const encryptedToken = encryptToken(opts.token);

  if (opts.configId) {
    const where = { id: opts.configId, organizationId: opts.organizationId };
    const { count } = await prisma.gitLabConfig.updateMany({
      where,
      data: {
        url: opts.url,
        token: encryptedToken,
      },
    });
    if (count === 0) {
      throw new GitLabConfigNotFoundError();
    }
    const updated = await prisma.gitLabConfig.findFirst({ where });
    if (!updated) {
      throw new GitLabConfigNotFoundError();
    }
    return updated;
  }

  return prisma.gitLabConfig.create({
    data: {
      organizationId: opts.organizationId,
      url: opts.url,
      token: encryptedToken,
    },
  });
}

/**
 * Get the GitLab token for an organization, decrypted.
 */
export async function getOrgGitLabToken(organizationId: string): Promise<{
  url: string;
  token: string;
  configId: string;
} | null> {
  const config = await prisma.gitLabConfig.findFirst({
    where: { organizationId },
  });

  if (!config || !config.token) return null;

  try {
    return {
      url: config.url,
      token: decryptToken(config.token),
      configId: config.id,
    };
  } catch (error) {
    logger.error('Failed to decrypt GitLab token', { organizationId, error });
    return null;
  }
}

/**
 * Get all GitLab connections for an organization.
 */
export async function getOrgGitLabConfigs(organizationId: string) {
  const configs = await prisma.gitLabConfig.findMany({
    where: { organizationId },
    orderBy: { createdAt: 'desc' },
  });

  return configs.map((c) => ({
    id: c.id,
    url: c.url,
    tokenConfigured: !!c.token,
    createdAt: c.createdAt,
  }));
}

/**
 * Delete a GitLab connection.
 */
export async function deleteOrgGitLabConfig(configId: string, organizationId: string) {
  return prisma.gitLabConfig.deleteMany({
    where: { id: configId, organizationId },
  });
}

/**
 * Test a GitLab connection by calling /api/v4/user.
 * Redirects are not followed so the token only ever goes to the given origin.
 */
export async function testGitLabConnection(url: string, token: string): Promise<{
  success: boolean;
  username?: string;
  error?: string;
}> {
  let baseUrl: string;
  try {
    baseUrl = normalizeGitLabBaseUrl(url);
  } catch (error) {
    return {
      success: false,
      error: error instanceof GitLabUrlError ? error.message : 'Invalid GitLab URL',
    };
  }

  try {
    const res = await fetch(`${baseUrl}/api/v4/user`, {
      headers: { 'PRIVATE-TOKEN': token },
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });

    if (res.status >= 300 && res.status < 400) {
      return {
        success: false,
        error: 'GitLab redirected the request — use the final GitLab URL (check http vs https and the path)',
      };
    }

    if (res.ok) {
      const data = await res.json();
      return { success: true, username: data.username };
    }

    if (res.status === 401) {
      return { success: false, error: 'Invalid token' };
    }

    return { success: false, error: `GitLab returned status ${res.status}` };
  } catch {
    return { success: false, error: 'Connection failed — check the URL' };
  }
}
