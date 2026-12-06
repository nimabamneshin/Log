// مرحله ۴: ورود فایل‌های اپراتورها (JSON) و لیست هدف (Excel/CSV/JSON) با نگاشت ستون
import { registerRoute, addMenu, $, esc, toast, modal, confirmBox } from './core.js';
import { getAll, getSetting, openDB } from './db.js';
import { readText, readBuffer, offerFile, textBlob } from './files.js';
import { normalizeVin, vinValid, parseType, parseTargetObject, confirmAndApplyTargets } from './targets.js';
import { normName, allLocations, allPositions } from './locations.js';
import { registerFileHandler } from './support.js';
import { fmtDateTime, versionStamp } from './jalali.js';

// ---------- خواندن Excel/CSV ----------
const loadXlsx = () => new Promise(r => {
  if (window.XLSX) return r(window.XLSX);
  const s = document.createElement('script'); s.src = 'xlsx.full.min.js';
  s.onload = () => r(window.XLSX || null); s.onerror = () => r(null); document.head.appendChild(s);
});
export async function readRows(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (ext === 'xlsx' || ext === 'xls') {
    const X = await loadXlsx(); if (!X) throw new Error('کتابخانهٔ Excel (xlsx.full.min.js) در پروژه نیست. طبق راهنما آن را آپلود کنید.');
    const wb = X.read(await readBuffer(file), { type: 'array' });           // فقط برگهٔ اول
    return X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' }).map(r => r.map(c => String(c ?? '').trim()));
  }
  return (await readText(file)).split(/\r?\n/).filter(l => l.trim()).map(l => l.split(/[,;،\t]/).map(c => c.trim().replace(/^"|"$/g, '')));
}
export function autoColumns(rows) {
  const w = Math.max(0, ...rows.slice(0, 50).map(r => r.length)), h = (rows[0] || []).map(c => String(c).toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک'));
  let vinCol = h.findIndex(c => /vin|chassis|شاسی/.test(c)), typeCol = h.findIndex(c => /type|نوع/.test(c));
  const hasHeader = vinCol >= 0;
  if (vinCol < 0) { let best = 0; for (let c = 0; c < w; c++) { const n = rows.slice(0, 500).filter(r => normalizeVin(r[c]).length === 17).length; if (n > best) { best = n; vinCol = c; } } }
  if (typeCol < 0) { let best = 0; for (let c = 0; c < w; c++) { if (c === vinCol) continue; const n = rows.slice(0, 200).filter(r => parseType(r[c])).length; if (n > best) { best = n; typeCol = c; } } }
  return { vinCol, typeCol, hasHeader, width: w };
}
export function rowsToTargets(rows, { vinCol, typeCol, hasHeader }) {
  const seen = new Set(), vehicles = []; let duplicate = 0, invalid = 0;
  for (const r of hasHeader ? rows.slice(1) : rows) {
    const vin = normalizeVin(r[vinCol]); if (!vinValid(vin)) { invalid++; continue; }
    if (seen.has(vin)) { duplicate++; continue; } seen.add(vin); vehicles.push({ vin, type: typeCol >= 0 ? parseType(r[typeCol]) : null });
  }
  return { vehicles, duplicate, invalid };
}
async function importTargetFile(file, { mapping }) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (ext === 'json') { const o = JSON.parse(await readText(file)); return confirmAndApplyTargets(parseTargetObject(o), { fileName: file.name }); }
  const rows = await readRows(file); if (!rows.length) throw new Error('فایل خالی است.');
  const a = autoColumns(rows); let cfg = { vinCol: a.vinCol, typeCol: a.typeCol, hasHeader: a.hasHeader }, version;
  if (mapping) {
    const lab = c => { const n = (rows[a.hasHeader ? 1 : 0] || [])[c] || '', t = rows[0][c] || ''; return `ستون ${c + 1}: ${esc(a.hasHeader ? t : n).slice(0, 30)}`; };
    const opts = (none, sel) => (none ? `<option value="-1" ${sel < 0 ? 'selected' : ''}>— ندارد —</option>` : '') + Array.from({ length: a.width }, (_, c) => `<option value="${c}" ${c === sel ? 'selected' : ''}>${lab(c)}</option>`).join('');
    const r = await modal({
      title: 'نگاشت ستون‌ها', html: `<label>ستون شاسی</label><select id="vc">${opts(false, a.vinCol)}</select><label>ستون نوع خودرو (اختیاری)</label><select id="tc">${opts(true, a.typeCol)}</select>
        <label>ردیف اول عنوان است؟</label><select id="hh"><option value="1" ${a.hasHeader ? 'selected' : ''}>بله</option><option value="0" ${a.hasHeader ? '' : 'selected'}>خیر</option></select>
        <label>شناسهٔ نسخهٔ لیست</label><input id="ver" class="ltr" value="${versionStamp()}">`,
      onValidate: v => (v.vc === '' ? 'ستون شاسی را انتخاب کنید.' : '')
    });
    if (r.v !== 'ok') return false;
    cfg = { vinCol: +r.vals.vc, typeCol: +r.vals.tc, hasHeader: r.vals.hh === '1' }; version = r.vals.ver.trim() || undefined;
  }
  return confirmAndApplyTargets(rowsToTargets(rows, cfg), { fileName: file.name, version });
}
// اپراتور: Excel با تشخیص خودکار ستون‌ها
registerFileHandler('xlsx', f => importTargetFile(f, { mapping: false }).then(ok => ok && toast('لیست هدف بارگذاری شد')).catch(e => toast(e.message, 5000)));
registerFileHandler('xls', f => importTargetFile(f, { mapping: false }).then(ok => ok && toast('لیست هدف بارگذاری شد')).catch(e => toast(e.message, 5000)));

