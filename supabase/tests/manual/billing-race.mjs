// Run on a disposable local worktree database after db:test. Both connections
// contend for one digest. Random fixtures stay in that disposable database.
import { dbName } from '../../../tools/db-lock.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { pathToFileURL } from 'node:url';

export async function race(sql) {
  const [a, b, code] = [randomUUID(), randomUUID(), randomUUID()];
  await sql(`begin;
 insert into auth.users(id,email) values ('${a}','${a}@example.test'),('${b}','${b}@example.test');
 insert into public.orgs(id,name,slug,country_code) values ('${a}','Test','${a}','BN'),('${b}','Test','${b}','BN');
 insert into public.org_members(org_id,user_id,role) values ('${a}','${a}','owner'),('${b}','${b}','owner');
 update app.billing_config set test_orgs=test_orgs||array['${a}'::uuid,'${b}'::uuid];
 insert into app.billing_redeem_codes(digest,created_by) values(sha256(convert_to('${code}','UTF8')),'${a}');
 commit;`);
  const results = await Promise.allSettled(
    [a, b].map((id) =>
      sql(`begin;
 select public.billing_checkout('${id}','${id}','annual_founding',null,null,'${code}','Test');
 select pg_sleep(1);commit;`),
    ),
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.match(results.find((r) => r.status === 'rejected').reason.message, /Unavailable/);
  console.log('Two organisations, one reservation, one refusal');
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = process.argv[2] ?? dbName();
  assert.match(db, /^seduh_wt_[a-z0-9_]+$/);
  await race((statement) =>
    promisify(execFile)('docker', [
      'exec',
      'supabase_db_seduh-score-next',
      'psql',
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'postgres',
      '-d',
      db,
      '-c',
      statement,
    ]),
  );
}
