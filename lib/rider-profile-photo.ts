export type PhotoSession = { uid: string; profileId: string; identity: object };
export type PhotoAsset = { uri: string; mimeType?: string; fileName?: string | null; type?: string | null };
export type PhotoFile = { blob: Blob; header: Uint8Array };
export type PhotoOutcome =
  | { status: 'updated'; url: string }
  | { status: 'cancelled' | 'busy' }
  | { status: 'failed'; message: string; settings?: boolean };

export interface ProfilePhotoDependencies {
  getSession: () => PhotoSession | null;
  requestPermission: () => Promise<{ granted: boolean; canAskAgain?: boolean }>;
  pick: () => Promise<{ canceled: boolean; assets?: PhotoAsset[] | null }>;
  read: (uri: string) => Promise<PhotoFile>;
  upload: (blob: Blob, path: string) => Promise<string>;
  save: (url: string) => Promise<void>;
  newObjectId: () => string;
  onBusy: (busy: boolean) => void;
}

export const MAX_PROFILE_PHOTO_BYTES = 8 * 1024 * 1024;

/** Decode only a sliced file header through React Native's native-backed data URL reader. */
export function decodePhotoHeader(dataUrl: string): Uint8Array {
  const encoded = dataUrl.split(',')[1];
  if (!encoded || !dataUrl.split(',')[0].includes(';base64')) throw new Error('The selected photo could not be read.');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of encoded.replace(/=+$/, '')) {
    const digit = alphabet.indexOf(char);
    if (digit < 0) throw new Error('The selected photo could not be read.');
    value = (value << 6) | digit;
    bits += 6;
    if (bits >= 8) { bits -= 8; bytes.push((value >>> bits) & 255); }
  }
  return Uint8Array.from(bytes);
}

/** Use the exported file's signature, never merely rename HEIC/PNG as JPEG. */
export function prepareProfilePhoto(file: PhotoFile, asset: PhotoAsset): { blob: Blob; extension: string } {
  const { blob, header } = file;
  if (!blob.size) throw new Error('The selected photo is empty. Please choose another photo.');
  if (blob.size > MAX_PROFILE_PHOTO_BYTES) throw new Error('This photo exceeds the 8 MB upload limit. Please choose a smaller photo.');
  const startsWith = (signature: number[]) => signature.every((byte, i) => header[i] === byte);
  const textAt = (offset: number, length: number) => String.fromCharCode(...header.slice(offset, offset + length));
  let mime = '';
  let extension = '';
  if (startsWith([0xff, 0xd8, 0xff])) { mime = 'image/jpeg'; extension = 'jpg'; }
  else if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) { mime = 'image/png'; extension = 'png'; }
  else if (textAt(0, 4) === 'RIFF' && textAt(8, 4) === 'WEBP') { mime = 'image/webp'; extension = 'webp'; }
  else if (textAt(4, 4) === 'ftyp') {
    const brand = textAt(8, 4);
    if (['heic', 'heix', 'hevc', 'hevx'].includes(brand)) { mime = 'image/heic'; extension = 'heic'; }
    else if (['mif1', 'msf1'].includes(brand)) { mime = 'image/heif'; extension = 'heif'; }
  }
  if (!mime || (asset.type && asset.type !== 'image')) {
    throw new Error('We could not read this image format. Please choose a JPEG or PNG photo.');
  }
  // Firebase uploadBytes uses Blob.type when the existing adapter supplies no metadata.
  return { blob: blob.type === mime ? blob : blob.slice(0, blob.size, mime), extension };
}

/** All native/network operations are adapters; this controller is executable without a device. */
export function createProfilePhotoWorkflow(deps: ProfilePhotoDependencies) {
  let busy = false;
  const requireSameSession = (initial: PhotoSession) => {
    const current = deps.getSession();
    if (!current || current.uid !== initial.uid || current.profileId !== initial.profileId || current.identity !== initial.identity) {
      throw new Error('Your sign-in changed. Please sign in again before changing your photo.');
    }
  };
  return {
    isBusy: () => busy,
    async run(): Promise<PhotoOutcome> {
      if (busy) return { status: 'busy' };
      // Lock synchronously, before permission/picker awaits and React's next render.
      busy = true;
      deps.onBusy(true);
      try {
        const initial = deps.getSession();
        if (!initial) throw new Error('Your Rider profile is not ready. Please sign in again and retry.');
        const permission = await deps.requestPermission();
        requireSameSession(initial);
        if (!permission.granted) {
          return {
            status: 'failed',
            message: permission.canAskAgain === false
              ? 'Photo access is disabled. Allow HY3N photo access in Settings, then retry.'
              : 'Photo access was not allowed. Tap Change Photo to try again.',
            settings: permission.canAskAgain === false,
          };
        }
        const result = await deps.pick();
        requireSameSession(initial);
        if (result.canceled) return { status: 'cancelled' };
        const asset = result.assets?.[0];
        if (!asset?.uri) throw new Error('No readable photo was returned. Please choose another photo.');
        const prepared = prepareProfilePhoto(await deps.read(asset.uri), asset);
        requireSameSession(initial);
        // A failed profile write can leave an unreferenced object, not mutate the saved image.
        const path = `rider_profiles/${initial.uid}/profile-${deps.newObjectId()}.${prepared.extension}`;
        const url = await deps.upload(prepared.blob, path);
        requireSameSession(initial);
        if (!url) throw new Error('The photo upload did not return a URL. Please try again.');
        await deps.save(url);
        requireSameSession(initial);
        return { status: 'updated', url };
      } catch (error) {
        return { status: 'failed', message: error instanceof Error ? error.message : 'We could not update your profile photo. Please try again.' };
      } finally {
        busy = false;
        deps.onBusy(false);
      }
    },
  };
}
