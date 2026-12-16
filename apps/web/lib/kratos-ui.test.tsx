import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FlowForm } from '@/components/kratos/flow-form';
import { hostileFlow, KRATOS, loginFlow, passedVerificationFlow, settingsFlow } from './kratos-fixtures';
import { submitSlot, toRenderModel, type RenderItem } from './kratos-ui';

describe('Kratos node renderer (ADR-0006)', () => {
  it('maps a login flow to hidden CSRF, labelled inputs, submit and passkey trigger', () => {
    const m = toRenderModel(loginFlow, { kratosOrigin: KRATOS });
    expect(m.action).toBe(`${KRATOS}/self-service/login?flow=f1`);
    expect(m.method).toBe('POST');
    expect(m.messages).toEqual([
      { id: 4000006, text: 'The provided credentials are invalid.', tone: 'error' },
    ]);
    expect(m.items.map((i) => i.kind)).toEqual(['hidden', 'input', 'input', 'button', 'button', 'script']);
    expect(m.items[0]).toEqual({ kind: 'hidden', name: 'csrf_token', value: 'csrf-123' });
    expect(m.items[2]).toMatchObject({
      kind: 'input',
      name: 'password',
      type: 'password',
      label: 'Password',
      autoComplete: 'current-password',
      messages: [{ tone: 'error', text: 'Property password is missing.' }],
    });
    expect(m.items[3]).toMatchObject({ kind: 'button', name: 'method', value: 'password', label: 'Sign in' });
    expect(m.items[4]).toMatchObject({
      kind: 'button',
      trigger: 'oryPasskeyLogin',
      label: 'Sign in with passkey',
    });
    expect(m.items[5]).toMatchObject({
      kind: 'script',
      integrity: 'sha512-abc',
      crossOrigin: 'anonymous',
      nonce: 'n0nce',
    });
    // The legacy onclick JavaScript string is never used.
    expect(m.rejected).toContain('onclick:passkey_login_trigger');
  });

  it("uses the page's own label for a field when it gives one", () => {
    const m = toRenderModel(loginFlow, { kratosOrigin: KRATOS, labels: { identifier: 'Your email' } });
    expect(m.items[1]).toMatchObject({ kind: 'input', name: 'identifier', label: 'Your email' });
    expect(m.items[2]).toMatchObject({ name: 'password', label: 'Password' });
  });

  it('splits a settings flow by group, keeping the CSRF token in each form', () => {
    const all = toRenderModel(settingsFlow, { kratosOrigin: KRATOS });
    expect(all.groups).toEqual(['default', 'password', 'totp', 'lookup_secret', 'webauthn']);
    const totp = toRenderModel(settingsFlow, { kratosOrigin: KRATOS, groups: ['totp'] });
    expect(totp.items.map((i) => i.kind)).toEqual(['hidden', 'image', 'text', 'input']);
    expect(totp.items[1]).toMatchObject({ kind: 'image', width: 256, label: 'Authenticator app QR code' });
    expect(totp.items[2]).toMatchObject({ kind: 'text', text: 'JBSWY3DPEHPK3PXP', secrets: [] });
    const lookup = toRenderModel(settingsFlow, { kratosOrigin: KRATOS, groups: ['lookup_secret'] });
    expect(lookup.items[1]).toMatchObject({ kind: 'text', secrets: ['abcd-1234', 'efgh-5678'] });
    const webauthn = toRenderModel(settingsFlow, { kratosOrigin: KRATOS, groups: ['webauthn'] });
    expect(webauthn.items[1]).toMatchObject({ kind: 'button', trigger: 'oryWebAuthnRegistration' });
  });

  it('refuses foreign actions, scripts, images, links, unknown triggers and node types', () => {
    const m = toRenderModel(hostileFlow, { kratosOrigin: KRATOS });
    expect(m.action).toBe('');
    expect(m.items.map((i) => i.kind)).toEqual(['input', 'input', 'button']);
    expect(m.items[1]).toMatchObject({ type: 'text' }); // file input downgraded
    expect(m.items[2]).toMatchObject({ kind: 'button', trigger: undefined });
    expect(m.rejected).toEqual(
      expect.arrayContaining([
        'action:https://evil.example/collect',
        'type:file',
        'onclick:go',
        'trigger:steal',
        'img',
        'a:javascript:alert(1)',
        'script:https://evil.example/x.js',
        'node:iframe',
      ]),
    );
  });

  it('renders Kratos text as text, never as HTML', () => {
    const html = renderToStaticMarkup(
      <FlowForm
        model={toRenderModel({ ...hostileFlow, action: `${KRATOS}/ok` }, { kratosOrigin: KRATOS })}
        label="Test"
        clearMinutes={2}
      />,
    );
    expect(html).toContain('&lt;b&gt;Bold&lt;/b&gt; label');
    expect(html).not.toContain('<b>Bold</b>');
    expect(html).toContain('value="&lt;img src=x onerror=alert(1)&gt;"');
    expect(html).not.toContain('onerror=alert(1)>');
    expect(html).not.toContain('evil.example');
  });

  it('renders a login form that posts natively to Kratos', () => {
    const html = renderToStaticMarkup(
      <FlowForm
        model={toRenderModel(loginFlow, { kratosOrigin: KRATOS })}
        label="Sign in"
        clearMinutes={2}
      />,
    );
    expect(html).toContain(`action="${KRATOS}/self-service/login?flow=f1"`);
    expect(html).toContain('method="POST"');
    expect(html).toContain('name="csrf_token"');
    expect(html).toContain('type="password"');
    // The eye (ADR-0061) is a plain button, so Enter in the box still signs in.
    expect(html).toContain('aria-label="Show password"');
    expect(html).toMatch(/<button type="button"[^>]*aria-label="Show password"/);
    expect(html).toContain('role="alert"');
  });

  it('shows an error instead of a form when the action is unsafe', () => {
    const html = renderToStaticMarkup(
      <FlowForm model={toRenderModel(hostileFlow, { kratosOrigin: KRATOS })} label="x" clearMinutes={2} />,
    );
    expect(html).not.toContain('<form');
    expect(html).toContain('could not be loaded safely');
  });

  it('shows a finished flow as its message and a link, with no form', () => {
    const html = renderToStaticMarkup(
      <FlowForm
        model={toRenderModel(passedVerificationFlow, { kratosOrigin: KRATOS })}
        label="x"
        clearMinutes={2}
      />,
    );
    expect(html).not.toContain('<form');
    expect(html).not.toContain('csrf');
    expect(html).not.toContain('could not be loaded safely');
    expect(html).toContain('You successfully verified your email address.');
    expect(html).toContain('href="http://localhost:3000/welcome"');
  });

  it('still refuses a GET flow when its only link is unsafe', () => {
    const flow = {
      ...passedVerificationFlow,
      nodes: [
        { ...passedVerificationFlow.nodes[1]!, attributes: { node_type: 'a', href: 'javascript:alert(1)' } },
      ],
    };
    const html = renderToStaticMarkup(
      <FlowForm model={toRenderModel(flow, { kratosOrigin: KRATOS })} label="x" clearMinutes={2} />,
    );
    expect(html).not.toContain('javascript:');
    expect(html).toContain('could not be loaded safely');
  });
});

