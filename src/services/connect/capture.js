/**
 * A picture of anything on the screen: a display of another program, another window, the whole screen. The browser asks
 * the person what to show, each time; this page sees only that, takes one picture and lets go of it.
 */
import { asFile, minute } from '../picture.js';

const KIND = { monitor: 'screen', window: 'window', browser: 'page' };
/** Not on phones, and not on a page without https. */
export const canCapture = (media = globalThis.navigator?.mediaDevices) => typeof media?.getDisplayMedia === 'function';

export class CaptureRefused extends Error {}

/** → a file, or null when the person chose nothing. */
export async function captureScreen({ media = navigator.mediaDevices, doc = globalThis.document, settle = 400 } = {}) {
  let stream;
  // Chrome goes to the tab that was chosen: one is writing here, so it stays.
  const controller = globalThis.CaptureController ? new globalThis.CaptureController() : undefined;
  try {
    const asked = media.getDisplayMedia({ video: true, audio: false, selfBrowserSurface: 'include', surfaceSwitching: 'exclude', ...(controller ? { controller } : {}) });
    stream = await asked;
    try { controller?.setFocusBehavior('no-focus-change'); } catch { /* a screen or a window has no such choice */ }
  } catch (e) {
    if (e.name === 'NotAllowedError' && !/system/i.test(e.message)) return null;
    throw new CaptureRefused(e.name === 'NotAllowedError'
      ? 'This computer does not let the browser see the screen. On a Mac: System Settings, Privacy & Security, Screen Recording.'
      : 'The browser could not show the screen.');
  }
  const video = doc.createElement('video');
  try {
    const kind = KIND[stream.getVideoTracks()[0]?.getSettings?.().displaySurface] || 'screen';
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    // The browser's own question is still fading out in the first pictures.
    await new Promise((resolve) => { setTimeout(resolve, settle); });
    const canvas = doc.createElement('canvas');
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    if (!canvas.width) throw new CaptureRefused('The window chosen has no picture: is it minimised?');
    canvas.getContext('2d').drawImage(video, 0, 0);
    return await asFile(canvas, `${kind}-${minute()}`);
  } finally {
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  }
}
