import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

// Execute the actual JSX Apple onPress body, not a copied flow. Only UI/native
// boundaries are mocked. Structural selection fails if the callback is ambiguous.
function callback() {
  const source = ts.createSourceFile('login.tsx', readFileSync(path.join(process.cwd(), 'app/login.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const matches: ts.ArrowFunction[] = [];
  const walk = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && node.name.getText(source) === 'onPress'
      && node.initializer && ts.isJsxExpression(node.initializer)
      && node.initializer.expression && ts.isArrowFunction(node.initializer.expression)
      && node.initializer.expression.body.getText(source).includes('await signInWithApple()')) {
      matches.push(node.initializer.expression);
    }
    ts.forEachChild(node, walk);
  };
  walk(source);
  if (matches.length !== 1) throw new Error(`Expected one actual Apple callback, got ${matches.length}`);
  const expression = ts.transpileModule(`const handler = ${matches[0].getText(source)};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const appleSignInPendingRef = { current: false };
  const setAppleLoading = vi.fn();
  const signInWithApple = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const router = { replace: vi.fn() };
  const Alert = { alert: vi.fn() };
  const handler = new Function('appleSignInPendingRef', 'setAppleLoading', 'signInWithApple', 'router', 'Alert', `${expression}\nreturn handler;`)(
    appleSignInPendingRef, setAppleLoading, signInWithApple, router, Alert,
  ) as () => Promise<void>;
  return { handler, appleSignInPendingRef, setAppleLoading, signInWithApple, router, Alert };
}

describe('actual Apple login button callback', () => {
  it('starts one authorization even when tapped twice before React renders disabled', async () => {
    const flow = callback();
    let finish!: () => void;
    flow.signInWithApple.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const first = flow.handler();
    await flow.handler();
    expect(flow.signInWithApple).toHaveBeenCalledTimes(1);
    expect(flow.appleSignInPendingRef.current).toBe(true);
    expect(flow.setAppleLoading.mock.calls).toEqual([[true]]);
    expect(flow.router.replace).not.toHaveBeenCalled();
    finish();
    await first;
    expect(flow.router.replace.mock.calls).toEqual([['/(tabs)']]);
    expect(flow.Alert.alert).not.toHaveBeenCalled();
    expect(flow.appleSignInPendingRef.current).toBe(false);
    expect(flow.setAppleLoading.mock.calls).toEqual([[true], [false]]);
  });

  it.each(['ERR_REQUEST_CANCELED', 'auth/popup-closed-by-user'])('silently handles %s and resets the guard for a retry', async code => {
    const flow = callback();
    flow.signInWithApple.mockRejectedValueOnce(Object.assign(new Error('cancelled'), { code }));
    await flow.handler();
    expect(flow.router.replace).not.toHaveBeenCalled();
    expect(flow.Alert.alert).not.toHaveBeenCalled();
    expect(flow.appleSignInPendingRef.current).toBe(false);
    await flow.handler();
    expect(flow.signInWithApple).toHaveBeenCalledTimes(2);
    expect(flow.router.replace.mock.calls).toEqual([['/(tabs)']]);
  });

  it.each(['ERR_WINDOW_UNAVAILABLE', 'auth/network-request-failed', 'auth/account-exists-with-different-credential'])
  ('shows recoverable %s without routing, resets loading, then allows retry', async code => {
    const flow = callback();
    flow.signInWithApple.mockRejectedValueOnce(Object.assign(new Error('Please try again.'), { code }));
    await flow.handler();
    expect(flow.Alert.alert.mock.calls).toEqual([['Apple Sign-In', 'Please try again.']]);
    expect(flow.router.replace).not.toHaveBeenCalled();
    expect(flow.appleSignInPendingRef.current).toBe(false);
    expect(flow.setAppleLoading.mock.calls).toEqual([[true], [false]]);
    await flow.handler();
    expect(flow.signInWithApple).toHaveBeenCalledTimes(2);
    expect(flow.router.replace.mock.calls).toEqual([['/(tabs)']]);
  });
});
