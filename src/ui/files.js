import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

// Returns { name, bytes } for the chosen file, or null if cancelled.
export async function pickFile(type = '*/*') {
  const result = await DocumentPicker.getDocumentAsync({ type, copyToCacheDirectory: true, multiple: false });
  if (result.canceled) return null;
  const asset = result.assets[0];
  if (Platform.OS === 'web') return { name: asset.name, bytes: new Uint8Array(await asset.file.arrayBuffer()) };
  return { name: asset.name, bytes: await new File(asset.uri).bytes() };
}

export const bytesToText = (bytes) => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return decodeURIComponent(escape(out));
};

// Hands a generated file to the share sheet, where it can go to Files, AirDrop and so on.
export async function shareTextFile(name, text, mimeType) {
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([text], { type: mimeType }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
    return;
  }
  const file = new File(Paths.cache, name);
  file.create({ overwrite: true });
  file.write(text);
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: name });
}
