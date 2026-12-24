import type { MotionInput } from '../motion/motion-wrapper';

/** True when a wrapper's `motion` input switches animation off (`false`, `'none'`, or `{ disabled: true }`). */
export function isMotionOff(motion: MotionInput): boolean {
  if (motion === false || motion === 'none') return true;
  return typeof motion === 'object' && motion != null && Boolean(motion.disabled);
}

/** A fresh copy of a date, so a picker never mutates the caller's value. */
export function copyDate(value: Date | null | undefined): Date | null {
  return value ? new Date(value) : null;
}
