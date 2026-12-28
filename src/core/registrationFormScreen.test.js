// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { fakeClient, flush, fakeTurnstile } from './registrationTestKit.js';
import {
  mountRegistrationForm,
  buildSubmission,
  latestAdultBirthDate,
  formatWhen,
  SEDUH_ID_THANKS,
} from './registrationFormScreen.js';
import { PERSON_SPEC } from './registrationEngine.js';

// A team-of-four field list shaped like BTC's (core tests never import a format).
const TEAM_SPEC = {
  contact: [
    { key: 'teamName', label: 'Team name', type: 'text', required: true, max: 200 },
    { key: 'country', label: 'Team country', type: 'country', required: true },
    { key: 'email', label: 'Contact email', type: 'email', required: true, max: 254 },
    { key: 'phone', label: 'Contact phone', type: 'phone', required: true },
  ],
  members: {
    count: 4,
    label: 'Competitor',
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, max: 200 },
      { key: 'dob', label: 'Date of birth', type: 'dob', required: true },
    ],
  },
};
const FORM = (o = {}) => ({
  org_name: 'BBA',
  event_name: 'BTC Brunei 2027',
  format: 'btc',
  is_test: false,
  closed_reason: null,
  closes_at: null,
  places_left: 7,
  place_limit: 16,
  taken: 9,
  info_page: true,
  fee: { mode: 'deadline', deadline_hours: 48, note: 'BND 120 per team', auto_release: true },
  ...o,
});
const specFor = (f) => (f === 'btc' ? TEAM_SPEC : f === 'cup_taster' ? PERSON_SPEC : null);

function setup({ form = FORM(), submit, siteKey = 'key' } = {}) {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const client = fakeClient({
    rpc: { public_registration_form: () => ({ data: form, error: null }) },
    functions: {
      'registration-submit':
        submit ??
        (() => ({
          data: {
            ok: true,
            registration: {
              registration_id: 'r1',
              reference: 'SS-7K4M-2QX9',
              event_name: 'BTC Brunei 2027',
              is_test: false,
              fee: { mode: 'deadline', due_at: '2027-01-14T01:00:00Z' },
            },
            email: 'sent',
          },
          error: null,
        })),
    },
  });
  const turnstile = fakeTurnstile();
  const p = mountRegistrationForm(root, {
    orgSlug: 'bba',
    eventId: 'e1',
    specFor,
    client,
    siteKey,
    turnstile,
  });
  return { root, client, turnstile, p };
}
const type = (root, id, value) => {
  const i = root.querySelector(`#${id}`);
  i.value = value;
  i.dispatchEvent(new Event('input', { bubbles: true }));
};
function fillTeam(root) {
  type(root, 'reg-contact-teamName', 'Kopi Kita Crew');
  type(root, 'reg-contact-email', 'a@example.com');
  type(root, 'reg-contact-phone', '+673 712 3456');
  for (let i = 0; i < 4; i++) {
    type(root, `reg-members-${i}-name`, `Person ${i}`);
    type(root, `reg-members-${i}-dob`, '1995-05-05');
  }
  const c = root.querySelector('#reg-consent');
  c.checked = true;
  c.dispatchEvent(new Event('change'));
}

