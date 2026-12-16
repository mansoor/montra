// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PasswordInput } from '@/components/ui/password-input';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const labels = { show: 'Show password', hide: 'Hide password' };
const clear = { minutes: 2, message: 'Cleared' };
const box = () => host.querySelector('input')!;
const eye = () => host.querySelector('button')!;
const type = (text: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(), text);
    box().dispatchEvent(new Event('input', { bubbles: true }));
  });
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const key = () => act(() => void window.dispatchEvent(new Event('keydown')));
const visibility = (state: 'hidden' | 'visible') => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
};

const render = (withClear = true) =>
  act(() =>
    root.render(
      <form>
        <PasswordInput labels={labels} name="password" clear={withClear ? clear : undefined} />
      </form>,
    ),
  );

describe('the password box (ADR-0061)', () => {
  it('shows and hides what was typed', () => {
    render();
    type('hunter2!');
    expect(box().type).toBe('password');
    act(() => eye().click());
    expect(box().type).toBe('text');
    expect(box().value).toBe('hunter2!');
    expect(eye().getAttribute('aria-label')).toBe('Hide password');
    // Shown, it's still kept from online spelling checks.
    expect(box().getAttribute('spellcheck')).toBe('false');
    act(() => eye().click());
    expect(box().type).toBe('password');
  });

  it('is a password again by the time the form is sent, and when the tab is left', () => {
    render();
    type('hunter2!');
    act(() => eye().click());
    const form = host.querySelector('form')!;
    let sentAs = '';
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      sentAs = box().type;
    });
    act(() => void form.dispatchEvent(new Event('submit', { cancelable: true })));
    expect(sentAs).toBe('password');
    expect(box().value).toBe('hunter2!');

    act(() => eye().click());
    expect(box().type).toBe('text');
    visibility('hidden');
    expect(box().type).toBe('password');
  });

  it('clears what was typed after the time without use, and says so until typing starts', () => {
    render();
    type('hunter2!');
    act(() => eye().click());
    wait(119_000);
    expect(box().value).toBe('hunter2!');
    key();
    wait(119_000);
    expect(box().value).toBe('hunter2!');
    wait(2_000);
    expect(box().value).toBe('');
    expect(box().type).toBe('password');
    expect(host.querySelector('[role="status"]')!.textContent).toBe('Cleared');
    type('h');
    expect(host.querySelector('[role="status"]')!.textContent).toBe('');
  });

  it('counts time asleep: the first move after waking finds it cleared', () => {
    render();
    type('hunter2!');
    vi.setSystemTime(Date.now() + 10 * 60_000);
    key();
    expect(box().value).toBe('');
  });

  it('empties a controlled box through its owner', () => {
    function Owner() {
      const [v, setV] = useState('');
      return (
        <PasswordInput
          labels={labels}
          clear={clear}
          value={v}
          onChange={(e) => setV(e.target.value)}
          onCleared={() => setV('')}
        />
      );
    }
    act(() => root.render(<Owner />));
    type('hunter2!');
    expect(box().value).toBe('hunter2!');
    wait(121_000);
    expect(box().value).toBe('');
  });

  it('keeps a backup password, where blank would mean no password', () => {
    render(false);
    type('backup phrase');
    wait(60 * 60_000);
    expect(box().value).toBe('backup phrase');
  });
});
