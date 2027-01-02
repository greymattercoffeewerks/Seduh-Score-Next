-- A claimed person sets their OWN country (Seduh ID). Fictional-safe: no data is changed by this migration.
--
-- WHY: app.seduh_identities.country_code was added empty (20261115120000) and only the open sign-up form (join_seduh_id) ever
-- wrote it. People claimed from an organiser's link, or created by the archive, have none, and nothing on /me could set one, so
-- search, the country browse list and the flag on a result are empty for them. Nobody else's data is a reliable source (an
-- event's place or organiser is not proof of a person's country), so the person says it themselves.
--
-- ONE NEW DOOR, public.seduh_set_my_country(p_country_code text) -> {"country_code": "BN" | null}, `authenticated` only.
--   * Opens with app.seduh_my_account(true): the caller's auth.uid() owns an OPEN, attested account on an ACTIVE identity, else one
--     42501 hint `no_account` (the same gate as every other "my record" door). It takes NO uuid: the row written is the identity
--     of the caller's own account, so a person can never set another person's country, and a login with no account, a closed
--     account or a merged identity is refused.
--   * A two-letter code (trimmed, upper-cased) is stored; an empty or null value clears it (the field is optional, as at sign-up).
--     Anything else is P0001 `bad_country`. Shape only, as btc_teams.country_code and join_seduh_id do; the picker offers real countries.
--   * Not audited, like the person's own entries: it is their own public-page field, in a table no other login can reach.
--
-- rollback:
--   drop function if exists public.seduh_set_my_country(text);

create function public.seduh_set_my_country(p_country_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acct    uuid := app.seduh_my_account(true);
  v_country text := nullif(upper(btrim(coalesce(p_country_code, ''))), '');
  v_code    text;
begin
  if v_country is not null and v_country !~ '^[A-Z]{2}$' then
    raise exception 'That country is not valid.' using errcode = 'P0001', hint = 'bad_country';
  end if;
  update app.seduh_identities i
     set country_code = v_country
    from app.seduh_accounts a
   where a.id = v_acct and i.id = a.identity_id
  returning i.country_code into v_code;
  if not found then
    raise exception 'Sign in with your Seduh ID first.' using errcode = '42501', hint = 'no_account';
  end if;
  return jsonb_build_object('country_code', v_code);
end;
$$;

revoke all on function public.seduh_set_my_country(text) from public, anon, authenticated, service_role;
grant execute on function public.seduh_set_my_country(text) to authenticated;
