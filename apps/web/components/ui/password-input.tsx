'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { PASSWORD_ACTIVITY_EVENTS, passwordExpired } from '@/lib/password-clear';

export interface PasswordInputLabels {
  show: string;
  hide: string;
}

/** Clearing a typed password left alone (ADR-0061): for an account's own password, which only takes retyping. */
export interface PasswordClear {
  minutes: number;
  /** Said once it has been cleared. */
  message: string;
}

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * A password box with an eye to see what was typed (ADR-0061). It starts hidden, and hides again when the tab is left
 * or the form is sent, so the browser never takes a shown password for ordinary text to remember. With `clear`, what
 * was typed is cleared after that long without use.
 */
export function PasswordInput({
  labels,
  clear,
  onCleared,
  className = '',
  ...props
}: Omit<ComponentProps<'input'>, 'type' | 'ref'> & {
  labels: PasswordInputLabels;
  clear?: PasswordClear;
  /** For a controlled box: empty its value. An uncontrolled one is emptied here. */
  onCleared?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const caret = useRef<[number | null, number | null] | null>(null);
  const [shown, setShown] = useState(false);
  const [cleared, setCleared] = useState(false);
  const minutes = clear?.minutes;
  const empty = useRef(() => undefined as void);
  empty.current = () => {
    if (onCleared) onCleared();
    else if (input.current) input.current.value = '';
    setShown(false);
  };

  // Changing the type moves the caret to the start in some browsers: put it back.
  useIsoLayoutEffect(() => {
    const at = caret.current;
    caret.current = null;
    if (at && input.current && document.activeElement === input.current)
      input.current.setSelectionRange(at[0], at[1]);
  }, [shown]);

  useEffect(() => {
    const el = input.current;
    const form = el?.form;
    const hide = () => setShown(false);
    const submit = () => {
      // At once, before the browser reads the form: React would only get to it afterwards.
      if (el) el.type = 'password';
      hide();
    };
    const visibility = () => {
      if (document.visibilityState === 'hidden') hide();
    };
    form?.addEventListener('submit', submit);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      form?.removeEventListener('submit', submit);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);

  useEffect(() => {
    if (minutes === undefined) return;
    let last = Date.now();
    const check = () => {
      if (!input.current?.value || !passwordExpired(last, Date.now(), minutes)) return false;
      empty.current();
      setCleared(true);
      return true;
    };
    // Checked before the use is counted: after a computer wakes, its first key press can come before the timer.
    const touch = () => {
      check();
      last = Date.now();
    };
    const visibility = () => {
      if (document.visibilityState === 'visible') check();
    };
    // Back to a page the browser kept: what was typed on it was already sent, or given up.
    const pageshow = (e: PageTransitionEvent) => {
      if (e.persisted) empty.current();
    };
    for (const e of PASSWORD_ACTIVITY_EVENTS)
      window.addEventListener(e, touch, { passive: true, capture: true });
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pageshow', pageshow);
    const timer = window.setInterval(check, 1000);
    return () => {
      for (const e of PASSWORD_ACTIVITY_EVENTS) window.removeEventListener(e, touch, { capture: true });
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pageshow', pageshow);
      window.clearInterval(timer);
    };
  }, [minutes]);

  return (
    <>
      <span className="relative block">
        <input
          // A shown password is still a password: no spelling checks (some are done online), capitals or corrections.
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          {...props}
          ref={input}
          type={shown ? 'text' : 'password'}
          className={`input password-input pr-11 ${className}`}
          onInput={(e) => {
            setCleared(false);
            props.onInput?.(e);
          }}
        />
        <button
          type="button"
          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-[var(--radius-m)] text-muted hover:text-ink disabled:opacity-60"
          aria-label={shown ? labels.hide : labels.show}
          title={shown ? labels.hide : labels.show}
          disabled={props.disabled}
          // Keeps the box focused, so typing carries on.
          onPointerDown={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            const el = input.current;
            caret.current = el ? [el.selectionStart, el.selectionEnd] : null;
            setShown(!shown);
          }}
        >
          <EyeIcon off={shown} />
        </button>
      </span>
      {clear && (
        <span role="status" className={cleared ? 'mt-1 block text-sm text-muted' : 'sr-only'}>
          {cleared ? clear.message : ''}
        </span>
      )}
    </>
  );
}

function EyeIcon({ off }: { off: boolean }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
      {off && <path d="m3 3 18 18" />}
    </svg>
  );
}
