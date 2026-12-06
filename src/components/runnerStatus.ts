/** GitLab runner status colours: online green, paused amber, offline/never contacted grey. */
export function getRunnerStatusClasses(status: string): string {
  switch (status) {
    case 'online':
      return 'text-gl-success bg-gl-success-bg border-gl-success/30';
    case 'paused':
      return 'text-gl-warning bg-gl-warning-bg border-gl-warning/30';
    default:
      return 'text-gl-neutral bg-gl-neutral-bg border-gl-neutral/30';
  }
}
