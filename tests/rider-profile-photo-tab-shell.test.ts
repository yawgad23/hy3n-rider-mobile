import React from 'react';
import { Blob as NodeBlob } from 'node:buffer';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AccountScreen from '../app/(tabs)/account';
import TabLayout from '../app/(tabs)/_layout';
import { AuthProvider, useAuth } from '../lib/auth-context';
import { riderProfileIsComplete } from '../lib/rider-profile-completeness';

const m = vi.hoisted(() => ({
  user: null as any,
  profile: null as any,
  authListener: undefined as undefined | ((user: any) => void),
  mounts: 0, unmounts: 0,
  commits: [] as { user: any; profile: any; loading: boolean; signingOut: boolean }[],
  permission: vi.fn(), picker: vi.fn(), upload: vi.fn(), update: vi.fn(), contact: vi.fn(),
  getProfile: vi.fn(), getItem: vi.fn(), replace: vi.fn(), nativeUnmount: vi.fn(), logout: vi.fn(),
}));
vi.mock('react-native', () => {
  const host = (name: string) => function MockHost({ children, ...props }: any) { return React.createElement(name, props, children); };
  return {
    View: host('View'), Text: host('Text'), TouchableOpacity: host('TouchableOpacity'), ScrollView: host('ScrollView'), TextInput: host('TextInput'), Switch: host('Switch'), Image: host('Image'), ActivityIndicator: host('ActivityIndicator'),
    Modal: function MockModal({ visible, children }: any) { return visible ? React.createElement('Modal', null, children) : null; },
    Platform: { OS: 'ios' }, Alert: { alert: vi.fn() }, Linking: { openSettings: vi.fn() }, BackHandler: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) }, Share: { share: vi.fn() }, Clipboard: { setString: vi.fn() },
  };
});
vi.mock('@expo/vector-icons/MaterialIcons', () => ({ default: function MockMaterialIcon(props: any) { return React.createElement('MaterialIcon', props); } }));
vi.mock('expo-router', () => {
  function MockTabs() {
    const current = useAuth();
    // Observe every committed shell, not only the final tree after passive effects.
    React.useLayoutEffect(() => { m.commits.push({ user: current.user, profile: current.riderProfile, loading: current.loading, signingOut: current.signingOut }); });
    React.useEffect(() => { m.mounts++; return () => { m.unmounts++; }; }, []);
    return React.createElement('Tabs', null, React.createElement(AccountScreen));
  }
  MockTabs.Screen = function MockTabScreen() { return null; };
  return { Tabs: MockTabs, router: { replace: m.replace }, useRouter: () => ({ push: vi.fn() }) };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('@/components/screen-container', () => ({ ScreenContainer: function MockScreenContainer({ children, ...props }: any) { return React.createElement('ScreenContainer', props, children); } }));
vi.mock('expo-local-authentication', () => ({ hasHardwareAsync: async () => false, isEnrolledAsync: async () => false }));
vi.mock('@/lib/notifications', () => ({ Notifications: { requestPermissionsAsync: vi.fn() } }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: m.getItem, setItem: async () => {}, removeItem: async () => {} } }));
vi.mock('@/lib/theme-provider', () => ({ useThemeContext: () => ({ colorScheme: 'dark' }) }));
vi.mock('@/hooks/use-colors', () => ({ useColors: () => ({ background: '#000', surface: '#111', card: '#222', border: '#333', foreground: '#fff', muted: '#999' }) }));
vi.mock('@/lib/rider-signout-transition', () => ({ waitForRiderNativeUnmount: m.nativeUnmount }));
vi.mock('expo-image-picker', () => ({ requestMediaLibraryPermissionsAsync: m.permission, launchImageLibraryAsync: m.picker, UIImagePickerPresentationStyle: { FULL_SCREEN: 'fullScreen' } }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'tab-shell-photo-id' }));
vi.mock('@/lib/firebase', () => ({
  auth: { get currentUser() { return m.user; } },
  firebaseStorage: { uploadFile: m.upload },
  COLLECTIONS: { RIDER_PROFILES: 'rider_profiles' },
  firebaseAuth: {
    getCurrentUser: () => m.user,
    onAuthStateChanged: (callback: (user: any) => void) => { m.authListener = callback; callback(m.user); return () => { m.authListener = undefined; }; },
    updateRiderContact: m.contact, logout: m.logout,
  },
  firestoreDB: { get: m.getProfile, list: async () => m.profile ? [{ ...m.profile }] : [], update: m.update },
}));

