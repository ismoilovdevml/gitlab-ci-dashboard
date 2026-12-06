import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import {
  GitLabCredentials,
  GitLabCredentialsError,
  getUserGitLabCredentials,
  gitLabAuthHeaders,
} from '@/lib/gitlab/credentials';
import { GitLabUrlError, isSameOrigin, resolveRedirectUrl } from '@/lib/gitlab/url';
import { logger } from '@/lib/logger';
import type { Dispatcher } from 'undici';
import {
  allowPrivateArtifactRedirects,
  assertPublicUrl,
  publicOnlyDispatcher,
  UnsafeTargetError,
} from '@/lib/net/ssrf';

const MAX_REDIRECTS = 3;
/** Time allowed for GitLab (or object storage) to start answering. The body streams without a limit. */
const RESPONSE_TIMEOUT_MS = 60_000;

/**
 * GitLab answers the artifacts endpoint with a 302 to object storage when
 * direct download is enabled. The configured GitLab origin is trusted even on
 * a private network; any other redirect target must resolve to public
 * addresses unless ALLOW_PRIVATE_ARTIFACT_REDIRECTS=true.
 */
async function assertRedirectAllowed(url: string, baseUrl: string): Promise<void> {
  if (isSameOrigin(url, baseUrl) || allowPrivateArtifactRedirects()) return;
  await assertPublicUrl(url);
}

/**
 * Fetch one hop without following redirects; the timeout covers the response
 * headers only. Hops that left the GitLab origin connect only to public
 * addresses (re-checked at connect time against DNS rebinding).
 */
async function fetchHop(
  url: string,
  headers: Record<string, string>,
  clientSignal: AbortSignal,
  publicOnly: boolean
): Promise<Response> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(new Error('GitLab did not respond in time')), RESPONSE_TIMEOUT_MS);
  try {
    const init: RequestInit & { dispatcher?: Dispatcher } = {
      headers,
      redirect: 'manual',
      signal: AbortSignal.any([timeout.signal, clientSignal]),
    };
    if (publicOnly) init.dispatcher = publicOnlyDispatcher();
    return await fetch(url, init);
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(request: NextRequest): Promise<Response> {
  const searchParams = request.nextUrl.searchParams;
  const projectId = searchParams.get('projectId');
  const jobId = searchParams.get('jobId');
  const rawFilename = searchParams.get('filename') || 'artifacts.zip';

  if (!projectId || !jobId) {
    return NextResponse.json({ error: 'Missing projectId or jobId' }, { status: 400 });
  }

  const projectIdNum = Number(projectId);
  const jobIdNum = Number(jobId);

  if (!Number.isSafeInteger(projectIdNum) || projectIdNum <= 0 || !Number.isSafeInteger(jobIdNum) || jobIdNum <= 0) {
    return NextResponse.json(
      { error: 'Invalid projectId or jobId - must be positive integers' },
      { status: 400 }
    );
  }

  const filename = rawFilename.replace(/[^a-zA-Z0-9._-]/g, '_');

  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized - please login' }, { status: 401 });
  }

  let credentials: GitLabCredentials;
  try {
    credentials = getUserGitLabCredentials(user);
  } catch (error) {
    if (error instanceof GitLabCredentialsError) {
      if (error.code === 'GITLAB_TOKEN_UNREADABLE') {
        logger.error('Failed to decrypt GitLab token for artifact download', { userId: user.id });
      }
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    throw error;
  }
  const { baseUrl } = credentials;

  let url = `${baseUrl}/api/v4/projects/${projectIdNum}/jobs/${jobIdNum}/artifacts`;

  try {
    // Redirects are followed manually so each hop is checked, and the token is
    // only attached while the request stays on the configured GitLab origin.
    for (let hop = 0; ; hop++) {
      if (hop > 0) await assertRedirectAllowed(url, baseUrl);

      const onGitLab = isSameOrigin(url, baseUrl);
      const upstream = await fetchHop(
        url,
        onGitLab ? gitLabAuthHeaders(credentials) : {},
        request.signal,
        !onGitLab && !allowPrivateArtifactRedirects()
      );

      if (upstream.status >= 300 && upstream.status < 400) {
        await upstream.body?.cancel();
        const location = upstream.headers.get('location');
        if (!location) {
          return NextResponse.json({ error: 'GitLab returned a redirect without a location' }, { status: 502 });
        }
        if (hop >= MAX_REDIRECTS) {
          return NextResponse.json({ error: 'Too many redirects from GitLab' }, { status: 502 });
        }
        url = resolveRedirectUrl(location, url).toString();
        continue;
      }

      if (!upstream.ok || !upstream.body) {
        await upstream.body?.cancel();
        const status = upstream.status;
        logger.error('Artifact download failed', { status });
        if (status === 401 || status === 403 || status === 404) {
          const message = status === 404 ? 'Artifact not found' : 'GitLab denied access to the artifact';
          return NextResponse.json({ error: message }, { status });
        }
        return NextResponse.json({ error: 'Failed to download artifact' }, { status: 502 });
      }

      // Stream the archive through instead of buffering it in memory.
      const headers = new Headers({
        'Content-Type': upstream.headers.get('content-type') || 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      const length = upstream.headers.get('content-length');
      if (length && /^\d+$/.test(length)) headers.set('Content-Length', length);

      return new Response(upstream.body, { status: 200, headers });
    }
  } catch (error) {
    if (error instanceof GitLabUrlError || error instanceof UnsafeTargetError) {
      logger.warn('Rejected unsafe artifact redirect', { reason: error.message });
      return NextResponse.json({ error: 'GitLab returned an unsafe redirect' }, { status: 502 });
    }

    // Log only the error name/code: never the request, which carries the token.
    logger.error('Artifact download failed', {
      error: error instanceof Error ? error.name : 'unknown',
      code: (error as { cause?: { code?: unknown } })?.cause?.code,
    });
    return NextResponse.json({ error: 'Failed to download artifact' }, { status: 502 });
  }
}
