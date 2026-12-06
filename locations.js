// مرحله ۲: مکان‌های دو سطحی (محل اصلی ← موقعیت فرعی)
import { registerRoute, addMenu, $, esc, toast, modal, confirmBox } from './core.js';
import { getAll, put, add, del, openDB } from './db.js';
import { offerFile, textBlob } from './files.js';
import { toEn } from './jalali.js';

// ---------- ابزارهای مشترک (مرحله‌های بعد هم استفاده می‌کنند) ----------
export const normName = s => toEn(String(s ?? '')).replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ').trim().toLowerCase();
export const cleanName = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const bySort = (a, b) => (a.sortOrder - b.sortOrder) || (a.id - b.id);
export async function listLocations() { return (await getAll('locations')).sort(bySort); }
export async function listPositions(locId) { return (await getAll('positions')).filter(p => p.locationId === locId).sort(bySort); }
export const getActiveLocations = async () => (await listLocations()).filter(l => l.enabled);
export const getActivePositions = async locId => (await listPositions(locId)).filter(p => p.enabled);

// ---------- ورود تنظیمات مکان‌ها (هماهنگ‌سازی بر اساس نام) ----------
function readConfig(cfg) {
  if (!cfg || cfg.kind !== 'location-config' || !Array.isArray(cfg.locations)) throw new Error('این فایل، فایل تنظیمات مکان‌ها نیست.');
  const seen = new Set(), out = [];
  for (const l of cfg.locations) {
    const name = cleanName(l?.name), k = normName(name); if (!name || seen.has(k)) continue; seen.add(k);
    const ps = [], ps2 = new Set();
    for (const p of (Array.isArray(l.positions) ? l.positions : [])) { const pn = cleanName(p?.name), pk = normName(pn); if (!pn || ps2.has(pk)) continue; ps2.add(pk); ps.push({ name: pn, enabled: p.enabled !== false }); }
    out.push({ name, enabled: l.enabled !== false, positions: ps });
  }
  return out;
}
// خروجی: خلاصه یا null (انصراف). خطا با throw
export async function applyLocationConfig(cfg, { askConfirm = true } = {}) {
  const file = readConfig(cfg), locs = await getAll('locations'), poss = await getAll('positions');
  const S = { newLoc: 0, updLoc: 0, offLoc: 0, newPos: 0, updPos: 0, offPos: 0 };
  const inFile = new Set(file.map(l => normName(l.name)));
  for (const fl of file) {
    const ex = locs.find(l => normName(l.name) === normName(fl.name));
    if (!ex) { S.newLoc++; S.newPos += fl.positions.length; continue; }
    S.updLoc++; const eps = poss.filter(p => p.locationId === ex.id), fk = new Set(fl.positions.map(p => normName(p.name)));
    for (const fp of fl.positions) eps.some(p => normName(p.name) === normName(fp.name)) ? S.updPos++ : S.newPos++;
    S.offPos += eps.filter(p => p.enabled && !fk.has(normName(p.name))).length;
  }
  S.offLoc = locs.filter(l => l.enabled && !inFile.has(normName(l.name))).length;
  if (askConfirm) {
    const ok = await confirmBox('اعمال تنظیمات مکان‌ها', `محل جدید: ${S.newLoc}<br>محل هم‌نام (به‌روزرسانی): ${S.updLoc}<br>موقعیت جدید: ${S.newPos}<br>موقعیت هم‌نام (به‌روزرسانی): ${S.updPos}<br>محل‌هایی که در فایل نیستند و <b>غیرفعال</b> می‌شوند: ${S.offLoc}<br>موقعیت‌هایی که غیرفعال می‌شوند: ${S.offPos}<br><br>هیچ چیز حذف نمی‌شود و تاریخچه تغییر نمی‌کند.`);
    if (!ok) return null;
  }
  const d = await openDB(), tx = d.transaction(['locations', 'positions'], 'readwrite'), L = tx.objectStore('locations'), P = tx.objectStore('positions');
  const syncPos = (locId, eps, fps) => {
    fps.forEach((fp, i) => { const ex = eps.find(p => normName(p.name) === normName(fp.name)); ex ? P.put({ ...ex, enabled: fp.enabled, sortOrder: i }) : P.add({ locationId: locId, name: fp.name, enabled: fp.enabled, sortOrder: i }); });
    const fk = new Set(fps.map(p => normName(p.name)));
    eps.filter(p => !fk.has(normName(p.name))).forEach(p => P.put({ ...p, enabled: false, sortOrder: p.sortOrder + 100000 }));
  };
  file.forEach((fl, i) => {
    const ex = locs.find(l => normName(l.name) === normName(fl.name));
    if (ex) { L.put({ ...ex, enabled: fl.enabled, sortOrder: i }); syncPos(ex.id, poss.filter(p => p.locationId === ex.id), fl.positions); }
    else L.add({ name: fl.name, enabled: fl.enabled, sortOrder: i }).onsuccess = e => syncPos(e.target.result, [], fl.positions);
  });
  locs.filter(l => !inFile.has(normName(l.name))).forEach(l => L.put({ ...l, enabled: false, sortOrder: l.sortOrder + 100000 }));
  await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = tx.onabort = () => rej(tx.error); });
  return S;
}