const renderer = createRequire(import.meta.url)('react-test-renderer') as {
  act: (callback: () => void | Promise<void>) => Promise<void>;
  create: (node: React.ReactElement) => any;
};
let view: any;
let context: ReturnType<typeof useAuth>;
function Probe() {
  const current = useAuth();
  React.useLayoutEffect(() => { context = current; }, [current]);
  return null;
}
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; };
const flush = async () => { for (let i = 0; i < 24; i++) await Promise.resolve(); };
const button = (label: string) => view.root.findAll((node: any) => node.type === 'TouchableOpacity' && node.props.accessibilityLabel === label)[0];
const input = (label: string) => view.root.findAll((node: any) => node.type === 'TextInput' && node.props.accessibilityLabel === label)[0];
const tabs = () => view.root.findAll((node: any) => node.type === 'Tabs');
const editor = () => view.root.findAll((node: any) => node.type === 'View' && node.props.testID === 'edit-profile-overlay');
const images = () => view.root.findAll((node: any) => node.type === 'Image').map((node: any) => node.props.source.uri);
const onboardingReads = () => m.getItem.mock.calls.filter(([key]) => key === 'hasSeenOnboarding').length;
const userFor = (uid: string) => ({ uid, email: `${uid}@example.com`, displayName: 'Ama Mensah', phoneNumber: '0241234567' });
const profileFor = (user: any) => ({ id: user.uid, user_id: user.uid, full_name: 'Ama Mensah', email: user.email, phone: user.phoneNumber, profile_picture: 'https://storage.invalid/old-photo' });
function assertSafeCommits() {
  for (const commit of m.commits) {
    expect(commit.user).not.toBeNull();
    expect(commit.loading).toBe(false); expect(commit.signingOut).toBe(false);
    expect(typeof commit.profile?.id).toBe('string'); expect(commit.profile.id.length).toBeGreaterThan(0);
    expect(commit.profile?.user_id).toBe(commit.user.uid);
    expect(riderProfileIsComplete(commit.profile)).toBe(true);
  }
}
async function mount() {
  await renderer.act(async () => {
    view = renderer.create(React.createElement(AuthProvider, null, React.createElement(Probe, { key: 'probe' }), React.createElement(TabLayout, { key: 'shell' })));
    await flush();
  });
  await renderer.act(flush);
}
async function openDraft() {
  await renderer.act(async () => { button('Edit profile').props.onPress(); });
  await renderer.act(async () => {
    input('Full Name').props.onChangeText('Unsaved Ama');
    input('Email Address').props.onChangeText('unsaved@example.com');
    input('Phone Number').props.onChangeText('0201234567');
  });
}
function assertDraft() {
  expect(editor()).toHaveLength(1);
  expect(input('Full Name').props.value).toBe('Unsaved Ama');
  expect(input('Email Address').props.value).toBe('unsaved@example.com');
  expect(input('Phone Number').props.value).toBe('0201234567');
}
async function emitUser(user: any) {
  await renderer.act(async () => { m.user = user; m.authListener!(user); await flush(); });
  await renderer.act(flush);
}

