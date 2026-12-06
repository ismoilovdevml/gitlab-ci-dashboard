/**
 * GitLab webhook payloads and how each event becomes a structured alert.
 * Values are passed through unescaped; every sender escapes for its markup.
 */
import type { AlertField, AlertMessage } from './senders';

// GitLab webhook payload types
export interface BaseWebhookPayload {
  object_kind: string;
  event_type?: string;
  project?: {
    id: number;
    name: string;
    web_url: string;
    namespace: string;
    path_with_namespace: string;
  };
  user?: {
    name: string;
    username: string;
    email?: string;
    avatar_url?: string;
  };
}

export interface PipelinePayload extends BaseWebhookPayload {
  object_kind: 'pipeline';
  object_attributes: {
    id: number;
    iid: number;
    ref: string;
    tag: boolean;
    sha: string;
    status: string;
    created_at: string;
    finished_at: string;
    duration: number;
    /** Pipeline page in GitLab (pipeline events carry `url`, not `web_url`). */
    url?: string;
  };
}

export interface PushPayload extends BaseWebhookPayload {
  object_kind: 'push';
  ref: string;
  checkout_sha: string;
  commits: Array<{
    id: string;
    message: string;
    title: string;
    timestamp: string;
    url: string;
    author: {
      name: string;
      email: string;
    };
  }>;
  total_commits_count: number;
}

export interface MergeRequestPayload extends BaseWebhookPayload {
  object_kind: 'merge_request';
  object_attributes: {
    id: number;
    iid: number;
    title: string;
    description: string;
    state: string;
    action: string;
    source_branch: string;
    target_branch: string;
    url: string;
    created_at: string;
    updated_at: string;
  };
}

export interface IssuePayload extends BaseWebhookPayload {
  object_kind: 'issue';
  object_attributes: {
    id: number;
    iid: number;
    title: string;
    description: string;
    state: string;
    action: string;
    url: string;
    created_at: string;
    updated_at: string;
    confidential?: boolean;
  };
}

export interface JobPayload extends BaseWebhookPayload {
  object_kind: 'build';
  build_id: number;
  build_name: string;
  build_stage: string;
  build_status: string;
  build_started_at: string;
  build_finished_at: string;
  build_duration: number;
  build_allow_failure: boolean;
  pipeline_id: number;
  ref: string;
  tag: boolean;
  sha: string;
  commit: {
    id: number;
    sha: string;
    message: string;
    author_name: string;
    status: string;
  };
}

export interface TagPayload extends BaseWebhookPayload {
  object_kind: 'tag_push';
  ref: string;
  checkout_sha: string;
  message: string;
  commits: Array<{
    id: string;
    message: string;
    title: string;
    url: string;
  }>;
}

export interface WikiPayload extends BaseWebhookPayload {
  object_kind: 'wiki_page';
  object_attributes: {
    title: string;
    content: string;
    format: string;
    message: string;
    slug: string;
    url: string;
    action: string;
  };
}

export interface DeploymentPayload extends BaseWebhookPayload {
  object_kind: 'deployment';
  status: string;
  deployment_id: number;
  deployable_id: number;
  deployable_url: string;
  environment: string;
  short_sha: string;
  ref: string;
}

export interface ReleasePayload extends BaseWebhookPayload {
  object_kind: 'release';
  action: string;
  tag: string;
  name: string;
  description: string;
  created_at: string;
  released_at: string;
  url: string;
}

export type WebhookPayload =
  | PipelinePayload
  | PushPayload
  | MergeRequestPayload
  | IssuePayload
  | JobPayload
  | TagPayload
  | WikiPayload
  | DeploymentPayload
  | ReleasePayload;

