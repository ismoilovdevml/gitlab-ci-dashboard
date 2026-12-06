'use client';

import { Fragment } from 'react';
import { ExternalLink, AlertTriangle } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { buttonClass } from '@/components/ui/button-classes';

interface UpdateModalProps {
  currentVersion: string;
  latestVersion: string;
  releaseUrl: string;
  releaseDate: string;
  onClose: () => void;
}

function formatDate(dateString: string): string {
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

function CommandBlock({ title, steps }: { title: string; steps: ReadonlyArray<readonly [comment: string, command: string]> }) {
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-gl-text">{title}</h3>
      <pre className="rounded-md bg-gl-log p-3 font-mono text-xs leading-5 text-[#ececef] overflow-x-auto">
        {steps.map(([comment, command], i) => (
          <Fragment key={command}>
            {i > 0 && '\n\n'}
            <span className="text-[#89888d]"># {comment}</span>
            {'\n'}
            {command}
          </Fragment>
        ))}
      </pre>
    </section>
  );
}

const DOCKER_STEPS = [
  ['Stop current containers', 'docker-compose down'],
  ['Pull latest image', 'docker-compose pull app'],
  ['Start with new version', 'docker-compose up -d'],
] as const;

const SOURCE_STEPS = [
  ['Pull latest code', 'git pull origin main'],
  ['Install dependencies', 'npm install'],
  ['Rebuild', 'npm run build'],
  ['Restart', 'npm start'],
] as const;

export default function UpdateModal({ currentVersion, latestVersion, releaseUrl, releaseDate, onClose }: UpdateModalProps) {
  const released = formatDate(releaseDate);

  return (
    <Modal
      size="lg"
      title="Update available"
      subtitle={
        <span className="tabular">
          v{currentVersion} → v{latestVersion}
          {released && ` · released ${released}`}
        </span>
      }
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={buttonClass('secondary')}>
            Close
          </button>
          <a href={releaseUrl} target="_blank" rel="noopener noreferrer" className={buttonClass('primary')}>
            View release notes
            <ExternalLink className="w-4 h-4" aria-hidden="true" />
          </a>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-start gap-2 rounded-md border border-gl-warning/30 bg-gl-warning-bg px-3 py-2 text-sm text-gl-text">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-gl-warning" aria-hidden="true" />
          <p>
            Back up your database before updating. Your data is preserved, but a backup is always the safer path.
          </p>
        </div>
        <CommandBlock title="Docker (recommended)" steps={DOCKER_STEPS} />
        <CommandBlock title="From source" steps={SOURCE_STEPS} />
      </div>
    </Modal>
  );
}
