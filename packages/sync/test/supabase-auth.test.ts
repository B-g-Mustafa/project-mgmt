import { describe, expect, it, vi } from 'vitest';
import { AuthError, SupabaseAuth, toAuthError, type SupabaseAuthLike } from '../src';

type Sess = { user: { id: string; email?: string | null } } | null;
function stub(over: Partial<SupabaseAuthLike> = {}) {
  const listeners: Array<(e: string, s: Sess) => void> = []; const unsub = vi.fn();
  const calls = { otp: [] as unknown[], verify: [] as unknown[], pw: [] as unknown[], signup: [] as unknown[], oauth: [] as unknown[] };
  const auth: SupabaseAuthLike = {
    getSession: async () => ({ data: { session: { user: { id: 'u1', email: 'me@example.com' } } } }),
    onAuthStateChange: cb => { listeners.push(cb); return { data: { subscription: { unsubscribe: unsub } } }; },
    signInWithOtp: async a => { calls.otp.push(a); return { error: null }; },
    verifyOtp: async a => { calls.verify.push(a); return { data: { session: { user: { id: 'u1', email: 'me@example.com' } } }, error: null }; },
    signOut: async () => ({ error: null }),
    signInWithPassword: async a => { calls.pw.push(a); return { data: { session: { user: { id: 'u1', email: a.email } } }, error: null }; },
    signUp: async a => { calls.signup.push(a); return { data: { session: { user: { id: 'u1', email: a.email } }, user: { identities: [{}] } }, error: null }; },
    signInWithOAuth: async a => { calls.oauth.push(a); return { error: null }; },
    ...over,
  };
  return { auth, listeners, unsub, calls };
}

describe('toAuthError: plain-words reasons for the sign-in dialog', () => {
  const kind = (e: unknown) => toAuthError(e).kind;
  it('classifies network failures', () => {
    expect(kind(new TypeError('Failed to fetch'))).toBe('network');
    expect(kind({ message: 'Load failed' })).toBe('network');
  });
  it('classifies rate limits', () => {
    expect(kind({ status: 429, message: 'x' })).toBe('rate-limit');
    expect(kind({ code: 'over_email_send_rate_limit', message: 'email rate limit exceeded' })).toBe('rate-limit');
    expect(toAuthError({ status: 429, message: 'x' }).message).toMatch(/Wait a few minutes/);
  });
  it('classifies wrong or expired codes', () => {
    expect(kind({ code: 'otp_expired', message: 'Token has expired or is invalid' })).toBe('invalid-code');
    expect(kind({ message: 'Token has expired or is invalid' })).toBe('invalid-code');
  });
  it('a bad email ADDRESS is not reported as a bad code', () => {
    const e = toAuthError({ code: 'email_address_invalid', message: 'Email address "nope@x" is invalid' });
    expect(e.kind).toBe('other');
    expect(e.message).toContain('is invalid');
    expect(toAuthError({ code: 'validation_failed', message: 'Unable to validate email address: invalid format' }).kind).toBe('other');
  });
  it('classifies servers that do not allow email sign-in or new users', () => {
    expect(kind({ code: 'signup_disabled', message: 'Signups not allowed for this instance' })).toBe('disabled');
    expect(kind({ code: 'otp_disabled', message: 'x' })).toBe('disabled');
  });
  it('passes unknown failures through with their own message, and keeps AuthErrors as they are', () => {
    expect(toAuthError({ message: 'Database error saving new user' })).toMatchObject({ kind: 'other', message: 'Database error saving new user' });
    const own = new AuthError('network', 'x'); expect(toAuthError(own)).toBe(own);
    expect(toAuthError(undefined).kind).toBe('other');
  });
});

