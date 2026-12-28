// Takes a test order to PAID through the LOCAL API with the service role, the way billing-callback and billing-reconcile
// do. pgTAP connects as postgres and so never meets Supabase's safeupdate guard (loaded for the API's authenticator role),
// which is how an UPDATE with no WHERE in billing_apply_event passed every test and then failed every real payment (22 Dec).
// Not part of CI (it needs Docker and the local stack). Run it under the database lock, after the migrations are applied:
//
//   npm run db:lock -- run -- node supabase/tests/manual/billing-paid-api.mjs "<service role key>"
//     (the key is SERVICE_ROLE_KEY in `npx supabase status -o env`; set SUPABASE_URL to override the API address)
//
// It makes a throwaway organisation in the shared local `postgres` database (the one the API serves), adds it to the
// billing test list, then calls billing_checkout, billing_attach and billing_apply_event('paid') over HTTP and checks one
// paid order, one receipt number and one grant. A second identical report must change nothing. The fixtures stay in the
// local database until the next db:reset (the test list keeps one extra organisation).
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { strict as assert } from 'node:assert';

const API = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54421';
const KEY = process.argv[2];
const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? 'supabase_db_seduh-score-next';
if (!KEY) {
  console.error('usage: node billing-paid-api.mjs <service role key>');
  process.exit(2);
}
let host = '';
try {
  host = new URL(API).hostname;
} catch {
  /* refused below */
}
if (!['127.0.0.1', 'localhost'].includes(host)) {
  console.error('refusing to run: SUPABASE_URL must be a local address');
  process.exit(2);
}
const psql = (sql) =>
  execFileSync(
    'docker',
    [
      'exec',
      CONTAINER,
      'psql',
      '-X',
      '-At',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'postgres',
      '-d',
      'postgres',
      '-c',
      sql,
    ],
    { encoding: 'utf8' },
  ).trim();
async function rpc(name, args) {
  const res = await fetch(`${API}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  assert.ok(res.ok, `${name} answered ${res.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

const id = randomUUID();
psql(`begin;
 insert into auth.users(id,email) values ('${id}','${id}@example.test');
 insert into public.orgs(id,name,slug,country_code) values ('${id}','Paid API check','${id}','BN');
 insert into public.org_members(org_id,user_id,role) values ('${id}','${id}','owner');
 update app.billing_config set test_orgs=test_orgs||array['${id}'::uuid] where singleton;
 commit;`);

const started = await rpc('billing_checkout', {
  p_actor: id,
  p_org: id,
  p_sku: 'annual',
  p_event: null,
  p_offset: null,
  p_code: null,
  p_name: 'API Check',
});
const order = started.orderId;
await rpc('billing_attach', {
  p_id: order,
  p_ref: order,
  p_indicator: randomUUID(),
  p_link: '/app/#/billing',
});
const before = Number(psql('select receipt_counter from app.billing_config where singleton'));

await rpc('billing_apply_event', {
  p_id: order,
  p_kind: 'paid',
  p_minor: started.amountMinor,
  p_currency: 'BND',
});
const row =
  psql(`select status||'|'||coalesce(receipt_no::text,'')||'|'||coalesce(grant_id::text,'')
  from public.billing_orders where id='${order}'`).split('|');
assert.equal(row[0], 'paid', 'the order is paid');
assert.equal(Number(row[1]), before + 1, 'one receipt number was issued');
assert.ok(row[2], 'the order carries a grant');
assert.equal(
  psql(`select count(*) from public.entitlement_grants where org_id='${id}' and source='payment'`),
  '1',
  'exactly one grant',
);

// The same report again (a repeated callback) changes nothing.
await rpc('billing_apply_event', {
  p_id: order,
  p_kind: 'paid',
  p_minor: started.amountMinor,
  p_currency: 'BND',
});
assert.equal(
  Number(psql('select receipt_counter from app.billing_config where singleton')),
  before + 1,
);
assert.equal(
  psql(`select count(*) from public.entitlement_grants where org_id='${id}' and source='payment'`),
  '1',
);
console.log('Paid through the API: one receipt, one grant, a repeat changed nothing');
