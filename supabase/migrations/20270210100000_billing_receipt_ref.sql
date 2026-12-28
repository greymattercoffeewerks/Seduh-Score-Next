-- Proper receipt numbers: 0001-27BN (22 Dec; Firdaus: "single digit receipts look so not legit").
--
-- Number, year, country. A four-digit running number per year (one sequence for every country, so no two receipts share a
-- number, restarting each January in Brunei time), the two-digit year, then the buyer's country as ISO 3166 alpha-2.
-- Test payments run their own sequence and carry a TEST- prefix (TEST-0001-27BN), so the first real receipt is 0001-27BN.
-- The text is written once, when the order is paid, into billing_orders.receipt_ref and frozen by a trigger; the internal
-- receipt_no (bigint, from billing_config.receipt_counter) is kept as before.
--
--  * public.orgs.country_code (nullable, ISO alpha-2 in capitals): where an organisation is. Set once through
--    billing_set_country (below) or by the operator; an organisation's own members cannot write it directly (orgs is select-only). The sign-up form's country is
--    free text, so nothing is guessed from it.
--  * An organisation with no country is asked for it before its first payment (billing screen), from a fixed list checked here:
--    app.billing_countries (the 245 codes the app's own country list uses). public.billing_set_country(actor, org, country),
--    service role only, called by the billing-checkout Edge Function, lets an owner or organiser set it ONCE (a different
--    value later is refused: the number carries it for good); billing_checkout refuses (hint country_required) until it is set.
--    So no default is needed. The paid step keeps a last resort, 'XX' (not a real code), so a payment that has been taken can
--    never fail on this; the audit row records country_defaulted and the operator can see it.
--  * app.billing_receipt_seq(year, test, last): the sequences. In the app schema: no policy, no API grant.
--  * Existing receipts (all test payments, all from Brunei) are numbered TEST-000n-<year>BN in paid order.
--  * billing_apply_event and billing_mail are replaced (same signatures, grants and security as before); billing_mail's
--    'number' is now the finished text.
--
-- rollback:
--  drop trigger if exists billing_orders_receipt_ref_frozen on public.billing_orders;
--  drop function if exists app.billing_receipt_ref_frozen();
--  revoke select(receipt_ref) on public.billing_orders from authenticated;
--  alter table public.billing_orders drop column if exists receipt_ref;
--  drop table if exists app.billing_receipt_seq;
--  drop function if exists public.billing_set_country(uuid,uuid,text);
--  drop table if exists app.billing_countries;
--  alter table public.orgs drop column if exists country_code;
--  -- then restore the three functions to their previous bodies (billing_apply_event, billing_mail, billing_checkout), kept here:
--  create or replace function app.billing_apply_event(p_id uuid,p_kind text,p_minor int,p_currency text) returns void
--  language plpgsql security definer set search_path='' as $$
--  declare o public.billing_orders; g public.entitlement_grants; start_at timestamptz; cfg app.billing_config; org_name text; fresh boolean;
--  begin
--   select name into org_name from public.orgs where id=(select org_id from public.billing_orders where id=p_id) for update;
--   select * into strict o from public.billing_orders where id=p_id for update;
--   if p_kind not in ('failed','cancelled','expired','paid') then raise exception 'Unknown status'; end if;
--   insert into app.billing_events(provider,provider_event_id,order_id,kind,amount_minor,currency)
--   values(o.provider,p_kind||':'||coalesce(o.provider_ref,o.id::text),o.id,p_kind,p_minor,p_currency) on conflict do nothing;
--   fresh:=found;
--   -- Late payment: the provider verifiably took money for an order we had already closed. Grant nothing and change no status
--   -- (the operator decides: refund in the Pocket portal, or grant by hand). One alert per order: the event row above is the
--   -- replay guard, so a second report of the same payment finds fresh=false.
--   if fresh and p_kind='paid' and o.status in ('failed','cancelled','expired') then
--    insert into app.admin_audit_log(actor_id,action,target_org_id,detail) values(o.created_by,'billing.late_payment',o.org_id,
--     jsonb_build_object('order_id',o.id,'order_status',o.status,'minor',p_minor,'currency',p_currency,'expected_minor',o.amount_minor));
--    insert into app.billing_mail values(p_id,'late-operator',null) on conflict do nothing;
--    return;
--   end if;
--   if not fresh or o.status not in ('draft','awaiting_payment') then return; end if;
--   if p_kind<>'paid' then
--    update public.billing_orders set status=p_kind where id=p_id;
--    update app.billing_redeem_codes set reserved_order=null where reserved_order=p_id;
--    if p_kind='failed' then insert into app.billing_mail values(p_id,'failed',null); end if;
--    return;
--   end if;
--   if o.status<>'awaiting_payment' or not exists(select from app.billing_config where o.org_id=any(test_orgs)) then raise insufficient_privilege; end if;
--   if p_minor is distinct from o.amount_minor or p_currency is distinct from o.currency then
--    update public.billing_orders set status='disputed' where id=p_id;
--    insert into app.admin_audit_log(actor_id,action,target_org_id,detail) values(o.created_by,'billing.disputed',o.org_id,jsonb_build_object('order_id',o.id));
--    return;
--   end if;
--   if o.tier='annual' then
--    select greatest(now(),max(valid_until)) into start_at from public.entitlement_grants
--     where org_id=o.org_id and tier='annual' and revoked_at is null;
--   end if;
--   g:=app.grant_insert(o.org_id,o.tier,o.event_id,o.start_offset,start_at+interval '365 days','payment',null,true,start_at,o.is_test);
--   update app.billing_config set receipt_counter=receipt_counter+1 where singleton returning * into cfg;
--   update public.billing_orders set status='paid',paid_at=now(),grant_id=g.id,receipt_no=cfg.receipt_counter,
--   receipt=jsonb_strip_nulls(jsonb_build_object('seller',cfg.billing_seller,'registration',nullif(cfg.billing_seller_reg_no,''),
--    'organisation',org_name,'name',o.billing_name,'from',g.valid_from,'until',g.valid_until)) where id=p_id;
--   update app.billing_redeem_codes set used_at=now(),used_by_org=o.org_id,reserved_order=null where reserved_order=p_id;
--   insert into app.admin_audit_log(actor_id,action,target_org_id,detail)
--   values(o.created_by,'billing.paid',o.org_id,jsonb_build_object('order_id',o.id,'grant_id',g.id));
--   insert into app.billing_mail values(p_id,'paid',null);
--  end $$;
--
--  create or replace function public.billing_mail(p_ack uuid,p_kind text) returns setof jsonb language plpgsql security definer set search_path='' as $$
--  begin
--   if p_ack is not null then
--    update app.billing_mail set sent_at=now() where order_id=p_ack and kind=p_kind;
--    return;
--   end if;
--   insert into app.billing_mail(order_id,kind)
--   select o.id,'renew-'||d from public.billing_orders o join public.entitlement_grants g on g.id=o.grant_id
--   cross join (values(14),(3)) days(d)
--   where o.tier='annual' and g.revoked_at is null and (g.valid_until at time zone 'Asia/Brunei')::date=(now() at time zone 'Asia/Brunei')::date+d
--   and not exists(select from public.entitlement_grants n where n.org_id=o.org_id and n.tier='annual' and n.revoked_at is null and n.valid_from=g.valid_until)
--   on conflict do nothing;
--   -- 'late-operator' goes to the operator (the Edge Function swaps the address); it carries the organisation name and
--   -- the order's state; the buyer's address stays in the payload as before but the alert never renders it, nor the billing name.
--   return query select jsonb_build_object('id',o.id,'kind',m.kind,'email',u.email,'receipt',o.receipt,'number',o.receipt_no,
--    'sku',o.sku,'amount',o.amount_minor,'test',o.is_test,'org',(select g.name from public.orgs g where g.id=o.org_id),'orderStatus',o.status,
--    'paidAt',o.paid_at,'event',(select v.name from public.events v where v.id=o.event_id))
--    from app.billing_mail m join public.billing_orders o on o.id=m.order_id
--    join auth.users u on u.id=o.created_by where m.sent_at is null and u.email is not null and
--    (m.kind not like 'renew-%' or o.status in ('paid','partially_refunded'));
--  end $$;
--
--  create or replace function public.billing_checkout(p_actor uuid,p_org uuid,p_sku text,p_event uuid,p_offset int,p_code text,p_name text)
--  returns jsonb language plpgsql security definer set search_path='' as $$
--  declare o public.billing_orders; price app.billing_prices; cid uuid; oid uuid:=gen_random_uuid(); link text;
--  begin
--   if not exists(select from public.org_members where org_id=p_org and user_id=p_actor and role in ('owner','organiser'))
--   or not exists(select from app.billing_config where p_org=any(test_orgs)) then raise insufficient_privilege; end if;
--   perform 1 from public.orgs where id=p_org for update;
--   select * into strict price from app.billing_prices where sku=p_sku and active and valid_from<=now();
--   if length(btrim(p_name)) not between 1 and 120 or p_name is null then raise exception 'Billing name required'; end if;
--   if p_sku='per_event' then
--    perform 1 from public.events where id=p_event and org_id=p_org and event_date is not null and is_test
--     and event_date+p_offset+5>(now() at time zone 'Asia/Brunei')::date for update;
--    if not found then raise exception 'Choose a dated test event' using hint='event_invalid'; end if;
--    if exists(select from public.entitlement_grants where event_id=p_event and revoked_at is null) then
--     raise exception 'Already covered' using hint='event_already_covered';
--    end if;
--   end if;
--   select * into o from public.billing_orders where org_id=p_org and sku=p_sku and status in ('draft','awaiting_payment') for update;
--   if found then
--    if o.event_id is distinct from p_event or o.start_offset is distinct from p_offset or o.created_by<>p_actor
--      or o.billing_name<>btrim(p_name) or (o.redeem_code_id is not null and not exists(select from app.billing_redeem_codes
--        where id=o.redeem_code_id and digest=sha256(convert_to(p_code,'UTF8')))) then raise exception 'Checkout pending' using hint='checkout_pending'; end if;
--    select redirect_url into link from app.billing_order_secrets where order_id=o.id;
--   else
--    if p_sku='annual_founding' then
--     update app.billing_redeem_codes set reserved_order=oid where digest=sha256(convert_to(p_code,'UTF8'))
--      and used_at is null and revoked_at is null and reserved_order is null and (expires_at is null or expires_at>now()) returning id into cid;
--     if not found then raise exception 'Unavailable' using hint='code_unavailable'; end if;
--    end if;
--    insert into public.billing_orders(id,org_id,sku,tier,event_id,start_offset,amount_minor,currency,redeem_code_id,created_by,billing_name)
--     values(oid,p_org,p_sku,case when p_sku='per_event' then 'per_event' else 'annual' end,p_event,p_offset,price.amount_minor,price.currency,cid,p_actor,btrim(p_name)) returning * into o;
--   end if;
--   return jsonb_build_object('orderId',o.id,'amountMinor',o.amount_minor,'currency',o.currency,'idempotencyKey',o.idempotency_key,'redirectUrl',link);
--  end $$;

alter table public.orgs add column country_code text check (country_code ~ '^[A-Z]{2}$');
alter table public.billing_orders add column receipt_ref text unique;
grant select(receipt_ref) on public.billing_orders to authenticated;

create table app.billing_countries(code text primary key check (code ~ '^[A-Z]{2}$'));
alter table app.billing_countries enable row level security;
revoke all on app.billing_countries from public, anon, authenticated, service_role;
insert into app.billing_countries(code) values ('AC'), ('AD'), ('AE'), ('AF'), ('AG'), ('AI'), ('AL'), ('AM'), ('AO'), ('AR'), ('AS'), ('AT'), ('AU'), ('AW'), ('AX'), ('AZ'), ('BA'), ('BB'), ('BD'), ('BE'), ('BF'), ('BG'), ('BH'), ('BI'), ('BJ'), ('BL'), ('BM'), ('BN'), ('BO'), ('BQ'), ('BR'), ('BS'), ('BT'), ('BW'), ('BY'), ('BZ'), ('CA'), ('CC'), ('CD'), ('CF'), ('CG'), ('CH'), ('CI'), ('CK'), ('CL'), ('CM'), ('CN'), ('CO'), ('CR'), ('CU'), ('CV'), ('CW'), ('CX'), ('CY'), ('CZ'), ('DE'), ('DJ'), ('DK'), ('DM'), ('DO'), ('DZ'), ('EC'), ('EE'), ('EG'), ('EH'), ('ER'), ('ES'), ('ET'), ('FI'), ('FJ'), ('FK'), ('FM'), ('FO'), ('FR'), ('GA'), ('GB'), ('GD'), ('GE'), ('GF'), ('GG'), ('GH'), ('GI'), ('GL'), ('GM'), ('GN'), ('GP'), ('GQ'), ('GR'), ('GT'), ('GU'), ('GW'), ('GY'), ('HK'), ('HN'), ('HR'), ('HT'), ('HU'), ('ID'), ('IE'), ('IL'), ('IM'), ('IN'), ('IO'), ('IQ'), ('IR'), ('IS'), ('IT'), ('JE'), ('JM'), ('JO'), ('JP'), ('KE'), ('KG'), ('KH'), ('KI'), ('KM'), ('KN'), ('KP'), ('KR'), ('KW'), ('KY'), ('KZ'), ('LA'), ('LB'), ('LC'), ('LI'), ('LK'), ('LR'), ('LS'), ('LT'), ('LU'), ('LV'), ('LY'), ('MA'), ('MC'), ('MD'), ('ME'), ('MF'), ('MG'), ('MH'), ('MK'), ('ML'), ('MM'), ('MN'), ('MO'), ('MP'), ('MQ'), ('MR'), ('MS'), ('MT'), ('MU'), ('MV'), ('MW'), ('MX'), ('MY'), ('MZ'), ('NA'), ('NC'), ('NE'), ('NF'), ('NG'), ('NI'), ('NL'), ('NO'), ('NP'), ('NR'), ('NU'), ('NZ'), ('OM'), ('PA'), ('PE'), ('PF'), ('PG'), ('PH'), ('PK'), ('PL'), ('PM'), ('PR'), ('PS'), ('PT'), ('PW'), ('PY'), ('QA'), ('RE'), ('RO'), ('RS'), ('RU'), ('RW'), ('SA'), ('SB'), ('SC'), ('SD'), ('SE'), ('SG'), ('SH'), ('SI'), ('SJ'), ('SK'), ('SL'), ('SM'), ('SN'), ('SO'), ('SR'), ('SS'), ('ST'), ('SV'), ('SX'), ('SY'), ('SZ'), ('TA'), ('TC'), ('TD'), ('TG'), ('TH'), ('TJ'), ('TK'), ('TL'), ('TM'), ('TN'), ('TO'), ('TR'), ('TT'), ('TV'), ('TW'), ('TZ'), ('UA'), ('UG'), ('US'), ('UY'), ('UZ'), ('VA'), ('VC'), ('VE'), ('VG'), ('VI'), ('VN'), ('VU'), ('WF'), ('WS'), ('XK'), ('YE'), ('YT'), ('ZA'), ('ZM'), ('ZW');

create function public.billing_set_country(p_actor uuid,p_org uuid,p_country text) returns void
language plpgsql security definer set search_path='' as $$
declare was text;
begin
 if not exists(select from public.org_members where org_id=p_org and user_id=p_actor and role in ('owner','organiser'))
 then raise insufficient_privilege; end if;
 if p_country is null or not exists(select from app.billing_countries where code=p_country) then
  raise exception 'Unknown country' using hint='bad_country';
 end if;
 select country_code into was from public.orgs where id=p_org for update;
 if was is not null and was<>p_country then raise exception 'Country already set' using hint='bad_country'; end if;
 update public.orgs set country_code=p_country where id=p_org and country_code is null;
 insert into app.admin_audit_log(actor_id,action,target_org_id,detail)
 values(p_actor,'billing.country_set',p_org,jsonb_build_object('country',p_country));
end $$;
revoke all on function public.billing_set_country(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.billing_set_country(uuid,uuid,text) to service_role;

create table app.billing_receipt_seq(year int not null, test boolean not null, last bigint not null default 0 check(last>=0), primary key(year,test));
alter table app.billing_receipt_seq enable row level security;
revoke all on app.billing_receipt_seq from public, anon, authenticated, service_role;

create function app.billing_receipt_ref_frozen() returns trigger language plpgsql set search_path='' as $$
begin
 if old.receipt_ref is not null and new.receipt_ref is distinct from old.receipt_ref then
  raise exception 'A receipt number never changes' using errcode='23001';
 end if;
 return new;
end $$;
create trigger billing_orders_receipt_ref_frozen before update on public.billing_orders
 for each row execute function app.billing_receipt_ref_frozen();

-- Existing receipts are all test payments (the table still checks is_test): number them in the order they were paid.
with n as (
 select o.id, o.is_test, extract(year from o.paid_at at time zone 'Asia/Brunei')::int as y,
  row_number() over (partition by o.is_test, extract(year from o.paid_at at time zone 'Asia/Brunei') order by o.paid_at, o.receipt_no) as rn
 from public.billing_orders o where o.receipt_no is not null and o.paid_at is not null)
update public.billing_orders o set receipt_ref=case when n.is_test then 'TEST-' else '' end
 ||repeat('0',greatest(4-length(n.rn::text),0))||n.rn||'-'||to_char(n.y%100,'FM00')
 ||coalesce((select g.country_code from public.orgs g where g.id=o.org_id),'BN')
 from n where n.id=o.id;
insert into app.billing_receipt_seq(year,test,last)
 select extract(year from paid_at at time zone 'Asia/Brunei')::int, is_test, count(*)
 from public.billing_orders where receipt_ref is not null and paid_at is not null group by 1,2;

create or replace function app.billing_apply_event(p_id uuid,p_kind text,p_minor int,p_currency text) returns void
language plpgsql security definer set search_path='' as $$
declare o public.billing_orders; g public.entitlement_grants; start_at timestamptz; cfg app.billing_config; org_name text; fresh boolean; yy int; n bigint; ctry text; ref text;
begin
 select name into org_name from public.orgs where id=(select org_id from public.billing_orders where id=p_id) for update;
 select * into strict o from public.billing_orders where id=p_id for update;
 if p_kind not in ('failed','cancelled','expired','paid') then raise exception 'Unknown status'; end if;
 insert into app.billing_events(provider,provider_event_id,order_id,kind,amount_minor,currency)
 values(o.provider,p_kind||':'||coalesce(o.provider_ref,o.id::text),o.id,p_kind,p_minor,p_currency) on conflict do nothing;
 fresh:=found;
 -- Late payment: the provider verifiably took money for an order we had already closed. Grant nothing and change no status
 -- (the operator decides: refund in the Pocket portal, or grant by hand). One alert per order: the event row above is the
 -- replay guard, so a second report of the same payment finds fresh=false.
 if fresh and p_kind='paid' and o.status in ('failed','cancelled','expired') then
  insert into app.admin_audit_log(actor_id,action,target_org_id,detail) values(o.created_by,'billing.late_payment',o.org_id,
   jsonb_build_object('order_id',o.id,'order_status',o.status,'minor',p_minor,'currency',p_currency,'expected_minor',o.amount_minor));
  insert into app.billing_mail values(p_id,'late-operator',null) on conflict do nothing;
  return;
 end if;
 if not fresh or o.status not in ('draft','awaiting_payment') then return; end if;
 if p_kind<>'paid' then
  update public.billing_orders set status=p_kind where id=p_id;
  update app.billing_redeem_codes set reserved_order=null where reserved_order=p_id;
  if p_kind='failed' then insert into app.billing_mail values(p_id,'failed',null); end if;
  return;
 end if;
 if o.status<>'awaiting_payment' or not exists(select from app.billing_config where o.org_id=any(test_orgs)) then raise insufficient_privilege; end if;
 if p_minor is distinct from o.amount_minor or p_currency is distinct from o.currency then
  update public.billing_orders set status='disputed' where id=p_id;
  insert into app.admin_audit_log(actor_id,action,target_org_id,detail) values(o.created_by,'billing.disputed',o.org_id,jsonb_build_object('order_id',o.id));
  return;
 end if;
 if o.tier='annual' then
  select greatest(now(),max(valid_until)) into start_at from public.entitlement_grants
   where org_id=o.org_id and tier='annual' and revoked_at is null;
 end if;
 g:=app.grant_insert(o.org_id,o.tier,o.event_id,o.start_offset,start_at+interval '365 days','payment',null,true,start_at,o.is_test);
 update app.billing_config set receipt_counter=receipt_counter+1 where singleton returning * into cfg;
 -- The receipt number people see: a four-digit running number per year (one sequence for every country, so no two receipts
 -- share a number), the two-digit year in Brunei time, then the buyer's country. Test payments run their own sequence behind
 -- a TEST- prefix and never use a real number. The row lock on the order above and the sequence row's own lock make two
 -- payments at once take different numbers; the finished text is stored on the order and frozen (a trigger).
 yy:=extract(year from now() at time zone 'Asia/Brunei')::int;
 insert into app.billing_receipt_seq as s(year,test,last) values(yy,o.is_test,1)
  on conflict(year,test) do update set last=s.last+1 where s.year=excluded.year and s.test=excluded.test returning s.last into n;
 select country_code into ctry from public.orgs where id=o.org_id;
 ref:=case when o.is_test then 'TEST-' else '' end||repeat('0',greatest(4-length(n::text),0))||n||'-'||to_char(yy%100,'FM00')||coalesce(ctry,'XX');
 update public.billing_orders set status='paid',paid_at=now(),grant_id=g.id,receipt_no=cfg.receipt_counter,receipt_ref=ref,
 receipt=jsonb_strip_nulls(jsonb_build_object('seller',cfg.billing_seller,'registration',nullif(cfg.billing_seller_reg_no,''),
  'organisation',org_name,'name',o.billing_name,'from',g.valid_from,'until',g.valid_until)) where id=p_id;
 update app.billing_redeem_codes set used_at=now(),used_by_org=o.org_id,reserved_order=null where reserved_order=p_id;
 insert into app.admin_audit_log(actor_id,action,target_org_id,detail)
 values(o.created_by,'billing.paid',o.org_id,jsonb_build_object('order_id',o.id,'grant_id',g.id,'receipt_ref',ref,'country_defaulted',ctry is null));
 insert into app.billing_mail values(p_id,'paid',null);
end $$;

create or replace function public.billing_mail(p_ack uuid,p_kind text) returns setof jsonb language plpgsql security definer set search_path='' as $$
begin
 if p_ack is not null then
  update app.billing_mail set sent_at=now() where order_id=p_ack and kind=p_kind;
  return;
 end if;
 insert into app.billing_mail(order_id,kind)
 select o.id,'renew-'||d from public.billing_orders o join public.entitlement_grants g on g.id=o.grant_id
 cross join (values(14),(3)) days(d)
 where o.tier='annual' and g.revoked_at is null and (g.valid_until at time zone 'Asia/Brunei')::date=(now() at time zone 'Asia/Brunei')::date+d
 and not exists(select from public.entitlement_grants n where n.org_id=o.org_id and n.tier='annual' and n.revoked_at is null and n.valid_from=g.valid_until)
 on conflict do nothing;
 -- 'late-operator' goes to the operator (the Edge Function swaps the address); it carries the organisation name and
 -- the order's state; the buyer's address stays in the payload as before but the alert never renders it, nor the billing name.
 return query select jsonb_build_object('id',o.id,'kind',m.kind,'email',u.email,'receipt',o.receipt,'number',coalesce(o.receipt_ref,o.receipt_no::text),
  'sku',o.sku,'amount',o.amount_minor,'test',o.is_test,'org',(select g.name from public.orgs g where g.id=o.org_id),'orderStatus',o.status,
  'paidAt',o.paid_at,'event',(select v.name from public.events v where v.id=o.event_id))
  from app.billing_mail m join public.billing_orders o on o.id=m.order_id
  join auth.users u on u.id=o.created_by where m.sent_at is null and u.email is not null and
  (m.kind not like 'renew-%' or o.status in ('paid','partially_refunded'));
end $$;

create or replace function public.billing_checkout(p_actor uuid,p_org uuid,p_sku text,p_event uuid,p_offset int,p_code text,p_name text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.billing_orders; price app.billing_prices; cid uuid; oid uuid:=gen_random_uuid(); link text;
begin
 if not exists(select from public.org_members where org_id=p_org and user_id=p_actor and role in ('owner','organiser'))
 or not exists(select from app.billing_config where p_org=any(test_orgs)) then raise insufficient_privilege; end if;
 perform 1 from public.orgs where id=p_org for update;
 if not exists(select from public.orgs where id=p_org and country_code is not null) then
  raise exception 'Choose the organisation''s country' using hint='country_required';
 end if;
 select * into strict price from app.billing_prices where sku=p_sku and active and valid_from<=now();
 if length(btrim(p_name)) not between 1 and 120 or p_name is null then raise exception 'Billing name required'; end if;
 if p_sku='per_event' then
  perform 1 from public.events where id=p_event and org_id=p_org and event_date is not null and is_test
   and event_date+p_offset+5>(now() at time zone 'Asia/Brunei')::date for update;
  if not found then raise exception 'Choose a dated test event' using hint='event_invalid'; end if;
  if exists(select from public.entitlement_grants where event_id=p_event and revoked_at is null) then
   raise exception 'Already covered' using hint='event_already_covered';
  end if;
 end if;
 select * into o from public.billing_orders where org_id=p_org and sku=p_sku and status in ('draft','awaiting_payment') for update;
 if found then
  if o.event_id is distinct from p_event or o.start_offset is distinct from p_offset or o.created_by<>p_actor
    or o.billing_name<>btrim(p_name) or (o.redeem_code_id is not null and not exists(select from app.billing_redeem_codes
      where id=o.redeem_code_id and digest=sha256(convert_to(p_code,'UTF8')))) then raise exception 'Checkout pending' using hint='checkout_pending'; end if;
  select redirect_url into link from app.billing_order_secrets where order_id=o.id;
 else
  if p_sku='annual_founding' then
   update app.billing_redeem_codes set reserved_order=oid where digest=sha256(convert_to(p_code,'UTF8'))
    and used_at is null and revoked_at is null and reserved_order is null and (expires_at is null or expires_at>now()) returning id into cid;
   if not found then raise exception 'Unavailable' using hint='code_unavailable'; end if;
  end if;
  insert into public.billing_orders(id,org_id,sku,tier,event_id,start_offset,amount_minor,currency,redeem_code_id,created_by,billing_name)
   values(oid,p_org,p_sku,case when p_sku='per_event' then 'per_event' else 'annual' end,p_event,p_offset,price.amount_minor,price.currency,cid,p_actor,btrim(p_name)) returning * into o;
 end if;
 return jsonb_build_object('orderId',o.id,'amountMinor',o.amount_minor,'currency',o.currency,'idempotencyKey',o.idempotency_key,'redirectUrl',link);
end $$;
