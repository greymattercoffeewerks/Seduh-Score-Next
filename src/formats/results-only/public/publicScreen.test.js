// @vitest-environment jsdom
import { it, expect, vi, beforeEach } from 'vitest';
import { mountResultsSubmit } from './publicScreen.js';

let root, call, turnstile, token;
const find = (selector) => root.querySelector(selector);
function fill(name, value) {
  const input = find('[name="' + name + '"]');
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
const click = (text) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent === text).click();
beforeEach(() => {
  root = document.createElement('main');
  document.body.replaceChildren(root);
  call = vi.fn().mockResolvedValue({ data: { ok: true, sent: true } });
  turnstile = {
    render: vi.fn((node, options) => {
      token = options.callback;
      return 'w1';
    }),
    reset: vi.fn(),
  };
});
const mount = async () => {
  mountResultsSubmit(root, { call, siteKey: 'site', turnstile });
  await vi.waitFor(() => expect(turnstile.render).toHaveBeenCalled());
};

it('fails closed with no site key', () => {
  mountResultsSubmit(root, { call, siteKey: '', turnstile });
  expect(root.textContent).toContain('unavailable');
  expect(find('form')).toBeNull();
});

it('keeps Submit off until sender, event, placing, consent, the bot check and a six-digit code are all there', async () => {
  await mount();
  const send = find('button[type=submit]');
  fill('sender_name', 'Sample Sender');
  fill('email', 'sender@example.test');
  fill('organiser_name', 'Sample Collective');
  fill('name', 'Sample Cup');
  fill('place', '1');
  fill('competitor', 'Siti');
  find('[type=checkbox]').click();
  expect(send.disabled).toBe(true);
  token('t1');
  expect(send.disabled).toBe(true);
  fill('code', '12');
  expect(send.disabled).toBe(true);
  fill('code', '123456');
  expect(send.disabled).toBe(false);
});

it('asks for a code with the address and token, resets the single-use token, then sends only the typed fields', async () => {
  await mount();
  fill('sender_name', ' Sample Sender ');
  fill('email', 'sender@example.test');
  fill('organiser_name', 'Sample Collective');
  fill('proof_url', 'https://example.test/e');
  fill('name', 'Sample Cup');
  fill('place', '2');
  fill('competitor', '=cmd');
  find('[type=checkbox]').click();
  token('t1');
  click('Email me a code');
  await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(1));
  expect(call).toHaveBeenLastCalledWith({
    action: 'code',
    email: 'sender@example.test',
    token: 't1',
  });
  await vi.waitFor(() => expect(turnstile.reset).toHaveBeenCalled());
  expect(find('[name="code"]').disabled).toBe(false);
  fill('code', '123456');
  token('t2');
  find('form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(2));
  const body = call.mock.calls[1][0];
  expect(body).toMatchObject({
    action: 'submit',
    email: 'sender@example.test',
    code: '123456',
    token: 't2',
    sender_name: 'Sample Sender',
    organiser_name: 'Sample Collective',
    proof_url: 'https://example.test/e',
    consent: true,
  });
  expect(body.event.name).toBe('Sample Cup');
  expect(body.placings[0]).toMatchObject({ place: 2, name: '=cmd' });
  await vi.waitFor(() => expect(root.textContent).toContain('Thank you. We will check it.'));
});

it('says what went wrong with a refused code and lets the sender try again', async () => {
  await mount();
  fill('sender_name', 'S');
  fill('email', 'sender@example.test');
  fill('organiser_name', 'Org');
  fill('name', 'Cup');
  fill('place', '1');
  fill('competitor', 'A');
  find('[type=checkbox]').click();
  token('t1');
  click('Email me a code');
  await vi.waitFor(() => expect(call).toHaveBeenCalled());
  await vi.waitFor(() => expect(find('[name="code"]').disabled).toBe(false));
  call.mockResolvedValue({ error: { hint: 'code_invalid' } });
  fill('code', '000000');
  token('t2');
  find('form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  await vi.waitFor(() =>
    expect(root.textContent).toContain('Check the code, or ask for a new one.'),
  );
  expect(find('form')).not.toBeNull();
});
