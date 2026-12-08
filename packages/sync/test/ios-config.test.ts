import { describe, expect, it } from 'vitest';
import { renderXcconfig, xcconfigValue } from '../../../scripts/ios-config.mjs';

describe('iOS config generated from .env', () => {
  const ok = { VITE_SUPABASE_URL: 'https://abc.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x' };

  it('writes both values, protecting // from being read as an xcconfig comment', () => {
    const text = renderXcconfig(ok);
    expect(text).toContain('TALLY_SUPABASE_URL = https:/$()/abc.supabase.co');
    expect(text).toContain('TALLY_SUPABASE_PUBLISHABLE_KEY = sb_publishable_x');
    expect(xcconfigValue('http://localhost:54321/x//y')).toBe('http:/$()/localhost:54321/x/$()/y');
  });

  it('drops a trailing slash and trims whitespace', () => {
    expect(renderXcconfig({ ...ok, VITE_SUPABASE_URL: ' https://abc.supabase.co/ ', VITE_SUPABASE_PUBLISHABLE_KEY: ' k ' })).toMatch(/URL = https:\/\$\(\)\/abc\.supabase\.co\n.*KEY = k\n/);
  });

  it('refuses missing, malformed and insecure settings with a reason', () => {
    expect(() => renderXcconfig({})).toThrow(/must both be set/);
    expect(() => renderXcconfig({ ...ok, VITE_SUPABASE_PUBLISHABLE_KEY: '' })).toThrow(/must both be set/);
    expect(() => renderXcconfig({ ...ok, VITE_SUPABASE_URL: 'abc.supabase.co' })).toThrow(/not a web address/);
    expect(() => renderXcconfig({ ...ok, VITE_SUPABASE_URL: 'http://evil.example.com' })).toThrow(/https/);
    expect(() => renderXcconfig({ ...ok, VITE_SUPABASE_URL: 'http://localhost:54321' })).not.toThrow();
  });

  it('refuses a key that would break the file or inject a setting', () => {
    expect(() => renderXcconfig({ ...ok, VITE_SUPABASE_PUBLISHABLE_KEY: 'a b' })).toThrow(/cannot go in/);
    expect(() => renderXcconfig({ ...ok, VITE_SUPABASE_PUBLISHABLE_KEY: 'k$(HOME)' })).toThrow(/cannot go in/);
  });
});