// ---------- صفحهٔ مدیریت (مدیر) ----------
let curLoc = null;
const askName = (title, init, taken) => modal({
  title, html: `<input id="n" value="${esc(init)}">`,
  onValidate: v => { const n = cleanName(v.n); if (!n) return 'نام را وارد کنید.'; return taken.some(t => normName(t) === normName(n)) ? 'این نام قبلاً وجود دارد.' : ''; }
}).then(r => r.v === 'ok' ? cleanName(r.vals.n) : null);
async function renumber(list) { for (let i = 0; i < list.length; i++) if (list[i].sortOrder !== i) { list[i].sortOrder = i; await put(list[0].locationId !== undefined ? 'positions' : 'locations', list[i]); } }
async function move(list, id, dir) {
  const i = list.findIndex(x => x.id === id), j = i + dir; if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]]; await renumber(list);
}
const btns = (id, i, n, en) => `<div class="row" style="flex-wrap:wrap;margin-top:8px"><button class="btn sec" data-a="up" data-id="${id}" ${i === 0 ? 'disabled' : ''}>▲</button><button class="btn sec" data-a="dn" data-id="${id}" ${i === n - 1 ? 'disabled' : ''}>▼</button><button class="btn sec" data-a="ren" data-id="${id}">ویرایش نام</button><button class="btn sec" data-a="tog" data-id="${id}">${en ? 'غیرفعال کن' : 'فعال کن'}</button><button class="btn sec" data-a="del" data-id="${id}">حذف</button></div>`;

