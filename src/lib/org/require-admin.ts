import { NextResponse } from 'next/server';
import { logSecurityEvent } from '@/lib/logger';
import { isOrgAdmin } from './admin';

type AdminCheckAuth = Parameters<typeof isOrgAdmin>[0];

/**
 * Guard for mutating route handlers: a 403 response unless the caller
 * administers their organization (see isOrgAdmin), otherwise null.
 */
export async function forbidUnlessOrgAdmin(auth: AdminCheckAuth, action: string): Promise<NextResponse | null> {
  if (await isOrgAdmin(auth)) return null;
  logSecurityEvent(`${action} by non-admin refused`, {
    userId: auth.user.id,
    organizationId: auth.organizationId ?? null,
  });
  return NextResponse.json({ error: 'Forbidden - organization admin role required' }, { status: 403 });
}
