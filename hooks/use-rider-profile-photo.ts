import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as ImagePicker from 'expo-image-picker';
import * as Crypto from 'expo-crypto';
import { auth, firebaseStorage } from '@/lib/firebase';
import type { RiderProfile } from '@/lib/auth-context';
import { createProfilePhotoWorkflow, decodePhotoHeader } from '@/lib/rider-profile-photo';

function readPhotoHeader(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try { resolve(decodePhotoHeader(String(reader.result))); }
      catch (error) { reject(error); }
    };
    reader.onerror = () => reject(new Error('The selected photo could not be read. Please choose another photo.'));
    reader.readAsDataURL(blob.slice(0, 64));
  });
}

export function useRiderProfilePhoto(input: {
  user: { uid: string } | null;
  riderProfile: RiderProfile | null;
  updateProfile: (data: Partial<RiderProfile>) => Promise<void>;
  onSaved: (url: string) => void;
}) {
  const latest = useRef(input);
  // Refresh adapters at commit, before user events; do not mutate refs in render.
  useLayoutEffect(() => { latest.current = input; }, [input]);
  const mounted = useRef(true);
  const [photoLoading, setPhotoLoading] = useState(false);
  const [photoMessage, setPhotoMessage] = useState('');
  const [photoSettingsRequired, setPhotoSettingsRequired] = useState(false);
  const workflowRef = useRef<ReturnType<typeof createProfilePhotoWorkflow> | null>(null);
  // Create the controller on the first user action, not during render. Its
  // synchronous lock is retained across every subsequent action and render.
  const getWorkflow = () => {
    if (!workflowRef.current) workflowRef.current = createProfilePhotoWorkflow({
    getSession: () => {
      const { user, riderProfile } = latest.current;
      const current = auth.currentUser;
      if (!mounted.current || !current || current.uid !== user?.uid || !riderProfile?.id || riderProfile.user_id !== current.uid) return null;
      return { uid: current.uid, profileId: riderProfile.id, identity: current };
    },
    requestPermission: () => ImagePicker.requestMediaLibraryPermissionsAsync(),
    pick: () => ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
      // The editor is in-tree, not a native Modal. One native presenter, no timing workaround.
      presentationStyle: ImagePicker.UIImagePickerPresentationStyle.FULL_SCREEN,
    }),
    read: async (uri) => {
      const response = await fetch(uri);
      // Native local-file responses can have status 0; do not reject readable local files.
      if (!response.ok && response.status !== 0) throw new Error('The selected photo could not be read. Please choose another photo.');
      const blob = await response.blob();
      return { blob, header: await readPhotoHeader(blob) };
    },
    upload: (blob, path) => firebaseStorage.uploadFile(blob, path),
    save: (url) => latest.current.updateProfile({ profile_picture: url }),
    newObjectId: () => Crypto.randomUUID(),
    onBusy: (busy) => { if (mounted.current) setPhotoLoading(busy); },
    });
    return workflowRef.current;
  };
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const changePhoto = async () => {
    const workflow = getWorkflow();
    if (workflow.isBusy()) return;
    setPhotoMessage('');
    setPhotoSettingsRequired(false);
    const result = await workflow.run();
    if (!mounted.current) return;
    if (result.status === 'updated') {
      latest.current.onSaved(result.url);
      setPhotoMessage('Your profile photo was updated successfully.');
    } else if (result.status === 'failed') {
      setPhotoMessage(result.message);
      setPhotoSettingsRequired(result.settings === true);
    }
    // Cancellation is not an error and leaves both the saved photo and edit drafts unchanged.
    // Inline feedback avoids another native Alert racing the picker's dismissal animation.
  };
  const isPhotoBusy = () => workflowRef.current?.isBusy() ?? false;
  return { photoLoading, photoMessage, photoSettingsRequired, changePhoto, isPhotoBusy };
}
