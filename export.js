// 영상 저장: WebCodecs로 H.264 MP4, 안 되면 MediaRecorder로 WebM
(function (global) {
  'use strict';

  var CODECS = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.42001f'];

  async function pickConfig(W, H, fps) {
    if (typeof VideoEncoder === 'undefined') return null;
    for (var i = 0; i < CODECS.length; i++) {
      var cfg = {
        codec: CODECS[i], width: W, height: H, framerate: fps,
        bitrate: W * H >= 1920 * 1080 ? 10e6 : 6e6, avc: { format: 'avc' }
      };
      try {
        var r = await VideoEncoder.isConfigSupported(cfg);
        if (r.supported) return r.config;
      } catch (e) { /* 다음 코덱 시도 */ }
    }
    return null;
  }

  function stamp() {
    var d = new Date();
    function p(n) { return String(n).padStart(2, '0'); }
    return String(d.getFullYear()).slice(2) + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes());
  }

  // drawFrame(ctx, timeSec) 콜백으로 프레임을 그림
  async function exportVideo(opts) {
    var W = opts.width, H = opts.height, fps = opts.fps || 30;
    var duration = opts.duration, onProgress = opts.onProgress || function () {};
    var isCancelled = opts.isCancelled || function () { return false; };
    var canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    var ctx = canvas.getContext('2d');
    var total = Math.max(1, Math.round(duration * fps));

    var config = await pickConfig(W, H, fps);
    if (config) {
      var samples = [], avcC = null, err = null;
      var enc = new VideoEncoder({
        output: function (chunk, meta) {
          if (meta && meta.decoderConfig && meta.decoderConfig.description && !avcC) {
            avcC = new Uint8Array(meta.decoderConfig.description);
          }
          var buf = new Uint8Array(chunk.byteLength);
          chunk.copyTo(buf);
          samples.push({ data: buf, key: chunk.type === 'key', ts: chunk.timestamp });
        },
        error: function (e) { err = e; }
      });
      enc.configure(config);
      for (var f = 0; f < total; f++) {
        if (isCancelled()) { enc.close(); return null; }
        if (err) throw err;
        await opts.drawFrame(ctx, f / fps, W, H);
        var frame = new VideoFrame(canvas, { timestamp: Math.round(f * 1e6 / fps), duration: Math.round(1e6 / fps) });
        enc.encode(frame, { keyFrame: f % (fps * 2) === 0 });
        frame.close();
        while (enc.encodeQueueSize > 6) await new Promise(function (r) { setTimeout(r, 5); });
        if (f % 5 === 0) { onProgress(f / total); await new Promise(function (r) { setTimeout(r, 0); }); }
      }
      await enc.flush();
      enc.close();
      if (err) throw err;
      if (!avcC) throw new Error('인코더 설정 정보를 받지 못했어요.');
      samples.sort(function (a, b) { return a.ts - b.ts; });
      onProgress(1);
      var blob = Mp4Mux.buildMp4({ width: W, height: H, fps: fps, avcC: avcC, samples: samples });
      return { blob: blob, name: opts.baseName + '_' + stamp() + '.mp4', format: 'mp4' };
    }

    // WebM 예비 경로: 실시간 녹화
    if (opts.requireMp4) throw new Error('영상 이어 붙이기는 MP4 저장이 되는 최신 크롬에서만 쓸 수 있어요.');
    if (typeof MediaRecorder === 'undefined') throw new Error('이 브라우저는 영상 저장을 지원하지 않아요. 최신 크롬을 사용해 주세요.');
    var stream = canvas.captureStream(fps);
    var mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(function (m) { return MediaRecorder.isTypeSupported(m); });
    var rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8e6 });
    var parts = [];
    rec.ondataavailable = function (e) { if (e.data.size) parts.push(e.data); };
    var done = new Promise(function (r) { rec.onstop = r; });
    opts.drawFrame(ctx, 0, W, H);
    rec.start(250);
    var t0 = performance.now();
    await new Promise(function (resolve) {
      function tick() {
        var t = (performance.now() - t0) / 1000;
        if (isCancelled() || t >= duration) { resolve(); return; }
        opts.drawFrame(ctx, t, W, H);
        onProgress(t / duration);
        requestAnimationFrame(tick);
      }
      tick();
    });
    rec.stop();
    await done;
    if (isCancelled()) return null;
    onProgress(1);
    return { blob: new Blob(parts, { type: 'video/webm' }), name: opts.baseName + '_' + stamp() + '.webm', format: 'webm' };
  }

  global.Exporter = { exportVideo: exportVideo, stamp: stamp };
})(window);
