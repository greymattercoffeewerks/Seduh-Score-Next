-- Admin World: the claims kind in public.admin_attention_list() (migration 20270106100000).
--   * no pending claim: no claims row; two pending and one decided: a row with count 2 and the oldest requested_at
--   * the row carries a count and a date only; the read writes no audit row. The gate is unchanged (pgTAP 117 and 125).
begin;
select plan(6);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-000001270001', 't127-admin@test.seduh-next');
insert into app.platform_admins (user_id, note) values ('00000000-0000-0000-0000-000001270001', 't127');
insert into auth.sessions (id, user_id, aal) values
  ('00000000-0000-0000-0000-000001270001', '00000000-0000-0000-0000-000001270001', 'aal2');
create temp table base on commit drop as select coalesce(max(id), 0) as mid from app.admin_audit_log;

create function public.t127_list() returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'role', 'authenticated', 'sub', '00000000-0000-0000-0000-000001270001', 'session_id', '00000000-0000-0000-0000-000001270001',
    'aal', 'aal2', 'amr', jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - 10)))::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000001270001', true);
  r := (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements(public.admin_attention_list()) x where x ->> 'kind' = 'claims');
  perform set_config('role', 'none', true);
  return r;
end $$;

select is(public.t127_list(), '[]'::jsonb, 'no pending claim gives no claims row');

set local session_replication_role = replica;  -- fixture rows without their foreign keys
insert into app.seduh_claim_requests (link_id, identity_id, org_id, user_id, handle, reason, requested_at)
select gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 't127-' || n, 'no_roster_email',
       now() - (n || ' days')::interval
  from generate_series(1, 2) n;
insert into app.seduh_claim_requests (link_id, identity_id, org_id, user_id, handle, reason, status, decided_at, requested_at)
values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 't127-done', 'no_roster_email', 'rejected', now(),
        now() - interval '9 days');
set local session_replication_role = origin;

select is(public.t127_list() -> 0 ->> 'count', '2', 'two pending claims are counted, a decided one is not');
select is(((public.t127_list() -> 0 ->> 'opened_at')::timestamptz = now() - interval '2 days'), true,
  'opened_at is the oldest pending one');
select is((select array(select jsonb_object_keys(public.t127_list() -> 0) order by 1)),
  array['count', 'due_at', 'kind', 'opened_at', 'org_id', 'ref_id'], 'a count and a date only');
select is((public.t127_list()::text ~* 't127'), false, 'no handle or name in the row');
select is((select count(*)::int from app.admin_audit_log where id > (select mid from base)), 0, 'the reads wrote no audit row');

select * from finish();
rollback;
