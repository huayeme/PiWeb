import {
  showCopyFeedback,
  showToast,
} from '../../components/index.js';
export async function copyText(text, { button, message }) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    return showToast('复制失败，请手动复制', 'error');
  }
  if (button) showCopyFeedback(button);
  else showToast(message, 'success');
}
