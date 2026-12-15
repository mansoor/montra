/** Real sign-in (Kratos): what happens to the password after it is refused, and after it is accepted (ADR-0061). */
import { fireEvent, screen } from '@testing-library/react-native';
import SignIn from '../app/sign-in';
import { KratosClient } from '../src/auth/kratos';
import { renderScreen } from './harness/render';

jest.mock('../src/config', () => ({
  config: {
    apiUrl: 'http://api.test',
    kratosUrl: 'http://kratos.test',
    webUrl: 'http://web.test',
    authMode: 'kratos',
    projectId: null,
    version: '1.0.0',
  },
}));

afterEach(() => jest.restoreAllMocks());

it('keeps a refused password, to be looked at, and drops an accepted one', async () => {
  const login = jest
    .spyOn(KratosClient.prototype, 'login')
    .mockResolvedValueOnce({ kind: 'error', message: 'Email or password is incorrect' })
    .mockResolvedValueOnce({ kind: 'needs_totp', token: 'tok', flowId: 'f1' });
  jest
    .spyOn(KratosClient.prototype, 'totp')
    .mockResolvedValue({ kind: 'error', message: 'That code did not work' });
  await renderScreen(<SignIn />);
  await fireEvent.changeText(await screen.findByTestId('email'), 'ada@example.com');
  await fireEvent.changeText(screen.getByTestId('password'), 'missing-one');
  await fireEvent.press(screen.getByTestId('sign-in-submit'));

  expect(await screen.findByText('Email or password is incorrect')).toBeOnTheScreen();
  await fireEvent.press(screen.getByTestId('password-eye'));
  expect(screen.getByTestId('password').props.secureTextEntry).toBe(false);
  expect(screen.getByTestId('password').props.value).toBe('missing-one');

  await fireEvent.changeText(screen.getByTestId('password'), 'missing-one!');
  await fireEvent.press(screen.getByTestId('sign-in-submit'));
  expect(await screen.findByTestId('totp')).toBeOnTheScreen();
  expect(screen.queryByTestId('password')).toBeNull();
  expect(login).toHaveBeenLastCalledWith('ada@example.com', 'missing-one!');
});
