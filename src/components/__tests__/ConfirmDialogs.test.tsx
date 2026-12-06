import { fireEvent, render, screen } from '@testing-library/react';
import ConfirmDialog from '../ConfirmDialog';
import DeleteConfirmDialog from '../DeleteConfirmDialog';
import JobCard from '../JobCard';
import type { Job } from '@/lib/gitlab-api';

describe('ConfirmDialog', () => {
  it('renders nothing when closed', () => {
    const { container } = render(
      <ConfirmDialog isOpen={false} title="Delete tag" message="Sure?" onConfirm={jest.fn()} onCancel={jest.fn()} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('is a labelled modal on theme tokens with cancel and confirm actions', () => {
    const onConfirm = jest.fn();
    const onCancel = jest.fn();
    render(<ConfirmDialog isOpen title="Delete tag" message="Sure?" onConfirm={onConfirm} onCancel={onCancel} />);

    const dialog = screen.getByRole('dialog', { name: 'Delete tag' });
    expect(dialog).toHaveClass('bg-gl-raised', 'border-gl-border');
    expect(dialog.className).not.toMatch(/zinc|gray-|text-white/);

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onCancel).toHaveBeenCalledTimes(3);
  });
});

describe('DeleteConfirmDialog', () => {
  const props = {
    isOpen: true,
    title: 'Delete artifacts',
    description: 'This cannot be undone.',
    jobName: 'build:linux',
  };

  it('confirms and cancels', () => {
    const onClose = jest.fn();
    const onConfirm = jest.fn();
    render(<DeleteConfirmDialog {...props} onClose={onClose} onConfirm={onConfirm} />);

    expect(screen.getByText('build:linux')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('cannot be dismissed while deleting', () => {
    const onClose = jest.fn();
    render(<DeleteConfirmDialog {...props} isDeleting onClose={onClose} onConfirm={jest.fn()} />);

    expect(screen.getByRole('button', { name: /deleting/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByTestId('modal-backdrop'));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('JobCard', () => {
  const job = {
    id: 1,
    name: 'test:unit',
    stage: 'test',
    status: 'failed',
    web_url: 'https://gitlab.example.com/job/1',
    started_at: null,
    duration: 75,
  } as unknown as Job;

  it('shows the status badge and the matching actions', () => {
    const onRetry = jest.fn();
    const { container } = render(<JobCard job={job} onRetry={onRetry} onViewLogs={jest.fn()} onCancel={jest.fn()} />);

    expect(screen.getByText('Failed')).toBeInTheDocument();
    expect(container.querySelector('svg circle')).not.toBeNull();
    expect(screen.getByText('1m 15s')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel job' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Retry job' }));
    expect(onRetry).toHaveBeenCalled();
    expect(container.firstElementChild).toHaveClass('bg-gl-card');
  });
});
