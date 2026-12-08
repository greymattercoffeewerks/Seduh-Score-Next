// What BTC asks at registration: a team name and four competitors, all 18 or older. The engine is
// src/core/registrationEngine.js; this file is only the field list.
import { REGISTRATION_LIMITS } from '../../core/registration.js';

export const BTC_TEAM_SIZE = 4;

export const BTC_REGISTRATION_SPEC = Object.freeze({
  titleKey: 'teamName',
  contact: [
    {
      key: 'teamName',
      label: 'Team name',
      type: 'text',
      required: true,
      max: REGISTRATION_LIMITS.displayName,
    },
    {
      key: 'cafe',
      label: 'Cafe or sponsor',
      type: 'text',
      required: false,
      max: REGISTRATION_LIMITS.cafe,
    },
    { key: 'country', label: 'Team country', type: 'country', required: true },
    {
      key: 'email',
      label: 'Contact email',
      type: 'email',
      required: true,
      max: REGISTRATION_LIMITS.email,
    },
    { key: 'phone', label: 'Contact phone', type: 'phone', required: true },
  ],
  members: {
    count: BTC_TEAM_SIZE,
    label: 'Competitor',
    fields: [
      {
        key: 'name',
        label: 'Name',
        type: 'text',
        required: true,
        max: REGISTRATION_LIMITS.displayName,
      },
      { key: 'dob', label: 'Date of birth', type: 'dob', required: true },
    ],
  },
});
