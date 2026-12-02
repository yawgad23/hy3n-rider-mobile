import React from 'react';
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as renderer from 'react-test-renderer';
import AccountScreen from '../app/(tabs)/account';
import { AuthProvider, useAuth } from '../lib/auth-context';

const m = vi.hoisted(() => ({
  user: { uid: 'photo-rider', email: 'ama@example.com', displayName: 'Ama Mensah', phoneNumber: '0241234567' },
  profile: {} as any,
  authListener: undefined as undefined | ((user: any) => void),
  picker: vi.fn(), permission: vi.fn(), upload: vi.fn(), update: vi.fn(), contact: vi.fn(), alert: vi.fn(), settings: vi.fn(), uuid: vi.fn(), fetch: vi.fn(),
}));
vi.mock('react-native', () => {
  const host = (name: string) => {
    function MockHost({ children, ...props }: any) { return React.createElement(name, props, children); }
    return MockHost;
  };
  return {
    View: host('View'), Text: host('Text'), TouchableOpacity: host('TouchableOpacity'), ScrollView: host('ScrollView'), TextInput: host('TextInput'), Switch: host('Switch'), Image: host('Image'),
    Modal: function MockModal({ visible, children, ...props }: any) { return visible ? React.createElement('Modal', { visible, ...props }, children) : null; },
    Platform: { OS: 'ios' }, Alert: { alert: m.alert }, Linking: { openSettings: m.settings }, BackHandler: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) }, Share: { share: vi.fn() }, Clipboard: { setString: vi.fn() },
  };
});
vi.mock('@expo/vector-icons/MaterialIcons', () => ({ default: function MockMaterialIcon(props: any) { return React.createElement('MaterialIcon', props); } }));
vi.mock('@/components/screen-container', () => ({ ScreenContainer: function MockScreenContainer({ children, ...props }: any) { return React.createElement('ScreenContainer', props, children); } }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('expo-local-authentication', () => ({ hasHardwareAsync: async () => false, isEnrolledAsync: async () => false }));
vi.mock('@/lib/notifications', () => ({ Notifications: { requestPermissionsAsync: vi.fn() } }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} } }));
vi.mock('@/lib/theme-provider', () => ({ useThemeContext: () => ({ colorScheme: 'dark' }) }));
vi.mock('@/hooks/use-colors', () => ({ useColors: () => ({ background: '#000', surface: '#111', card: '#222', border: '#333', foreground: '#fff', muted: '#999' }) }));
vi.mock('@/lib/rider-signout-transition', () => ({ waitForRiderNativeUnmount: async () => {} }));
vi.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: m.permission,
  launchImageLibraryAsync: m.picker,
  UIImagePickerPresentationStyle: { FULL_SCREEN: 'fullScreen' },
}));
vi.mock('expo-crypto', () => ({ randomUUID: m.uuid }));
vi.mock('@/lib/firebase', () => ({
  auth: { get currentUser() { return m.user; } },
  firebaseStorage: { uploadFile: m.upload },
  COLLECTIONS: { RIDER_PROFILES: 'rider_profiles' },
  firebaseAuth: {
    getCurrentUser: () => m.user,
    onAuthStateChanged: (callback: (user: any) => void) => { m.authListener = callback; callback(m.user); return () => { m.authListener = undefined; }; },
    updateRiderContact: m.contact,
  },
  firestoreDB: { get: async () => ({ ...m.profile }), list: async () => [{ ...m.profile }], update: m.update },
}));

