// 인물 사진 모핑 v5 — 화면 동작
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var STORE = 'babyMorph_v1:';

  var state = {
    photos: [], sel: -1, tool: 'points', tab: 'edit',
    hold: 1, trans: 1, faceScale: 0.22, W: 1920, H: 1080,
    playing: false, time: 0, exporting: false, cancel: false
  };
  var nextId = 1;
  function aspect() { return state.W / state.H; }

  // ---------- 저장/복원 ----------
  function keyOf(p) { return STORE + p.name + '|' + p.size; }
  function save(p) {
    try {
      localStorage.setItem(keyOf(p), JSON.stringify({ pts: p.pts, crop: p.crop, mode: p.mode, cropManual: p.cropManual, aspect: aspect() }));
    } catch (e) { /* 저장 공간 부족 등은 무시 */ }
  }
  function restore(p) {
    try {
      var raw = localStorage.getItem(keyOf(p));
      if (!raw) return;
      var d = JSON.parse(raw);
      p.pts = d.pts || [];
      p.mode = d.mode || 'auto';
      p.cropManual = !!d.cropManual;
      if (d.crop && Math.abs((d.aspect || 0) - aspect()) < 0.01) p.crop = d.crop;
    } catch (e) { /* 손상된 값은 무시 */ }
  }

  // ---------- 사진 불러오기 ----------
  async function addFiles(files) {
    var list = Array.from(files).filter(function (f) { return f.type.indexOf('image/') === 0 || /\.(jpe?g|png|webp|bmp|gif)$/i.test(f.name); });
    if (!list.length) return;
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      try {
        var bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
        var p = { id: nextId++, name: f.name, size: f.size, bitmap: bmp, pts: [], mode: 'auto', cropManual: false, crop: null };
        p.crop = Morph.coverCrop(bmp.width, bmp.height, aspect());
        restore(p);
        if (!p.cropManual && p.pts.length === 3) p.crop = Morph.faceCrop(p.pts, aspect(), state.faceScale, p.bitmap.width, p.bitmap.height);
        state.photos.push(p);
      } catch (e) { alert(f.name + ' 파일을 열 수 없어요.'); }
    }
    state.photos.sort(function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }); });
    if (state.sel < 0) state.sel = 0;
    Morph.clearCache();
    renderList(); selectPhoto(state.sel); updateTotals();
  }

  $('fileInput').addEventListener('change', function (e) { addFiles(e.target.files); e.target.value = ''; });
  var listPanel = document.querySelector('.list-panel');
  ['dragenter', 'dragover'].forEach(function (ev) {
    document.addEventListener(ev, function (e) { e.preventDefault(); listPanel.classList.add('drag'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    document.addEventListener(ev, function (e) { e.preventDefault(); if (ev === 'drop' || e.target === document.documentElement) listPanel.classList.remove('drag'); });
  });
  document.addEventListener('drop', function (e) { listPanel.classList.remove('drag'); if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files); });

  $('clearBtn').addEventListener('click', function () {
    if (!state.photos.length || !confirm('불러온 사진을 목록에서 모두 지울까요? (원본 파일은 그대로예요)')) return;
    state.photos = []; state.sel = -1; Morph.clearCache(); renderList(); selectPhoto(-1); updateTotals();
  });

  $('sortBtn').addEventListener('click', function () {
    if (state.photos.length < 2) return;
    var cur = state.photos[state.sel];
    state.photos.sort(function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }); });
    state.sel = Math.max(0, state.photos.indexOf(cur));
    Morph.clearCache(); renderList(); selectPhoto(state.sel); updateTotals();
  });

  // ---------- 목록 ----------
  function statusOf(p) {
    if (p.mode === 'dissolve') return { cls: 'dissolve', text: '디졸브' };
    if (p.pts.length === 3) return { cls: 'morph', text: p.cropManual ? '모핑 · 직접' : '모핑 · 점 3/3' };
    return { cls: 'pending', text: '점 ' + p.pts.length + '/3 · 디졸브' };
  }

  function renderList() {
    var ol = $('photoList');
    ol.textContent = '';
    $('dropHint').hidden = state.photos.length > 0;
    $('countLabel').textContent = '사진 ' + state.photos.length + '장';
    state.photos.forEach(function (p, i) {
      var li = document.createElement('li');
      if (i === state.sel) li.className = 'sel';
      var num = document.createElement('span'); num.className = 'num'; num.textContent = i + 1;
      var th = document.createElement('canvas'); th.width = 112; th.height = 80;
      var g = th.getContext('2d');
      var c = Morph.coverCrop(p.bitmap.width, p.bitmap.height, 112 / 80);
      g.drawImage(p.bitmap, c.x, c.y, c.w, c.h, 0, 0, 112, 80);
      var info = document.createElement('div');
      var nm = document.createElement('div'); nm.className = 'name'; nm.textContent = p.name; nm.title = p.name;
      var st = statusOf(p);
      var bd = document.createElement('span'); bd.className = 'badge ' + st.cls; bd.textContent = st.text;
      info.appendChild(nm); info.appendChild(bd);
      var btns = document.createElement('div'); btns.className = 'row-btns';
      [['▲', -1, '위로'], ['▼', 1, '아래로'], ['✕', 0, '목록에서 빼기']].forEach(function (b) {
        var bt = document.createElement('button'); bt.textContent = b[0]; bt.title = b[2];
        bt.addEventListener('click', function (e) { e.stopPropagation(); rowAction(i, b[1]); });
        btns.appendChild(bt);
      });
      li.appendChild(num); li.appendChild(th); li.appendChild(info); li.appendChild(btns);
      li.addEventListener('click', function () { selectPhoto(i); });
      ol.appendChild(li);
    });
  }

  function rowAction(i, dir) {
    var arr = state.photos;
    if (dir === 0) {
      arr.splice(i, 1);
      if (state.sel >= arr.length) state.sel = arr.length - 1;
    } else {
      var j = i + dir;
      if (j < 0 || j >= arr.length) return;
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
      if (state.sel === i) state.sel = j; else if (state.sel === j) state.sel = i;
    }
    renderList(); selectPhoto(state.sel); updateTotals();
  }

  function selectPhoto(i) {
    state.sel = i;
    Array.from($('photoList').children).forEach(function (li, k) { li.classList.toggle('sel', k === i); });
    var p = state.photos[i];
    if (p) {
      $('modeSelect').value = p.mode;
      $('photoInfo').textContent = (i + 1) + '번 · ' + p.name + ' (' + p.bitmap.width + '×' + p.bitmap.height + ')';
      var li = $('photoList').children[i];
      if (li) li.scrollIntoView({ block: 'nearest' });
      if (state.tab === 'preview') { jumpPreviewToSel(); updateTime(); drawPreview(); }
    } else {
      $('photoInfo').textContent = '사진을 선택하세요.';
    }
    drawEditor();
  }

  function refreshRow(i) {
    var li = $('photoList').children[i];
    var p = state.photos[i];
    if (!li || !p) return;
    var st = statusOf(p), bd = li.querySelector('.badge');
    bd.className = 'badge ' + st.cls; bd.textContent = st.text;
  }

  // ---------- 편집 캔버스 ----------
  var ec = $('editCanvas'), eg = ec.getContext('2d');
  var view = { s: 1, ox: 0, oy: 0 };
  var drag = null;
  var PT_NAMES = ['화면 왼쪽 눈', '화면 오른쪽 눈', '입 가운데'];
  var PT_COLORS = ['#3d8bff', '#3d8bff', '#ff6b6b'];

  function fitEditor() {
    var stage = ec.parentElement;
    var w = Math.max(200, stage.clientWidth), h = Math.max(200, stage.clientHeight);
    var dpr = window.devicePixelRatio || 1;
    ec.width = Math.round(w * dpr); ec.height = Math.round(h * dpr);
    ec.style.width = w + 'px'; ec.style.height = h + 'px';
  }

  function drawEditor() {
    fitEditor();
    var W = ec.width, H = ec.height, dpr = window.devicePixelRatio || 1;
    eg.setTransform(1, 0, 0, 1, 0, 0);
    eg.fillStyle = '#1d1d1b'; eg.fillRect(0, 0, W, H);
    var p = state.photos[state.sel];
    updateHint(); updateCropState();
    if (!p) return;
    var bw = p.bitmap.width, bh = p.bitmap.height, pad = 20 * dpr;
    var s = Math.min((W - pad * 2) / bw, (H - pad * 2) / bh);
    view = { s: s, ox: (W - bw * s) / 2, oy: (H - bh * s) / 2, dpr: dpr };
    eg.drawImage(p.bitmap, view.ox, view.oy, bw * s, bh * s);

    // 잘리는 바깥 영역 어둡게
    var c = p.crop, cx = view.ox + c.x * s, cy = view.oy + c.y * s, cw = c.w * s, ch = c.h * s;
    eg.save();
    eg.fillStyle = 'rgba(0,0,0,0.55)';
    eg.beginPath(); eg.rect(0, 0, W, H); eg.rect(cx, cy, cw, ch); eg.fill('evenodd');
    eg.strokeStyle = '#ffd54a';
    eg.lineWidth = 2 * dpr;
    eg.strokeRect(cx, cy, cw, ch);
    eg.fillStyle = '#ffd54a';
    [[cx, cy], [cx + cw, cy], [cx, cy + ch], [cx + cw, cy + ch]].forEach(function (q) {
      eg.fillRect(q[0] - 6 * dpr, q[1] - 6 * dpr, 12 * dpr, 12 * dpr);
    });
    eg.restore();

    // 얼굴 점
    p.pts.forEach(function (pt, k) {
      var x = view.ox + pt.x * s, y = view.oy + pt.y * s;
      eg.beginPath(); eg.arc(x, y, 7 * dpr, 0, Math.PI * 2);
      eg.fillStyle = PT_COLORS[k]; eg.fill();
      eg.lineWidth = 2 * dpr; eg.strokeStyle = '#fff'; eg.stroke();
      eg.font = (12 * dpr) + 'px sans-serif'; eg.fillStyle = '#fff';
      eg.fillText(['L', 'R', '입'][k], x + 10 * dpr, y - 8 * dpr);
    });
  }

  function updateCropState() {
    var p = state.photos[state.sel], el = $('cropState');
    if (!p) { el.textContent = ''; el.className = 'chip'; return; }
    if (p.cropManual) { el.textContent = '직접 조절'; el.className = 'chip manual'; }
    else if (p.pts.length === 3) { el.textContent = '자동 맞춤'; el.className = 'chip auto'; }
    else { el.textContent = '기본 (점 없음)'; el.className = 'chip'; }
  }

  function updateHint() {
    var p = state.photos[state.sel], h = '';
    if (!p) h = '사진을 불러오세요.';
    else {
      h = p.pts.length < 3 ? (p.pts.length + 1) + '번째 점: ' + PT_NAMES[p.pts.length] + '을(를) 클릭하세요. '
        : '점 3개 완료. 점을 끌어서 위치를 고칠 수 있어요. ';
      h += '노란 사각형은 끌어서 옮기고, 모서리나 마우스 휠로 크기를 바꿔요. 사각형 안쪽만 영상에 나오고, 건드리면 이 사진만 직접 조절로 바뀌어요.';
    }
    $('editHint').textContent = h;
  }

  function toImg(e) {
    var r = ec.getBoundingClientRect(), dpr = view.dpr || 1;
    var x = (e.clientX - r.left) * dpr, y = (e.clientY - r.top) * dpr;
    return { cx: x, cy: y, x: (x - view.ox) / view.s, y: (y - view.oy) / view.s };
  }

  function photoChanged(p) {
    save(p); Morph.clearCache(); refreshRow(state.sel); drawEditor();
  }

  function hitTest(p, m) {
    var hit = 14 * (view.dpr || 1) / view.s;
    for (var k = 0; k < p.pts.length; k++) {
      if (Math.hypot(p.pts[k].x - m.x, p.pts[k].y - m.y) < hit) return { kind: 'pt', k: k };
    }
    var c = p.crop, corners = [[c.x, c.y], [c.x + c.w, c.y], [c.x, c.y + c.h], [c.x + c.w, c.y + c.h]];
    for (var j = 0; j < 4; j++) {
      if (Math.hypot(corners[j][0] - m.x, corners[j][1] - m.y) < hit * 1.3) return { kind: 'resize', j: j, ax: corners[3 - j][0], ay: corners[3 - j][1] };
    }
    if (m.x >= c.x && m.x <= c.x + c.w && m.y >= c.y && m.y <= c.y + c.h) return { kind: 'inside' };
    return { kind: 'outside' };
  }
  function addPoint(p, m) {
    if (p.pts.length >= 3) return;
    p.pts.push({ x: m.x, y: m.y });
    if (p.pts.length === 3 && !p.cropManual) p.crop = Morph.faceCrop(p.pts, aspect(), state.faceScale, p.bitmap.width, p.bitmap.height);
    photoChanged(p); updateTotals();
  }

  ec.addEventListener('pointerdown', function (e) {
    var p = state.photos[state.sel];
    if (!p) return;
    var m = toImg(e), h = hitTest(p, m);
    ec.setPointerCapture(e.pointerId);
    if (h.kind === 'pt') { drag = { kind: 'pt', k: h.k }; }
    else if (h.kind === 'resize') { drag = { kind: 'resize', ax: h.ax, ay: h.ay }; }
    else if (h.kind === 'inside') {
      // 클릭이면 점 찍기, 끌면 사각형 이동
      drag = { kind: 'press', sx: e.clientX, sy: e.clientY, dx: m.x - p.crop.x, dy: m.y - p.crop.y, m: m };
    } else { addPoint(p, m); }
  });
  ec.addEventListener('pointermove', function (e) {
    var p = state.photos[state.sel];
    if (!p) return;
    var m = toImg(e);
    if (!drag) {
      var h = hitTest(p, m);
      ec.style.cursor = h.kind === 'pt' ? 'grab' : h.kind === 'resize' ? (h.j === 0 || h.j === 3 ? 'nwse-resize' : 'nesw-resize')
        : h.kind === 'inside' ? (p.pts.length < 3 ? 'crosshair' : 'move') : (p.pts.length < 3 ? 'crosshair' : 'default');
      return;
    }
    if (drag.kind === 'press' && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 4) drag.kind = 'move';
    if (drag.kind === 'pt') { p.pts[drag.k] = { x: m.x, y: m.y }; drawEditor(); }
    else if (drag.kind === 'move') {
      p.crop = Morph.clampCrop({ x: m.x - drag.dx, y: m.y - drag.dy, w: p.crop.w, h: p.crop.h }, p.bitmap.width, p.bitmap.height);
      p.cropManual = true; drawEditor();
    }
    else if (drag.kind === 'resize') {
      var w = Math.max(20, Math.abs(m.x - drag.ax), Math.abs(m.y - drag.ay) * aspect());
      var hh = w / aspect();
      p.crop = Morph.clampCrop({ x: m.x < drag.ax ? drag.ax - w : drag.ax, y: m.y < drag.ay ? drag.ay - hh : drag.ay, w: w, h: hh }, p.bitmap.width, p.bitmap.height);
      p.cropManual = true; drawEditor();
    }
  });
  function endDrag() {
    if (!drag) return;
    var p = state.photos[state.sel], d = drag;
    drag = null;
    if (d.kind === 'press') { addPoint(p, d.m); return; }
    if (d.kind === 'pt' && p.pts.length === 3 && !p.cropManual) p.crop = Morph.faceCrop(p.pts, aspect(), state.faceScale, p.bitmap.width, p.bitmap.height);
    photoChanged(p);
  }
  ec.addEventListener('pointerup', endDrag);
  ec.addEventListener('pointercancel', endDrag);
  ec.addEventListener('wheel', function (e) {
    var p = state.photos[state.sel];
    if (!p) return;
    e.preventDefault();
    var f = e.deltaY > 0 ? 1.06 : 1 / 1.06, c = p.crop;
    var cx = c.x + c.w / 2, cy = c.y + c.h / 2, w = Math.max(20, c.w * f), h = w / aspect();
    p.crop = Morph.clampCrop({ x: cx - w / 2, y: cy - h / 2, w: w, h: h }, p.bitmap.width, p.bitmap.height);
    p.cropManual = true;
    clearTimeout(ec._wt); drawEditor();
    ec._wt = setTimeout(function () { photoChanged(p); }, 200);
  }, { passive: false });

  $('resetPtsBtn').addEventListener('click', function () {
    var p = state.photos[state.sel]; if (!p) return;
    p.pts = [];
    photoChanged(p); updateTotals();
  });
  $('faceFitBtn').addEventListener('click', function () {
    var p = state.photos[state.sel]; if (!p) return;
    if (p.pts.length < 3) { alert('자동 맞춤은 눈 2개와 입, 점 3개를 찍은 뒤에 쓸 수 있어요.'); return; }
    p.crop = Morph.faceCrop(p.pts, aspect(), state.faceScale, p.bitmap.width, p.bitmap.height); p.cropManual = false; photoChanged(p);
  });
  $('fullCropBtn').addEventListener('click', function () {
    var p = state.photos[state.sel]; if (!p) return;
    p.crop = Morph.coverCrop(p.bitmap.width, p.bitmap.height, aspect()); p.cropManual = true; photoChanged(p);
  });
  $('prevBtn').addEventListener('click', function () { if (state.sel > 0) selectPhoto(state.sel - 1); });
  $('nextBtn').addEventListener('click', function () { if (state.sel < state.photos.length - 1) selectPhoto(state.sel + 1); });
  document.addEventListener('keydown', function (e) {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || state.tab !== 'edit') return;
    if (e.key === 'ArrowDown' || e.key === 'PageDown') { e.preventDefault(); $('nextBtn').click(); }
    if (e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); $('prevBtn').click(); }
  });

  $('modeSelect').addEventListener('change', function (e) {
    var p = state.photos[state.sel]; if (!p) return;
    p.mode = e.target.value; save(p); refreshRow(state.sel);
  });

  // ---------- 전체 설정 ----------
  function fmtSec(v) { return Number(v).toFixed(1) + '초'; }
  $('hold').addEventListener('input', function (e) { state.hold = +e.target.value; $('holdVal').textContent = fmtSec(state.hold); updateTotals(); });
  $('trans').addEventListener('input', function (e) { state.trans = +e.target.value; $('transVal').textContent = fmtSec(state.trans); updateTotals(); });
  $('faceScale').addEventListener('input', function (e) {
    state.faceScale = +e.target.value / 100; $('faceVal').textContent = e.target.value + '%';
  });
  $('faceScale').addEventListener('change', function () { applyFaceFitAll(false); });
  $('fitAllBtn').addEventListener('click', function () { applyFaceFitAll(true); });
  function applyFaceFitAll(force) {
    state.photos.forEach(function (p) {
      if (p.pts.length === 3 && (force || !p.cropManual)) {
        p.crop = Morph.faceCrop(p.pts, aspect(), state.faceScale, p.bitmap.width, p.bitmap.height); p.cropManual = false; save(p);
      }
    });
    Morph.clearCache(); drawEditor();
  }
  $('resSelect').addEventListener('change', function (e) {
    var wh = e.target.value.split('x');
    var oldAspect = aspect();
    state.W = +wh[0]; state.H = +wh[1];
    if (Math.abs(oldAspect - aspect()) > 0.01) {
      state.photos.forEach(function (p) {
        if (p.pts.length === 3 && !p.cropManual) p.crop = Morph.faceCrop(p.pts, aspect(), state.faceScale, p.bitmap.width, p.bitmap.height);
        else {
          var c = p.crop, cx = c.x + c.w / 2, cy = c.y + c.h / 2, w = c.w, h = w / aspect();
          if (h > c.h) { h = c.h; w = h * aspect(); }
          p.crop = Morph.clampCrop({ x: cx - w / 2, y: cy - h / 2, w: w, h: h }, p.bitmap.width, p.bitmap.height);
        }
        save(p);
      });
    }
    Morph.clearCache(); drawEditor(); sizePreview(); updateTotals();
  });

  function total() { return Morph.totalDuration(state.photos.length, state.hold, state.trans); }
  function updateTotals() {
    var t = total();
    var morphCount = state.photos.filter(Morph.canMorph).length;
    $('totalInfo').textContent = '총 길이 ' + t.toFixed(1) + '초 · 모핑 사진 ' + morphCount + '장 / 전체 ' + state.photos.length + '장';
    updateTime();
  }

  // ---------- 미리보기 ----------
  var pc = $('previewCanvas'), pg = pc.getContext('2d');
  function sizePreview() {
    var s = Math.min(1, 960 / Math.max(state.W, state.H));
    pc.width = Math.round(state.W * s); pc.height = Math.round(state.H * s);
    drawPreview();
  }
  function drawPreview() {
    if (state.tab !== 'preview') return;
    Morph.renderAt(pg, state.photos, state.time, state.hold, state.trans, pc.width, pc.height);
  }
  function fmtTime(t) {
    var m = Math.floor(t / 60), s = t - m * 60;
    return String(m).padStart(2, '0') + ':' + s.toFixed(1).padStart(4, '0');
  }
  function updateTime() {
    var T = total();
    if (state.time > T) state.time = T;
    $('timeLabel').textContent = fmtTime(state.time) + ' / ' + fmtTime(T);
    $('seek').value = T ? Math.round(state.time / T * 1000) : 0;
  }
  $('seek').addEventListener('input', function (e) { state.time = total() * e.target.value / 1000; updateTime(); drawPreview(); });
  var lastTs = 0;
  function loop(ts) {
    if (!state.playing) return;
    var dt = lastTs ? (ts - lastTs) / 1000 : 0; lastTs = ts;
    state.time += dt;
    if (state.time >= total()) { state.time = total(); setPlaying(false); }
    updateTime(); drawPreview();
    if (state.playing) requestAnimationFrame(loop);
  }
  function setPlaying(on) {
    state.playing = on && state.photos.length > 0;
    $('playBtn').textContent = state.playing ? '일시정지' : '재생';
    if (state.playing) {
      if (state.time >= total()) state.time = 0;
      lastTs = 0; requestAnimationFrame(loop);
    }
  }
  // 선택한 사진 바로 앞 전환부터 보이도록 미리보기 위치를 옮긴다
  function jumpPreviewToSel() {
    if (state.sel < 0) return;
    setPlaying(false);
    state.time = Math.max(0, state.sel * (state.hold + state.trans) - state.trans);
  }
  $('playBtn').addEventListener('click', function () { setPlaying(!state.playing); });

  document.querySelectorAll('.tab').forEach(function (b) {
    b.addEventListener('click', function () {
      state.tab = b.dataset.tab;
      document.querySelectorAll('.tab').forEach(function (x) { x.classList.toggle('active', x === b); });
      $('editView').hidden = state.tab !== 'edit';
      $('previewView').hidden = state.tab !== 'preview';
      $('editTools').style.visibility = state.tab === 'edit' ? 'visible' : 'hidden';
      if (state.tab === 'preview') {
        jumpPreviewToSel();
        sizePreview(); updateTime();
      } else { setPlaying(false); drawEditor(); }
    });
  });

  window.addEventListener('resize', function () { if (state.tab === 'edit') drawEditor(); });

  // ---------- 영상 저장 ----------
  $('exportBtn').addEventListener('click', async function () {
    if (state.photos.length < 2) { alert('사진을 2장 이상 불러와 주세요.'); return; }
    if (state.exporting) return;
    var pending = state.photos.filter(function (p) { return p.mode !== 'dissolve' && p.pts.length > 0 && p.pts.length < 3; }).length;
    if (pending && !confirm('점을 3개 다 찍지 않은 사진이 ' + pending + '장 있어요. 이 사진들은 디졸브로 넘어가요. 계속할까요?')) return;
    setPlaying(false);
    state.exporting = true; state.cancel = false;
    $('exportOverlay').hidden = false; $('exportTitle').textContent = '영상 만드는 중';
    $('exportBar').style.width = '0%'; $('exportText').textContent = '0%';
    $('cancelExportBtn').textContent = '취소';
    try {
      var res = await Exporter.exportVideo({
        width: state.W, height: state.H, fps: 30, duration: total(), baseName: 'baby_morph',
        drawFrame: function (ctx, t, W, H) { Morph.renderAt(ctx, state.photos, t, state.hold, state.trans, W, H); },
        onProgress: function (r) {
          var pct = Math.round(r * 100);
          $('exportBar').style.width = pct + '%'; $('exportText').textContent = pct + '%';
        },
        isCancelled: function () { return state.cancel; }
      });
      Morph.clearCache();
      if (!res) { $('exportOverlay').hidden = true; return; }
      var url = URL.createObjectURL(res.blob);
      var a = document.createElement('a'); a.href = url; a.download = res.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
      $('exportTitle').textContent = '저장 완료';
      $('exportText').textContent = res.name + ' (' + (res.blob.size / 1048576).toFixed(1) + 'MB)' +
        (res.format === 'webm' ? ' — 이 브라우저는 MP4를 지원하지 않아 WebM으로 저장했어요.' : '');
      $('cancelExportBtn').textContent = '닫기';
    } catch (err) {
      $('exportTitle').textContent = '저장 실패';
      $('exportText').textContent = String(err && err.message || err);
      $('cancelExportBtn').textContent = '닫기';
    } finally {
      state.exporting = false;
    }
  });
  $('cancelExportBtn').addEventListener('click', function () {
    if (state.exporting) state.cancel = true; else $('exportOverlay').hidden = true;
  });

  // 테스트·디버그용 접근점
  window.__morphApp = { state: state, addFiles: addFiles, selectPhoto: selectPhoto };

  selectPhoto(-1);
})();