beforeEach(() => {
  vi.resetAllMocks();
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  m.user = userFor('photo-rider'); m.profile = profileFor(m.user);
  m.mounts = 0; m.unmounts = 0; m.commits = [];
  m.getProfile.mockImplementation(async () => m.profile ? { ...m.profile } : null);
  m.getItem.mockImplementation(async (key: string) => key === 'hasSeenOnboarding' ? 'true' : null);
  m.permission.mockResolvedValue({ granted: true });
  m.picker.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///photo.jpg', type: 'image' }] });
  m.upload.mockResolvedValue('https://storage.invalid/new-photo');
  m.update.mockImplementation(async (_collection: string, _id: string, data: any) => { m.profile = { ...m.profile, ...data }; return { id: m.profile.id, ...data }; });
  m.nativeUnmount.mockResolvedValue(undefined);
  m.logout.mockImplementation(async () => { m.user = null; m.authListener!(null); });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, blob: async () => new NodeBlob([Uint8Array.from([255, 216, 255, 224])], { type: 'image/jpeg' }) })));
  vi.stubGlobal('FileReader', class {
    result: string | null = null; onload?: () => void; onerror?: () => void;
    readAsDataURL(blob: NodeBlob) {
      void blob.arrayBuffer().then((bytes) => { this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`; this.onload?.(); }, () => this.onerror?.());
    }
  });
});
afterEach(async () => {
  if (view) await renderer.act(async () => { view.unmount(); });
  view = undefined; vi.unstubAllGlobals();
});

describe('actual AuthProvider + TabLayout + AccountScreen + photo hook (mocked boundaries, not native verification)', () => {
  it('preserves mounted tabs, editor, all text drafts and inline success when a photo write replaces the canonical profile object', async () => {
    await mount(); await openDraft();
    const previousProfile = context.riderProfile;
    const pending = deferred<string>();
    // Reproduce the old async storage gap if a successful photo write rereads the gate.
    m.update.mockImplementation(async (_collection: string, _id: string, data: any) => {
      m.profile = { ...m.profile, ...data };
      m.getItem.mockImplementation(async (key: string) => key === 'hasSeenOnboarding' ? pending.promise : null);
      return { id: m.profile.id, ...data };
    });
    const reads = onboardingReads();
    await renderer.act(async () => { await button('Change profile photo').props.onPress(); await flush(); });
    expect(context.riderProfile).not.toBe(previousProfile);
    expect(m.update).toHaveBeenCalledWith('rider_profiles', 'photo-rider', { profile_picture: 'https://storage.invalid/new-photo' });
    expect(m.contact).not.toHaveBeenCalled(); expect(m.profile.full_name).toBe('Ama Mensah');
    expect(onboardingReads()).toBe(reads); expect(m.mounts).toBe(1); expect(m.unmounts).toBe(0);
    assertDraft(); expect(images()).toEqual(['https://storage.invalid/new-photo', 'https://storage.invalid/new-photo']);
    const message = view.root.findAll((node: any) => node.type === 'Text' && node.props.testID === 'profile-photo-message')[0];
    expect(message.props.children).toContain('successfully');
    await renderer.act(async () => { pending.resolve('true'); await flush(); });
    assertDraft(); assertSafeCommits(); expect(m.replace).not.toHaveBeenCalled();
  });

  it('retains the same shell on complete canonical observer refreshes without rereading onboarding', async () => {
    await mount(); await openDraft(); const reads = onboardingReads();
    m.profile = { ...m.profile, full_name: 'Persisted Ama', email: 'persisted@example.com', phone: '0207654321', profile_picture: 'https://storage.invalid/observer-photo' };
    await renderer.act(async () => { await context.refreshProfile(); });
    expect(onboardingReads()).toBe(reads); expect(m.unmounts).toBe(0); assertDraft();
    expect(images()).toEqual(['https://storage.invalid/observer-photo', 'https://storage.invalid/observer-photo']); assertSafeCommits();
  });

  it('preserves the existing UID-owned legacy-profile fallback and saves its photo without remounting tabs', async () => {
    m.profile = { ...m.profile, id: 'legacy-profile-document' };
    m.getProfile.mockResolvedValue(null); // Actual AuthProvider falls back to user_id lookup.
    await mount(); await openDraft();
    const reads = onboardingReads();
    await renderer.act(async () => { await button('Change profile photo').props.onPress(); await flush(); });
    expect(m.update).toHaveBeenCalledWith('rider_profiles', 'legacy-profile-document', { profile_picture: 'https://storage.invalid/new-photo' });
    expect(onboardingReads()).toBe(reads); expect(m.mounts).toBe(1); expect(m.unmounts).toBe(0);
    assertDraft(); assertSafeCommits(); expect(m.replace).not.toHaveBeenCalled();
  });

  it('requires a new approval for a changed owned profile document, without briefly committing the old approved shell', async () => {
    await mount(); const oldCommits = m.commits.length;
    const pending = deferred<string>();
    m.getItem.mockImplementation(async (key: string) => key === 'hasSeenOnboarding' ? pending.promise : null);
    m.profile = { ...m.profile, id: 'replacement-owned-profile' };
    await renderer.act(async () => { await context.refreshProfile(); });
    expect(tabs()).toHaveLength(0); expect(m.commits).toHaveLength(oldCommits);
    await renderer.act(async () => { pending.resolve('true'); await flush(); });
    expect(tabs()).toHaveLength(1); expect(m.commits.at(-1)?.profile.id).toBe('replacement-owned-profile');
    assertSafeCommits();
  });

  it('does not mount tabs during initial profile loading or while the first onboarding check is pending', async () => {
    const profileRead = deferred<any>(); const onboarding = deferred<string>();
    m.getProfile.mockReturnValue(profileRead.promise);
    m.getItem.mockImplementation(async (key: string) => key === 'hasSeenOnboarding' ? onboarding.promise : null);
    await mount(); expect(context.loading).toBe(true); expect(tabs()).toHaveLength(0); expect(m.mounts).toBe(0);
    await renderer.act(async () => { profileRead.resolve({ ...m.profile }); await flush(); });
    expect(context.loading).toBe(false); expect(tabs()).toHaveLength(0); expect(m.mounts).toBe(0);
    await renderer.act(async () => { onboarding.resolve('true'); await flush(); });
    expect(tabs()).toHaveLength(1); expect(m.mounts).toBe(1); assertSafeCommits();
  });

  it('honors unseen onboarding even for a complete authenticated canonical profile', async () => {
    m.getItem.mockResolvedValue(null); await mount();
    expect(tabs()).toHaveLength(0); expect(m.mounts).toBe(0); expect(m.replace).toHaveBeenCalledWith('/onboarding');
  });

  it('requires login for an unauthenticated session after onboarding', async () => {
    m.user = null; m.profile = null; await mount();
    expect(tabs()).toHaveLength(0); expect(m.mounts).toBe(0); expect(m.replace).toHaveBeenCalledWith('/login');
  });

  it.each([
    ['missing profile', null],
    ['missing name', { full_name: '' }],
    ['invalid email', { email: 'invalid' }],
    ['invalid Ghana phone', { phone: '123' }],
    ['missing profile id', { id: '' }],
    ['mismatched owner', { user_id: 'other-rider' }],
  ])('synchronously removes tabs for %s and requires a fresh gate on recovery', async (_label, invalid) => {
    await mount(); await openDraft();
    const valid = { ...m.profile }; const pending = deferred<string>();
    m.getItem.mockImplementation(async (key: string) => key === 'hasSeenOnboarding' ? pending.promise : null);
    m.profile = invalid === null ? null : { ...valid, ...invalid };
    await renderer.act(async () => { await context.refreshProfile(); });
    expect(tabs()).toHaveLength(0); expect(editor()).toHaveLength(0); expect(m.unmounts).toBe(1); assertSafeCommits();
    await renderer.act(async () => { pending.resolve('true'); await flush(); });
    expect(tabs()).toHaveLength(0); expect(m.replace).toHaveBeenLastCalledWith('/complete-profile');
    const recovery = deferred<string>();
    m.getItem.mockImplementation(async (key: string) => key === 'hasSeenOnboarding' ? recovery.promise : null);
    m.profile = valid;
    await renderer.act(async () => { await context.refreshProfile(); });
    // Check every commit: the old approved session must not briefly remount before the effect resets it.
    expect(tabs()).toHaveLength(0); expect(m.mounts).toBe(1); assertSafeCommits();
    await renderer.act(async () => { recovery.resolve('true'); await flush(); });
    expect(tabs()).toHaveLength(1); expect(m.mounts).toBe(2); assertSafeCommits();
  });

  it.each(['different UID', 'new same-UID session'])('gates %s through profile loading and a fresh onboarding read without stale shell commits', async (kind) => {
    await mount(); await openDraft();
    const oldUser = m.user; const nextUser = userFor(kind === 'different UID' ? 'second-rider' : oldUser.uid);
    const profileRead = deferred<any>(); const gate = deferred<string>();
    m.getProfile.mockReturnValue(profileRead.promise);
    m.getItem.mockImplementation(async (key: string) => key === 'hasSeenOnboarding' ? gate.promise : null);
    const oldCommitCount = m.commits.length;
    await emitUser(nextUser);
    expect(context.loading).toBe(true); expect(tabs()).toHaveLength(0); expect(m.unmounts).toBe(1);
    await renderer.act(async () => { m.profile = profileFor(nextUser); profileRead.resolve({ ...m.profile }); await flush(); });
    expect(context.loading).toBe(false); expect(tabs()).toHaveLength(0); expect(m.mounts).toBe(1);
    expect(m.commits).toHaveLength(oldCommitCount);
    await renderer.act(async () => { gate.resolve('true'); await flush(); });
    expect(tabs()).toHaveLength(1); expect(m.mounts).toBe(2); expect(editor()).toHaveLength(0);
    expect(m.commits.slice(oldCommitCount).every((commit) => commit.user === nextUser)).toBe(true); assertSafeCommits();
  });

  it('unmounts tabs before native sign-out and does not restore them while login routing is pending', async () => {
    await mount(); await openDraft();
    const native = deferred<void>(); const gate = deferred<string>();
    m.nativeUnmount.mockReturnValue(native.promise);
    m.getItem.mockImplementation(async (key: string) => key === 'hasSeenOnboarding' ? gate.promise : null);
    let operation: Promise<void> | undefined;
    await renderer.act(async () => { operation = context.signOut(); await flush(); });
    expect(context.signingOut).toBe(true); expect(tabs()).toHaveLength(0); expect(editor()).toHaveLength(0);
    expect(m.unmounts).toBe(1); expect(m.logout).not.toHaveBeenCalled(); assertSafeCommits();
    await renderer.act(async () => { native.resolve(); await operation; await flush(); });
    expect(context.user).toBeNull(); expect(tabs()).toHaveLength(0); expect(m.mounts).toBe(1);
    await renderer.act(async () => { gate.resolve('true'); await flush(); });
    expect(m.replace).toHaveBeenLastCalledWith('/login'); expect(tabs()).toHaveLength(0); assertSafeCommits();
  });

  it('cancels a previous session onboarding completion while the next session gate remains pending', async () => {
    const oldGate = deferred<string>(); const nextGate = deferred<string>();
    m.getItem.mockImplementation(async (key: string) => key === 'hasSeenOnboarding' ? oldGate.promise : null);
    await mount(); expect(m.mounts).toBe(0);
    const nextUser = userFor('second-rider'); m.profile = profileFor(nextUser);
    m.getItem.mockImplementation(async (key: string) => key === 'hasSeenOnboarding' ? nextGate.promise : null);
    await emitUser(nextUser);
    await renderer.act(async () => { oldGate.resolve('true'); await flush(); });
    expect(tabs()).toHaveLength(0); expect(m.mounts).toBe(0); expect(m.replace).not.toHaveBeenCalled();
    await renderer.act(async () => { nextGate.resolve('true'); await flush(); });
    expect(tabs()).toHaveLength(1); expect(m.mounts).toBe(1); assertSafeCommits();
  });
});