let view: any;
let context: ReturnType<typeof useAuth>;
function Probe() {
  const current = useAuth();
  React.useLayoutEffect(() => { context = current; }, [current]);
  return null;
}
const button = (label: string) => view.root.findAll((node: any) => node.type === 'TouchableOpacity' && node.props.accessibilityLabel === label)[0];
const input = (label: string) => view.root.findAll((node: any) => node.type === 'TextInput' && node.props.accessibilityLabel === label)[0];
const images = () => view.root.findAll((node: any) => node.type === 'Image').map((node: any) => node.props.source.uri);
const message = () => view.root.findAll((node: any) => node.type === 'Text' && node.props.testID === 'profile-photo-message')[0]?.props.children;
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
async function mount() {
  await renderer.act(async () => {
    view = renderer.create(React.createElement(AuthProvider, null, React.createElement(Probe, { key: 'probe' }), React.createElement(AccountScreen, { key: 'account' })));
    await flush();
  });
  await renderer.act(flush);
}
async function open() { await renderer.act(async () => { button('Edit profile').props.onPress(); }); }
async function pressPhoto() { await renderer.act(async () => { await button('Change profile photo').props.onPress(); await flush(); }); }
async function editDraft() {
  await renderer.act(async () => {
    input('Full Name').props.onChangeText('Unsaved Ama'); input('Email Address').props.onChangeText('unsaved@example.com'); input('Phone Number').props.onChangeText('0201234567');
  });
}
function assertDraft() {
  expect(input('Full Name').props.value).toBe('Unsaved Ama'); expect(input('Email Address').props.value).toBe('unsaved@example.com'); expect(input('Phone Number').props.value).toBe('0201234567');
}
const deferred = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; };

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  m.profile = { id: 'photo-rider', user_id: 'photo-rider', full_name: 'Ama Mensah', email: 'ama@example.com', phone: '0241234567', profile_picture: 'https://storage.invalid/old-photo', loyalty_points: 0 };
  m.permission.mockResolvedValue({ granted: true, canAskAgain: true, accessPrivileges: 'all' });
  m.picker.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///export.jpg', type: 'image', mimeType: 'image/jpeg', fileName: 'photo.HEIC' }] });
  m.uuid.mockReturnValue('screen-photo-id'); m.upload.mockResolvedValue('https://storage.invalid/new-photo');
  m.update.mockImplementation(async (_collection: string, _id: string, data: any) => { m.profile = { ...m.profile, ...data }; return { id: m.profile.id, ...data }; });
  m.contact.mockImplementation(async (data: any) => {
    m.profile = { ...m.profile, full_name: data.fullName, phone: data.phone, email: data.email };
    return { fullName: data.fullName, phone: data.phone, email: data.email };
  });
  m.settings.mockResolvedValue(undefined);
  m.fetch.mockResolvedValue({ ok: true, status: 200, blob: async () => new NodeBlob([Uint8Array.from([255, 216, 255, 224, 0, 16])], { type: 'image/jpeg' }) });
  vi.stubGlobal('fetch', m.fetch);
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

