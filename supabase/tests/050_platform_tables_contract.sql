-- T-ADM.B5: the platform-tables contract (spec: Handoffs and Specs/ADMIN-CONSOLE-SPEC.md, D-A10; CONVENTIONS.md
-- "Platform tables and admin functions").
-- The admin console's tables are NOT tenant tables: they are not scoped to one organisation, so the tenant-table guards
-- (033, 040, 042) deliberately do not apply to them, and they have no exemptions in those guards. What keeps them safe is
-- the `app` schema (not exposed by the API) PLUS the rules below. This file pins those rules for EVERY relation in `app`
-- and for the complete set of functions that touch the platform tables, so the next platform table or admin function
-- cannot forget one:
--   * the exact set of tables in app is pinned (the admin console's two, the entitlement tables, the Seduh ID
--     tables, T-ID.B1, and the archive pipeline's ledger, T-ARC.1); every table (and foreign table) in `app` has row-level security on, no
--     policy, an ACL that names only its owner (table, column and sequence level, PUBLIC included), no privilege for
--     anon, authenticated or service_role at table or column level, an owner that is the schema's own owner and not an API role, and no default
--     privilege is configured for the schema (it would hand a FUTURE table to the API roles);
--   * nothing named platform_* or admin_* (any case, any relation kind) exists in `public`;
--   * the functions outside `app` that are named like admin/platform work OR whose body touches the platform tables are
--     EXACTLY the list below (adding one means adding it here, on purpose), each SECURITY DEFINER with search_path
--     pinned to the empty string, executable by authenticated (the one service-role-only writer excepted) and not by anon;
--   * the `app` functions behind them (admin, platform, attestation) are executable by no API role.
-- Known limits (stated, not hidden): an UNGATED function with an innocuous name that reads tenant tables is outside this
-- file (a pinned list of every public function would be needed; the uuid-taking ones are already pinned by 041, the
-- rest are caught in review); a new `app` helper with an innocuous name is likewise reviewed, not pinned, because about
-- forty app functions (RLS helpers, trigger functions) are legitimately executable today; roles other than anon,
-- authenticated and service_role (authenticator, dashboard_user, supabase_auth_admin) are not checked.
-- If you add an `app` table that is meant to be readable through the API, this file fails on purpose: that is a new
-- decision, not a new exemption.
-- org-signup needs the service role for rate counting, slug probing, issuing an email challenge
-- and consuming its digest on submission. Browsers cannot bypass the Edge checks (112).
begin;
-- Service only for verified identity, private checkout references, provider
-- status application, reserved void completion and scheduled delivery.
-- Public exception: only the active three-column price projection (115).
select plan(17);
select is((select string_agg(p.oid::regprocedure::text,',') from pg_proc p where p.pronamespace='public'::regnamespace
 and p.prosrc ~* 'app[.]billing_' and has_function_privilege('anon',p.oid,'execute')),
 'public_billing_prices()','only the narrow price door for anonymous visitors');

-- the guard sees the tables it is about (a guard over any other tables, or none, would pass vacuously). The two
-- Seduh ID tables (T-ID.B1) follow the same pattern, so every check below covers them too; 061 pins their shape.
select is(
  (select string_agg(c.relname, ', ' order by c.relname)
     from pg_class c
    where c.relnamespace = 'app'::regnamespace and c.relkind in ('r', 'p', 'f')),
  'admin_audit_log, archive_events, billing_config, billing_events, billing_live, billing_mail, billing_order_secrets, billing_prices, billing_redeem_codes, billing_refunds, billing_voids, entitlement_caps, entitlement_keys, entitlement_tiers, historical_results, historical_round_scores, judge_audit, judge_devices, judge_drafts, judge_event_config, judge_pass_secrets, judge_passes, judge_reopen_grants, judge_submissions, judge_units, judge_view_grants, org_signup_codes, org_signup_config, org_signup_limits, org_signup_owner, org_signup_requests, org_signup_watch, person_link_blocks, platform_admins, seduh_account_photos, seduh_accounts, seduh_badge_defs, seduh_badge_grants, seduh_badge_rarity, seduh_cafe_links, seduh_cafe_pilot, seduh_claim_audit, seduh_claim_email_fixes, seduh_claim_links, seduh_claim_refusals, seduh_claim_requests, seduh_claim_settings, seduh_courses, seduh_discovery_switch, seduh_feed_mode, seduh_feed_queue, seduh_handle_blocklist, seduh_identities, seduh_identity_merges, seduh_join_config, seduh_join_tickets, seduh_not_duplicate_pairs, seduh_privacy_requests, seduh_profile_settings, seduh_reserved_numbers, seduh_result_disputes, seduh_self_reported_entries, seduh_team_memberships, tasting_answers, tasting_guests, tasting_paid_orgs, tasting_samples, tasting_sessions, waiting_digest_settings',
  'the tables in app are exactly the admin console''s two, the three entitlement tables, the three Seduh ID tables (the identities, their merge ledger and the per-person link block), the archive pipeline''s ledger (T-ARC.1) and the Seduh ID discovery switch (T-ID2.C5) and the two tables of the Seduh ID archive feed (its mode and its review queue, T-ID.D1) and the two historical-results tables behind the country pages (T-CTY.1) and the three claimed-Seduh-ID tables (accounts, claim links, profile settings; T-ID2.A2) and the claim audit and the #0001 reservation (T-ID2.B3a) and the handle watch list (owner-only; its seeds are system and impersonation words, never profanity) and the two tables of a person''s own record (self-reported entries and team memberships; T-ID2.D-a) and the courses table (T-ID2.C6a) and the three badge tables (catalogue, owner-granted, rarity) and the open sign-up switch (one row, off until the owner opens it) and its tickets, so every check below covers each of them (a new table must be added here on purpose)');

select is(
  (select coalesce(string_agg(c.relname, ', ' order by c.relname), 'none')
     from pg_class c
    where c.relnamespace = 'app'::regnamespace and c.relkind in ('r', 'p', 'f') and not c.relrowsecurity),
  'none', 'every table (and foreign table) in app has row-level security on');

select is(
  (select count(*)::int from pg_policies where schemaname = 'app'),
  0, 'no table in app has a policy (nothing is readable through the API, by anyone)');

select is(
  (select coalesce(string_agg(c.relname || '/' || a.grantee::regrole::text, ', ' order by c.relname), 'none')
     from pg_class c
    cross join lateral aclexplode(c.relacl) a
    where c.relnamespace = 'app'::regnamespace and c.relkind in ('r', 'p', 'S', 'v', 'm', 'f')
      and a.grantee <> c.relowner),
  'none', 'no relation in app has an ACL entry for anyone but its owner (a NULL ACL means owner-only too)');

select is(
  (select count(*)::int
     from pg_attribute a join pg_class c on c.oid = a.attrelid
    where c.relnamespace = 'app'::regnamespace and a.attnum > 0 and not a.attisdropped and a.attacl is not null),
  0, 'and no COLUMN in app carries its own ACL (a column grant, to PUBLIC or anyone, would live there)');

select is(
  (select coalesce(string_agg(c.relname || '/' || r, ', ' order by c.relname, r), 'none')
     from pg_class c, unnest(array['anon', 'authenticated', 'service_role']) r
    where c.relnamespace = 'app'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and has_table_privilege(r, c.oid, 'select,insert,update,delete,truncate,references,trigger')),
  'none', 'the API roles hold no table privilege on any relation in app (PUBLIC grants count: has_*_privilege sees them)');

select is(
  (select coalesce(string_agg(c.relname || '.' || a.attname || '/' || r, ', ' order by c.relname, a.attname, r), 'none')
     from pg_attribute a join pg_class c on c.oid = a.attrelid, unnest(array['anon', 'authenticated', 'service_role']) r
    where c.relnamespace = 'app'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and a.attnum > 0 and not a.attisdropped
      and has_column_privilege(r, c.oid, a.attnum, 'select,insert,update,references')),
  'none', 'nor any column privilege on any column (this sees a column grant to PUBLIC, which information_schema attributes to nobody)');

select is(
  (select coalesce(string_agg(c.relname || '/' || pg_get_userbyid(c.relowner), ', ' order by c.relname), 'none')
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'app' and c.relkind in ('r', 'p', 'S', 'v', 'm', 'f')
      and (c.relowner <> n.nspowner
           or pg_get_userbyid(c.relowner) in ('anon', 'authenticated', 'service_role', 'authenticator'))),
  'none', 'every relation in app is owned by the schema''s own owner, and that owner is not an API role (an owner can grant itself anything)');

select is(
  (select count(*)::int from pg_default_acl where defaclnamespace = 'app'::regnamespace),
  0, 'no default privilege is configured for schema app (it would hand every FUTURE table to the API roles, invisibly until one is created)');

select is(
  (select coalesce(string_agg(c.relname, ', ' order by c.relname), 'none')
     from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
      and lower(c.relname) ~ '^(platform|admin)_'),
  'none', 'nothing named platform_* or admin_* (any case, any relation kind) exists in public: platform tables live in app');

select is(
  (select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text collate "C")
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname not in ('pg_catalog', 'information_schema', 'app') and p.prokind in ('f', 'p')
      and (lower(p.proname) ~ '(admin|platform)'
           or p.proname ~ '^billing_' or p.proname in ('org_slug_available','signup_allow','signup_code','submit_org_signup_request')
           or p.prosrc ~* '(require_platform_admin|is_platform_admin|admin_audit|platform_admins)')),
  'admin_add_member(uuid,uuid,text,boolean), admin_archive_status(), admin_attention_list(), admin_billing_code(uuid,timestamp with time zone), admin_billing_orders(), admin_billing_price(text,integer,boolean), admin_billing_refund(uuid,boolean,integer,date,text,text), admin_can_provision(), admin_claim_decide(bigint,text,text), admin_claim_fix_email(bigint,text,text), admin_claim_requests(), admin_claim_reveal_email(bigint), admin_claim_stuck(), admin_create_org(text,text,uuid,boolean), admin_dispute_decide(bigint,text,text), admin_dispute_list(), admin_event_activity(integer), admin_event_release(uuid,text), admin_event_resnapshot(uuid,text), admin_find_user(text), admin_gating_preview(text), admin_grant_create(uuid,text,uuid,integer,timestamp with time zone,text,text), admin_grant_extend(uuid,timestamp with time zone,text), admin_grant_revoke(uuid,text), admin_identity_candidates(), admin_identity_find_number(integer), admin_identity_merge(uuid,uuid,text), admin_identity_not_duplicate(uuid,uuid), admin_identity_person(uuid), admin_identity_queue_counts(), admin_identity_register(), admin_identity_unlink(uuid,text), admin_list_admins(), admin_list_audit(integer,bigint,uuid,text), admin_list_grants(uuid), admin_list_keys(), admin_list_orgs(), admin_list_results_only(text), admin_org_activity(), admin_org_detail(uuid), admin_payment_confirm(uuid,text,uuid,integer,timestamp with time zone,text), admin_plan_org(uuid), admin_plan_orgs(), admin_privacy_request_list(), admin_privacy_request_record(text,integer,date,text), admin_privacy_request_step(bigint,text,text), admin_record_account_create(uuid,uuid), admin_review_results_only(uuid,text,text,timestamp with time zone), admin_seduh_claim_rates(), admin_seduh_feed_approve(uuid,integer,integer), admin_seduh_feed_preview(uuid), admin_seduh_feed_queue(), admin_seduh_feed_reject(uuid), admin_seduh_id_counts(), admin_set_key_enforced(text,boolean,integer), admin_set_role(uuid,uuid,text), admin_signup_pause(), admin_signup_prepare(uuid,text), admin_signup_recent(), admin_signup_request_approve(uuid,text,text), admin_signup_request_reject(uuid,text), admin_signup_requests_list(text), admin_world_summary(), am_i_platform_admin(), billing_apply_event(uuid,text,integer,text), billing_attach(uuid,text,text,text), billing_checkout(uuid,uuid,text,uuid,integer,text,text), billing_finish_void(uuid,boolean), billing_mail(uuid,text), billing_pending(text), claim_seduh_id(text,text,boolean), join_seduh_id(text,text,text,boolean), org_slug_available(text), signup_allow(text,integer), signup_auto_approve(uuid), signup_code(text,text), submit_org_signup_request(jsonb,text), team_can_manage(uuid,uuid), team_can_restore(uuid,uuid)',
  'the functions outside app that are named like admin/platform work, or whose body touches the platform tables, are exactly this list (the forty-five admin doors, the service-role-only account.create writer, the two Team gates that must refuse a platform admin, and claim_seduh_id and join_seduh_id, which refuse an admin login); a new one must be added here, with its tests, on purpose');

