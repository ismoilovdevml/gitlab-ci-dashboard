/**
 * @jest-environment node
 */
import { formatEventMessage, getPipelineId, type WebhookPayload } from '../gitlab-events';

const project = { id: 1, name: 'my_service', web_url: 'https://gitlab.example.com/g/my_service', namespace: 'g', path_with_namespace: 'g/my_service' };
const user = { name: 'Jane', username: 'jane' };

function event(body: Record<string, unknown>): WebhookPayload {
  return { project, user, ...body } as unknown as WebhookPayload;
}

describe('formatEventMessage', () => {
  it('pipeline: status, fields and the pipeline URL from object_attributes.url', () => {
    const alert = formatEventMessage(
      event({
        object_kind: 'pipeline',
        object_attributes: { id: 9, ref: 'feat/x_y', status: 'failed', duration: 61, url: 'https://gitlab.example.com/g/my_service/-/pipelines/9' },
      })
    );
    expect(alert).toEqual({
      title: 'Pipeline FAILED',
      status: 'failed',
      fields: [
        { label: 'Project', value: 'my_service' },
        { label: 'Pipeline', value: '#9' },
        { label: 'Branch', value: 'feat/x_y', code: true },
        { label: 'Status', value: 'FAILED' },
        { label: 'Duration', value: '1m 1s' },
        { label: 'By', value: 'Jane' },
      ],
      url: 'https://gitlab.example.com/g/my_service/-/pipelines/9',
    });
  });

  it('pipeline without url falls back to the project pipelines page', () => {
    const alert = formatEventMessage(event({ object_kind: 'pipeline', object_attributes: { id: 9, ref: 'main', status: 'success' } }));
    expect(alert.url).toBe('https://gitlab.example.com/g/my_service/-/pipelines/9');
    expect(alert.fields?.map((f) => f.label)).not.toContain('Duration');
  });

  it('pipeline without any URL has no url', () => {
    const alert = formatEventMessage({
      object_kind: 'pipeline',
      object_attributes: { id: 9, ref: 'main', status: 'success' },
    } as unknown as WebhookPayload);
    expect(alert.url).toBeUndefined();
  });

  it('job links to the job page', () => {
    const alert = formatEventMessage(
      event({ object_kind: 'build', build_id: 77, build_name: 'test', build_stage: 'test', build_status: 'success', ref: 'main' })
    );
    expect(alert.status).toBe('success');
    expect(alert.url).toBe('https://gitlab.example.com/g/my_service/-/jobs/77');
  });

  it('push lists up to three commits as plain lines', () => {
    const alert = formatEventMessage(
      event({
        object_kind: 'push',
        ref: 'refs/heads/main',
        total_commits_count: 5,
        commits: [{ title: 'a' }, { title: 'b' }, { title: 'c' }, { title: 'd' }],
      })
    );
    expect(alert.title).toBe('Push to main');
    expect(alert.lines).toEqual(['  • a', '  • b', '  • c', '  ... and 2 more']);
  });

  it('drops fields with missing values instead of printing undefined', () => {
    const alert = formatEventMessage(event({ object_kind: 'deployment', status: 'success', deployment_id: 3 }));
    expect(JSON.stringify(alert)).not.toContain('undefined');
    expect(getPipelineId(event({ object_kind: 'deployment', status: 'success', deployment_id: 3 }))).toBe(3);
  });
});