// ---------- ورود فایل اپراتورها ----------
const TYPES = ['shahin', 'quick'];
async function importOperatorFiles(files) {
  const results = [];
  for (const file of files) {
    const st = { name: file.name, total: 0, newRec: 0, dup: 0, invalid: 0, newVeh: 0, oldVeh: 0, error: '' };
    try {
      let o; try { o = JSON.parse(await readText(file)); } catch { throw new Error('فایل JSON معتبر نیست.'); }
      if (o.format !== 'bamneshin-operator-export') throw new Error('این فایل، فایل ثبت‌های اپراتور نیست.');
      if (o.schemaVersion !== 1) throw new Error('نسخهٔ فایل پشتیبانی نمی‌شود.');
      if (!Array.isArray(o.movements)) throw new Error('فهرست ثبت‌ها در فایل نیست.');
      const [movs, vehs] = await Promise.all([getAll('movements'), getAll('vehicles')]), locs = allLocations(), poss = allPositions();
      const ids = new Set(movs.map(m => m.id)), vmap = new Map(vehs.map(v => [v.vin, v.id])), fresh = [], vtype = new Map(), seenVin = new Set();
      for (const r of o.movements) {
        st.total++;
        const vin = normalizeVin(r?.vin), ts = Number(r?.timestamp);
        if (!r || typeof r.id !== 'string' || !r.id || !vinValid(vin) || !TYPES.includes(r.vehicleType) || typeof r.primaryLocation !== 'string' || !r.primaryLocation.trim() || !Number.isFinite(ts) || ts <= 0 || !(r.operatorId || o.operatorId)) { st.invalid++; continue; }
        if (!seenVin.has(vin)) { seenVin.add(vin); vmap.has(vin) ? st.oldVeh++ : st.newVeh++; }
        if (ids.has(r.id)) { st.dup++; continue; } ids.add(r.id);
        const pl = locs.find(l => normName(l.name) === normName(r.primaryLocation)), sn = String(r.secondaryLocation || ''), ps = pl && sn ? poss.find(p => p.locationId === pl.id && normName(p.name) === normName(sn)) : null;
        fresh.push({ id: r.id, vin, vehicleType: r.vehicleType, primaryLocationId: pl ? pl.id : null, primaryLocationName: r.primaryLocation, secondaryLocationId: ps ? ps.id : null, secondaryLocationName: sn, notes: String(r.notes || ''), timestamp: ts, operatorId: String(r.operatorId || o.operatorId), inTargetList: !!r.inTargetList });
        if (!vtype.has(vin) || ts >= vtype.get(vin).ts) vtype.set(vin, { ts, t: r.vehicleType });
      }
      st.newRec = fresh.length;
      const nm = String(o.operatorName || '').trim(), exOp = (await getAll('operators')).find(x => x.id === String(o.operatorId));
      const d = await openDB(), tx = d.transaction(['importBatches', 'vehicles', 'movements', 'operators'], 'readwrite');
      const done = new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = tx.onabort = () => rej(tx.error); });
      const batch = { kind: 'operator-json', sourceFileName: file.name, importedAt: Date.now(), sourceOperatorId: o.operatorId || null, totalRecords: st.total, newRecords: st.newRec, duplicateRecords: st.dup, invalidRecords: st.invalid, newVehicles: st.newVeh, existingVehicles: st.oldVeh, targetListVersion: o.targetListVersion || null };
      const newVins = [...vtype.keys()].filter(v => !vmap.has(v));
      // نام فقط از فایلِ جدیدتر به‌روز می‌شود؛ ورود فایل قدیمی، نام قبلی را برنمی‌گرداند
      if (o.operatorId && (nm || !exOp) && (!exOp || (o.exportedAt || 0) >= (exOp.nameAt || 0))) tx.objectStore('operators').put({ id: String(o.operatorId), displayName: nm || exOp?.displayName || '', nameAt: o.exportedAt || Date.now() });
      tx.objectStore('importBatches').add(batch).onsuccess = e => {
        const bid = e.target.result, M = tx.objectStore('movements');
        const addMovs = () => fresh.forEach(m => M.add({ ...m, vehicleId: vmap.get(m.vin), sourceBatchId: bid }));
        let left = newVins.length; if (!left) return addMovs();
        newVins.forEach(vin => tx.objectStore('vehicles').add({ vin, vehicleType: vtype.get(vin).t }).onsuccess = ev => { vmap.set(vin, ev.target.result); if (--left === 0) addMovs(); });
      };
      await done;
    } catch (e) { st.error = e.message || 'خطا'; }
    results.push(st);
  }
  return results;
}
const statHtml = s => `<div class="card"><b class="ltr" style="display:block">${esc(s.name)}</b>` + (s.error ? `<div class="err">${esc(s.error)}</div>`
  : `کل رکوردها: ${s.total} — <b>جدید: ${s.newRec}</b> — تکراری: ${s.dup} — نامعتبر: ${s.invalid}<br>خودروی جدید: ${s.newVeh} — خودرویی که قبلاً بود: ${s.oldVeh}`) + '</div>';
