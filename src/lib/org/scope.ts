import prisma from '@/lib/db/prisma';
import { createLogger } from '@/lib/logger';

const logger = createLogger('OrgScope');

/**
 * Models that are scoped to an organization.
 * All queries to these models should include organizationId filter.
 */
export const ORG_SCOPED_MODELS = [
  'alertChannel',
  'alertHistory',
  'gitLabConfig',
  'pipelineStatus',
  'deployment',
  'incident',
  'doraMetric',
  'dashboard',
  'trendData',
] as const;

export type OrgScopedModel = (typeof ORG_SCOPED_MODELS)[number];

/**
 * Thrown when caller-supplied input tries to target a different organization than the
 * one a query is scoped to. Treated as a programming/security error, never silently fixed.
 */
export class OrgScopeViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OrgScopeViolationError';
  }
}

const LOGICAL_OPERATORS = ['AND', 'OR', 'NOT'] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

/**
 * Reject a where clause that names an organization other than `organizationId`, including
 * inside AND/OR/NOT. Only an exact match of the scoped id is accepted, so filter objects
 * such as `{ in: [...] }` or `{ not: ... }` are rejected too.
 */
export function assertWhereInScope(organizationId: string | null, where: unknown, context = 'where'): void {
  if (!isPlainObject(where)) return;

  if ('organizationId' in where && where.organizationId !== organizationId) {
    throw new OrgScopeViolationError(
      `${context}.organizationId conflicts with the scoped organization`
    );
  }

  for (const op of LOGICAL_OPERATORS) {
    const branch = where[op];
    if (branch === undefined) continue;
    const items = Array.isArray(branch) ? branch : [branch];
    items.forEach((item, i) => assertWhereInScope(organizationId, item, `${context}.${op}[${i}]`));
  }
}

/**
 * Reject write data that would place a record in (or move it to) another organization,
 * either via `organizationId` or via the `organization` relation.
 */
export function assertDataInScope(organizationId: string | null, data: unknown, context = 'data'): void {
  const rows = Array.isArray(data) ? data : [data];
  rows.forEach((row, i) => {
    if (!isPlainObject(row)) return;
    const label = Array.isArray(data) ? `${context}[${i}]` : context;
    if ('organizationId' in row && row.organizationId !== organizationId) {
      throw new OrgScopeViolationError(`${label}.organizationId conflicts with the scoped organization`);
    }
    if ('organization' in row) {
      throw new OrgScopeViolationError(`${label}.organization must not be set on org-scoped writes`);
    }
  });
}

/**
 * Create an org-scoped query helper.
 * Automatically injects organizationId into where clauses and create data. The scoped
 * organizationId always wins: caller input naming a different organization throws
 * OrgScopeViolationError.
 *
 * Usage:
 *   const scoped = orgScope(orgId);
 *   const channels = await prisma.alertChannel.findMany(scoped.where());
 *   await prisma.alertChannel.create({ data: scoped.data({ type: 'slack', ... }) });
 */
export function orgScope(organizationId: string) {
  return {
    /** Add organizationId to a where clause */
    where(extra: Record<string, unknown> = {}) {
      assertWhereInScope(organizationId, extra);
      return { where: { ...extra, organizationId } };
    },

    /** Add organizationId to create/update data */
    data<T extends Record<string, unknown>>(extra: T): T & { organizationId: string } {
      assertDataInScope(organizationId, extra);
      return { ...extra, organizationId };
    },

    /** Filter for findMany with additional options */
    findMany(args: Record<string, unknown> = {}) {
      const { where = {}, ...rest } = args;
      assertWhereInScope(organizationId, where);
      return {
        ...rest,
        where: { ...(where as Record<string, unknown>), organizationId },
      };
    },

    /** The org ID */
    id: organizationId,
  };
}

/**
 * Get the default organization for a user (first org they belong to).
 * In self-hosted mode, there's typically one org.
 */
export async function getDefaultOrg(userId: string) {
  const membership = await prisma.organizationMember.findFirst({
    where: { userId },
    include: { organization: true },
    orderBy: { createdAt: 'asc' },
  });

  return membership?.organization ?? null;
}

/**
 * Get all organizations a user belongs to.
 */
export async function getUserOrgs(userId: string) {
  const memberships = await prisma.organizationMember.findMany({
    where: { userId },
    include: { organization: true },
    orderBy: { createdAt: 'asc' },
  });

  return memberships.map((m) => ({
    ...m.organization,
    role: m.role,
  }));
}

/**
 * Create a new organization and add the creator as owner.
 */
export async function createOrganization(params: {
  name: string;
  slug: string;
  ownerId: string;
}) {
  const org = await prisma.organization.create({
    data: {
      name: params.name,
      slug: params.slug,
      ownerId: params.ownerId,
      members: {
        create: {
          userId: params.ownerId,
          role: 'owner',
        },
      },
    },
    include: {
      members: true,
    },
  });

  logger.info('Organization created', { orgId: org.id, slug: org.slug, ownerId: params.ownerId });
  return org;
}

/**
 * Check if a user has access to an organization with the required role.
 */
export async function checkOrgAccess(
  userId: string,
  organizationId: string,
  requiredRoles?: string[]
): Promise<boolean> {
  const membership = await prisma.organizationMember.findUnique({
    where: {
      organizationId_userId: { organizationId, userId },
    },
  });

  if (!membership) return false;
  if (!requiredRoles || requiredRoles.length === 0) return true;
  return requiredRoles.includes(membership.role);
}

/**
 * Generate a URL-safe slug from organization name.
 */
export function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .substring(0, 48);
}