describe('actual AccountScreen + AuthProvider photo flow (Linux adapter mocks, not iPhone/iPad)', () => {
  it('keeps the editor in-tree, opens genuine gallery-only picker options and persists observer state across remount', async () => {
    await mount(); await open(); await editDraft();
    expect(view.root.findAll((n: any) => n.type === 'Modal')).toHaveLength(0);
    await pressPhoto();
    expect(m.picker).toHaveBeenCalledWith({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.85, presentationStyle: 'fullScreen' });
    expect(m.update).toHaveBeenCalledWith('rider_profiles', 'photo-rider', { profile_picture: 'https://storage.invalid/new-photo' });
    expect(m.contact).not.toHaveBeenCalled(); assertDraft();
    expect(images()).toEqual(['https://storage.invalid/new-photo', 'https://storage.invalid/new-photo']);
    expect(message()).toContain('successfully'); expect(m.alert).not.toHaveBeenCalled();
    await renderer.act(async () => view.unmount()); view = undefined;
    await mount(); expect(images()).toEqual(['https://storage.invalid/new-photo']);
    await open(); expect(input('Full Name').props.value).toBe('Ama Mensah');
  });
  it('cancel leaves stored photo and unsaved text unchanged and is not an error', async () => {
    m.picker.mockResolvedValue({ canceled: true, assets: null });
    await mount(); await open(); await editDraft(); await pressPhoto(); assertDraft();
    expect(images()).toEqual(['https://storage.invalid/old-photo', 'https://storage.invalid/old-photo']);
    expect(m.update).not.toHaveBeenCalled(); expect(m.upload).not.toHaveBeenCalled(); expect(message()).toBeUndefined();
    expect(button('Change profile photo').props.disabled).toBe(false);
  });
  it('accepts a readable native local-file response with status zero', async () => {
    m.fetch.mockResolvedValueOnce({ ok: false, status: 0, blob: async () => new NodeBlob([Uint8Array.from([255, 216, 255, 224])], { type: '' }) });
    await mount(); await open(); await pressPhoto();
    expect(m.upload).toHaveBeenCalledWith(expect.objectContaining({ type: 'image/jpeg' }), 'rider_profiles/photo-rider/profile-screen-photo-id.jpg');
    expect(message()).toContain('successfully');
  });
  it('reports unreadable local responses and native FileReader failure without uploading', async () => {
    m.fetch.mockResolvedValueOnce({ ok: false, status: 404 });
    await mount(); await open(); await editDraft(); await pressPhoto(); assertDraft();
    expect(message()).toContain('could not be read'); expect(m.upload).not.toHaveBeenCalled();
    vi.stubGlobal('FileReader', class { onerror?: () => void; readAsDataURL() { this.onerror?.(); } });
    await pressPhoto(); assertDraft();
    expect(message()).toContain('could not be read'); expect(m.upload).not.toHaveBeenCalled();
    expect(button('Change profile photo').props.disabled).toBe(false);
  });
  it('denied permission shows a working Settings action; granted limited permission proceeds on retry', async () => {
    m.permission.mockResolvedValueOnce({ granted: false, canAskAgain: false });
    await mount(); await open(); await editDraft(); await pressPhoto(); assertDraft();
    expect(m.picker).not.toHaveBeenCalled(); expect(message()).toContain('Settings');
    await renderer.act(async () => { await button('Open photo settings').props.onPress(); }); expect(m.settings).toHaveBeenCalledTimes(1);
    m.permission.mockResolvedValue({ granted: true, accessPrivileges: 'limited' });
    await pressPhoto(); expect(m.update).toHaveBeenCalledTimes(1); assertDraft();
  });
  it.each(['picker', 'upload', 'update'] as const)('%s failure stays in editor, unlocks and does not claim success', async (stage) => {
    m[stage].mockRejectedValueOnce(new Error(`${stage} rejected`));
    await mount(); await open(); await editDraft(); await pressPhoto(); assertDraft();
    expect(message()).toBe(`${stage} rejected`); expect(images()).toEqual(['https://storage.invalid/old-photo', 'https://storage.invalid/old-photo']);
    expect(button('Change profile photo').props.disabled).toBe(false);
    if (stage !== 'update') expect(m.update).not.toHaveBeenCalled();
  });
  it('blocks duplicate native launch and contact save while selection is pending without discarding drafts', async () => {
    const pending = deferred<any>(); m.picker.mockReturnValueOnce(pending.promise);
    await mount(); await open(); await editDraft(); let operation: Promise<void> | undefined;
    await renderer.act(async () => { operation = button('Change profile photo').props.onPress(); await flush(); });
    expect(button('Change profile photo').props.disabled).toBe(true); expect(button('Save profile changes').props.disabled).toBe(true);
    await renderer.act(async () => { button('Change profile photo').props.onPress(); button('Save profile changes').props.onPress(); button('Close edit profile').props.onPress(); });
    expect(m.picker).toHaveBeenCalledTimes(1); expect(m.contact).not.toHaveBeenCalled(); assertDraft();
    await renderer.act(async () => { pending.resolve({ canceled: true }); await operation; });
    expect(button('Save profile changes').props.disabled).toBe(false); assertDraft();
  });
  it('blocks photo selection and duplicate contact writes during a pending contact save', async () => {
    const pending = deferred<any>(); m.contact.mockReturnValueOnce(pending.promise);
    await mount(); await open(); await editDraft(); let operation: Promise<void> | undefined;
    await renderer.act(async () => { operation = button('Save profile changes').props.onPress(); await flush(); });
    expect(button('Change profile photo').props.disabled).toBe(true);
    expect(input('Full Name').props.editable).toBe(false);
    await renderer.act(async () => { button('Change profile photo').props.onPress(); button('Save profile changes').props.onPress(); });
    expect(m.picker).not.toHaveBeenCalled(); expect(m.contact).toHaveBeenCalledTimes(1);
    await renderer.act(async () => { pending.resolve({ fullName: 'Unsaved Ama', email: 'unsaved@example.com', phone: '0201234567' }); await operation; });
    expect(m.update).not.toHaveBeenCalled();
  });
  it('keeps required name/email/Ghana phone and routes contact uniqueness failures through existing server adapter', async () => {
    await mount(); await open();
    await renderer.act(async () => { input('Email Address').props.onChangeText(''); });
    await renderer.act(async () => { await button('Save profile changes').props.onPress(); });
    expect(m.alert).toHaveBeenCalledWith('Profile details required', expect.any(String)); expect(m.contact).not.toHaveBeenCalled();
    await editDraft(); m.contact.mockRejectedValueOnce(new Error('Phone or email already belongs to another Rider'));
    await renderer.act(async () => { await button('Save profile changes').props.onPress(); });
    expect(m.alert).toHaveBeenCalledWith('Profile not saved', 'Phone or email already belongs to another Rider'); assertDraft();
    await renderer.act(async () => { await button('Save profile changes').props.onPress(); });
    expect(m.contact).toHaveBeenLastCalledWith({ fullName: 'Unsaved Ama', phone: '0201234567', email: 'unsaved@example.com' });
    expect(m.update).not.toHaveBeenCalled(); expect(view.root.findAll((n: any) => n.props.testID === 'edit-profile-overlay')).toHaveLength(0);
  });
  it('reflects persisted profile reloads without clobbering unsaved edit fields', async () => {
    await mount(); await open(); await editDraft();
    m.profile.profile_picture = 'https://storage.invalid/observer-photo';
    await renderer.act(async () => { await context.refreshProfile(); });
    expect(images()).toEqual(['https://storage.invalid/observer-photo', 'https://storage.invalid/observer-photo']); assertDraft();
  });
  it('does not save after the account screen unmounts while native selection is pending', async () => {
    const pending = deferred<any>(); m.picker.mockReturnValueOnce(pending.promise);
    await mount(); await open(); let operation: Promise<void> | undefined;
    await renderer.act(async () => { operation = button('Change profile photo').props.onPress(); await flush(); });
    await renderer.act(async () => { view.unmount(); }); view = undefined;
    pending.resolve({ canceled: false, assets: [{ uri: 'file:///photo.jpg' }] }); await operation;
    expect(m.upload).not.toHaveBeenCalled(); expect(m.update).not.toHaveBeenCalled();
  });
});
