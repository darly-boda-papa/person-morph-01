// 모핑 엔진: 자르기 → 기본 프레임, 얼굴 점 기반 삼각형 변형, 디졸브
(function (global) {
  'use strict';

  // ---------- 자르기 ----------
  // crop: {x, y, w, h} 원본 이미지 좌표. 비율은 출력 비율과 같음.
  function coverCrop(imgW, imgH, aspect) {
    var w = imgW, h = imgW / aspect;
    if (h > imgH) { h = imgH; w = imgH * aspect; }
    return { x: (imgW - w) / 2, y: (imgH - h) / 2, w: w, h: h };
  }

  // 눈 중심이 화면 (0.5, eyeY)에 오고, 눈 사이 거리가 화면 너비의 faceScale이 되도록 자르기
  function faceCrop(pts, aspect, faceScale, imgW, imgH) {
    var L = pts[0], R = pts[1];
    var ex = (L.x + R.x) / 2, ey = (L.y + R.y) / 2;
    var eyeDist = Math.hypot(R.x - L.x, R.y - L.y) || 1;
    var w = eyeDist / faceScale, h = w / aspect;
    var c = { x: ex - w * 0.5, y: ey - h * 0.42, w: w, h: h };
    return imgW ? clampCrop(c, imgW, imgH) : c;
  }

  // 자르기 영역이 사진 밖으로 나가 검은 여백이 생기지 않도록 안쪽으로 맞춤
  function clampCrop(c, imgW, imgH) {
    var w = c.w, h = c.h, cx = c.x + w / 2, cy = c.y + h / 2;
    var k = Math.min(1, imgW / w, imgH / h);
    w *= k; h *= k;
    var x = Math.min(Math.max(cx - w / 2, 0), imgW - w);
    var y = Math.min(Math.max(cy - h / 2, 0), imgH - h);
    return { x: x, y: y, w: w, h: h };
  }

  // 원본 좌표 → 출력 좌표
  function toOut(p, crop, W, H) {
    return { x: (p.x - crop.x) / crop.w * W, y: (p.y - crop.y) / crop.h * H };
  }

  // ---------- 기본 프레임 캐시 ----------
  var cache = new Map();
  var CACHE_MAX = 6;
  function baseFrame(photo, W, H) {
    var c = photo.crop;
    var key = photo.id + '|' + W + 'x' + H + '|' + [c.x, c.y, c.w, c.h].map(function (v) { return v.toFixed(2); }).join(',');
    if (cache.has(key)) {
      var hit = cache.get(key); cache.delete(key); cache.set(key, hit); return hit;
    }
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var g = cv.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    g.imageSmoothingQuality = 'high';
    g.drawImage(photo.bitmap, c.x, c.y, c.w, c.h, 0, 0, W, H);
    cache.set(key, cv);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return cv;
  }
  function clearCache() { cache.clear(); }

  // ---------- 특징점 확장 ----------
  function facePoints(pts, crop, W, H) {
    var L = toOut(pts[0], crop, W, H), R = toOut(pts[1], crop, W, H), M = toOut(pts[2], crop, W, H);
    var E = { x: (L.x + R.x) / 2, y: (L.y + R.y) / 2 };
    var v = { x: M.x - E.x, y: M.y - E.y };
    var u = { x: R.x - L.x, y: R.y - L.y };
    function p(base, a, b) { return { x: base.x + v.x * a + u.x * b, y: base.y + v.y * a + u.y * b }; }
    return [L, R, M,
      p(E, -1.0, 0),        // 이마
      p(M, 0.7, 0),         // 턱
      p(L, 0.9, -0.35),     // 왼쪽 볼
      p(R, 0.9, 0.35),      // 오른쪽 볼
      p(L, -0.1, -0.7),     // 왼쪽 관자놀이
      p(R, -0.1, 0.7)];     // 오른쪽 관자놀이
  }
  function borderPoints(W, H) {
    return [{ x: 0, y: 0 }, { x: W / 2, y: 0 }, { x: W, y: 0 }, { x: W, y: H / 2 },
      { x: W, y: H }, { x: W / 2, y: H }, { x: 0, y: H }, { x: 0, y: H / 2 }];
  }
  function clampPts(arr, W, H) {
    var m = 2;
    return arr.map(function (p) { return { x: Math.min(W - m, Math.max(m, p.x)), y: Math.min(H - m, Math.max(m, p.y)) }; });
  }

  // ---------- 들로네 삼각분할 (Bowyer-Watson) ----------
  function delaunay(pts) {
    var n = pts.length, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    pts.forEach(function (p) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); });
    var d = Math.max(maxX - minX, maxY - minY) * 20, cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    var all = pts.concat([{ x: cx - d, y: cy - d }, { x: cx + d, y: cy - d }, { x: cx, y: cy + d }]);
    function circ(t) {
      var a = all[t[0]], b = all[t[1]], c = all[t[2]];
      var D = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
      if (Math.abs(D) < 1e-9) return { x: 0, y: 0, r: Infinity };
      var a2 = a.x * a.x + a.y * a.y, b2 = b.x * b.x + b.y * b.y, c2 = c.x * c.x + c.y * c.y;
      var x = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / D;
      var y = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / D;
      return { x: x, y: y, r: (x - a.x) * (x - a.x) + (y - a.y) * (y - a.y) };
    }
    var tris = [[n, n + 1, n + 2]];
    tris[0].c = circ(tris[0]);
    for (var i = 0; i < n; i++) {
      var p = all[i], bad = [], keep = [];
      tris.forEach(function (t) {
        var dx = p.x - t.c.x, dy = p.y - t.c.y;
        (dx * dx + dy * dy <= t.c.r + 1e-6 ? bad : keep).push(t);
      });
      var edges = [];
      bad.forEach(function (t) {
        [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]].forEach(function (e) {
          var shared = bad.some(function (o) {
            return o !== t && [[o[0], o[1]], [o[1], o[2]], [o[2], o[0]]].some(function (f) {
              return (f[0] === e[0] && f[1] === e[1]) || (f[0] === e[1] && f[1] === e[0]);
            });
          });
          if (!shared) edges.push(e);
        });
      });
      tris = keep;
      edges.forEach(function (e) { var t = [e[0], e[1], i]; t.c = circ(t); tris.push(t); });
    }
    return tris.filter(function (t) { return t[0] < n && t[1] < n && t[2] < n; })
      .map(function (t) { return [t[0], t[1], t[2]]; });
  }

  // ---------- 삼각형 변형 그리기 ----------
  function drawTri(ctx, img, s0, s1, s2, d0, d1, d2) {
    var den = s0.x * (s1.y - s2.y) + s1.x * (s2.y - s0.y) + s2.x * (s0.y - s1.y);
    if (Math.abs(den) < 1e-6) return;
    var a = (d0.x * (s1.y - s2.y) + d1.x * (s2.y - s0.y) + d2.x * (s0.y - s1.y)) / den;
    var c = (d0.x * (s2.x - s1.x) + d1.x * (s0.x - s2.x) + d2.x * (s1.x - s0.x)) / den;
    var e = (d0.x * (s1.x * s2.y - s2.x * s1.y) + d1.x * (s2.x * s0.y - s0.x * s2.y) + d2.x * (s0.x * s1.y - s1.x * s0.y)) / den;
    var b = (d0.y * (s1.y - s2.y) + d1.y * (s2.y - s0.y) + d2.y * (s0.y - s1.y)) / den;
    var d = (d0.y * (s2.x - s1.x) + d1.y * (s0.x - s2.x) + d2.y * (s1.x - s0.x)) / den;
    var f = (d0.y * (s1.x * s2.y - s2.x * s1.y) + d1.y * (s2.x * s0.y - s0.x * s2.y) + d2.y * (s0.x * s1.y - s1.x * s0.y)) / den;
    // 이음새 틈을 막기 위해 무게중심 기준으로 살짝 확장
    var gx = (d0.x + d1.x + d2.x) / 3, gy = (d0.y + d1.y + d2.y) / 3;
    function ex(p) {
      var dx = p.x - gx, dy = p.y - gy, len = Math.hypot(dx, dy) || 1;
      return { x: p.x + dx / len * 1.2, y: p.y + dy / len * 1.2 };
    }
    var q0 = ex(d0), q1 = ex(d1), q2 = ex(d2);
    ctx.save();
    ctx.beginPath(); ctx.moveTo(q0.x, q0.y); ctx.lineTo(q1.x, q1.y); ctx.lineTo(q2.x, q2.y); ctx.closePath();
    ctx.clip();
    ctx.setTransform(a, b, c, d, e, f);
    ctx.drawImage(img, 0, 0);
    ctx.restore();
  }

  function warp(ctx, img, src, dst, tris) {
    tris.forEach(function (t) { drawTri(ctx, img, src[t[0]], src[t[1]], src[t[2]], dst[t[0]], dst[t[1]], dst[t[2]]); });
  }

  // ---------- 레이어 캔버스 ----------
  var layer = null;
  function getLayer(W, H) {
    if (!layer || layer.width !== W || layer.height !== H) {
      layer = document.createElement('canvas'); layer.width = W; layer.height = H;
    }
    return layer;
  }

  function ease(t) { return t * t * (3 - 2 * t); }

  function canMorph(p) { return p.mode !== 'dissolve' && p.pts && p.pts.length === 3; }

  // A → B 전환 t(0~1)을 ctx(W×H)에 그림
  function renderTransition(ctx, A, B, t, W, H) {
    var k = ease(t);
    var imgA = baseFrame(A, W, H), imgB = baseFrame(B, W, H);
    if (canMorph(A) && canMorph(B)) {
      var border = borderPoints(W, H);
      var pa = clampPts(facePoints(A.pts, A.crop, W, H), W, H).concat(border);
      var pb = clampPts(facePoints(B.pts, B.crop, W, H), W, H).concat(border);
      var pm = pa.map(function (p, i) { return { x: p.x + (pb[i].x - p.x) * k, y: p.y + (pb[i].y - p.y) * k }; });
      var mid = pa.map(function (p, i) { return { x: (p.x + pb[i].x) / 2, y: (p.y + pb[i].y) / 2 }; });
      var tris = delaunay(mid);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.drawImage(imgA, 0, 0, W, H);
      warp(ctx, imgA, pa, pm, tris);
      var lg = getLayer(W, H).getContext('2d');
      lg.setTransform(1, 0, 0, 1, 0, 0);
      lg.clearRect(0, 0, W, H);
      lg.drawImage(imgB, 0, 0, W, H);
      warp(lg, imgB, pb, pm, tris);
      ctx.globalAlpha = k;
      ctx.drawImage(layer, 0, 0);
      ctx.globalAlpha = 1;
    } else {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.drawImage(imgA, 0, 0, W, H);
      ctx.globalAlpha = k;
      ctx.drawImage(imgB, 0, 0, W, H);
      ctx.globalAlpha = 1;
    }
  }

  function renderStill(ctx, P, W, H) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(baseFrame(P, W, H), 0, 0, W, H);
  }

  // 타임라인: 사진마다 hold초 멈춤 후 trans초 전환. 마지막 사진은 hold만.
  function totalDuration(n, hold, trans) {
    if (n === 0) return 0;
    return n * hold + (n - 1) * trans;
  }

  function renderAt(ctx, photos, time, hold, trans, W, H) {
    var n = photos.length;
    if (!n) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); return 0; }
    var seg = hold + trans;
    var i = Math.min(n - 1, Math.floor(time / seg));
    var local = time - i * seg;
    if (i === n - 1 || local < hold) { renderStill(ctx, photos[i], W, H); return i; }
    var t = trans > 0 ? (local - hold) / trans : 1;
    renderTransition(ctx, photos[i], photos[i + 1], Math.min(1, Math.max(0, t)), W, H);
    return i;
  }

  global.Morph = {
    coverCrop: coverCrop, faceCrop: faceCrop, clampCrop: clampCrop, renderAt: renderAt,
    totalDuration: totalDuration, clearCache: clearCache, delaunay: delaunay, canMorph: canMorph
  };
})(window);
