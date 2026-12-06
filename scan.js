// اسکن بارکد با دوربین: BarcodeDetector مرورگر، و در نبودش zbar.js (اختیاری)
import { $, toast } from './core.js';
const FORMATS = ['code_128', 'code_39', 'qr_code', 'data_matrix', 'pdf417'];
const loadZbar = () => new Promise(r => {
  if (window.zbarWasm) return r(window.zbarWasm);
  const s = document.createElement('script'); s.src = 'zbar.js';
  s.onload = () => r(window.zbarWasm || null); s.onerror = () => r(null); document.head.appendChild(s);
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
    if (!det) zb = await loadZbar();
    if (!det && !zb) { done(null); return toast('اسکن در این مرورگر ممکن نیست؛ شماره را دستی بنویسید.', 4500); }
    const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
    const tick = async () => {
      if (stop) return;
      try {
        if (det) { const r = await det.detect(v); if (r.length && r[0].rawValue) return done(r[0].rawValue); }
        else if (v.videoWidth) { c.width = v.videoWidth; c.height = v.videoHeight; x.drawImage(v, 0, 0); const s = await zb.scanImageData(x.getImageData(0, 0, c.width, c.height)); if (s.length) return done(s[0].decode()); }
      } catch { /* ادامه */ }
      setTimeout(tick, 150);
    };
    tick();
  });
}
