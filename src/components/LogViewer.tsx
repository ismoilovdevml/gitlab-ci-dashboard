'use client';

import { useEffect, useMemo, useState } from 'react';
import { ArrowDownToLine, Download, Maximize2, Minimize2, Search, X } from 'lucide-react';
import { type LogFilterLevel, lineMatches, parseJobLogCached } from '@/lib/log-parser';
import { cn } from '@/lib/utils';
import JobLogContent from './JobLogContent';

interface LogViewerProps {
  /** Current trace. The owner keeps it fresh; this viewer never fetches on its own. */
  logs: string;
  jobName: string;
  jobStatus?: string;
  onClose: () => void;
}

const FILTERS: Array<{ level: LogFilterLevel; label: string }> = [
  { level: 'all', label: 'All' },
  { level: 'error', label: 'Errors' },
  { level: 'warning', label: 'Warnings' },
  { level: 'info', label: 'Info' },
];

const iconButton =
  'inline-flex h-8 w-8 items-center justify-center rounded-md border border-gl-border-strong bg-gl-raised text-gl-text hover:bg-gl-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gl-focus';

export default function LogViewer({ logs, jobName, jobStatus, onClose }: LogViewerProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterLevel, setFilterLevel] = useState<LogFilterLevel>('all');
  const [autoScroll, setAutoScroll] = useState(true);
  const isLive = jobStatus === 'running';

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [onClose]);

  const downloadLogs = () => {
    const blob = new Blob([logs], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${jobName}-logs.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const parsed = useMemo(() => parseJobLogCached(logs), [logs]);
  const lowerTerm = searchTerm.trim().toLowerCase();
  const { matchCount, errorCount, warningCount } = useMemo(() => {
    let matches = 0;
    let errors = 0;
    let warnings = 0;
    for (const line of parsed.lines) {
      if (line.level === 'error') errors += 1;
      else if (line.level === 'warning') warnings += 1;
      if (lineMatches(line, lowerTerm, filterLevel)) matches += 1;
    }
    return { matchCount: matches, errorCount: errors, warningCount: warnings };
  }, [parsed, lowerTerm, filterLevel]);

  return (
    <>
      <div className="fixed inset-0 z-1000 bg-black/50" onClick={onClose} />

      <div className="pointer-events-none fixed inset-0 z-1000 flex items-center justify-center p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Job log: ${jobName}`}
          className={cn(
            'pointer-events-auto flex flex-col overflow-hidden rounded-lg border border-gl-border bg-gl-raised shadow-lg',
            isFullscreen ? 'h-full w-full' : 'h-[85vh] w-full max-w-7xl',
          )}
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b border-gl-border px-4 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-base font-semibold text-gl-text">Job Logs: {jobName}</h2>
                {isLive && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-gl-info-bg px-2 py-0.5 text-xs font-semibold text-gl-info">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-gl-info" />
                    Live
                  </span>
                )}
              </div>
              <div className="tabular mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gl-text-subtle">
                <span>
                  {matchCount} / {parsed.lines.length} lines
                </span>
                {errorCount > 0 && <span className="text-gl-danger">{errorCount} errors</span>}
                {warningCount > 0 && <span className="text-gl-warning">{warningCount} warnings</span>}
                {isLive && <span className="text-gl-info">Auto-refresh (3s)</span>}
              </div>
            </div>
            <button type="button" onClick={onClose} className={iconButton} title="Close" aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-2 border-b border-gl-border bg-gl-subtle px-4 py-2">
            <div className="relative min-w-48 flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gl-text-muted" />
              <input
                type="text"
                placeholder="Search in logs..."
                aria-label="Search in logs"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="h-8 w-full rounded-md border border-gl-border-strong bg-gl-raised pl-8 pr-3 text-sm text-gl-text placeholder-gl-text-muted focus:border-gl-focus focus:outline-none focus:ring-2 focus:ring-gl-focus/30"
              />
            </div>

            <div role="group" aria-label="Filter log lines" className="inline-flex overflow-hidden rounded-md border border-gl-border-strong">
              {FILTERS.map(({ level, label }, i) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => setFilterLevel(level)}
                  aria-pressed={filterLevel === level}
                  className={cn(
                    'h-8 px-3 text-sm focus-visible:relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-gl-focus',
                    i > 0 && 'border-l border-gl-border-strong',
                    filterLevel === level
                      ? 'bg-gl-selected font-semibold text-gl-text'
                      : 'bg-gl-raised text-gl-text-subtle hover:bg-gl-hover',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="ml-auto flex items-center gap-2">
              {isLive && (
                <button
                  type="button"
                  onClick={() => setAutoScroll((on) => !on)}
                  aria-pressed={autoScroll}
                  className={cn(iconButton, autoScroll && 'border-gl-blue bg-gl-blue-subtle text-gl-link')}
                  title="Auto-scroll to bottom"
                >
                  <ArrowDownToLine className="h-4 w-4" />
                  <span className="sr-only">Follow log output</span>
                </button>
              )}
              <button type="button" onClick={downloadLogs} className={iconButton} title="Download logs" aria-label="Download logs">
                <Download className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsFullscreen((on) => !on)}
                className={iconButton}
                title="Toggle fullscreen"
                aria-label="Toggle fullscreen"
              >
                {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {/* Log */}
          <div className="min-h-0 flex-1 overflow-hidden">
            <JobLogContent
              id="log-container"
              log={parsed}
              searchTerm={searchTerm}
              filterLevel={filterLevel}
              follow={isLive && autoScroll}
            />
          </div>
        </div>
      </div>
    </>
  );
}
