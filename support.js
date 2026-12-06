// صفحهٔ «پشتیبان» اپراتور: بارگذاری فایل (لیست هدف / مکان‌ها) و خروجی ثبت‌های این دستگاه
import { registerRoute, $, esc, toast, modal } from './core.js';
import { getSetting, getAll } from './db.js';
import { readText, offerFile, textBlob } from './files.js';
import { applyLocationConfig } from './locations.js';
import { parseTargetText, parseTargetObject, confirmAndApplyTargets } from './targets.js';
import { versionStamp } from './jalali.js';
const handlers = {};
export const registerFileHandler = (ext, fn) => { handlers[ext] = fn; };   // مرحله ۴ برای xlsx
const info = (t, m) => modal({ title: t, html: `<p>${m}</p>`, buttons: [{ label: 'باشه', value: 'ok', primary: true }] });
async function processFile(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (handlers[ext]) return handlers[ext](file);
  if (ext === 'xlsx' || ext === 'xls') return info('Excel', 'خواندن Excel در مرحلهٔ ۴ اضافه می‌شود.');
  const text = await readText(file); let o = null; try { o = JSON.parse(text); } catch { /* متنی */ }
  if (o) {
    if (o.kind === 'location-config') { const S = await applyLocationConfig(o); if (S) toast('تنظیمات مکان‌ها اعمال شد'); return; }
    if (o.kind === 'target-list') { if (await confirmAndApplyTargets(parseTargetObject(o), { fileName: file.name })) toast('لیست هدف بارگذاری شد'); return; }
    if (o.format === 'bamneshin-backup') return info('پشتیبان کامل', 'بازیابی پشتیبان کامل فقط از بخش مدیر انجام می‌شود.');
    if (o.format === 'bamneshin-operator-export') return info('فایل اپراتور', 'فایل ثبت‌های اپراتورها را مدیر وارد می‌کند، نه اپراتور.');
    return info('فایل ناشناخته', 'این فایل برای برنامه شناخته‌شده نیست.');
  }
  if (await confirmAndApplyTargets(parseTargetText(text), { fileName: file.name })) toast('لیست هدف بارگذاری شد');
}
export async function buildOperatorExport() {
  const id = await getSetting('device_operator_id'), name = await getSetting('device_operator_name', '');
  const mv = (await getAll('movements')).filter(m => m.operatorId === id).sort((a, b) => a.timestamp - b.timestamp);
  const o = { schemaVersion: 1, format: 'bamneshin-operator-export', exportedAt: Date.now(), operatorId: id, operatorName: name, targetListVersion: await getSetting('target_list_version', ''), recordCount: mv.length,
    movements: mv.map(m => ({ id: m.id, vin: m.vin, vehicleType: m.vehicleType, primaryLocation: m.primaryLocationName, secondaryLocation: m.secondaryLocationName || '', notes: m.notes || '', timestamp: m.timestamp, operatorId: m.operatorId, inTargetList: !!m.inTargetList })) };
  return { id, o };
}
registerRoute('backup', {
  title: 'پشتیبان',
  render: async el => {
    const { id, o } = await buildOperatorExport();
    el.innerHTML = `<div class="card"><b>بارگذاری فایل لیست اهداف / مکان‌ها</b><p class="muted">فایلی که مدیر فرستاده را انتخاب کنید (نوعش خودکار تشخیص داده می‌شود).</p>
      <input type="file" id="f" accept=".json,.csv,.txt,.xlsx,.xls"></div>
      <div class="card"><b>اطلاعات ثبت‌شده</b><p>تعداد ثبت‌های این دستگاه: <b>${o.recordCount}</b></p>
      <button class="btn" id="out" ${o.recordCount ? '' : 'disabled'}>ذخیره / ارسال فایل برای مدیر</button></div>`;
    $('#f', el).onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { await processFile(f); } catch (err) { info('خطا', esc(err.message || 'فایل خوانده نشد.')); } };
    $('#out', el).onclick = () => offerFile('فایل ثبت‌های این دستگاه', `bamneshin-${id}-${versionStamp().slice(0, 8)}.json`, textBlob(JSON.stringify(o, null, 2)));
  }
});
