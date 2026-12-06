import { formatBytes, formatRelativeTime } from '../utils';

describe('formatBytes', () => {
  it('formats common sizes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024)).toBe('1 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 ** 3)).toBe('5 GB');
  });

  it('supports petabytes and never indexes past the last unit', () => {
    expect(formatBytes(2 * 1024 ** 5)).toBe('2 PB');
    expect(formatBytes(1024 ** 7)).toBe(`${1024 ** 2} PB`);
  });

  it('keeps fractional bytes in bytes instead of a negative unit index', () => {
    expect(formatBytes(0.5)).toBe('0.5 B');
  });

  it.each([NaN, -1, -2048, Infinity, undefined, null])('renders %p as a dash', (value) => {
    expect(formatBytes(value as number)).toBe('—');
  });
});

describe('formatRelativeTime', () => {
  const NOW = new Date('2026-06-01T12:00:00Z').getTime();

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();

  it('formats past times', () => {
    expect(formatRelativeTime(ago(30))).toBe('30s ago');
    expect(formatRelativeTime(ago(5 * 60))).toBe('5m ago');
    expect(formatRelativeTime(ago(3 * 3600))).toBe('3h ago');
    expect(formatRelativeTime(ago(2 * 86400))).toBe('2d ago');
  });

  it('clamps future timestamps (clock skew) to "just now"', () => {
    expect(formatRelativeTime(ago(-4))).toBe('just now');
    expect(formatRelativeTime(ago(-3600))).toBe('just now');
    expect(formatRelativeTime(ago(0))).toBe('just now');
  });

  it('renders an unparseable date as a dash', () => {
    expect(formatRelativeTime('not a date')).toBe('—');
  });
});
