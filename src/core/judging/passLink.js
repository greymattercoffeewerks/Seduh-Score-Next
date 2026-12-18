const valid = (token) => typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
export function buildPassUrl(origin, token) {
  if (!valid(token)) return null;
  try {
    const base = new URL(origin);
    if (
      !['https:', 'http:'].includes(base.protocol) ||
      base.username ||
      base.password ||
      base.href !== base.origin + '/'
    )
      return null;
    return base.origin + '/judge/#/' + token;
  } catch {
    return null;
  }
}
export function parsePassFragment(hash) {
  if (typeof hash !== 'string' || !hash.startsWith('#/')) return null;
  const token = hash.slice(2);
  return valid(token) ? token : null;
}