describe('room for the CAPTCHA widget in the form (ADR-0056)', () => {
  const button = (value: string, trigger?: 'oryPasskeyLogin'): RenderItem => ({
    kind: 'button',
    name: 'method',
    value,
    label: value,
    disabled: false,
    ...(trigger ? { trigger } : {}),
  });
  const hidden: RenderItem = { kind: 'hidden', name: 'csrf_token', value: 'x' };

  it('goes before the password or profile submit button, else the first submit, else the end', () => {
    expect(submitSlot([hidden, button('oidc'), button('password')])).toBe(2);
    expect(submitSlot([hidden, button('profile'), button('passkey', 'oryPasskeyLogin')])).toBe(1);
    expect(submitSlot([hidden, button('passkey', 'oryPasskeyLogin'), button('code')])).toBe(2);
    expect(submitSlot([hidden])).toBe(1);
  });

  it('renders inside the form, before the sign-in button, and only when given', () => {
    const model = toRenderModel(loginFlow, { kratosOrigin: KRATOS });
    const plain = renderToStaticMarkup(<FlowForm model={model} label="Sign in" clearMinutes={2} />);
    expect(plain).not.toContain('data-captcha');
    const html = renderToStaticMarkup(
      <FlowForm model={model} label="Sign in" clearMinutes={2} beforeSubmit={<div data-captcha="yes" />} />,
    );
    const form = html.slice(html.indexOf('<form'), html.indexOf('</form>'));
    expect(form).toContain('data-captcha="yes"');
    expect(form.indexOf('data-captcha')).toBeLessThan(form.indexOf('value="password"'));
    expect(form.indexOf('data-captcha')).toBeGreaterThan(form.indexOf('name="password"'));
  });
});
