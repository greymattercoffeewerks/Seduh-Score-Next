-- Seduh Score Next · claim_seduh_id needs a sign-in by emailed code or link (migration 20270201100000).
-- A made-up token is enough: the check sits before the token is looked at, so "link_invalid" means it was passed.
begin;
select plan(5);

create schema t160;
grant usage on schema t160 to authenticated;
create function t160.claim(claims text) returns text language plpgsql as $$
declare v_hint text;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000016001', true);
  perform set_config('request.jwt.claims', claims, true);
  perform public.claim_seduh_id(repeat('a', 43), 'person-160', true);
  return 'ok';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return coalesce(v_hint, sqlstate);
end $$;
grant execute on all functions in schema t160 to authenticated;

set local role authenticated;
select is(t160.claim('{"role":"authenticated","amr":[{"method":"password"}]}'), 'signed_out', 'a password sign-in cannot claim');
select is(t160.claim('{"role":"authenticated"}'), 'signed_out', 'a session with no sign-in method cannot claim');
select is(t160.claim('{"role":"authenticated","amr":[{"method":"totp"}]}'), 'signed_out', 'a second factor alone is not an emailed code');
select is(t160.claim('{"role":"authenticated","amr":[{"method":"otp"}]}'), 'link_invalid', 'an emailed code passes the check');
select is(t160.claim('{"role":"authenticated","amr":[{"method":"password"},{"method":"magiclink"}]}'), 'link_invalid',
  'an emailed link passes the check');

select * from finish();
rollback;
