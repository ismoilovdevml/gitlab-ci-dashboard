import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/db/prisma';
import bcrypt from 'bcryptjs';
import { logger } from '@/lib/logger';
import { requireCsrf } from '@/lib/csrf';
import { SESSION_COOKIE_NAME } from '@/lib/auth/cookie';
import { validateSessionToken } from '@/lib/auth/session';

export async function POST(request: NextRequest) {
  try {
    const csrfError = requireCsrf(request);
    if (csrfError) return csrfError;

    // Shared validation: rejects expired sessions and disabled users.
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await validateSessionToken(sessionToken);
    if (!sessionToken || !session) {
      return NextResponse.json(
        { success: false, error: 'Not authenticated' },
        { status: 401 }
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { id: true, username: true, password: true },
    });
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Not authenticated' },
        { status: 401 }
      );
    }

    // Parse request body
    const body = await request.json();
    const { currentPassword, newPassword } = body;

    // Validate input
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || !currentPassword || !newPassword) {
      return NextResponse.json(
        { success: false, error: 'Current password and new password are required' },
        { status: 400 }
      );
    }

    if (newPassword.length < 8) {
      return NextResponse.json(
        { success: false, error: 'New password must be at least 8 characters' },
        { status: 400 }
      );
    }

    // Verify current password
    const isPasswordValid = await bcrypt.compare(
      currentPassword,
      user.password
    );

    if (!isPasswordValid) {
      logger.warn('Password change failed: incorrect current password', {
        userId: user.id,
        username: user.username,
      });
      return NextResponse.json(
        { success: false, error: 'Current password is incorrect' },
        { status: 401 }
      );
    }

    // Hash new password
    const hashedPassword = await bcrypt.hash(newPassword, 10);

    // Update user password and invalidate all other sessions (security best practice)
    await prisma.$transaction(async (tx) => {
      // Update password
      await tx.user.update({
        where: { id: user.id },
        data: {
          password: hashedPassword,
          updatedAt: new Date(),
        },
      });

      // Invalidate all other sessions except the current one
      await tx.session.deleteMany({
        where: {
          userId: user.id,
          token: { not: sessionToken },
        },
      });
    });

    logger.info('Password changed successfully, other sessions invalidated', {
      userId: user.id,
      username: user.username,
    });

    return NextResponse.json({
      success: true,
      message: 'Password changed successfully. Other sessions have been logged out.',
    });
  } catch (error) {
    logger.error('Failed to change password', { error });
    return NextResponse.json(
      { success: false, error: 'Failed to change password' },
      { status: 500 }
    );
  }
}