describe('registration form screen', () => {
  it('a team event asks for a team name and four competitors', async () => {
    const { root, p } = setup();
    await p;
    expect(root.querySelector('#reg-contact-teamName')).not.toBeNull();
    expect(root.querySelectorAll('.reg-member')).toHaveLength(4);
    expect(root.textContent).toMatch(/Seduh Score takes no payment/);
    expect(root.textContent).toMatch(/48 hours/);
  });
  it('the registration form page itself says nothing about Seduh ID (only the thank-you does)', async () => {
    const { root, p } = setup();
    await p;
    expect(root.querySelector('#reg-seduh-id')).toBeNull();
  });
  it('exports the thank-you line: 18+, no third parties, no link', () => {
    expect(SEDUH_ID_THANKS).toMatch(/18 or over/);
    expect(SEDUH_ID_THANKS).toMatch(/third parties/);
    expect(SEDUH_ID_THANKS).not.toMatch(/https?:|\/id\//);
  });
  it('draws the places bar and links to the info page', async () => {
    const { root, p } = setup();
    await p;
    expect(root.textContent).toContain('7 of 16 places left');
    expect(root.querySelectorAll('.places-marks i.is-taken')).toHaveLength(9);
    expect(root.querySelector('a[href="#/info/bba/e1"]')).not.toBeNull();
  });

  it('has no info link without a published page, and no bar when places are hidden', async () => {
    const { root, p } = setup({
      form: FORM({ info_page: false, places_left: null, place_limit: null, taken: null }),
    });
    await p;
    expect(root.querySelector('.reg-info-link')).toBeNull();
    expect(root.querySelector('.places')).toBeNull();
    expect(root.querySelector('form')).not.toBeNull();
  });

  it('when full, keeps the bar filled and offers no form', async () => {
    const { root, p } = setup({ form: FORM({ closed_reason: 'full', taken: 16 }) });
    await p;
    expect(root.querySelectorAll('.places-marks i.is-taken')).toHaveLength(16);
    expect(root.querySelector('form')).toBeNull();
  });

  it('shows why it is closed and offers no form', async () => {
    const { root, p } = setup({ form: FORM({ closed_reason: 'full' }) });
    await p;
    expect(root.textContent).toMatch(/Every place is taken/);
    expect(root.querySelector('form')).toBeNull();
  });
  it('fails closed with no Turnstile site key', async () => {
    const { root, p } = setup({ siteKey: null });
    await p;
    expect(root.querySelector('form')).toBeNull();
    expect(root.textContent).toMatch(/not available/);
  });
  it('a test event with no Turnstile key still shows the Test strip', async () => {
    const { root, p } = setup({ siteKey: null, form: FORM({ is_test: true }) });
    await p;
    expect(root.querySelector('.feedback-test')).not.toBeNull();
  });
  it('a transient widget error only clears the token; the form still submits after a new one', async () => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const client = fakeClient({
      rpc: { public_registration_form: () => ({ data: FORM(), error: null }) },
      functions: {
        'registration-submit': () => ({
          data: {
            ok: true,
            registration: {
              registration_id: 'r1',
              reference: 'SS-7K4M-2QX9',
              event_name: 'E',
              is_test: false,
              fee: { mode: 'none' },
            },
            email: 'sent',
          },
          error: null,
        }),
      },
    });
    let opts;
    const ts = { render: (_e, o) => ((opts = o), 'w1'), reset: vi.fn(), remove: vi.fn() };
    await mountRegistrationForm(root, {
      orgSlug: 'bba',
      eventId: 'e1',
      specFor,
      client,
      siteKey: 'k',
      turnstile: ts,
    });
    await flush();
    opts['error-callback']();
    expect(root.querySelector('.reg-challenge').textContent).not.toMatch(/Refresh the page/);
    opts.callback('tok2');
    fillTeam(root);
    root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(client.functions.invoke).toHaveBeenCalled();
  });
  it('a script that never loads times out with the load-failure message', async () => {
    vi.useFakeTimers();
    try {
      delete window.turnstile;
      const root = document.createElement('div');
      document.body.replaceChildren(root);
      const client = fakeClient({
        rpc: { public_registration_form: () => ({ data: FORM(), error: null }) },
      });
      await mountRegistrationForm(root, {
        orgSlug: 'bba',
        eventId: 'e1',
        specFor,
        client,
        siteKey: 'k',
      });
      await vi.advanceTimersByTimeAsync(13000);
      expect(root.querySelector('.reg-challenge').textContent).toMatch(/could not load the check/);
    } finally {
      vi.useRealTimers();
    }
  });
  it('follows the device night setting and can be switched, without the console around it', async () => {
    const orig = window.matchMedia;
    window.matchMedia = () => ({ matches: true });
    try {
      localStorage.removeItem('seduh.consoleSurface');
      const { root, p } = setup();
      await p;
      expect(root.getAttribute('data-surface')).toBe('stage');
      expect(root.querySelector('.reg-page')).not.toBeNull();
      const sw = root.querySelector('[role="switch"]');
      expect(sw.getAttribute('aria-checked')).toBe('true');
      sw.click();
      expect(root.getAttribute('data-surface')).toBeNull();
    } finally {
      window.matchMedia = orig;
      localStorage.removeItem('seduh.consoleSurface');
    }
  });
  it('is light by default, and leaves the surface alone on unmount (the next screen has set its own)', async () => {
    const orig = window.matchMedia;
    window.matchMedia = () => ({ matches: false });
    try {
      localStorage.removeItem('seduh.consoleSurface');
      const root = document.createElement('div');
      document.body.replaceChildren(root);
      const client = fakeClient({
        rpc: { public_registration_form: () => ({ data: FORM(), error: null }) },
      });
      const view = await mountRegistrationForm(root, {
        orgSlug: 'bba',
        eventId: 'e1',
        specFor,
        client,
        siteKey: 'k',
        turnstile: fakeTurnstile(),
      });
      expect(root.getAttribute('data-surface')).toBeNull();
      root.setAttribute('data-surface', 'stage'); // what the next screen sets before this one unmounts
      view.unmount();
      expect(root.getAttribute('data-surface')).toBe('stage');
    } finally {
      window.matchMedia = orig;
    }
  });
  it('offers the Seduh ID email tick box for a person format but never for BTC', async () => {
    const person = setup({ form: FORM({ format: 'cup_taster' }) });
    await person.p;
    expect(person.root.querySelector('#reg-claim-invite')).not.toBeNull();
    const team = setup();
    await team.p;
    expect(team.root.querySelector('#reg-claim-invite')).toBeNull();
  });
  it('a format without a field list is "not found"', async () => {
    const { root, p } = setup({ form: FORM({ format: 'liga' }) });
    await p;
    expect(root.textContent).toMatch(/could not be found/);
  });
  it('refuses an under-18 team member before anything is sent', async () => {
    const { root, client, turnstile, p } = setup();
    await p;
    fillTeam(root);
    type(
      root,
      'reg-members-2-dob',
      latestAdultBirthDate().replace(/^(\d{4})/, (y) => String(Number(y) + 1)),
    );
    turnstile.solve();
    root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(client.functions.invoke).not.toHaveBeenCalled();
    expect(root.querySelector('#reg-members-2-dob-err').textContent).toMatch(/18/);
  });
  it('needs the Turnstile check, then sends phones as E.164 and shows the reference', async () => {
    const { root, client, turnstile, p } = setup();
    await p;
    fillTeam(root);
    root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(client.functions.invoke).not.toHaveBeenCalled();
    turnstile.solve('tok1');
    root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    const [name, { body }] = client.functions.invoke.mock.calls[0];
    expect(name).toBe('registration-submit');
    expect(body).toMatchObject({
      org_slug: 'bba',
      event_id: 'e1',
      turnstile_token: 'tok1',
      consent: true,
      website: '',
    });
    expect(body.contact.phone).toBe('+6737123456');
    expect(body.members).toHaveLength(4);
    expect(root.querySelector('.reg-ref-code').textContent).toBe('SS-7K4M-2QX9');
    expect(root.querySelector('#reg-seduh-id').textContent).toBe(SEDUH_ID_THANKS);
    expect(root.textContent).toMatch(/does not take payments/);
  });
  it('the entry line echoes the first box as it is typed, as text, and is not read out twice', async () => {
    const { root, p } = setup();
    await p;
    const line = root.querySelector('.reg-entry');
    expect(line.getAttribute('aria-hidden')).toBe('true');
    expect(line.textContent).toBe('Team name goes here');
    type(root, 'reg-contact-teamName', '<b>Kopi</b> Crew');
    expect(line.textContent).toBe('<b>Kopi</b> Crew');
    expect(line.querySelector('b')).toBeNull();
    type(root, 'reg-contact-teamName', '  ');
    expect(line.textContent).toBe('Team name goes here');
  });
  it('after registering, the band holds the reference and the heading that takes focus; the form is gone', async () => {
    const { root, turnstile, p } = setup();
    await p;
    fillTeam(root);
    turnstile.solve();
    root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    await flush();
    const band = root.querySelector('.field-band');
    expect(band.querySelector('.reg-ref-code').textContent).toBe('SS-7K4M-2QX9');
    expect(band.querySelector('.reg-entry').textContent).toBe('Kopi Kita Crew');
    expect(document.activeElement).toBe(band.querySelector('h1'));
    expect(root.querySelector('form')).toBeNull();
    expect(root.querySelectorAll('h1')).toHaveLength(1);
  });
  it('a refusal stays on the form, asks for a fresh check and says why', async () => {
    const closed = () => ({
      data: null,
      error: {
        context: { status: 409, json: async () => ({ hint: 'registration_already_registered' }) },
      },
    });
    const { root, turnstile, p } = setup({ submit: closed });
    await p;
    fillTeam(root);
    turnstile.solve();
    root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    await flush();
    expect(root.querySelector('[role="alert"].screen-feedback').textContent).toMatch(
      /already registered/,
    );
    expect(turnstile.reset).toHaveBeenCalled();
  });
});

