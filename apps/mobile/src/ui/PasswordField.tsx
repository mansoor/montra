/**
 * A password box with an eye to see what was typed (ADR-0061). It starts hidden and hides again when the app is left.
 * With `clearMinutes`, a typed password is cleared after that long without use, counting time away from the app: for
 * an account's own password. A backup's password isn't cleared, as a blank one there means no password.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, type TextInputProps } from 'react-native';
import { t } from '../i18n';
import { Field, Small } from './components';
import { Icon } from './icons';
import { useTheme } from './theme';

export function PasswordField({
  value,
  onChangeText,
  clearMinutes,
  activity,
  ...props
}: Omit<TextInputProps, 'value' | 'onChangeText' | 'secureTextEntry' | 'keyboardType'> & {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  clearMinutes?: number;
  /** Anything else on the form whose change means the person is still there, such as the email typed. */
  activity?: string;
}) {
  const th = useTheme();
  const [shown, setShown] = useState(false);
  const [cleared, setCleared] = useState(false);
  const change = useRef(onChangeText);
  useEffect(() => {
    change.current = onChangeText;
  }, [onChangeText]);
  const typed = value !== '';
  const clear = useCallback(() => {
    change.current('');
    setShown(false);
    setCleared(true);
  }, []);

  // Each change starts the wait again. A timer may not run while the app is away, so coming back checks the clock too.
  useEffect(() => {
    if (clearMinutes === undefined || !typed) return;
    const limit = clearMinutes * 60_000;
    const since = Date.now();
    const timer = setTimeout(clear, limit);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && Date.now() - since >= limit) clear();
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, [value, typed, activity, shown, clearMinutes, clear]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') setShown(false);
    });
    return () => sub.remove();
  }, []);

  return (
    <>
      <Field
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        {...props}
        value={value}
        onChangeText={(v) => {
          setCleared(false);
          onChangeText(v);
        }}
        secureTextEntry={!shown}
        // Android: a keyboard that knows this is a password, so it neither suggests from it nor learns it.
        {...(shown && Platform.OS === 'android' ? { keyboardType: 'visible-password' as const } : {})}
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(shown ? 'auth.password_hide' : 'auth.password_show')}
            onPress={() => setShown(!shown)}
            style={{
              width: th.tap,
              minHeight: th.tap,
              marginRight: -th.space(3),
              alignItems: 'center',
              justifyContent: 'center',
            }}
            testID={props.testID ? `${props.testID}-eye` : undefined}
          >
            <Icon name={shown ? 'hide' : 'show'} size={20} color={th.muted} />
          </Pressable>
        }
      />
      {cleared && clearMinutes !== undefined ? (
        <Small>{t('auth.password_cleared', { minutes: clearMinutes })}</Small>
      ) : null}
    </>
  );
}
