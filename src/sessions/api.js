// The only place the Sessions pages talk to the database: one function per door in
// supabase/migrations/20270129100000_tasting_sessions.sql. The client is passed in, so a test (or a different
// client) never needs a real one. Every door answers either data or one named hint (the SQL's `hint`), which is
// what this file hands back as `error`; nothing here ever throws on a refused call.
const hintOf = (error) => (error ? error.hint || error.code || 'failed' : null);

async function call(client, name, args) {
  try {
    const { data, error } = await client.rpc(name, args);
    if (error) return { data: null, error: hintOf(error) };
    return { data, error: null };
  } catch {
    return { data: null, error: 'offline' };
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
