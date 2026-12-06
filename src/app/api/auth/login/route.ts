import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/db/prisma';
import { verifyPassword, createSession } from '@/lib/auth';
import { errorResponse } from '@/lib/api-handler';
import { loginSchema } from '@/lib/validation';
import { logger, logSecurityEvent, logError } from '@/lib/logger';
import { generateCSRFToken } from '@/lib/csrf';
import { rateLimit } from '@/lib/rate-limit';
import { sessionCookie } from '@/lib/auth/cookie';

/**
 * bcrypt hash (cost 10, same as hashPassword) of a random value nobody knows.
 * Unknown usernames are checked against it so they take as long as a wrong
 * password and the response time does not reveal which usernames exist.
 */
const DUMMY_PASSWORD_HASH = '$2b$10$5DtXELj/QoWbVWwsSTbhxuwnSEuWp8ilDIBKneCuJM.4ZbtzJ/QbG';

const INVALID_CREDENTIALS = 'Invalid username or password';

/**
 * Get client IP from request
 */
function getClientIp(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for');
  const realIp = request.headers.get('x-real-ip');

  if (forwarded) {
    const firstIp = forwarded.split(',')[0];
    return firstIp ? firstIp.trim() : 'unknown';
  }

  if (realIp) {
    return realIp;
  }

  return 'unknown';
}

async function loginHandler(request: NextRequest): Promise<NextResponse> {
  const body = await request.json();
  const ip = getClientIp(request);
  const userAgent = request.headers.get('user-agent') || 'unknown';

  // Validate input with Zod
  const validation = loginSchema.safeParse(body);

  if (!validation.success) {
    logSecurityEvent('Login validation failed', {
      ip,
      errors: validation.error.issues,
    });

    return errorResponse('Invalid input', 400, 'VALIDATION_ERROR');
  }

  const { username, password } = validation.data;

  // Find user by username
  const user = await prisma.user.findUnique({
    where: { username },
  });

  // Always run bcrypt, against a dummy hash for unknown users, so the response
  // time does not tell existing usernames apart.
  const isValid = await verifyPassword(password, user?.password ?? DUMMY_PASSWORD_HASH);

  if (!user || !isValid) {
    logSecurityEvent(user ? 'Login failed - invalid password' : 'Login failed - user not found', {
      username,
      userId: user?.id,
      ip,
      userAgent,
    });

    // Same status and message for both cases to prevent username enumeration.
    return errorResponse(INVALID_CREDENTIALS, 401, 'INVALID_CREDENTIALS');
  }

  // Checked only after a correct password, so it reveals nothing to a guesser.
  if (!user.isActive) {
    logSecurityEvent('Login failed - account disabled', {
      username,
      userId: user.id,
      ip,
    });

    return errorResponse('Account is disabled', 403, 'ACCOUNT_DISABLED');
  }

  // Create session
  const session = await createSession(user.id);

  // Generate CSRF token
  const csrfToken = generateCSRFToken(session.token);

  // Update last login timestamp
  await prisma.user.update({
    where: { id: user.id },
    data: {
      lastLoginAt: new Date(),
      lastActivityAt: new Date(),
    },
  });

  const cookie = sessionCookie(request, session.token);

  // Log successful login
  logger.info('Login successful', {
    username,
    userId: user.id,
    ip,
    userAgent,
  });

  // Return success with user data (without password)
  const response = NextResponse.json({
    success: true,
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      theme: user.theme,
    },
    csrfToken, // Include CSRF token in response
  });

  response.headers.set('Set-Cookie', cookie);

  return response;
}

// Wrap with security features manually for Next.js 15 compatibility
export async function POST(request: NextRequest): Promise<NextResponse> {
  const ip = getClientIp(request);
  const identifier = `${ip}:/api/auth/login`;

  // Rate limiting
  const rateLimitResult = await rateLimit(identifier, {
    limit: 5,
    window: 60,
  });

  if (!rateLimitResult.success) {
    logSecurityEvent('Rate limit exceeded', {
      ip,
      path: '/api/auth/login',
      remaining: rateLimitResult.remaining,
    });

    return NextResponse.json(
      {
        error: 'Too many login attempts',
        code: 'RATE_LIMIT_EXCEEDED',
        retryAfter: Math.ceil((rateLimitResult.reset - Date.now()) / 1000),
      },
      {
        status: 429,
        headers: {
          'Retry-After': Math.ceil((rateLimitResult.reset - Date.now()) / 1000).toString(),
        },
      }
    );
  }

  // Call handler
  try {
    return await loginHandler(request);
  } catch (error) {
    logError(error, {
      method: 'POST',
      path: '/api/auth/login',
      ip,
    });

    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
