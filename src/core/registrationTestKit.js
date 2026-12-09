// A fake Supabase client for the registration screens' tests: rpc by name, functions.invoke by name, and from(table)
// reads that return a fixed result. Records every call.
import { vi } from 'vitest';

export function fakeClient({ rpc = {}, functions = {}, tables = {} } = {}) {
  const chain = (result) => {
    const c = {
      select: () => c,
      eq: () => c,
      order: () => c,
      single: () => Promise.resolve(result),
      maybeSingle: () => Promise.resolve(result),
      then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
    };
    return c;
  };
  return {
    rpc: vi.fn((name, args) => Promise.resolve(rpc[name]?.(args) ?? { data: null, error: null })),
    functions: {
      invoke: vi.fn((name, { body }) =>
        Promise.resolve(functions[name]?.(body) ?? { data: { ok: true }, error: null }),
      ),
    },
    from: vi.fn((table) => chain(tables[table] ?? { data: null, error: null })),
  };
}

export const flush = () => new Promise((r) => setTimeout(r, 0));

export function fakeTurnstile() {
  let cb;
  return {
    render: vi.fn((_el, opts) => {
      cb = opts.callback;
      return 'w1';
    }),
    reset: vi.fn(),
    remove: vi.fn(),
    solve: (t = 'tok') => cb(t),
  };
}
