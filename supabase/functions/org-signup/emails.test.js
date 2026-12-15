// @vitest-environment node
import { it, expect } from 'vitest';
import { codeEmail, receivedEmail, declinedEmail, welcomeEmail } from './emails.js';

it('puts the code in the subject, the body and the plain text, and names the seller', () => {
  const e = codeEmail('697146');
  expect(e.subject).toBe('Your Seduh Score code: 697146');
  expect(e.html).toContain('697146');
  expect(e.text).toContain('697146');
  expect(e.html).toContain('Grey Matter Coffee Werks');
  expect(e.text).toContain('Grey Matter Coffee Werks');
  expect(e.html).toContain('prefers-color-scheme: dark');
});

it('escapes the admin note in the decline email', () => {
  const e = declinedEmail('<script>x</script> & more');
  expect(e.html).not.toContain('<script>x');
  expect(e.html).toContain('&lt;script&gt;');
});

it('carries the single-use link as a button and as plain text', () => {
  const e = welcomeEmail('demo-org', 'https://example.test/a?b=1&c=2');
  expect(e.html).toContain('href="https://example.test/a?b=1&amp;c=2"');
  expect(e.text).toContain('https://example.test/a?b=1&c=2');
  expect(receivedEmail().text).toContain('2 working days');
});