describe('registration form screen: leaving and failing', () => {
  it('unmount is the shape the router calls, and it removes the Turnstile widget', async () => {
    const { turnstile, p } = setup();
    const mounted = await p;
    expect(typeof mounted.unmount).toBe('function');
    mounted.unmount();
    expect(turnstile.remove).toHaveBeenCalledWith('w1');
  });
  it('when the check cannot load, the box says so and Register does not ask for a missing check', async () => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const client = fakeClient({
      rpc: { public_registration_form: () => ({ data: FORM(), error: null }) },
    });
    const broken = {
      render: () => {
        throw new Error('script blocked');
      },
    };
    await mountRegistrationForm(root, {
      orgSlug: 'bba',
      eventId: 'e1',
      specFor,
      client,
      siteKey: 'k',
      turnstile: broken,
    });
    await flush();
    expect(root.querySelector('.reg-challenge').textContent).toMatch(/could not load the check/);
    fillTeam(root);
    root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    const said = root.querySelector('[role="alert"].screen-feedback').textContent;
    expect(said).toMatch(/Refresh the page/);
    expect(said).not.toMatch(/complete the check/);
    expect(client.functions.invoke).not.toHaveBeenCalled();
  });
  it('field errors are tied to their boxes, the first invalid box takes focus, and one summary is announced', async () => {
    const { root, p } = setup();
    await p;
    root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    const box = root.querySelector('#reg-contact-teamName');
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(box.getAttribute('aria-describedby')).toBe('reg-contact-teamName-err');
    expect(document.activeElement).toBe(box);
    expect(root.querySelectorAll('.reg-error[role]')).toHaveLength(0);
    expect(root.querySelector('[role="alert"].screen-feedback').textContent).toMatch(
      /fix the boxes/,
    );
  });
});

