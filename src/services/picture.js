/**
 * A picture of a window or of one element, drawn from the page itself: the browser asks for no permission.
 *
 * What the page may not read cannot be copied either: a camera stream from a server that does not allow it
 * (no Access-Control-Allow-Origin) leaves a labelled box in the picture, and `left` says how many.
 */
const MAX_PNG = 2.5e6;
const LEFT_OUT = 'data-picture-ignore';

const visible = (img, view) => { const r = img.getBoundingClientRect(); return r.width > 1 && r.height > 1 && r.bottom > 0 && r.right > 0 && r.top < view.innerHeight && r.left < view.innerWidth; };

/** What an <img> shows now, as a data address. null when the page may not read it. */
function frameOf(img) {
  try {
    const canvas = img.ownerDocument.createElement('canvas');
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    return canvas.toDataURL('image/png');
  } catch { return null; }
}

/** The same image asked for again, now for copying: works where the server allows it. A video stream gives its next frame. */
const askAgain = (img, view) => new Promise((resolve) => {
  const again = new view.Image();
  const done = (frame) => { clearTimeout(timer); again.onload = null; again.onerror = null; again.src = ''; resolve(frame); };
  const timer = setTimeout(() => done(null), 3000);
  again.crossOrigin = 'anonymous';
  again.onload = () => done(frameOf(again));
  again.onerror = () => done(null);
  again.src = img.currentSrc || img.src;
});

function drawnSlider(copy, slider) {
  const { width, height } = slider.getBoundingClientRect();
  const [min, max] = [Number(slider.min || 0), Number(slider.max || 100)];
  const at = max > min ? Math.min(1, Math.max(0, (Number(slider.value) - min) / (max - min))) * (width - 14) : 0;
  const box = copy.createElement('div');
  box.style.cssText = `position:relative;flex:none;width:${width}px;height:${height}px`;
  const part = (css) => { const el = copy.createElement('div'); el.style.cssText = `position:absolute;${css}`; box.append(el); };
  part(`left:0;top:${height / 2 - 2}px;width:${width}px;height:4px;border-radius:2px;background:#777`);
  part(`left:0;top:${height / 2 - 2}px;width:${at + 7}px;height:4px;border-radius:2px;background:#4a90f5`);
  part(`left:${at}px;top:${height / 2 - 7}px;width:14px;height:14px;border-radius:7px;background:#4a90f5`);
  return box;
}

/**
 * The library leaves out what is half transparent inside a scaled element: every disabled button of a Phoebus
 * display. In the copy such an element gets paler colours in place of its transparency.
 */
function withoutOpacity(copy) {
  const found = [...copy.body.querySelectorAll('*')].map((el) => [el, copy.defaultView.getComputedStyle(el)]).filter(([el, s]) => el.style && s.opacity < 1 && s.opacity > 0.01)
    .map(([el, s]) => [el, { opacity: s.opacity, color: s.color, backgroundColor: s.backgroundColor, borderColor: s.borderTopColor }]);
  for (const [el, { opacity, ...colours }] of found) {
    el.style.setProperty('opacity', '1', 'important');
    for (const [key, colour] of Object.entries(colours)) el.style[key] = `color-mix(in srgb, ${colour} ${Math.round(opacity * 100)}%, transparent)`;
  }
}

const EMPTY = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const LIMIT = 15000;
const inTime = (work) => { let timer; return Promise.race([work, new Promise((_, no) => { timer = setTimeout(() => no(new Error('it took too long')), LIMIT); })]).finally(() => clearTimeout(timer)); };

/**
 * The library waits without limit until each image of its copy has loaded. A camera stream without a new frame never
 * does, so the copy gets an empty image in place of anything from another server or not loaded yet; it is filled below.
 */
function copiedEmpty(img, view) {
  const src = img.currentSrc || img.src;
  if (!src || /^(data|blob):/.test(src) || (img.complete && new URL(src, view.location.href).origin === view.location.origin)) return false;
  img.cloneNode = () => {
    const twin = img.ownerDocument.createElement('img');
    for (const { name, value } of img.attributes) if (!/^(src|srcset|sizes|loading|crossorigin)$/i.test(name)) twin.setAttribute(name, value);
    // The library puts back the address when it differs from the original's; these two do not.
    twin.src = EMPTY;
    return twin;
  };
  return true;
}