registerRoute('import-operators', {
  title: 'ورود فایل اپراتورها', admin: true,
  render: async el => {
    const draw = async (res = []) => {
      const b = (await getAll('importBatches')).filter(x => x.kind === 'operator-json').sort((a, c) => c.importedAt - a.importedAt);
      el.innerHTML = `<div class="card"><label>فایل‌های JSON اپراتورها (چند فایل همزمان)</label><input type="file" id="f" accept=".json" multiple></div><div id="res">${res.map(statHtml).join('')}</div>
        <h3 style="color:var(--od)">سابقهٔ ورود فایل‌ها</h3>` + (b.length ? `<div style="overflow-x:auto"><table style="border-collapse:collapse;min-width:100%;font-size:14px"><tr style="background:var(--ol)"><th>فایل</th><th>زمان</th><th>اپراتور</th><th>کل</th><th>جدید</th><th>تکراری</th><th>نامعتبر</th><th>خودروی جدید</th></tr>`
        + b.map(x => `<tr style="border-bottom:1px solid #eee"><td class="ltr">${esc(x.sourceFileName)}</td><td>${fmtDateTime(x.importedAt)}</td><td class="ltr">${esc(x.sourceOperatorId || '')}</td><td>${x.totalRecords}</td><td>${x.newRecords}</td><td>${x.duplicateRecords}</td><td>${x.invalidRecords}</td><td>${x.newVehicles}</td></tr>`).join('') + '</table></div>' : '<div class="muted">هنوز فایلی وارد نشده است.</div>');
      $('#f', el).onchange = async e => { const fs = [...e.target.files]; if (!fs.length) return; draw(await importOperatorFiles(fs)); };
    };
    draw();
  }
});

// ---------- لیست هدف (مدیر) ----------
registerRoute('targets', {
  title: 'لیست هدف', admin: true,
  render: async el => {
    const ver = await getSetting('target_list_version'), at = await getSetting('target_list_imported_at'), n = (await getAll('targets')).length;
    el.innerHTML = `<div class="card">${ver ? `نسخهٔ فعلی: <b class="ltr">${esc(ver)}</b><br>تعداد خودرو: <b>${n}</b><br><span class="muted">${at ? fmtDateTime(at) : ''}</span>` : 'هنوز لیست هدفی بارگذاری نشده است.'}</div>
      <div class="card"><label>بارگذاری لیست (Excel، CSV، TXT یا JSON)</label><input type="file" id="f" accept=".xlsx,.xls,.csv,.txt,.json"><p class="muted">لیست جدید، لیست قبلی را کامل جایگزین می‌کند.</p></div>
      <button class="btn" id="out" ${n ? '' : 'disabled'}>ذخیره / ارسال فایل لیست برای اپراتورها</button>`;
    $('#f', el).onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { if (await importTargetFile(f, { mapping: true })) { toast('لیست هدف بارگذاری شد'); location.reload(); } } catch (err) { toast(err.message || 'فایل خوانده نشد.', 5000); } };
    $('#out', el).onclick = async () => {
      const t = await getAll('targets'), o = { schemaVersion: 1, kind: 'target-list', version: ver, vehicles: t.map(x => ({ vin: x.vin, type: x.vehicleType || null })) };
      await offerFile('فایل لیست هدف', `bamneshin-targets-${ver}.json`, textBlob(JSON.stringify(o)));
    };
  }
});
addMenu({ label: 'لیست هدف', route: 'targets', admin: true, order: 15 });
addMenu({ label: 'ورود فایل اپراتورها', route: 'import-operators', admin: true, order: 20 });