describe('buildSubmission', () => {
  it('leaves an empty optional box out and returns null for an unreadable phone', () => {
    const draft = {
      contact: {
        name: 'A',
        email: 'a@x.com',
        phone: '+673 712 3456',
        country: 'BN',
        dob: '1990-01-01',
        cafe: '  ',
      },
      consent: true,
    };
    expect(
      buildSubmission(PERSON_SPEC, draft, { orgSlug: 's', eventId: 'e' }).contact,
    ).not.toHaveProperty('cafe');
    expect(
      buildSubmission(
        PERSON_SPEC,
        { ...draft, contact: { ...draft.contact, phone: 'abc' } },
        { orgSlug: 's', eventId: 'e' },
      ),
    ).toBeNull();
  });
});

describe('formatWhen', () => {
  it('reads a moment in Brunei time whatever the visitor’s own clock, and says so', () => {
    // 09:00 UTC is 17:00 in Brunei (UTC+8), on the same day.
    expect(formatWhen('2027-01-22T09:00:00Z')).toBe('22 Jan 2027, 17:00 (Brunei time)');
  });
  it('gives nothing for a value that is not a date', () => {
    expect(formatWhen('nope')).toBe('');
  });
});

describe('the Seduh ID link tick box', () => {
  const draft = {
    contact: {
      name: 'A',
      email: 'a@x.com',
      phone: '+673 712 3456',
      country: 'BN',
      dob: '1990-01-01',
    },
    consent: true,
  };
  it('adds claimInvite only when ticked', () => {
    const base = { orgSlug: 's', eventId: 'e' };
    expect(buildSubmission(PERSON_SPEC, draft, base).contact).not.toHaveProperty('claimInvite');
    expect(
      buildSubmission(PERSON_SPEC, { ...draft, claimInvite: false }, base).contact,
    ).not.toHaveProperty('claimInvite');
    expect(
      buildSubmission(PERSON_SPEC, { ...draft, claimInvite: true }, base).contact.claimInvite,
    ).toBe(true);
  });
});