function formatDuration(seconds: number | null | undefined): string | null {
  if (!seconds || seconds <= 0) return null;
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}m ${whole % 60}s`;
}

/** Drop fields whose value is empty so the message has no "Branch: undefined" lines. */
function fields(...items: Array<AlertField | null | false | undefined>): AlertField[] {
  return items.filter((f): f is AlertField => !!f && typeof f.value === 'string' && f.value !== '');
}

function projectPath(payload: BaseWebhookPayload, suffix: string): string | undefined {
  const base = payload.project?.web_url;
  return base ? `${base.replace(/\/+$/, '')}${suffix}` : undefined;
}

/** Build the structured alert for an event. Senders escape every value. */
export function formatEventMessage(payload: WebhookPayload): AlertMessage {
  const projectName = payload.project?.name || 'Unknown';
  const userName = payload.user?.name || 'Unknown';
  const project = { label: 'Project', value: projectName };
  const by = { label: 'By', value: userName };

  switch (payload.object_kind) {
    case 'pipeline': {
      const attrs = (payload as PipelinePayload).object_attributes;
      const status = String(attrs.status ?? 'unknown');
      const duration = formatDuration(attrs.duration);
      return {
        title: `Pipeline ${status.toUpperCase()}`,
        status,
        fields: fields(
          project,
          { label: 'Pipeline', value: `#${attrs.id}` },
          { label: 'Branch', value: attrs.ref, code: true },
          { label: 'Status', value: status.toUpperCase() },
          duration ? { label: 'Duration', value: duration } : null,
          by
        ),
        url: attrs.url || projectPath(payload, `/-/pipelines/${attrs.id}`),
      };
    }

    case 'push': {
      const p = payload as PushPayload;
      const branch = (p.ref ?? '').replace('refs/heads/', '');
      const commits = p.commits?.slice(0, 3) || [];
      const more = p.total_commits_count > 3 ? [`  ... and ${p.total_commits_count - 3} more`] : [];
      return {
        title: `Push to ${branch}`,
        status: 'push',
        fields: fields(
          project,
          { label: 'Branch', value: branch, code: true },
          { label: 'Commits', value: String(p.total_commits_count ?? commits.length) },
          by
        ),
        lines: [...commits.map((c) => `  • ${c.title}`), ...more],
        url: payload.project?.web_url,
      };
    }

    case 'merge_request': {
      const attrs = (payload as MergeRequestPayload).object_attributes;
      const action = String(attrs.action ?? 'update');
      return {
        title: `MR ${action.toUpperCase()}`,
        status: attrs.state,
        fields: fields(
          project,
          { label: 'MR', value: `!${attrs.iid} - ${attrs.title}` },
          { label: 'Source', value: attrs.source_branch, code: true },
          { label: 'Target', value: attrs.target_branch, code: true },
          { label: 'State', value: attrs.state },
          by
        ),
        url: attrs.url,
      };
    }

    case 'issue': {
      const attrs = (payload as IssuePayload).object_attributes;
      const title = `#${attrs.iid} - ${attrs.title}`;
      return {
        title: `${attrs.confidential ? 'Confidential issue' : 'Issue'} ${attrs.action}`,
        status: attrs.state,
        fields: fields(project, { label: 'Issue', value: title }, { label: 'State', value: attrs.state }, by),
        url: attrs.url,
      };
    }

    case 'build': {
      const job = payload as JobPayload;
      const status = String(job.build_status ?? 'unknown');
      const duration = formatDuration(job.build_duration);
      return {
        title: `Job ${status.toUpperCase()}`,
        status,
        fields: fields(
          project,
          { label: 'Job', value: job.build_name },
          { label: 'Stage', value: job.build_stage },
          { label: 'Status', value: status.toUpperCase() },
          { label: 'Branch', value: job.ref, code: true },
          duration ? { label: 'Duration', value: duration } : null,
          by
        ),
        url: projectPath(payload, `/-/jobs/${job.build_id}`),
      };
    }

    case 'tag_push': {
      const tagName = ((payload as TagPayload).ref ?? '').replace('refs/tags/', '');
      return {
        title: `Tag Created: ${tagName}`,
        status: 'created',
        fields: fields(project, { label: 'Tag', value: tagName, code: true }, { label: 'Created by', value: userName }),
        url: payload.project?.web_url,
      };
    }

    case 'wiki_page': {
      const attrs = (payload as WikiPayload).object_attributes;
      return {
        title: `Wiki Page ${attrs.action}`,
        status: attrs.action,
        fields: fields(project, { label: 'Page', value: attrs.title }, { label: 'Action', value: attrs.action }, by),
        url: attrs.url,
      };
    }

    case 'deployment': {
      const deploy = payload as DeploymentPayload;
      const status = String(deploy.status ?? 'unknown');
      return {
        title: `Deployment ${status.toUpperCase()}`,
        status,
        fields: fields(
          project,
          { label: 'Environment', value: deploy.environment },
          { label: 'Status', value: status },
          { label: 'Ref', value: deploy.ref, code: true },
          by
        ),
        url: deploy.deployable_url,
      };
    }

    case 'release': {
      const release = payload as ReleasePayload;
      return {
        title: `Release ${release.action}: ${release.tag}`,
        status: release.action,
        fields: fields(
          project,
          { label: 'Release', value: release.name },
          { label: 'Tag', value: release.tag, code: true },
          { label: 'Action', value: release.action },
          by
        ),
        url: release.url,
      };
    }

    default: {
      const p = payload as BaseWebhookPayload;
      return {
        title: `GitLab Event: ${p.object_kind}`,
        status: 'unknown',
        fields: fields(project, { label: 'Event', value: String(p.object_kind) }, by),
        url: p.project?.web_url,
      };
    }
  }
}

/** Pipeline (or deployment) id stored with the alert history row; 0 when the event has none. */
export function getPipelineId(payload: WebhookPayload): number {
  if ('object_attributes' in payload && payload.object_attributes && 'id' in payload.object_attributes) {
    return payload.object_attributes.id;
  }
  if ('pipeline_id' in payload) {
    return payload.pipeline_id;
  }
  if ('deployment_id' in payload) {
    return payload.deployment_id;
  }
  return 0;
}
