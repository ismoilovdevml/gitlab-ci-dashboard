import { Activity, Bell, Boxes, FileArchive, GitBranch, Package, PlayCircle, Settings, TrendingUp, type LucideIcon } from 'lucide-react';

export interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
}

/** Dashboard tabs, in sidebar order. */
export const NAV_ITEMS: readonly NavItem[] = [
  { id: 'overview', icon: Activity, label: 'Overview' },
  { id: 'pipelines', icon: GitBranch, label: 'Pipelines' },
  { id: 'projects', icon: Boxes, label: 'Projects' },
  { id: 'runners', icon: PlayCircle, label: 'Runners' },
  { id: 'analytics', icon: TrendingUp, label: 'Analytics' },
  { id: 'artifacts', icon: FileArchive, label: 'Artifacts' },
  { id: 'registry', icon: Package, label: 'Registry' },
  { id: 'alerting', icon: Bell, label: 'Alerting' },
  { id: 'settings', icon: Settings, label: 'Settings' },
];

export function isTabId(value: unknown): value is string {
  return typeof value === 'string' && NAV_ITEMS.some((item) => item.id === value);
}

export function tabLabel(id: string): string {
  return NAV_ITEMS.find((item) => item.id === id)?.label ?? NAV_ITEMS[0].label;
}
