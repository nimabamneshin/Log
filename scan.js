// اسکن بارکد با دوربین: BarcodeDetector مرورگر، و در نبودش zbar.js (اختیاری)
import { $, toast } from './core.js';
const FORMATS = ['code_128', 'code_39', 'qr_code', 'data_matrix', 'pdf417'];
// جایگزین: کتابخانهٔ ZXing (فایل zxing.min.js کنار بقیهٔ فایل‌ها) — بدون نیاز به اینترنت
const loadZx = () => new Promise(r => {
  const make = () => {
    const Z = window.ZXing; if (!Z) return null;
    const h = new Map(); h.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.QR_CODE, Z.BarcodeFormat.DATA_MATRIX, Z.BarcodeFormat.PDF_417]); h.set(Z.DecodeHintType.TRY_HARDER, true);
    const rd = new Z.MultiFormatReader(); rd.setHints(h);
    return canvas => { try { return rd.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas)))).getText(); } catch { return null; } };
  };
  if (window.ZXing) return r(make());
  const s = document.createElement('script'); s.src = 'zxing.min.js'; s.onload = () => r(make()); s.onerror = () => r(null); document.head.appendChild(s);
});
export function openScanner() {
  return new Promise(async res => {
    const ov = document.createElement('div'); ov.className = 'ov'; ov.style.cssText += ';flex-direction:column;background:#000;padding:0';
    ov.innerHTML = `<video playsinline muted style="width:100%;max-height:70vh;object-fit:cover"></video><p style="color:#fff;margin:12px">بارکد را داخل تصویر بگیرید</p><button class="btn" id="scX">بستن</button>`;
    document.body.appendChild(ov);
    const v = $('video', ov); let stream, stop = false;
    const done = val => { stop = true; stream?.getTracks().forEach(t => t.stop()); ov.remove(); res(val); };
    $('#scX', ov).onclick = () => done(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw 0;
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      v.srcObject = stream; await v.play();
    } catch { done(null); return toast('دوربین باز نشد. اجازهٔ دوربین را بدهید یا شماره را دستی بنویسید.', 4500); }
    let det = null, zb = null;
    if ('BarcodeDetector' in window) {
      try { const sup = await BarcodeDetector.getSupportedFormats(), f = FORMATS.filter(x => sup.includes(x)); det = f.length ? new BarcodeDetector({ formats: f }) : new BarcodeDetector(); } catch { det = null; }
    }
    if (!det) zb = await loadZx();
    if (!det && !zb) { done(null); return toast('اسکن در این مرورگر ممکن نیست؛ شماره را دستی بنویسید.', 4500); }
    const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
    const tick = async () => {
      if (stop) return;
      try {
        if (det) { const r = await det.detect(v); if (r.length && r[0].rawValue) return done(r[0].rawValue); }
        else if (v.videoWidth) { c.width = v.videoWidth; c.height = v.videoHeight; x.drawImage(v, 0, 0); const t = zb(c); if (t) return done(t); }
      } catch { /* ادامه */ }
      setTimeout(tick, 150);
    };
    tick();
  });
}
