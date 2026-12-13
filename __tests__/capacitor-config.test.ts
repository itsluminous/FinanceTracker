/**
 * The Android app must run the code bundled in the APK. A server.url would
 * let a web deploy change it, and bridge logging would print plugin calls.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../capacitor.config';

const ROOT = path.resolve(__dirname, '..');

describe('capacitor config', () => {
  it('bundles the static export', () => {
    expect(config.webDir).toBe('out');
  });

  it('has no server block, so no server.url', () => {
    expect(Object.keys(config)).not.toContain('server');
    const text = readFileSync(path.join(ROOT, 'capacitor.config.ts'), 'utf8')
      .split('\n')
      .filter((line) => !line.trim().startsWith('//'))
      .join('\n');
    expect(text).not.toMatch(/\bserver\s*:/);
    expect(text).not.toMatch(/\burl\s*:/);
  });

  it('turns bridge logging off', () => {
    expect(config.android.loggingBehavior).toBe('none');
  });

  it('uses the PersonalFinance app id', () => {
    expect(config.appId).toBe('com.itsluminous.personalfinance');
  });
});
