(function(){
'use strict';
const $ = id => document.getElementById(id);
if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

/* ---------- IndexedDB ---------- */
let dbp;
function db(){
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open('mi-lector', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('books', {keyPath:'id'});
      r.result.createObjectStore('files');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn){
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => res(out && out.result !== undefined ? out.result : undefined);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
const allBooks = () => tx('books','readonly', s => s.getAll());
const getBook  = id => tx('books','readonly', s => s.get(id));
const putBook  = b  => tx('books','readwrite', s => s.put(b));
const getFile  = id => tx('files','readonly', s => s.get(id));
async function delBook(id){
  await tx('books','readwrite', s => s.delete(id));
  await tx('files','readwrite', s => s.delete(id));
}
async function saveNew(meta, buf){
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(['books','files'], 'readwrite');
    t.objectStore('files').put(buf, meta.id);
    t.objectStore('books').put(meta);
    t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}

/* ---------- Utilidades ---------- */
function esc(s){ return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
let stTimer;
function status(msg, ms){
  const el = $('status');
  clearTimeout(stTimer);
  if (!msg){ el.classList.add('hidden'); return; }
  el.textContent = msg; el.classList.remove('hidden');
  if (ms) stTimer = setTimeout(() => el.classList.add('hidden'), ms);
}
function loadPdf(buf){
  return pdfjsLib.getDocument({data: new Uint8Array(buf.slice(0))}).promise;
}
async function makeCover(pdf){
  const page = await pdf.getPage(1);
  const vp0 = page.getViewport({scale:1});
  const scale = 240 / vp0.width;
  const vp = page.getViewport({scale});
  const c = document.createElement('canvas');
  c.width = vp.width; c.height = vp.height;
  await page.render({canvasContext:c.getContext('2d'), viewport:vp}).promise;
  return c.toDataURL('image/jpeg', .7);
}

/* ---------- Biblioteca ---------- */
async function renderLibrary(){
  let books = [];
  try { books = await allBooks(); } catch(e){ status('No se pudo acceder al almacenamiento del navegador.', 4000); }
  books.sort((a,b) => (b.last||0) - (a.last||0));
  const grid = $('grid'), cont = $('continueBox');
  cont.innerHTML = '';
  const reading = books.find(b => b.last && b.page >= 1);
  if (reading){
    const pct = Math.round(reading.page / reading.pages * 100);
    cont.innerHTML = `<div class="continue">
      <img src="${reading.cover||''}" alt="">
      <div class="info"><small>Continuar leyendo</small><strong>${esc(reading.name)}</strong>
      <small>Página ${reading.page} de ${reading.pages} · ${pct}%</small>
      <div class="bar"><i style="width:${pct}%"></i></div></div>
      <button class="primary" data-open="${reading.id}">Continuar</button></div>`;
  }
  $('libTitle').classList.toggle('hidden', !books.length);
  if (!books.length){
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1">Aún no tienes libros.<br>Pulsa <b>＋ Añadir PDF</b> o arrastra un archivo aquí.</div>`;
    return;
  }
  grid.innerHTML = books.map(b => {
    const pct = Math.round(b.page / b.pages * 100);
    return `<div class="card" data-open="${b.id}">
      <div class="cover">${b.cover ? `<img src="${b.cover}" alt="">` : '📖'}</div>
      <div class="meta"><div class="name">${esc(b.name)}</div>
        <div class="sub"><span>${b.page}/${b.pages} · ${pct}%</span>
        <button class="del" data-del="${b.id}" title="Eliminar">🗑</button></div>
        <div class="bar"><i style="width:${pct}%"></i></div></div></div>`;
  }).join('');
}

document.addEventListener('click', e => {
  const del = e.target.closest('[data-del]');
  if (del){
    e.stopPropagation();
    if (confirm('¿Eliminar este libro de la biblioteca?')) delBook(del.dataset.del).then(renderLibrary);
    return;
  }
  const op = e.target.closest('[data-open]');
  if (op) openBook(op.dataset.open);
});

async function addFiles(files){
  const list = [...files].filter(f => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name));
  if (!list.length){ status('Selecciona un archivo PDF.', 3000); return; }
  if (!window.pdfjsLib){ status('No se pudo cargar el motor de PDF (revisa tu conexión).', 5000); return; }
  for (const f of list){
    try {
      status('Procesando «' + f.name.replace(/\.pdf$/i,'') + '»…');
      const buf = await f.arrayBuffer();
      const pdf = await loadPdf(buf);
      let cover = '';
      try { cover = await makeCover(pdf); } catch(_){}
      const meta = {
        id: 'b' + Date.now() + Math.random().toString(36).slice(2,6),
        name: f.name.replace(/\.pdf$/i,''), pages: pdf.numPages, page: 1,
        cover, added: Date.now(), last: 0, size: f.size
      };
      await saveNew(meta, buf);
      pdf.destroy();
    } catch(err){
      console.error(err);
      status('No se pudo añadir «' + f.name + '». ¿Está dañado o protegido con contraseña?', 5000);
      await new Promise(r => setTimeout(r, 1500));
    }
  }
  status('');
  renderLibrary();
}
$('addBtn').onclick = () => $('file').click();
$('file').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
['dragenter','dragover'].forEach(ev => window.addEventListener(ev, e => { e.preventDefault(); document.body.classList.add('drag'); }));
['dragleave','drop'].forEach(ev => window.addEventListener(ev, e => { e.preventDefault(); document.body.classList.remove('drag'); }));
window.addEventListener('drop', e => { if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });

/* ---------- Lector ---------- */
let book = null, pdf = null, cur = 1, zoom = 1, renderTask = null, token = 0, pageCache = null;
const stage = $('stage');

async function openBook(id){
  try {
    status('Abriendo…');
    book = await getBook(id);
    const buf = await getFile(id);
    if (!book || !buf) throw new Error('missing');
    pdf = await loadPdf(buf);
    cur = Math.min(Math.max(1, book.page || 1), pdf.numPages);
    zoom = 1;
    $('library').classList.add('hidden');
    $('reader').classList.remove('hidden');
    $('rTitle').textContent = book.name;
    $('pgIn').max = pdf.numPages;
    $('pgTot').textContent = '/ ' + pdf.numPages;
    status('');
    await show(cur);
  } catch(err){
    console.error(err);
    status('No se pudo abrir el libro.', 4000);
  }
}

async function show(n){
  cur = Math.min(Math.max(1, n), pdf.numPages);
  const my = ++token;
  if (renderTask){ try { renderTask.cancel(); } catch(_){} }
  $('pgIn').value = cur;
  $('pill').textContent = cur + ' / ' + pdf.numPages;
  $('prev').disabled = cur <= 1;
  $('next').disabled = cur >= pdf.numPages;
  $('rBar').style.width = (cur / pdf.numPages * 100) + '%';
  saveProgress();
  try {
    const page = await pdf.getPage(cur);
    if (my !== token) return;
    const vp0 = page.getViewport({scale:1});
    const availW = stage.clientWidth - 24, availH = stage.clientHeight - 24;
    const fit = Math.min(availW / vp0.width, availH / vp0.height);
    const scale = fit * zoom;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const vp = page.getViewport({scale: scale * dpr});
    const c = document.createElement('canvas');
    c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
    c.style.width = Math.floor(vp0.width * scale) + 'px';
    c.style.height = Math.floor(vp0.height * scale) + 'px';
    renderTask = page.render({canvasContext:c.getContext('2d'), viewport:vp});
    await renderTask.promise;
    if (my !== token) return;
    stage.replaceChildren(c);
    stage.scrollTo(0, 0);
    // Precarga de la siguiente página para pasar más rápido
    if (cur < pdf.numPages) pdf.getPage(cur + 1).catch(() => {});
  } catch(err){
    if (err && err.name === 'RenderingCancelledException') return;
    console.error(err);
  }
}

function saveProgress(){
  if (!book) return;
  book.page = cur; book.last = Date.now();
  putBook(book).catch(() => {});
}

async function closeBook(){
  if (document.body.classList.contains('fs')) await toggleFs();
  token++;
  if (renderTask){ try { renderTask.cancel(); } catch(_){} }
  if (pdf){ try { pdf.destroy(); } catch(_){} }
  pdf = null; book = null;
  stage.replaceChildren();
  $('reader').classList.add('hidden');
  $('library').classList.remove('hidden');
  await renderLibrary();
}

$('backBtn').onclick = closeBook;
$('prev').onclick = () => show(cur - 1);
$('next').onclick = () => show(cur + 1);
$('pgIn').onchange = e => { const v = parseInt(e.target.value, 10); show(isNaN(v) ? cur : v); e.target.blur(); };
$('zIn').onclick  = () => { zoom = Math.min(4, +(zoom + .25).toFixed(2)); show(cur); };
$('zOut').onclick = () => { zoom = Math.max(1, +(zoom - .25).toFixed(2)); show(cur); };
$('invBtn').onclick = () => stage.classList.toggle('invert');

/* Pantalla completa: usa la API del navegador si existe y, además, oculta la interfaz */
function setFs(on){
  if (on === document.body.classList.contains('fs')) return;
  document.body.classList.toggle('fs', on);
  document.body.classList.remove('ui');
  setTimeout(() => { if (pdf) show(cur); }, 150);
}
async function toggleFs(){
  const on = !document.body.classList.contains('fs');
  const el = document.documentElement;
  try {
    if (on){
      if (el.requestFullscreen) await el.requestFullscreen();
      else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    } else if (document.fullscreenElement || document.webkitFullscreenElement){
      if (document.exitFullscreen) await document.exitFullscreen();
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    }
  } catch(_){}
  setFs(on);
}
function syncFs(){
  if (!document.fullscreenElement && !document.webkitFullscreenElement) setFs(false);
}
document.addEventListener('fullscreenchange', syncFs);
document.addEventListener('webkitfullscreenchange', syncFs);
$('fsBtn').onclick = toggleFs;
$('pill').onclick = () => document.body.classList.add('ui');

document.addEventListener('keydown', e => {
  if (!pdf || e.target.tagName === 'INPUT') return;
  if (['ArrowRight','PageDown',' '].includes(e.key)){ e.preventDefault(); show(cur + 1); }
  else if (['ArrowLeft','PageUp'].includes(e.key)){ e.preventDefault(); show(cur - 1); }
  else if (e.key === 'Escape') { document.body.classList.contains('fs') ? toggleFs() : closeBook(); }
  else if (e.key === 'f' || e.key === 'F') toggleFs();
});

// Tocar los lados de la página (sin zoom) o deslizar para cambiar de página
stage.addEventListener('click', e => {
  if (!pdf || zoom > 1) return;
  const r = stage.getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
  if (x < .25) show(cur - 1); else if (x > .75) show(cur + 1);
  else if (document.body.classList.contains('fs')) document.body.classList.toggle('ui');
});
let tx0 = null, ty0 = null;
stage.addEventListener('touchstart', e => { tx0 = e.touches[0].clientX; ty0 = e.touches[0].clientY; }, {passive:true});
stage.addEventListener('touchend', e => {
  if (tx0 === null || zoom > 1) return;
  const dx = e.changedTouches[0].clientX - tx0, dy = e.changedTouches[0].clientY - ty0;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) show(cur + (dx < 0 ? 1 : -1));
  tx0 = null;
}, {passive:true});

let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (pdf) show(cur); }, 250); });
window.addEventListener('pagehide', saveProgress);

renderLibrary();
})();
