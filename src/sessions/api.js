// The only place the Sessions pages talk to the database: one function per door in
// supabase/migrations/20270213100000_tasting_sessions.sql. The client is passed in, so a test (or a different
// client) never needs a real one. Every door answers either data or one named hint (the SQL's `hint`), which is
// what this file hands back as `error`; nothing here ever throws on a refused call.
const hintOf = (error) => (error ? error.hint || error.code || 'failed' : null);

const TIMEOUT_MS = 15000; // a connection that never answers is an error the screen can show, not a page stuck on Loading

async function call(client, name, args) {
  let timer;
  try {
    const { data, error } = await Promise.race([
      client.rpc(name, args),
      new Promise((_, no) => {
        timer = setTimeout(() => no(new Error('timeout')), TIMEOUT_MS);
      }),
    ]);
    if (error) return { data: null, error: hintOf(error) };
    return { data, error: null };
  } catch {
    return { data: null, error: 'offline' };
  } finally {
    clearTimeout(timer);
  }
}

export const sessionsApi = (client) => ({
  // host (signed in)
  create: (a) =>
    call(client, 'tasting_create', {
      p_org_id: a.orgId,
      p_name: a.name,
      p_tier: a.tier,
      p_scale: a.scale,
      p_ask_buy: a.askBuy,
      p_pace: a.pace,
      p_mode: a.mode,
      p_samples: a.samples,
      p_descriptors: a.descriptors ?? [],
      p_is_test: a.isTest ?? false,
    }),
  setPhase: (sessionId, action) =>
    call(client, 'tasting_set_phase', { p_session_id: sessionId, p_action: action }),
  mySessions: (orgId) => call(client, 'tasting_my_sessions', { p_org_id: orgId }),
  hostView: (sessionId) => call(client, 'tasting_host_view', { p_session_id: sessionId }),
  // guests and the projector (no login)
  join: (code, nickname, share, contact) =>
    call(client, 'tasting_join', {
      p_code: code,
      p_nickname: nickname,
      p_share: share,
      p_contact: contact,
    }),
  answer: (code, token, label, score, tags, buy) =>
    call(client, 'tasting_answer', {
      p_code: code,
      p_token: token,
      p_label: label,
      p_score: score,
      p_tags: tags ?? [],
      p_buy: buy ?? null,
    }),
  guestView: (code, token) => call(client, 'tasting_guest_view', { p_code: code, p_token: token }),
  projectorView: (code) => call(client, 'tasting_projector_view', { p_code: code }),
});