select is(
  (select coalesce(string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text collate "C"), 'none')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname not in ('pg_catalog', 'information_schema', 'app') and p.prokind in ('f', 'p')
      and (lower(p.proname) ~ '(admin|platform)'
           or p.proname ~ '^billing_' or p.proname in ('org_slug_available','signup_allow','signup_code','submit_org_signup_request')
           or p.prosrc ~* '(require_platform_admin|is_platform_admin|admin_audit|platform_admins)')
      and not coalesce(p.prosecdef and p.proconfig @> array['search_path=""'], false)),
  'none', 'every one is SECURITY DEFINER with search_path pinned to the empty string (an unpinned one has a NULL proconfig and is still reported)');

select is(
  (select coalesce(string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text collate "C"), 'none')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname not in ('pg_catalog', 'information_schema', 'app') and p.prokind in ('f', 'p')
      and (lower(p.proname) ~ '(admin|platform)'
           or p.proname ~ '^billing_' or p.proname in ('org_slug_available','signup_allow','signup_code','submit_org_signup_request')
           or p.prosrc ~* '(require_platform_admin|is_platform_admin|admin_audit|platform_admins)')
      and has_function_privilege('anon', p.oid, 'execute')),
  'none', 'none is executable by anon');

select is(
  (select coalesce(string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text collate "C"), 'none')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname not in ('pg_catalog', 'information_schema', 'app') and p.prokind in ('f', 'p')
      and (lower(p.proname) ~ '(admin|platform)'
           or p.proname ~ '^billing_' or p.proname in ('org_slug_available','signup_allow','signup_code','submit_org_signup_request')
           or p.prosrc ~* '(require_platform_admin|is_platform_admin|admin_audit|platform_admins)')
      and has_function_privilege('service_role', p.oid, 'execute')),
  'admin_record_account_create(uuid,uuid), billing_apply_event(uuid,text,integer,text), billing_attach(uuid,text,text,text), billing_checkout(uuid,uuid,text,uuid,integer,text,text), billing_finish_void(uuid,boolean), billing_mail(uuid,text), billing_pending(text), org_slug_available(text), signup_allow(text,integer), signup_auto_approve(uuid), signup_code(text,text), submit_org_signup_request(jsonb,text)',
  'only account audit, verified billing Edge operations (115) and org-signup doors may run as service_role (112)');

