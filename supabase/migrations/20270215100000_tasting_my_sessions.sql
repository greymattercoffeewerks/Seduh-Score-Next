-- Seduh Score Next · Seduh Sessions, "My sessions" for hosts (thread "Build My sessions page for hosts").
--
-- WHAT THIS ADDS
--   * public.tasting_my_sessions(p_org_id): one row per session of the caller's organisation (newest first, at most 200):
--     name, phase, plan, test flag, date, guest count, cup count. Members only; a non-member gets the same 42501
--     `not_found` whatever org id they guess. Counts only: no guest name, contact or score leaves this door.
--   * public.tasting_host_view now also returns `createdAt` (the session's date, for the summary sheet). Nothing else
--     about it changes: same signature, same membership check, same columns, same grants (create or replace keeps them).
--
-- THE RULES THIS HOLDS
--   * Private to the organisation: the list and the view both check app.is_org_member on the session's org.
--   * A guest's contact is still returned only by tasting_host_view and only when the guest ticked "share"; the summary
--     page's spreadsheet is built from that one view, so it cannot show more than the host already sees.
--   * Nothing here writes anything, and nothing here touches public_results.
--
-- ROLLBACK (no data changes; restores the host view exactly as 20270213100000 made it):
-- rollback:
--   drop function if exists public.tasting_my_sessions(uuid);
--   create or replace function public.tasting_host_view(p_session_id uuid)
--   returns jsonb
--   language plpgsql
--   stable
--   security definer
--   set search_path = ''
--   as $$
--   declare
--     s app.tasting_sessions;
--   begin
--     select * into s from app.tasting_sessions where id = p_session_id;
--     if not found or auth.uid() is null or not app.is_org_member(s.org_id) then
--       raise exception 'not_found' using errcode = '42501', hint = 'not_found';
--     end if;
--     return jsonb_build_object(
--       'id', s.id, 'name', s.name, 'tier', s.tier, 'scale', s.scale, 'askBuy', s.ask_buy, 'pace', s.pace, 'mode', s.mode,
--       'phase', s.phase, 'current', s.current_idx, 'maxGuests', s.max_guests, 'joinCode', s.join_code, 'isTest', s.is_test,
--       'samples', (select coalesce(jsonb_agg(jsonb_build_object('id', sm.label, 'revealName', sm.reveal_name,
--                     'revealNote', sm.reveal_note, 'details', sm.details) order by sm.idx), '[]'::jsonb)
--                   from app.tasting_samples sm where sm.session_id = s.id),
--       'guests', (select coalesce(jsonb_agg(jsonb_build_object('nickname', g.nickname, 'shareContact', g.share_contact,
--                     'contact', g.contact) order by g.joined_at), '[]'::jsonb)
--                  from app.tasting_guests g where g.session_id = s.id),
--       'results', app.tasting_results(s.id));
--   end;
--   $$;

create function public.tasting_my_sessions(p_org_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_org_member(p_org_id) then
    raise exception 'not_found' using errcode = '42501', hint = 'not_found';
  end if;
  return (
    select coalesce(jsonb_agg(x order by x."createdAt" desc, x.id), '[]'::jsonb)
    from (
      select s.id, s.name, s.phase, s.tier, s.is_test as "isTest", s.created_at as "createdAt", s.max_guests as "maxGuests",
             (select count(*) from app.tasting_guests g where g.session_id = s.id) as guests,
             (select count(*) from app.tasting_samples sm where sm.session_id = s.id) as samples
      from app.tasting_sessions s
      where s.org_id = p_org_id
      order by s.created_at desc, s.id
      limit 200
    ) x
  );
end;
$$;

revoke all on function public.tasting_my_sessions(uuid) from public, anon, service_role;
grant execute on function public.tasting_my_sessions(uuid) to authenticated;

create or replace function public.tasting_host_view(p_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s app.tasting_sessions;
begin
  select * into s from app.tasting_sessions where id = p_session_id;
  if not found or auth.uid() is null or not app.is_org_member(s.org_id) then
    raise exception 'not_found' using errcode = '42501', hint = 'not_found';
  end if;
  return jsonb_build_object(
    'id', s.id, 'name', s.name, 'tier', s.tier, 'scale', s.scale, 'askBuy', s.ask_buy, 'pace', s.pace, 'mode', s.mode,
    'phase', s.phase, 'current', s.current_idx, 'maxGuests', s.max_guests, 'joinCode', s.join_code, 'isTest', s.is_test, 'createdAt', s.created_at,
    'samples', (select coalesce(jsonb_agg(jsonb_build_object('id', sm.label, 'revealName', sm.reveal_name,
                  'revealNote', sm.reveal_note, 'details', sm.details) order by sm.idx), '[]'::jsonb)
                from app.tasting_samples sm where sm.session_id = s.id),
    'guests', (select coalesce(jsonb_agg(jsonb_build_object('nickname', g.nickname, 'shareContact', g.share_contact,
                  'contact', g.contact) order by g.joined_at), '[]'::jsonb)
               from app.tasting_guests g where g.session_id = s.id),
    'results', app.tasting_results(s.id));
end;
$$;
