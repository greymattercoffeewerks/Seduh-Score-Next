# Instant organiser sign-up (Community plan)

What it is: a person on `/start/` confirms their email with a six-digit code, names their organisation, picks a web
address and ticks one box. If nothing trips a check they are signed in to a new Community organisation within seconds. If
something does, the request waits in the Requests queue exactly as before (up to 2 working days).

Built January 2027. Database: `20270215100000_instant_org_signup.sql`. Edge Function: `org-signup` (`instant` action).
Page: `/start/` (`src/marketing/startMain.js`, `startFlow.js`). Console sign-in by emailed code: `src/core/codeSignIn.js`.

## The switch (owner SQL; off until the owner says)

```sql
-- turn on / set how many may join per rolling 24 hours (0 to 200)
update app.org_signup_config set instant = true, daily_cap = 20;
-- turn off (the console's Pause button does the same and is audited)
update app.org_signup_config set instant = false;
```

Off means every request waits for review, the same as before this feature. A cap of 0 stops instant joins too.

## What makes a request wait for review instead

`app.signup_flag` gives the reason, shown in the Requests panel under "Joined instantly":

| Reason         | When                                                                                   |
| -------------- | -------------------------------------------------------------------------------------- |
| `switch_off`   | the switch is off                                                                      |
| `daily_cap`    | 24-hour count of instant joins has reached the cap                                     |
| `watch_list`   | the name or address is on the Seduh ID handle watch list (`app.seduh_handle_reserved`) |
| `brand_name`   | the name contains a watched brand as whole words (`app.org_signup_watch`, kind `name`) |
| `email_domain` | the email is on a throwaway domain (`app.org_signup_watch`, kind `email_domain`)       |

Edit the watch list by SQL (lowercase letters and digits, single spaces; domains lowercase):

```sql
insert into app.org_signup_watch(kind, term) values ('name', 'world of coffee');
delete from app.org_signup_watch where kind = 'name' and term = 'sca';
```

## A bad account (the console cannot disable anything, a locked rule)

1. Ban the login so it cannot sign in: in the Supabase dashboard, Authentication, Users, the person, Ban user.
   Or SQL: `update auth.users set banned_until = 'infinity' where lower(email) = '<email>';`
2. Sessions already open end at the next token refresh (within the hour). To end them now:
   `delete from auth.sessions where user_id = (select id from auth.users where lower(email) = '<email>');`
3. The organisation's web address stays taken (slugs are permanent). Remove a throwaway organisation by SQL only.
4. If the same person keeps coming back, add their email domain to the watch list, or pause the switch.

## How someone who joined instantly gets back in

They have no password. `/app/` sign-in has "Email me a code instead" (six digits, valid 10 minutes). "Forgot password?"
also works. An email that already has a login (a Seduh ID, for instance) is refused with `email_taken` until the
"one email for a Seduh ID and an organiser account" change ships; that person uses the request form path.

## Plan locks that go with this (owner SQL, separate from the switch; run before the switch goes on)

```sql
update app.entitlement_keys set enforced = true where key in ('registration_page', 'audience_branding');
```

Checked read-only on 2 Jan 2027 before the build: no existing organisation loses anything. Grey Matter Coffee Werks has
Annual (no end date), ASEAN Coffee Federation (the March BTC organisation) has Annual until 2027-03-31 16:00 UTC, so
renew it after the March run, and BSRC is effectively Community. A registration form that is already open keeps working
(the lock only blocks creating or re-opening one).

## Release order

1. Merge the PR. Apply the migration to the cloud (compare by name with `list_migrations`).
2. Deploy the `org-signup` Edge Function (from the merge commit), BEFORE the frontend: the new page calls `instant`.
3. Release the frontend (Workers Builds on merge to `main`).
4. Owner: flip the plan locks, then `update app.org_signup_config set instant = true`.
5. Watch the Requests panel for the first week.

## Tests

pgTAP `185_instant_org_signup.sql` (switch, cap, flags, single-use code, attach only the login made for that request,
privileges, list and pause), `org-signup/handler.test.js`, `startFlow.test.js`, `codeSignIn.test.js`,
`loginScreen.test.js`. The pinned lists in `047` and `050` include the new functions and tables.
