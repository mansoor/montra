/** Clearing a typed password that's been left alone (ADR-0061). Pure; the box is components/ui/password-input.tsx. */

export const PASSWORD_ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;

export const passwordExpired = (lastUsed: number, now: number, minutes: number): boolean =>
  now - lastUsed >= minutes * 60_000;