async function draw(el) {
  if (curLoc === null) {
    const locs = await listLocations(), poss = await getAll('positions');
    el.innerHTML = `<div class="row"><button class="btn" id="addL">+ محل جدید</button><button class="btn sec" id="exp">خروجی برای اپراتورها</button></div>
      <p class="muted">محل اصلی مثل «پارکینگ سالن نو»؛ موقعیت فرعی مثل «K17» داخل هر محل.</p>`
      + (locs.length ? '' : '<div class="card">هنوز محلی تعریف نشده است.</div>')
      + locs.map((l, i) => `<div class="card" style="${l.enabled ? '' : 'opacity:.6'}"><b>${esc(l.name)}</b> ${l.enabled ? '' : '<span class="muted">(غیرفعال)</span>'}<div class="muted">${poss.filter(p => p.locationId === l.id).length} موقعیت</div>
        <button class="btn" style="margin-top:8px" data-a="open" data-id="${l.id}">موقعیت‌ها</button>${btns(l.id, i, locs.length, l.enabled)}</div>`).join('');
    $('#addL', el).onclick = async () => { const n = await askName('نام محل جدید', '', locs.map(l => l.name)); if (n) { await add('locations', { name: n, enabled: true, sortOrder: locs.length }); draw(el); } };
    $('#exp', el).onclick = async () => {
      const ps = await getAll('positions');
      const cfg = { schemaVersion: 1, kind: 'location-config', exportedAt: Date.now(), locations: locs.map(l => ({ name: l.name, enabled: l.enabled, positions: ps.filter(p => p.locationId === l.id).sort(bySort).map(p => ({ name: p.name, enabled: p.enabled })) })) };
      await offerFile('فایل تنظیمات مکان‌ها', `bamneshin-locations-${new Date().toISOString().slice(0, 10)}.json`, textBlob(JSON.stringify(cfg, null, 2)));
    };
    el.onclick = async e => {
      const b = e.target.closest('[data-a]'); if (!b) return; const id = +b.dataset.id, l = locs.find(x => x.id === id);
      if (b.dataset.a === 'open') { curLoc = id; return draw(el); }
      if (b.dataset.a === 'up' || b.dataset.a === 'dn') await move(locs, id, b.dataset.a === 'up' ? -1 : 1);
      if (b.dataset.a === 'tog') await put('locations', { ...l, enabled: !l.enabled });
      if (b.dataset.a === 'ren') { const n = await askName('ویرایش نام محل', l.name, locs.filter(x => x.id !== id).map(x => x.name)); if (n) await put('locations', { ...l, name: n }); }
      if (b.dataset.a === 'del') {
        const sub = poss.filter(p => p.locationId === id), used = (await getAll('movements')).filter(m => m.primaryLocationId === id).length;
        const ok = await confirmBox('حذف محل «' + esc(l.name) + '»', `این محل ${sub.length} موقعیت فرعی دارد و ${used} ثبت قبلی به آن مربوط است.<br>تاریخچهٔ ثبت‌ها تغییر <b>نمی‌کند</b> (نام در هر ثبت ذخیره شده).<br><b>پیشنهاد: به‌جای حذف، «غیرفعال» کنید.</b>`);
        if (ok) { for (const p of sub) await del('positions', p.id); await del('locations', id); toast('حذف شد'); }
      }
      draw(el);
    };
  } else {
    const l = (await getAll('locations')).find(x => x.id === curLoc); if (!l) { curLoc = null; return draw(el); }
    const ps = await listPositions(curLoc);
    el.innerHTML = `<div class="row"><button class="btn sec" id="back">← بازگشت</button><button class="btn" id="addP">+ موقعیت</button></div><h2 style="color:var(--od)">${esc(l.name)}</h2>
      <div class="card"><label>افزودن دسته‌جمعی (جداکننده: خط جدید , ، ; ؛)</label><textarea id="bulk" rows="3" placeholder="K17, K18, K19"></textarea><button class="btn" id="bulkGo" style="margin-top:8px">افزودن</button></div>`
      + (ps.length ? '' : '<div class="card">این محل موقعیت فرعی ندارد (ثبت بدون موقعیت فرعی هم ممکن است).</div>')
      + ps.map((p, i) => `<div class="card" style="${p.enabled ? '' : 'opacity:.6'}"><b>${esc(p.name)}</b> ${p.enabled ? '' : '<span class="muted">(غیرفعال)</span>'}${btns(p.id, i, ps.length, p.enabled)}</div>`).join('');
    $('#back', el).onclick = () => { curLoc = null; draw(el); };
    $('#addP', el).onclick = async () => { const n = await askName('نام موقعیت جدید', '', ps.map(p => p.name)); if (n) { await add('positions', { locationId: curLoc, name: n, enabled: true, sortOrder: ps.length }); draw(el); } };
    $('#bulkGo', el).onclick = async () => {
      const names = [], seen = new Set(ps.map(p => normName(p.name)));
      for (const s of $('#bulk', el).value.split(/[\n,،;؛]+/)) { const n = cleanName(s), k = normName(n); if (n && !seen.has(k)) { seen.add(k); names.push(n); } }
      if (!names.length) return toast('مورد جدیدی پیدا نشد');
      let o = ps.length; for (const n of names) await add('positions', { locationId: curLoc, name: n, enabled: true, sortOrder: o++ });
      toast(names.length + ' موقعیت اضافه شد'); draw(el);
    };
    el.onclick = async e => {
      const b = e.target.closest('[data-a]'); if (!b) return; const id = +b.dataset.id, p = ps.find(x => x.id === id);
      if (b.dataset.a === 'up' || b.dataset.a === 'dn') await move(ps, id, b.dataset.a === 'up' ? -1 : 1);
      if (b.dataset.a === 'tog') await put('positions', { ...p, enabled: !p.enabled });
      if (b.dataset.a === 'ren') { const n = await askName('ویرایش نام موقعیت', p.name, ps.filter(x => x.id !== id).map(x => x.name)); if (n) await put('positions', { ...p, name: n }); }
      if (b.dataset.a === 'del') {
        const used = (await getAll('movements')).filter(m => m.secondaryLocationId === id).length;
        if (await confirmBox('حذف موقعیت «' + esc(p.name) + '»', `${used} ثبت قبلی به این موقعیت مربوط است و تاریخچه تغییر <b>نمی‌کند</b>.<br><b>پیشنهاد: به‌جای حذف، «غیرفعال» کنید.</b>`)) { await del('positions', id); toast('حذف شد'); }
      }
      draw(el);
    };
  }
}
registerRoute('locations', { title: 'مدیریت مکان‌ها', admin: true, render: el => { curLoc = null; return draw(el); } });
addMenu({ label: 'مدیریت مکان‌ها', route: 'locations', admin: true, order: 10 });
