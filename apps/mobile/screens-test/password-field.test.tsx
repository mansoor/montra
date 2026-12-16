/** Seeing and clearing a typed password (ADR-0061). */
import { useState } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../src/i18n';
import { PasswordField } from '../src/ui/PasswordField';

let listeners: ((s: AppStateStatus) => void)[] = [];
const appState = (s: AppStateStatus) => act(() => [...listeners].forEach((l) => l(s)));

beforeEach(() => {
  jest.useFakeTimers();
  listeners = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, l) => {
    listeners.push(l as (s: AppStateStatus) => void);
    return { remove: () => (listeners = listeners.filter((x) => x !== l)) } as never;
  });
});
afterEach(() => jest.restoreAllMocks());

function Form({ minutes }: { minutes?: number }) {
  const [v, setV] = useState('');
  return <PasswordField label="Password" value={v} onChangeText={setV} clearMinutes={minutes} testID="pw" />;
}
const box = () => screen.getByTestId('pw');
const wait = (ms: number) => act(() => jest.advanceTimersByTime(ms));
const note = () => screen.queryByText(t('auth.password_cleared', { minutes: 2 }));

describe('the password box', () => {
  it('shows and hides what was typed, and hides it when the app is left', async () => {
    await render(<Form minutes={2} />);
    await fireEvent.changeText(box(), 'hunter2!');
    expect(box().props.secureTextEntry).toBe(true);
    await fireEvent.press(screen.getByRole('button', { name: 'Show password' }));
    expect(box().props.secureTextEntry).toBe(false);
    expect(box().props.value).toBe('hunter2!');
    expect(box().props.autoCorrect).toBe(false);
    await fireEvent.press(screen.getByRole('button', { name: 'Hide password' }));
    expect(box().props.secureTextEntry).toBe(true);

    await fireEvent.press(screen.getByTestId('pw-eye'));
    await appState('background');
    expect(box().props.secureTextEntry).toBe(true);
    expect(box().props.value).toBe('hunter2!');
  });

  it('tells Android’s keyboard that a shown password is a password', async () => {
    const os = jest.replaceProperty(Platform, 'OS', 'android');
    await render(<Form minutes={2} />);
    expect(box().props.keyboardType).not.toBe('visible-password');
    await fireEvent.press(screen.getByTestId('pw-eye'));
    expect(box().props.keyboardType).toBe('visible-password');
    os.restore();
  });

  it('clears it after the time without use, and says so until typing starts', async () => {
    await render(<Form minutes={2} />);
    await fireEvent.changeText(box(), 'hunter');
    await wait(119_000);
    await fireEvent.changeText(box(), 'hunter2!');
    await wait(119_000);
    expect(box().props.value).toBe('hunter2!');
    expect(note()).toBeNull();
    await wait(1_000);
    expect(box().props.value).toBe('');
    expect(note()).toBeOnTheScreen();
    await fireEvent.changeText(box(), 'h');
    expect(note()).toBeNull();
  });

  it('counts the time away from the app', async () => {
    await render(<Form minutes={2} />);
    await fireEvent.changeText(box(), 'hunter2!');
    await appState('background');
    // The phone stopped the app's timers meanwhile: only the clock moved.
    jest.setSystemTime(Date.now() + 10 * 60_000);
    await appState('active');
    expect(box().props.value).toBe('');
  });

  it('keeps a backup password, where blank would mean no password', async () => {
    await render(<Form />);
    await fireEvent.changeText(box(), 'backup phrase');
    await wait(60 * 60_000);
    expect(box().props.value).toBe('backup phrase');
  });
});
