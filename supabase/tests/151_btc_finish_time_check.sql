-- BTC finish-time check (migration 20270129100000_btc_finish_time_check.sql): confirm_btc_match refuses a TYPED
-- preliminary finish time that is not a real time (M:SS, seconds 00-59, longer than 0:00, no more than 10:00), and still
-- accepts a blank one and any knockout note. Fixture ids are unique to this file.
begin;
select plan(14);

insert into auth.users (id, email) values ('15100000-0000-0000-0000-000000000001', 'ft-member@test.seduh-next');
insert into orgs (id, name, slug) values ('15100000-0000-0000-0000-000000000010', 'Finish Time Org', 'finish-time-org');
insert into org_members (org_id, user_id, role) values
  ('15100000-0000-0000-0000-000000000010', '15100000-0000-0000-0000-000000000001', 'organiser');
insert into events (id, org_id, format, name) values
  ('15100000-0000-0000-0000-0000000000e1', '15100000-0000-0000-0000-000000000010', 'btc', 'Finish Time Event');
insert into btc_teams (id, event_id, name) values
  ('15100000-0000-0000-0000-0000000000b1', '15100000-0000-0000-0000-0000000000e1', 'FT A'),
  ('15100000-0000-0000-0000-0000000000b2', '15100000-0000-0000-0000-0000000000e1', 'FT B');
insert into btc_judges (id, event_id, name) values
  ('15100000-0000-0000-0000-0000000000c1', '15100000-0000-0000-0000-0000000000e1', 'FT J1'),
  ('15100000-0000-0000-0000-0000000000c2', '15100000-0000-0000-0000-0000000000e1', 'FT J2'),
  ('15100000-0000-0000-0000-0000000000c3', '15100000-0000-0000-0000-0000000000e1', 'FT J3');
insert into btc_matches (id, event_id, round, team1_id, team2_id) values
  ('15100000-0000-0000-0000-0000000000d1', '15100000-0000-0000-0000-0000000000e1', 'preliminary',
   '15100000-0000-0000-0000-0000000000b1', '15100000-0000-0000-0000-0000000000b2'),
  ('15100000-0000-0000-0000-0000000000d2', '15100000-0000-0000-0000-0000000000e1', 'final',
   '15100000-0000-0000-0000-0000000000b1', '15100000-0000-0000-0000-0000000000b2');
insert into btc_match_judges (match_id, judge_id)
select m.id, j.id
from (values ('15100000-0000-0000-0000-0000000000d1'::uuid), ('15100000-0000-0000-0000-0000000000d2'::uuid)) m(id)
cross join (values ('15100000-0000-0000-0000-0000000000c1'::uuid), ('15100000-0000-0000-0000-0000000000c2'::uuid),
                   ('15100000-0000-0000-0000-0000000000c3'::uuid)) j(id);

create function public.tmp_ft_votes(p_cups int) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('cup_number', c, 'team1_tokens', 2) order by c) from generate_series(1, p_cups) c;
$$;
grant execute on function public.tmp_ft_votes(int) to authenticated;

set local role authenticated;
set local request.jwt.claim.sub = '15100000-0000-0000-0000-000000000001';

-- one helper per case keeps each assertion readable: (operation id seed, team1 note, team2 note) on the preliminary match
create function pg_temp.confirm_prelim(p_op text, p_n1 text, p_n2 text) returns void language sql as $$
  select public.confirm_btc_match(('15100000-0000-0000-0000-' || p_op)::uuid, '15100000-0000-0000-0000-000000000010',
    '15100000-0000-0000-0000-0000000000d1',
    (select updated_at from public.btc_matches where id = '15100000-0000-0000-0000-0000000000d1'),
    public.tmp_ft_votes(15), null, false, false, p_n1, p_n2);
$$;

select throws_ok($$ select pg_temp.confirm_prelim('0000000000a1', 'abc', '8:00') $$, 'P0001',
  'confirm_btc_match: a finish time must be minutes and seconds, like 8:42', 'text that is not a time is refused (team 1)');
select throws_ok($$ select pg_temp.confirm_prelim('0000000000a2', '8:00', '8.30') $$, 'P0001',
  'confirm_btc_match: a finish time must be minutes and seconds, like 8:42', 'text that is not a time is refused (team 2)');
select throws_ok($$ select pg_temp.confirm_prelim('0000000000a3', '8:75', '8:00') $$, 'P0001',
  'confirm_btc_match: a finish time must be minutes and seconds, like 8:42', 'seconds above 59 are refused');
select throws_ok($$ select pg_temp.confirm_prelim('0000000000a4', '0:00', '8:00') $$, 'P0001',
  'confirm_btc_match: a preliminary finish time must be longer than 0:00 and no more than 10:00', '0:00 is refused');
select throws_ok($$ select pg_temp.confirm_prelim('0000000000a5', '8:00', '10:01') $$, 'P0001',
  'confirm_btc_match: a preliminary finish time must be longer than 0:00 and no more than 10:00', 'over the 10:00 limit is refused');
select is((select status from public.btc_matches where id = '15100000-0000-0000-0000-0000000000d1'), 'pending',
  'every refused confirm left the match unconfirmed');
select is((select count(*)::int from public.btc_cup_votes where match_id = '15100000-0000-0000-0000-0000000000d1'), 0,
  'and wrote no cup rows');


select lives_ok($$ select pg_temp.confirm_prelim('0000000000a6', '10:00', '0:01') $$, 'the limit itself (10:00) and 0:01 are accepted');
select is((select team1_time_note from public.btc_matches where id = '15100000-0000-0000-0000-0000000000d1'), '10:00',
  'the typed time is stored as typed');
select lives_ok($$ select pg_temp.confirm_prelim('0000000000a7', ' 8:42 ', '') $$, 'padding is trimmed and a blank note is still accepted');
select is((select team1_time_note from public.btc_matches where id = '15100000-0000-0000-0000-0000000000d1'), '8:42', 'padded time stored trimmed');
select is((select team2_time_note from public.btc_matches where id = '15100000-0000-0000-0000-0000000000d1'), null, 'a blank note is stored as null, as before');

select lives_ok($$ select public.confirm_btc_match('15100000-0000-0000-0000-0000000000a8', '15100000-0000-0000-0000-000000000010',
    '15100000-0000-0000-0000-0000000000d2',
    (select updated_at from public.btc_matches where id = '15100000-0000-0000-0000-0000000000d2'),
    public.tmp_ft_votes(20), null, false, false, 'about 12 minutes', '25:00') $$,
  'a knockout match keeps its notes free (unchanged by this migration)');
select is((select team1_time_note from public.btc_matches where id = '15100000-0000-0000-0000-0000000000d2'), 'about 12 minutes',
  'the knockout note is stored as typed');

select * from finish();
rollback;
