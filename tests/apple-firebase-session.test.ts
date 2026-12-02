import React from 'react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signInWithNativeApple } from '../lib/apple-sign-in';
import { riderProfileIsComplete } from '../lib/rider-profile-completeness';

const require = createRequire(path.join(process.cwd(), 'package.json'));
const renderer = require('react-test-renderer') as {
  create: (element: React.ReactElement) => { unmount: () => void };
  act: (action: () => void | Promise<void>) => Promise<void>;
};
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function actualFirebaseAppleAdapter(platform = 'ios') {
  const file = ts.createSourceFile('firebase.ts', readFileSync(path.join(process.cwd(), 'lib/firebase.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
  const objects = file.statements.flatMap(node => ts.isVariableStatement(node) ? node.declarationList.declarations : [])
    .filter(node => ts.isIdentifier(node.name) && node.name.text === 'firebaseAuth');
  if (objects.length !== 1 || !objects[0].initializer || !ts.isObjectLiteralExpression(objects[0].initializer)) throw new Error('Missing unique firebaseAuth object');
  const methods = objects[0].initializer.properties.filter((node): node is ts.MethodDeclaration => ts.isMethodDeclaration(node) && node.name.getText(file) === 'loginWithApple');
  if (methods.length !== 1) throw new Error('Missing unique actual Apple Firebase adapter');
  const compiled = ts.transpileModule(`const adapter = { ${methods[0].getText(file)} };`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const user = { uid: 'apple-rider', displayName: null as string | null, email: 'rider@privaterelay.appleid.com' };
  const nativeModule = { isAvailableAsync: vi.fn(), requestAsync: vi.fn() };
  const AppleAuthentication = {
    isAvailableAsync: vi.fn().mockResolvedValue(true),
    signInAsync: vi.fn().mockResolvedValue({ identityToken: 'identity-token', fullName: { givenName: 'Ama', familyName: 'Mensah' } }),
    AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
  };
  const Crypto = { randomUUID: vi.fn().mockReturnValue('raw-nonce'), digestStringAsync: vi.fn().mockResolvedValue('hashed-nonce'), CryptoDigestAlgorithm: { SHA256: 'SHA-256' } };
  const providerCredential = vi.fn(input => ({ providerId: 'apple.com', ...input }));
  const addScope = vi.fn();
  const providerIds: string[] = [];
  class OAuthProvider {
    constructor(id: string) { providerIds.push(id); }
    credential = providerCredential;
    addScope = addScope;
  }
  const auth = { currentUser: user };
  const signInWithCredential = vi.fn().mockResolvedValue({ user });
  const signInWithPopup = vi.fn().mockResolvedValue({ user });
  const updateProfile = vi.fn().mockResolvedValue(undefined);
  const moduleLoader = vi.fn((name: string) => {
    if (name === 'expo') return { requireOptionalNativeModule: vi.fn(() => nativeModule) };
    if (name === 'expo-apple-authentication') return AppleAuthentication;
    if (name === 'expo-crypto') return Crypto;
    throw new Error(`Unexpected module ${name}`);
  });
  const adapter = new Function('Platform', 'require', 'signInWithNativeApple', 'OAuthProvider', 'auth', 'signInWithCredential', 'signInWithPopup', 'updateProfile', `${compiled}\nreturn adapter;`)(
    { OS: platform }, moduleLoader, signInWithNativeApple, OAuthProvider, auth, signInWithCredential, signInWithPopup, updateProfile,
  ) as { loginWithApple: () => Promise<typeof user> };
  return { adapter, auth, user, nativeModule, AppleAuthentication, providerCredential, providerIds, addScope, signInWithCredential, signInWithPopup, moduleLoader, updateProfile };
}

function actualAuthProvider() {
  const source = readFileSync(path.join(process.cwd(), 'lib/auth-context.tsx'), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
  let observer: ((user: any) => void) | undefined;
  let currentUser: any = null;
  const unsubscribe = vi.fn();
  const firebaseAuth = {
    onAuthStateChanged: vi.fn(fn => { observer = fn; return unsubscribe; }),
    getCurrentUser: vi.fn(() => currentUser),
    loginWithApple: vi.fn(),
  };
  const firestoreDB = { get: vi.fn().mockResolvedValue(null), list: vi.fn().mockResolvedValue([]), create: vi.fn(), set: vi.fn() };
  const AsyncStorage = { setItem: vi.fn().mockResolvedValue(undefined), removeItem: vi.fn().mockResolvedValue(undefined) };
  const module = { exports: {} as any };
  const loader = (name: string) => {
    if (name === 'react') return React;
    if (name === './firebase') return { firebaseAuth, firestoreDB, COLLECTIONS: { RIDER_PROFILES: 'rider_profiles' } };
    if (name === '@react-native-async-storage/async-storage') return { __esModule: true, default: AsyncStorage };
    if (name === 'react-native') return { Platform: { OS: 'ios' } };
    if (name === './rider-signout-transition') return { waitForRiderNativeUnmount: vi.fn().mockResolvedValue(undefined) };
    throw new Error(`Unexpected auth provider dependency ${name}`);
  };
  new Function('require', 'exports', 'module', compiled)(loader, module.exports, module);
  const { AuthProvider, useAuth } = module.exports;
  let context: any;
  function Probe() { context = useAuth(); return null; }
  let mounted: ReturnType<typeof renderer.create>;
  return {
    firebaseAuth, firestoreDB, AsyncStorage, unsubscribe,
    get context() { return context; },
    async mount() { await renderer.act(() => { mounted = renderer.create(React.createElement(AuthProvider, null, React.createElement(Probe))); }); },
    async publish(user: any) { currentUser = user; await renderer.act(async () => { observer?.(user); await Promise.resolve(); }); },
    async unmount() { await renderer.act(() => { mounted.unmount(); }); },
  };
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

describe('actual Firebase Apple credential adapter', () => {
  it('uses apple.com identity-token plus raw nonce, not a URL callback/native FirebaseAuth flow', async () => {
    const flow = actualFirebaseAppleAdapter();
    await expect(flow.adapter.loginWithApple()).resolves.toBe(flow.user);
    expect(flow.providerIds).toEqual(['apple.com']);
    expect(flow.providerCredential).toHaveBeenCalledWith({ idToken: 'identity-token', rawNonce: 'raw-nonce' });
    expect(flow.signInWithCredential).toHaveBeenCalledWith(flow.auth, { providerId: 'apple.com', idToken: 'identity-token', rawNonce: 'raw-nonce' });
    expect(flow.signInWithPopup).not.toHaveBeenCalled();
    expect(flow.updateProfile).toHaveBeenCalledWith(flow.user, { displayName: 'Ama Mensah' });
  });

  it('rejects a missing actual request binding before authorizing or exchanging credentials', async () => {
    const flow = actualFirebaseAppleAdapter();
    delete (flow.nativeModule as { requestAsync?: unknown }).requestAsync;
    await expect(flow.adapter.loginWithApple()).rejects.toMatchObject({ code: 'apple/native-module-unavailable' });
    expect(flow.AppleAuthentication.signInAsync).not.toHaveBeenCalled();
    expect(flow.signInWithCredential).not.toHaveBeenCalled();
  });

  it('never loads native Apple on Android and retains the web popup path', async () => {
    const android = actualFirebaseAppleAdapter('android');
    await expect(android.adapter.loginWithApple()).rejects.toMatchObject({ code: 'apple/unsupported-platform' });
    expect(android.moduleLoader).not.toHaveBeenCalled();
    const web = actualFirebaseAppleAdapter('web');
    await expect(web.adapter.loginWithApple()).resolves.toBe(web.user);
    expect(web.moduleLoader).not.toHaveBeenCalled();
    expect(web.addScope.mock.calls).toEqual([['email'], ['name']]);
    expect(web.signInWithPopup).toHaveBeenCalledTimes(1);
  });
});

describe('actual Apple session/profile restoration observer (mocked Firebase/storage boundaries)', () => {
  it('restores the same canonical existing Rider profile without duplicate creation or contact overwrite', async () => {
    const flow = actualAuthProvider();
    const user = { uid: 'apple-rider', email: 'rider@privaterelay.appleid.com', displayName: null, phoneNumber: null };
    const profile = { id: user.uid, user_id: user.uid, full_name: 'Ama Mensah', email: user.email, phone: '+233241234567' };
    flow.firestoreDB.get.mockResolvedValue(profile);
    await flow.mount(); cleanups.push(() => flow.unmount());
    await flow.publish(user);
    expect(flow.context.user).toBe(user);
    expect(flow.context.riderProfile).toBe(profile);
    expect(flow.context.loading).toBe(false);
    expect(riderProfileIsComplete(flow.context.riderProfile)).toBe(true);
    expect(flow.firestoreDB.get).toHaveBeenCalledWith('rider_profiles', user.uid);
    expect(flow.firestoreDB.list).not.toHaveBeenCalled();
    expect(flow.firestoreDB.create).not.toHaveBeenCalled();
    expect(flow.firestoreDB.set).not.toHaveBeenCalled();
    expect(flow.AsyncStorage.setItem).toHaveBeenCalledWith('firebaseUser', JSON.stringify(user));
  });

  it('keeps new Apple users incomplete and profile writes server-owned, even with a verified relay email', async () => {
    const flow = actualAuthProvider();
    const user = { uid: 'new-apple-rider', email: 'new@privaterelay.appleid.com', displayName: 'Ama Mensah', phoneNumber: null };
    await flow.mount(); cleanups.push(() => flow.unmount());
    await flow.publish(user);
    expect(flow.context.user).toBe(user);
    expect(flow.context.riderProfile).toBeNull();
    expect(flow.context.loading).toBe(false);
    expect(riderProfileIsComplete(flow.context.riderProfile)).toBe(false);
    expect(flow.firestoreDB.create).not.toHaveBeenCalled();
    expect(flow.firestoreDB.set).not.toHaveBeenCalled();
  });

  it('does not restore a previous Apple profile when its read completes after a different session', async () => {
    const flow = actualAuthProvider();
    let finishOld!: (profile: any) => void;
    flow.firestoreDB.get.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }));
    await flow.mount(); cleanups.push(() => flow.unmount());
    await flow.publish({ uid: 'old-rider', email: 'old@example.com', displayName: 'Old Rider', phoneNumber: null });
    await flow.publish({ uid: 'new-rider', email: 'new@example.com', displayName: null, phoneNumber: null });
    await renderer.act(async () => { finishOld({ id: 'old-rider', full_name: 'Old Rider', email: 'old@example.com', phone: '+233241234567' }); await Promise.resolve(); });
    expect(flow.context.user.uid).toBe('new-rider');
    expect(flow.context.riderProfile).toBeNull();
  });
});