select is(
  (select coalesce(string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text collate "C"), 'none')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname not in ('pg_catalog', 'information_schema', 'app') and p.prokind in ('f', 'p')
      and (lower(p.proname) ~ '(admin|platform)'
           or p.proname ~ '^billing_' or p.proname in ('org_slug_available','signup_allow','signup_code','submit_org_signup_request')
           or p.prosrc ~* '(require_platform_admin|is_platform_admin|admin_audit|platform_admins)')
      and not has_function_privilege('authenticated', p.oid, 'execute')),
  'admin_record_account_create(uuid,uuid), billing_apply_event(uuid,text,integer,text), billing_attach(uuid,text,text,text), billing_checkout(uuid,uuid,text,uuid,integer,text,text), billing_finish_void(uuid,boolean), billing_mail(uuid,text), billing_pending(text), org_slug_available(text), signup_allow(text,integer), signup_auto_approve(uuid), signup_code(text,text), submit_org_signup_request(jsonb,text)',
  'and every one but those service-only functions is executable by a signed-in caller (each then decides for itself)');

select is(
  (select coalesce(string_agg(p.oid::regprocedure::text || '/' || r, ', ' order by p.oid::regprocedure::text collate "C", r), 'none')
     from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
    where p.pronamespace = 'app'::regnamespace and lower(p.proname) ~ '(admin|platform|attestation)'
      and has_function_privilege(r, p.oid, 'execute')),
  'none', 'the app functions behind the console (admin, platform, attestation; any case) are executable by no API role');

select * from finish();
rollback;
