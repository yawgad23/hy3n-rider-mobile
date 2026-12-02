import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const base = '30f03af8fc717bc2ebe08d6751606007a5e2fff3';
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
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

describe('source-only Apple review blocker fixes', () => {
  it('limits all tracked and untracked changes to the declared authentication/photo fixes and tests', () => {
    const changed = git('diff', '--name-only', base, '--');
    const added = git('ls-files', '--others', '--exclude-standard');
    for (const file of `${changed}\n${added}`.split('\n').filter(Boolean)) {
      expect(allowed.has(file), `unrelated rejection-fix change: ${file}`).toBe(true);
    }
  });

  it('preserves version counters, dependencies, release hooks, backend and existing ride/map source', () => {
    for (const file of [
      'app.config.ts', 'eas.json', 'package.json', 'pnpm-lock.yaml',
      'lib/firebase.ts', 'lib/auth-context.tsx', 'scripts/check-rider-ios-sdk27-native.mjs',
      'app/(tabs)/index.tsx', 'components/NativeGoogleMap.tsx',
      'lib/rider-heading-camera.ts', 'lib/native-map-camera.ts',
      'lib/rider-route-animation.ts', 'lib/rider-driver-marker-motion.ts',
    ]) {
      expect(readFileSync(`${root}/${file}`, 'utf8'), file).toBe(git('show', `${base}:${file}`));
    }
  });
});
