import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const base = '30f03af8fc717bc2ebe08d6751606007a5e2fff3';
const fixedSource = 'bc9b391c7d6463fd81f6ed34403cfc0255d40211';
const allowed = new Set([
  'app/login.tsx',
  'app/(tabs)/account.tsx',
  'app/(tabs)/_layout.tsx',
  'lib/apple-sign-in.ts',
  'lib/rider-profile-photo.ts',
  'hooks/use-rider-profile-photo.ts',
  'scripts/patch-apple-authentication.mjs',
  'scripts/check-apple-auth-integration.mjs',
  'docs/rider-apple-signin-fix.md',
  'tests/apple-sign-in.test.ts',
  'tests/apple-native-patch.test.ts',
  'tests/apple-login-callback.test.ts',
  'tests/apple-firebase-session.test.ts',
  'tests/apple-photo-rejection-fixes.test.ts',
  'tests/rider-profile-photo-workflow.test.ts',
  'tests/rider-profile-photo-screen.test.ts',
  'tests/rider-profile-photo-tab-shell.test.ts',
  'tests/rider-release-preparation-metadata.test.ts',
  'tests/rider-apple-review-fix-scope.test.ts',
]);
const releaseAllowed = new Set([
  'app.config.ts',
  'scripts/check-rider-ios-sdk27-native.mjs',
  'tests/rider-release-preparation-metadata.test.ts',
  'tests/rider-apple-review-fix-scope.test.ts',
  'tests/rider-heading-camera-preservation.test.ts',
]);
const preserved = [
  'app.config.ts', 'eas.json', 'package.json', 'pnpm-lock.yaml',
  'lib/firebase.ts', 'lib/auth-context.tsx', 'scripts/check-rider-ios-sdk27-native.mjs',
  'app/(tabs)/index.tsx', 'components/NativeGoogleMap.tsx',
  'lib/rider-heading-camera.ts', 'lib/native-map-camera.ts',
  'lib/rider-route-animation.ts', 'lib/rider-driver-marker-motion.ts',
];
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const source = (file: string) => readFileSync(`${root}/${file}`, 'utf8');

describe('source-only Apple review blocker fixes', () => {
  it('limits the fixed historical delta from build 140 to the exact 19 declared authentication/photo fixes and tests', () => {
    const changed = git('diff', '--name-only', base, fixedSource, '--').split('\n').filter(Boolean);
    expect(allowed.size).toBe(19);
    expect(changed.sort()).toEqual([...allowed].sort());
  });

  it('preserves historical version counters, dependencies, release hooks, backend and existing ride/map source byte-for-byte', () => {
    for (const file of preserved) {
      expect(git('show', `${fixedSource}:${file}`), file).toBe(git('show', `${base}:${file}`));
    }
  });
});

describe('authorized Rider iOS 1.0.8/141 release preparation', () => {
  it('limits all current tracked and untracked changes from the fix baseline to the exact five authorized release files', () => {
    expect(git('merge-base', '--is-ancestor', fixedSource, 'HEAD')).toBe('');
    const changed = git('diff', '--name-only', fixedSource, '--');
    const added = git('ls-files', '--others', '--exclude-standard');
    const files = new Set(`${changed}\n${added}`.split('\n').filter(Boolean));
    expect(releaseAllowed.size).toBe(5);
    expect([...files].sort()).toEqual([...releaseAllowed].sort());
  });

  it('changes only the exact approved app version and iOS build literals without altering the Android counter', () => {
    const baseline = git('show', `${fixedSource}:app.config.ts`);
    expect(baseline).toContain('version: "1.0.7"');
    expect(baseline).toContain('buildNumber: "140"');
    expect(baseline).toContain('versionCode: 58027');
    expect(source('app.config.ts')).toBe(baseline
      .replace('version: "1.0.7"', 'version: "1.0.8"')
      .replace('buildNumber: "140"', 'buildNumber: "141"'));
  });

  it('changes only the expected version, build and identity log literals in the native source gate', () => {
    const file = 'scripts/check-rider-ios-sdk27-native.mjs';
    const baseline = git('show', `${fixedSource}:${file}`);
    expect(baseline).toContain("CFBundleShortVersionString === '1.0.7'");
    expect(baseline).toContain("CFBundleVersion === '140'");
    expect(baseline).toContain('identity 1.0.7/140');
    expect(source(file)).toBe(baseline
      .replace("CFBundleShortVersionString === '1.0.7'", "CFBundleShortVersionString === '1.0.8'")
      .replace("CFBundleVersion === '140'", "CFBundleVersion === '141'")
      .replace('identity 1.0.7/140', 'identity 1.0.8/141'));
  });

  it('changes only the approved release-identity expectations in the camera preservation test', () => {
    const file = 'tests/rider-heading-camera-preservation.test.ts';
    const baseline = git('show', `${fixedSource}:${file}`);
    expect(source(file)).toBe(baseline
      .replace('except the authorised 1.0.7 release identity', 'except the authorised release identity')
      .replace(`.replace('version: "1.0.6"', 'version: "1.0.7"')`, `.replace('version: "1.0.6"', RELEASE_BASE === IOS_BASE ? 'version: "1.0.8"' : 'version: "1.0.7"')`)
      .replace(`RELEASE_BASE === IOS_BASE ? 'buildNumber: "140"' : 'versionCode: 58029'`, `RELEASE_BASE === IOS_BASE ? 'buildNumber: "141"' : 'versionCode: 58029'`));
  });

  it('keeps dependencies, release hooks, backend and existing ride/map sources byte-identical to the fixed source', () => {
    for (const file of preserved.filter((file) => !releaseAllowed.has(file))) {
      expect(source(file), file).toBe(git('show', `${fixedSource}:${file}`));
    }
  });
});
