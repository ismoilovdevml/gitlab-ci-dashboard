import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { cookies } from 'next/headers';
import { requireCsrf } from '@/lib/csrf';
import { logger } from '@/lib/logger';
import { SESSION_COOKIE_NAME } from '@/lib/auth/cookie';
import { validateSessionToken } from '@/lib/auth/session';
import { formatValidationError, userPreferencesUpdateSchema } from '@/lib/validation';

/** Session of the caller: expired sessions and disabled users are rejected. */
async function currentSession() {
  const cookieStore = await cookies();
  return validateSessionToken(cookieStore.get(SESSION_COOKIE_NAME)?.value);
}

// GET /api/user/preferences - Get user preferences
export async function GET() {
  try {
    const session = await currentSession();
    if (!session) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    const { user } = session;

    // Return user preferences (excluding activeTab to prevent redirect issues)
    return NextResponse.json({
      theme: user.theme,
      autoRefresh: user.autoRefresh,
      refreshInterval: user.refreshInterval,
      notifyPipelineFailures: user.notifyPipelineFailures,
      notifyPipelineSuccess: user.notifyPipelineSuccess,
    });
  } catch (error) {
    logger.error('Failed to get user preferences', { error });
    return NextResponse.json(
      { error: 'Failed to get preferences' },
      { status: 500 }
    );
  }
}

// PUT /api/user/preferences - Update user preferences
export async function PUT(request: NextRequest) {
  try {
    const csrfError = requireCsrf(request);
    if (csrfError) return csrfError;

    const session = await currentSession();
    if (!session) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    const body: unknown = await request.json().catch(() => null);
    const parsed = userPreferencesUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid preferences', details: formatValidationError(parsed.error) },
        { status: 400 }
      );
    }

    // Only known preference fields are written (never activeTab: it caused redirect loops).
    const updatedUser = await prisma.user.update({
      where: { id: session.user.id },
      data: parsed.data,
    });

    return NextResponse.json({
      success: true,
      preferences: {
        theme: updatedUser.theme,
        autoRefresh: updatedUser.autoRefresh,
        refreshInterval: updatedUser.refreshInterval,
        notifyPipelineFailures: updatedUser.notifyPipelineFailures,
        notifyPipelineSuccess: updatedUser.notifyPipelineSuccess,
      },
    });
  } catch (error) {
    logger.error('Failed to update user preferences', { error });
    return NextResponse.json(
      { error: 'Failed to update preferences' },
      { status: 500 }
    );
  }
}
