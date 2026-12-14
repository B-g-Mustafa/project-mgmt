import type { Priority } from '@pace/core';

const NAMES = ['no', 'low', 'medium', 'high'] as const;

/** A project's priority as exclamation marks: ! low, !! medium, !!! high. Nothing for none. */
export function PriorityMark({ level }: { level: Priority }) {
  if (!level) return null;
  return <span className={`pmark p${level}`} role="img" aria-label={`${NAMES[level]} priority`} title={`${NAMES[level][0]!.toUpperCase()}${NAMES[level].slice(1)} priority`}>{'!'.repeat(level)}</span>;
}
