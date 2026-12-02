import { Blob } from 'node:buffer';
import { describe, expect, it, vi } from 'vitest';
import { createProfilePhotoWorkflow, decodePhotoHeader, MAX_PROFILE_PHOTO_BYTES, prepareProfilePhoto, type ProfilePhotoDependencies } from '../lib/rider-profile-photo';

const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const file = (header = jpeg, type = 'image/jpeg') => ({ blob: new Blob([header], { type }) as unknown as globalThis.Blob, header });
const deferred = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; };
function harness(overrides: Partial<ProfilePhotoDependencies> = {}) {
  let session: ReturnType<ProfilePhotoDependencies['getSession']> = { uid: 'rider-a', profileId: 'profile-a', identity: {} };
  const deps = {
    getSession: vi.fn(() => session),
    requestPermission: vi.fn(async () => ({ granted: true })),
    pick: vi.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///photo.jpg', type: 'image' }] })),
    read: vi.fn(async () => file()),
    upload: vi.fn(async () => 'https://storage.invalid/new-photo'),
    save: vi.fn(async () => {}),
    newObjectId: vi.fn(() => 'unique-photo'),
    onBusy: vi.fn(),
    ...overrides,
  };
  return { deps, workflow: createProfilePhotoWorkflow(deps), setSession: (next: typeof session) => { session = next; } };
}
describe('profile photo executable workflow (native/network adapters mocked; not device tests)', () => {
  it('locks before permission resolves, rejects duplicate taps and releases after cancel', async () => {
    const pending = deferred<{ granted: boolean }>();
    const h = harness({ requestPermission: vi.fn(() => pending.promise), pick: vi.fn(async () => ({ canceled: true })) });
    const first = h.workflow.run();
    expect(h.workflow.isBusy()).toBe(true);
    expect(await h.workflow.run()).toEqual({ status: 'busy' });
    expect(h.deps.requestPermission).toHaveBeenCalledTimes(1);
    pending.resolve({ granted: true });
    expect(await first).toEqual({ status: 'cancelled' });
    expect(h.deps.upload).not.toHaveBeenCalled();
    expect(h.deps.save).not.toHaveBeenCalled();
    expect(vi.mocked(h.deps.onBusy).mock.calls).toEqual([[true], [false]]);
    expect(h.workflow.isBusy()).toBe(false);
  });
  it.each([true, false])('permission denied canAskAgain=%s does not pick or write', async (canAskAgain) => {
    const h = harness({ requestPermission: vi.fn(async () => ({ granted: false, canAskAgain })) });
    expect(await h.workflow.run()).toMatchObject({ status: 'failed', settings: !canAskAgain });
    expect(h.deps.pick).not.toHaveBeenCalled();
    expect(h.deps.upload).not.toHaveBeenCalled();
  });
  it('accepts granted limited access and writes only the photo URL', async () => {
    const h = harness({ requestPermission: vi.fn(async () => ({ granted: true, accessPrivileges: 'limited' })) });
    expect(await h.workflow.run()).toEqual({ status: 'updated', url: 'https://storage.invalid/new-photo' });
    expect(h.deps.upload).toHaveBeenCalledWith(expect.objectContaining({ type: 'image/jpeg' }), 'rider_profiles/rider-a/profile-unique-photo.jpg');
    expect(h.deps.save).toHaveBeenCalledWith('https://storage.invalid/new-photo');
  });
  it('no profile/session fails before permission rather than silently claiming save success', async () => {
    const h = harness(); h.setSession(null);
    expect(await h.workflow.run()).toMatchObject({ status: 'failed' });
    expect(h.deps.requestPermission).not.toHaveBeenCalled();
  });
  it('missing noncancelled selection is an explicit retryable failure', async () => {
    const h = harness({ pick: vi.fn(async () => ({ canceled: false, assets: [] })) });
    expect(await h.workflow.run()).toMatchObject({ status: 'failed', message: expect.stringContaining('No readable photo') });
    expect(h.deps.upload).not.toHaveBeenCalled();
  });
  it.each(['requestPermission', 'pick', 'read', 'upload', 'save'] as const)('%s rejection propagates and always unlocks', async (stage) => {
    const h = harness({ [stage]: vi.fn(async () => { throw new Error(`${stage} failed`); }) });
    expect(await h.workflow.run()).toEqual({ status: 'failed', message: `${stage} failed` });
    expect(h.workflow.isBusy()).toBe(false);
    if (stage !== 'save') expect(h.deps.save).not.toHaveBeenCalled();
  });
  it('never saves a new account after sign-in changes during selection', async () => {
    const pending = deferred<{ canceled: boolean; assets: { uri: string }[] }>();
    const h = harness({ pick: vi.fn(() => pending.promise) });
    const operation = h.workflow.run(); await Promise.resolve(); await Promise.resolve();
    h.setSession({ uid: 'rider-b', profileId: 'profile-b', identity: {} });
    pending.resolve({ canceled: false, assets: [{ uri: 'file:///x.jpg' }] });
    expect(await operation).toMatchObject({ status: 'failed', message: expect.stringContaining('sign-in changed') });
    expect(h.deps.upload).not.toHaveBeenCalled();
  });
  it('never saves after logout while upload is in flight', async () => {
    const pending = deferred<string>();
    const h = harness({ upload: vi.fn(() => pending.promise) });
    const operation = h.workflow.run(); for (let i = 0; i < 6; i++) await Promise.resolve();
    expect(h.deps.upload).toHaveBeenCalledTimes(1);
    h.setSession(null); pending.resolve('https://storage.invalid/orphan');
    expect(await operation).toMatchObject({ status: 'failed' });
    expect(h.deps.save).not.toHaveBeenCalled();
  });
  it('rejects same-UID replacement session and missing download URL', async () => {
    const h = harness({ read: vi.fn(async () => { h.setSession({ uid: 'rider-a', profileId: 'profile-a', identity: {} }); return file(); }) });
    expect(await h.workflow.run()).toMatchObject({ status: 'failed' });
    expect(h.deps.upload).not.toHaveBeenCalled();
    const empty = harness({ upload: vi.fn(async () => '') });
    expect(await empty.workflow.run()).toMatchObject({ status: 'failed' });
    expect(empty.deps.save).not.toHaveBeenCalled();
  });
  it('uses a new object per attempt; failed profile write does not overwrite the saved object', async () => {
    let stored = 'https://storage.invalid/old'; let index = 0;
    const h = harness({ newObjectId: () => `attempt-${++index}`, save: vi.fn(async (url) => { if (index === 1) throw new Error('profile denied'); stored = url; }) });
    expect(await h.workflow.run()).toMatchObject({ status: 'failed' });
    expect(stored).toBe('https://storage.invalid/old');
    expect(await h.workflow.run()).toMatchObject({ status: 'updated' });
    expect(stored).toBe('https://storage.invalid/new-photo');
    expect(vi.mocked(h.deps.upload).mock.calls.map((call) => call[1])).toEqual(['rider_profiles/rider-a/profile-attempt-1.jpg', 'rider_profiles/rider-a/profile-attempt-2.jpg']);
  });
});
describe('selected file byte validation against live Storage constraints', () => {
  it('decodes a bounded FileReader data URL header', () => {
    expect(decodePhotoHeader(`data:application/octet-stream;base64,${Buffer.from(png).toString('base64')}`)).toEqual(png);
    expect(() => decodePhotoHeader('data:bad,x')).toThrow();
  });
  it('PNG bytes never upload as profile.jpg even with false filename or MIME', () => {
    const prepared = prepareProfilePhoto(file(png, 'image/jpeg'), { uri: 'file:///wrong.jpg', mimeType: 'image/jpeg' });
    expect(prepared.extension).toBe('png'); expect(prepared.blob.type).toBe('image/png');
  });
  it('an exported JPEG from a HEIC source uses JPEG bytes and metadata', () => {
    const prepared = prepareProfilePhoto(file(jpeg, ''), { uri: 'file:///export.jpg', fileName: 'original.HEIC', mimeType: 'image/heic' });
    expect(prepared.extension).toBe('jpg'); expect(prepared.blob.type).toBe('image/jpeg');
  });
  it.each([['heic', 'heic'], ['heix', 'heic'], ['mif1', 'heif'], ['msf1', 'heif']])('recognizes %s container bytes as %s', (brand, extension) => {
    const header = Uint8Array.from([0, 0, 0, 24, ...Buffer.from(`ftyp${brand}`)]);
    const prepared = prepareProfilePhoto(file(header, ''), { uri: 'file:///photo' });
    expect(prepared.extension).toBe(extension); expect(prepared.blob.type).toBe(`image/${extension}`);
  });
  it('recognizes WebP and rejects GIF/BMP/unknown bytes instead of lying about MIME', () => {
    const webp = Uint8Array.from(Buffer.from('RIFF0000WEBP'));
    expect(prepareProfilePhoto(file(webp), { uri: 'file:///photo' }).extension).toBe('webp');
    for (const bytes of [Buffer.from('GIF89a'), Buffer.from('BM000'), Buffer.from('not an image')]) {
      expect(() => prepareProfilePhoto(file(bytes), { uri: 'file:///photo.jpg', mimeType: 'image/jpeg' })).toThrow('image format');
    }
  });
  it('rejects empty, oversize and nonimage results; accepts exact live-rule size boundary', () => {
    expect(() => prepareProfilePhoto({ blob: new Blob([]) as unknown as globalThis.Blob, header: jpeg }, { uri: 'file:///photo.jpg' })).toThrow('empty');
    const large = new Blob([new Uint8Array(MAX_PROFILE_PHOTO_BYTES + 1)]) as unknown as globalThis.Blob;
    expect(() => prepareProfilePhoto({ blob: large, header: jpeg }, { uri: 'file:///photo.jpg' })).toThrow('8 MB');
    const exact = new Blob([new Uint8Array(MAX_PROFILE_PHOTO_BYTES)]) as unknown as globalThis.Blob;
    expect(prepareProfilePhoto({ blob: exact, header: jpeg }, { uri: 'file:///photo.jpg' }).blob.size).toBe(MAX_PROFILE_PHOTO_BYTES);
    expect(() => prepareProfilePhoto(file(), { uri: 'file:///video', type: 'video' })).toThrow('image format');
  });
});