const toBlob = (canvas, type, quality) => new Promise((resolve) => { canvas.toBlob(resolve, type, quality); });
/** Sharp as PNG; a large one as JPEG, which is a fraction of it. */
export async function asFile(canvas, name) {
  let [blob, type] = [await toBlob(canvas, 'image/png'), 'png'];
  if (blob?.size > MAX_PNG) [blob, type] = [await toBlob(canvas, 'image/jpeg', 0.88), 'jpg'];
  if (!blob) throw new Error('the browser gave no image');
  return new File([blob], `${name}.${type}`, { type: blob.type });
}

/** → { file, left }. `of`: an element; without it the whole window that `doc` is in. */
export async function takePicture({ doc = document, of = null, name = 'window', scale = 1 } = {}) {
  const view = doc.defaultView;
  const { default: html2canvas } = await import('html2canvas-pro');
  const root = of || doc.body;
  // The copy keeps the order of the page, so a number finds the same image there.
  const images = [...root.querySelectorAll('img')].map((img, i) => { img.dataset.pictureNo = i; return img; });
  const sliders = [...root.querySelectorAll('input[type=range]')];
  sliders.forEach((slider, i) => { slider.dataset.pictureSlider = i; });
  // In the copy an open dialog is no longer above the page, nor in the middle.
  const dialogs = [...root.querySelectorAll('dialog[open]')].map((dialog, i) => { dialog.dataset.pictureDialog = i; return dialog; });
  const emptied = images.filter((img) => copiedEmpty(img, view));
  let left = 0;
  try {
    const canvas = await inTime(html2canvas(root, {
      useCORS: true, logging: false, scale, imageTimeout: 4000,
      backgroundColor: view.getComputedStyle(doc.body).backgroundColor,
      ...(of ? {} : { x: view.scrollX, y: view.scrollY, width: view.innerWidth, height: view.innerHeight, windowWidth: view.innerWidth, windowHeight: view.innerHeight }),
      ignoreElements: (el) => el.hasAttribute?.(LEFT_OUT),
      onclone: async (copy) => {
        withoutOpacity(copy);
        dialogs.forEach((dialog, i) => {
          const twin = copy.querySelector(`dialog[data-picture-dialog="${i}"]`);
          if (!twin) return;
          const { left: x, top: y, width, height } = dialog.getBoundingClientRect();
          Object.assign(twin.style, { position: 'fixed', inset: 'auto', left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px`, maxWidth: 'none', maxHeight: 'none', margin: 0, zIndex: 2147483000 + i, animation: 'none' });
          const shade = copy.createElement('div');
          shade.style.cssText = `position:fixed;inset:0;z-index:${2147483000 + i};background:${view.getComputedStyle(dialog, '::backdrop').backgroundColor}`;
          twin.before(shade);
        });
        // The library writes a slider's number in place of its knob.
        sliders.forEach((slider, i) => copy.querySelector(`input[data-picture-slider="${i}"]`)?.replaceWith(drawnSlider(copy, slider)));
        await Promise.all(images.map(async (img, i) => {
          const twin = copy.querySelector(`img[data-picture-no="${i}"]`);
          if (!twin) return;
          const size = `width:${img.offsetWidth}px;height:${img.offsetHeight}px`; // before any scaling of the page
          if (!img.naturalWidth || !visible(img, view)) { if (emptied.includes(img)) twin.style.cssText += `;${size}`; return; }
          const now = frameOf(img) || await askAgain(img, view);
          if (now) { twin.src = now; await twin.decode?.().catch(() => {}); return; }
          left += 1;
          const box = copy.createElement('div');
          box.className = twin.className;
          box.style.cssText = `${twin.style.cssText};${size};display:flex;align-items:center;justify-content:center;background:#333;color:#ddd;font:13px sans-serif;text-align:center`;
          box.textContent = 'This image cannot be copied into a picture';
          twin.replaceWith(box);
        }));
      },
    }));
    return { file: await asFile(canvas, name), left };
  } finally { images.forEach((img) => { delete img.dataset.pictureNo; }); emptied.forEach((img) => { delete img.cloneNode; }); sliders.forEach((slider) => { delete slider.dataset.pictureSlider; }); dialogs.forEach((dialog) => { delete dialog.dataset.pictureDialog; }); }
}

/** "2026-12-30-1012", for the name of a picture. */
export const minute = (at = new Date()) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}-${String(at.getHours()).padStart(2, '0')}${String(at.getMinutes()).padStart(2, '0')}`;
