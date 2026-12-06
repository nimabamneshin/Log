// مرحله ۶: پشتیبان‌گیری و بازیابی کامل (مدیر)
import { registerRoute, addMenu, routes, $, esc, toast, modal, confirmBox } from './core.js';
import { getAll, getSetting, setSetting, openDB } from './db.js';
import { readText, offerFile, textBlob } from './files.js';
import { fmtDateTime, versionStamp, toFa } from './jalali.js';
const TABLES = ['vehicles', 'movements', 'operators', 'targets', 'locations', 'positions', 'importBatches'];
const KEEP = ['target_list_version', 'target_list_imported_at'];           // رمز مدیر و شناسهٔ دستگاه عمداً در پشتیبان نیست
const NAMES = { vehicles: 'خودروها', movements: 'ثبت‌ها', operators: 'اپراتورها', targets: 'لیست هدف', locations: 'محل‌های اصلی', positions: 'موقعیت‌های فرعی', importBatches: 'سابقهٔ ورود فایل' };
export async function buildBackup() {
  const o = { schemaVersion: 1, format: 'bamneshin-backup', createdAt: Date.now(), dbVersion: 2 };
  for (const t of TABLES) o[t] = await getAll(t);
  o.settings = {}; for (const k of KEEP) { const v = await getSetting(k); if (v !== null) o.settings[k] = v; }
  return o;
}
function validate(o) {
  if (!o || o.format !== 'bamneshin-backup') return 'این فایل، پشتیبان بام‌نشین نیست.';
  if (o.schemaVersion !== 1) return 'نسخهٔ این پشتیبان پشتیبانی نمی‌شود.';
  for (const t of TABLES) if (!Array.isArray(o[t])) return `بخش «${NAMES[t]}» در فایل نیست.`;
  const lid = new Set(o.locations.map(l => l.id)); if (o.positions.some(p => !lid.has(p.locationId))) return 'فایل ناسازگار است: موقعیتی بدون محل اصلی دارد.';
  const vins = new Set(); for (const v of o.vehicles) { if (!v.vin || vins.has(v.vin)) return 'فایل ناسازگار است: شاسی تکراری یا خالی در خودروها.'; vins.add(v.vin); }
  if (o.movements.some(m => !m.id || !m.vin)) return 'فایل ناسازگار است: ثبت ناقص دارد.';
  if (o.targets.some(t => !t.vin)) return 'فایل ناسازگار است: لیست هدف ناقص است.';
  return '';
}
async function restore(o) {
  const snaps = await getSetting('safety_snapshots', []);                  // اگر نسخهٔ ایمنی ساخته نشود، اینجا خطا می‌دهد و بازیابی انجام نمی‌شود
  snaps.unshift({ at: Date.now(), data: await buildBackup() });
  await setSetting('safety_snapshots', snaps.slice(0, 3));
  const d = await openDB(), tx = d.transaction([...TABLES, 'settings'], 'readwrite');
  for (const t of TABLES) { const s = tx.objectStore(t); s.clear(); o[t].forEach(r => s.put(r)); }
  const S = tx.objectStore('settings'); for (const k of KEEP) (o.settings && k in o.settings) ? S.put({ key: k, value: o.settings[k] }) : S.delete(k);
  await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = tx.onabort = () => rej(tx.error || new Error('تراکنش لغو شد')); });
}
registerRoute('admin-backup', {
  title: 'پشتیبان‌گیری و بازیابی', admin: true,
  render: async el => {
    const last = await getSetting('last_backup_at'), snaps = await getSetting('safety_snapshots', []);
    el.innerHTML = `<div class="card"><b>آخرین پشتیبان:</b> ${last ? fmtDateTime(last) : '<b style="color:#C62828">هرگز گرفته نشده</b>'}
      <p class="muted">توصیه: هر روز یک پشتیبان بگیرید و فایل را جایی غیر از همین گوشی هم نگه دارید.</p><button class="btn" id="mk" style="width:100%">ساخت پشتیبان کامل</button></div>
      <div class="card"><b>بازیابی (جایگزینی کامل)</b><p class="muted">تمام اطلاعات فعلی با محتوای فایل عوض می‌شود. قبل از آن خودکار یک نسخهٔ ایمنی ساخته می‌شود.</p><input type="file" id="rf" accept=".json"></div>
      <div class="card"><button class="btn sec" id="undo" ${snaps.length ? '' : 'disabled'} style="width:100%">برگرداندن به وضعیت قبل از آخرین بازیابی</button>${snaps.length ? `<p class="muted">نسخهٔ ایمنی: ${fmtDateTime(snaps[0].at)}</p>` : ''}</div>`;
    $('#mk', el).onclick = async () => {
      const o = await buildBackup(); await setSetting('last_backup_at', Date.now());
      await offerFile('پشتیبان کامل', `bamneshin-backup-${versionStamp()}.json`, textBlob(JSON.stringify(o))); routes['admin-backup'].render(el);
    };
    $('#rf', el).onchange = async e => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      let o; try { o = JSON.parse(await readText(f)); } catch { return toast('فایل JSON معتبر نیست.', 4000); }
      const err = validate(o); if (err) return modal({ title: 'فایل رد شد', html: `<p>${esc(err)}</p>`, buttons: [{ label: 'باشه', value: 'ok', primary: true }] });
      const cur = {}; for (const t of TABLES) cur[t] = (await getAll(t)).length;
      const r = await modal({
        title: 'بازیابی پشتیبان', html: `<p class="muted">تاریخ ساخت فایل: ${o.createdAt ? fmtDateTime(o.createdAt) : '—'}</p><table style="width:100%;font-size:14px"><tr><th></th><th>فعلی</th><th>فایل</th></tr>${TABLES.map(t => `<tr><td>${NAMES[t]}</td><td>${toFa(cur[t])}</td><td><b>${toFa(o[t].length)}</b></td></tr>`).join('')}</table>
          <p><b>همهٔ اطلاعات فعلی جایگزین می‌شود.</b> برای ادامه، کلمهٔ «بازیابی» را بنویسید:</p><input id="w">`,
        onValidate: v => (v.w.trim() === 'بازیابی' ? '' : 'کلمهٔ «بازیابی» را درست بنویسید.')
      });
      if (r.v !== 'ok') return;
      try { await restore(o); toast('بازیابی انجام شد', 3500); routes['admin-backup'].render(el); } catch (er) { toast('بازیابی انجام نشد و اطلاعات فعلی دست‌نخورده ماند: ' + (er.message || ''), 6000); }
    };
    $('#undo', el).onclick = async () => {
      if (!(await confirmBox('برگرداندن', 'اطلاعات فعلی با نسخهٔ ایمنی قبل از آخرین بازیابی جایگزین می‌شود. ادامه می‌دهید؟'))) return;
      try { await restore(snaps[0].data); toast('برگردانده شد', 3500); routes['admin-backup'].render(el); } catch (er) { toast('انجام نشد: ' + (er.message || ''), 6000); }
    };
  }
});
addMenu({ label: 'پشتیبان‌گیری و بازیابی', route: 'admin-backup', admin: true, order: 50 });
// یادآور روی صفحهٔ اصلی: اگر ثبتی هست و ۳ روز یا بیشتر پشتیبان نگرفته‌اند
const homeRender = routes.home?.render;
if (homeRender) routes.home.render = async el => {
  await homeRender(el);
  const n = (await getAll('movements')).length, last = await getSetting('last_backup_at', 0);
  if (n && (Date.now() - last) > 3 * 86400000) el.insertAdjacentHTML('beforeend', '<div class="card" style="background:#FFF3E0">چند روز است پشتیبان کامل نگرفته‌اید. از منو (بخش مدیر) «پشتیبان‌گیری و بازیابی» را بزنید.</div>');
};
