import { NextRequest, NextResponse } from 'next/server';
import { createHash, timingSafeEqual } from 'crypto';
import prisma from '@/lib/db/prisma';
import { createLogger, logSecurityEvent } from '@/lib/logger';
import { gitlabWebhookQuerySchema } from '@/lib/validation';
import { deriveOrgWebhookSecret } from '@/lib/gitlab/webhook-secret';
import { isDeliverableChannelType, sendChannelAlert, type AlertMessage } from '@/lib/notifications';
import { formatEventMessage, getPipelineId, type WebhookPayload } from '@/lib/notifications/gitlab-events';
import { invalidateHistoryCache } from '@/lib/notifications/history-cache';

const log = createLogger('GitLabWebhook');

/**
 * Per-channel delivery budget. GitLab gives up on a webhook after 10 seconds
 * and retries it, which would resend every alert; channels are notified in
 * parallel and each one is cut off well before that.
 */
const DELIVERY_TIMEOUT_MS = 7_000;

// Both sides are hashed first so the comparison takes the same time whatever
// the length of the received token.
function tokensMatch(expected: string, received: string): boolean {
  const a = createHash('sha256').update(expected, 'utf-8').digest();
  const b = createHash('sha256').update(received, 'utf-8').digest();
  return timingSafeEqual(a, b);
}

/**
 * Organizations whose channels may be notified. `null` stands for channels
 * created without an organization (single-tenant installs).
 */
type ScopeResult =
  | { ok: true; organizationIds: Array<string | null> }
  | { ok: false; status: number; error: string };

const UNAUTHORIZED: ScopeResult = {
  ok: false,
  status: 401,
  error: 'Unauthorized - Invalid webhook token',
};

const NOT_CONFIGURED: ScopeResult = { ok: false, status: 503, error: 'Webhook secret not configured' };

/**
 * Authenticate the request and decide which organization it belongs to.
 * Without GITLAB_WEBHOOK_SECRET every request is refused (fail closed).
 *
 * - `?org=<id>`: must carry that org's derived secret; only that org is notified.
 *   The global secret is not accepted here because in a multi-org install it
 *   may be known to members of every org.
 * - No `org` (legacy URL): checked against GITLAB_WEBHOOK_SECRET. With at most
 *   one organization the install is single-tenant, so that org and unowned
 *   channels are notified. With several orgs the owner cannot be determined, so
 *   only unowned channels are notified.
 */
async function resolveWebhookScope(request: NextRequest): Promise<ScopeResult> {
  const globalSecret = process.env.GITLAB_WEBHOOK_SECRET;
  const received = request.headers.get('X-Gitlab-Token');

  const query = gitlabWebhookQuerySchema.safeParse({
    org: request.nextUrl.searchParams.get('org') ?? undefined,
  });
  if (!query.success) {
    return { ok: false, status: 400, error: 'Invalid org parameter' };
  }
  const orgId = query.data.org;

  if (!globalSecret) {
    log.warn('GitLab webhook refused: GITLAB_WEBHOOK_SECRET is not configured');
    return NOT_CONFIGURED;
  }

  if (orgId) {
    if (!received) {
      logSecurityEvent('GitLab webhook rejected: missing X-Gitlab-Token header', { orgId });
      return UNAUTHORIZED;
    }
    if (!tokensMatch(deriveOrgWebhookSecret(globalSecret, orgId), received)) {
      logSecurityEvent('GitLab webhook rejected: invalid X-Gitlab-Token header', { orgId });
      return UNAUTHORIZED;
    }
    const org = await prisma.organization.findUnique({
      where: { id: orgId },
      select: { id: true },
    });
    if (!org) {
      return { ok: false, status: 404, error: 'Organization not found' };
    }
    return { ok: true, organizationIds: [org.id] };
  }

  if (!received) {
    logSecurityEvent('GitLab webhook rejected: missing X-Gitlab-Token header');
    return UNAUTHORIZED;
  }
  if (!tokensMatch(globalSecret, received)) {
    logSecurityEvent('GitLab webhook rejected: invalid X-Gitlab-Token header');
    return UNAUTHORIZED;
  }

  const orgs = await prisma.organization.findMany({ select: { id: true }, take: 2 });
  if (orgs.length <= 1) {
    return { ok: true, organizationIds: [null, ...orgs.map((o) => o.id)] };
  }

  log.warn(
    'Webhook without org parameter in a multi-organization install; only channels without an organization are notified'
  );
  return { ok: true, organizationIds: [null] };
}