describe('SupabaseAuth', () => {
  it('maps the session', async () => {
    expect(await new SupabaseAuth(stub().auth).getSession()).toEqual({ userId: 'u1', email: 'me@example.com' });
    expect(await new SupabaseAuth(stub({ getSession: async () => ({ data: { session: null } }) }).auth).getSession()).toBeNull();
    expect(await new SupabaseAuth(stub({ getSession: async () => ({ data: { session: { user: { id: 'u2' } } } }) }).auth).getSession()).toEqual({ userId: 'u2', email: null });
  });

  it('sendCode asks for a code and a link back to this app, allowing first-time sign-ups', async () => {
    const { auth, calls } = stub();
    await new SupabaseAuth(auth, 'http://localhost:5173/').sendCode('me@example.com');
    expect(calls.otp).toEqual([{ email: 'me@example.com', options: { emailRedirectTo: 'http://localhost:5173/', shouldCreateUser: true } }]);
  });

  it('sendCode turns errors, thrown or returned, into AuthErrors', async () => {
    await expect(new SupabaseAuth(stub({ signInWithOtp: async () => ({ error: { message: 'x', status: 429 } }) }).auth).sendCode('a@b.co')).rejects.toMatchObject({ kind: 'rate-limit' });
    await expect(new SupabaseAuth(stub({ signInWithOtp: async () => { throw new TypeError('Failed to fetch'); } }).auth).sendCode('a@b.co')).rejects.toMatchObject({ kind: 'network' });
    await expect(new SupabaseAuth(stub({ signInWithOtp: async () => { throw new TypeError('Failed to fetch'); } }).auth).sendCode('a@b.co')).rejects.toBeInstanceOf(AuthError);
  });

  it('verifyCode trims the code, sends it as an email token and returns the session', async () => {
    const { auth, calls } = stub();
    expect(await new SupabaseAuth(auth).verifyCode('me@example.com', ' 123456 \n')).toEqual({ userId: 'u1', email: 'me@example.com' });
    expect(calls.verify).toEqual([{ email: 'me@example.com', token: '123456', type: 'email' }]);
  });

  it('verifyCode: wrong code (error or no session) is an invalid-code AuthError', async () => {
    await expect(new SupabaseAuth(stub({ verifyOtp: async () => ({ data: { session: null }, error: { message: 'Token has expired or is invalid', code: 'otp_expired' } }) }).auth).verifyCode('a@b.co', '1')).rejects.toMatchObject({ kind: 'invalid-code' });
    await expect(new SupabaseAuth(stub({ verifyOtp: async () => ({ data: { session: null }, error: null }) }).auth).verifyCode('a@b.co', '1')).rejects.toMatchObject({ kind: 'invalid-code' });
  });

  it('onChange reports session changes and returns a working unsubscribe', () => {
    const { auth, listeners, unsub } = stub(); const seen: unknown[] = [];
    const off = new SupabaseAuth(auth).onChange(s => seen.push(s));
    listeners[0]!('SIGNED_IN', { user: { id: 'u1', email: 'me@example.com' } }); listeners[0]!('SIGNED_OUT', null);
    expect(seen).toEqual([{ userId: 'u1', email: 'me@example.com' }, null]);
    off(); expect(unsub).toHaveBeenCalledOnce();
  });

  it('signOut works, and "already signed out" is not an error', async () => {
    await new SupabaseAuth(stub().auth).signOut();
    await new SupabaseAuth(stub({ signOut: async () => ({ error: { message: 'Auth session missing!' } }) }).auth).signOut();       // nothing to sign out of: fine
    await expect(new SupabaseAuth(stub({ signOut: async () => ({ error: { message: 'Failed to fetch' } }) }).auth).signOut()).rejects.toMatchObject({ kind: 'network' });
  });
});

describe('SupabaseAuth: password and Google', () => {
  const err = (code: string, message: string, status = 400) => ({ data: { session: null }, error: { code, message, status } });

  it('maps password errors to plain reasons, not to "wrong code"', () => {
    expect(toAuthError({ code: 'invalid_credentials', message: 'Invalid login credentials' }).kind).toBe('invalid-credentials');
    expect(toAuthError({ message: 'Invalid login credentials' }).kind).toBe('invalid-credentials');
    expect(toAuthError({ code: 'weak_password', message: 'Password should be at least 8 characters.' })).toMatchObject({ kind: 'weak-password', message: 'Password should be at least 8 characters.' });
    expect(toAuthError({ code: 'user_already_exists', message: 'User already registered' }).kind).toBe('exists');
    expect(toAuthError({ code: 'email_not_confirmed', message: 'Email not confirmed' }).kind).toBe('unconfirmed');
  });

  it('signs in with a password and returns the session', async () => {
    const { auth, calls } = stub();
    expect(await new SupabaseAuth(auth).signInWithPassword('me@example.com', 'secret-pass')).toEqual({ userId: 'u1', email: 'me@example.com' });
    expect(calls.pw).toEqual([{ email: 'me@example.com', password: 'secret-pass' }]);
    await expect(new SupabaseAuth(stub({ signInWithPassword: async () => err('invalid_credentials', 'Invalid login credentials') }).auth).signInWithPassword('a@b.co', 'x')).rejects.toMatchObject({ kind: 'invalid-credentials' });
  });

  it('sign-up returns a session, or says the email must be confirmed first', async () => {
    const { auth, calls } = stub();
    expect(await new SupabaseAuth(auth, 'http://localhost:5173/').signUpWithPassword('me@example.com', 'secret-pass')).toEqual({ session: { userId: 'u1', email: 'me@example.com' }, needsConfirmation: false });
    expect(calls.signup).toEqual([{ email: 'me@example.com', password: 'secret-pass', options: { emailRedirectTo: 'http://localhost:5173/' } }]);
    const confirm = stub({ signUp: async () => ({ data: { session: null, user: { identities: [{}] } }, error: null }) }).auth;
    expect(await new SupabaseAuth(confirm).signUpWithPassword('a@b.co', 'secret-pass')).toEqual({ session: null, needsConfirmation: true });
  });

  it('sign-up for an address that already has an account is reported, not silently "confirm your email"', async () => {
    const dup = stub({ signUp: async () => ({ data: { session: null, user: { identities: [] } }, error: null }) }).auth;
    await expect(new SupabaseAuth(dup).signUpWithPassword('a@b.co', 'secret-pass')).rejects.toMatchObject({ kind: 'exists' });
  });

  it('Google sign-in asks Supabase to redirect back to this app, and reports failures', async () => {
    const { auth, calls } = stub();
    await new SupabaseAuth(auth, 'https://app.example.com/').signInWithGoogle();
    expect(calls.oauth).toEqual([{ provider: 'google', options: { redirectTo: 'https://app.example.com/' } }]);
    await expect(new SupabaseAuth(stub({ signInWithOAuth: async () => ({ error: { code: 'validation_failed', message: 'Unsupported provider: provider is not enabled' } }) }).auth).signInWithGoogle()).rejects.toBeInstanceOf(AuthError);
  });
});
