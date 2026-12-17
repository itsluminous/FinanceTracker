import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PUBLIC_APP_HOST } from '@/lib/app-links/route-link';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

describe('assetlinks.json and the App Links setup agree', () => {
  const template = JSON.parse(read('docs/android/assetlinks.template.json')) as Array<{
    relation: string[];
    target: { namespace: string; package_name: string; sha256_cert_fingerprints: string[] };
  }>;
  const appId = /applicationId\s+"([^"]+)"/.exec(read('android/app/build.gradle'))?.[1];

  it('has one statement that lets the app handle all links', () => {
    expect(template).toHaveLength(1);
    expect(template[0].relation).toEqual(['delegate_permission/common.handle_all_urls']);
    expect(template[0].target.namespace).toBe('android_app');
  });

  it('names the app the Gradle build makes', () => {
    expect(appId).toBeTruthy();
    expect(template[0].target.package_name).toBe(appId);
  });

  it('keeps the fingerprint a placeholder in the template', () => {
    expect(template[0].target.sha256_cert_fingerprints).toEqual(['REPLACE_WITH_RELEASE_CERT_SHA256']);
  });

  it('verifies https links to the same host the app and the site use', () => {
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    expect(manifest).toMatch(/<intent-filter android:autoVerify="true">/);
    expect(manifest).toContain('<data android:scheme="https" />');
    expect(manifest).toContain(`<data android:host="${PUBLIC_APP_HOST}" />`);
  });

  it('checks a served copy, if one is ever committed, the same way', () => {
    const served = join(ROOT, 'public/.well-known/assetlinks.json');
    if (!existsSync(served)) return;
    const file = JSON.parse(readFileSync(served, 'utf8')) as typeof template;
    expect(file[0].target.package_name).toBe(appId);
    for (const fp of file[0].target.sha256_cert_fingerprints) expect(fp).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  });
});