type DeliverableChannel = {
  type: Parameters<typeof sendChannelAlert>[0];
  config: unknown;
  organizationId: string | null;
};

/** Send one alert and record the outcome. Never throws. */
async function deliver(channel: DeliverableChannel, payload: WebhookPayload, alert: AlertMessage): Promise<void> {
  const history = {
    organizationId: channel.organizationId,
    projectName: payload.project?.name || 'Unknown',
    pipelineId: getPipelineId(payload),
    status: alert.status,
    channel: channel.type,
  };

  let sendError: unknown = null;
  try {
    await sendChannelAlert(channel.type, channel.config, alert, { timeoutMs: DELIVERY_TIMEOUT_MS });
    log.debug('Alert sent', { channel: channel.type });
  } catch (error) {
    sendError = error;
    log.error('Failed to send alert', { channel: channel.type, error });
  }

  // A history write failure must not turn a delivered alert into a failure
  // row or make GitLab retry the event (which would resend it).
  try {
    await prisma.alertHistory.create({
      data: sendError
        ? {
            ...history,
            message: `Failed to send ${payload.object_kind} event`,
            sent: false,
            error: sendError instanceof Error ? sendError.message : 'Unknown error',
          }
        : { ...history, message: `${payload.object_kind} event sent via ${channel.type}`, sent: true },
    });
  } catch (error) {
    log.error('Failed to record alert history', { channel: channel.type, error });
  }
}

// POST /api/webhook/gitlab[?org=<organizationId>] - Receive GitLab webhook
export async function POST(request: NextRequest) {
  try {
    const scope = await resolveWebhookScope(request);
    if (!scope.ok) {
      return NextResponse.json({ error: scope.error }, { status: scope.status });
    }

    const payload: WebhookPayload = await request.json();

    log.info('Webhook received', {
      event: payload.object_kind,
      projectId: payload.project?.id,
      organizationIds: scope.organizationIds,
    });

    const channels = await prisma.alertChannel.findMany({
      where: {
        enabled: true,
        OR: scope.organizationIds.map((organizationId) => ({ organizationId })),
      },
    });

    if (channels.length === 0) {
      log.debug('No alert channels enabled; webhook ignored');
      return NextResponse.json({ message: 'No channels configured' });
    }

    const alert = formatEventMessage(payload);

    // Only channel types with a sender are delivered to. Others (email, generic
    // webhook) are skipped without a history entry: nothing was attempted, and a
    // failure row per event would flood the history with the same non-actionable
    // message. The settings UI states these types are not delivered.
    const deliverable: DeliverableChannel[] = [];
    for (const channel of channels) {
      if (isDeliverableChannelType(channel.type)) {
        deliverable.push({ type: channel.type, config: channel.config, organizationId: channel.organizationId });
      } else {
        log.debug('Channel type has no sender; skipped', { channel: channel.type });
      }
    }

    await Promise.allSettled(deliverable.map((channel) => deliver(channel, payload, alert)));

    if (deliverable.length > 0) {
      await invalidateHistoryCache(deliverable.map((channel) => channel.organizationId));
    }

    return NextResponse.json({ message: 'Webhook processed successfully' });
  } catch (error) {
    log.error('Webhook processing failed', { error });
    return NextResponse.json(
      { error: 'Failed to process webhook' },
      { status: 500 }
    );
  }
}

// GET endpoint to verify webhook is working
export async function GET() {
  return NextResponse.json({
    message: 'GitLab webhook endpoint is ready',
    endpoint: '/api/webhook/gitlab',
    supported_events: [
      'pipeline',
      'push',
      'tag_push',
      'merge_request',
      'issue',
      'confidential_issue',
      'build (job)',
      'wiki_page',
      'deployment',
      'release',
    ],
  });
}
