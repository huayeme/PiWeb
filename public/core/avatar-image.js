import { PiChatRules } from '../../shared/chat-rules.js';

const rules = PiChatRules.avatar;
export const avatarFileTypes = rules.formats.map(({mime}) => mime);

export async function cropAvatar(file, invalidAvatar) {
  if (!avatarFileTypes.includes(file.type) || file.size > rules.maxMiB * 1024 * 1024) throw new Error(invalidAvatar());
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    const side = Math.min(bitmap.width, bitmap.height);
    canvas.width = canvas.height = rules.outputSide;
    canvas.getContext('2d').drawImage(bitmap, (bitmap.width-side)/2, (bitmap.height-side)/2, side, side,
      0, 0, rules.outputSide, rules.outputSide);
    return canvas.toDataURL(rules.outputMime);
  } catch {
    throw new Error(invalidAvatar());
  } finally {
    bitmap?.close();
  }
}
