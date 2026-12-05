// 최소 MP4 먹서: H.264(avcC) 비디오 트랙 1개, moov를 앞에 두는 구조(faststart)
(function (global) {
  'use strict';

  function u8(n) { return [n & 0xff]; }
  function u16(n) { return [(n >>> 8) & 0xff, n & 0xff]; }
  function u32(n) { return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]; }
  function str(s) { return Array.from(s).map(function (c) { return c.charCodeAt(0); }); }
  function zeros(n) { return new Array(n).fill(0); }

  function box(type, parts) {
    var body = [];
    parts.forEach(function (p) {
      if (p instanceof Uint8Array) { for (var i = 0; i < p.length; i++) body.push(p[i]); }
      else body.push.apply(body, p);
    });
    return u32(body.length + 8).concat(str(type), body);
  }
  function fullBox(type, version, flags, parts) {
    return box(type, [[version & 0xff].concat(u8(flags >> 16), u8(flags >> 8), u8(flags))].concat(parts));
  }

  var MATRIX = [].concat(u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000));

  // samples: [{data:Uint8Array, key:boolean}] (표시 순서 = 디코딩 순서, B프레임 없음)
  function buildMp4(opts) {
    var width = opts.width, height = opts.height, fps = opts.fps;
    var avcC = opts.avcC, samples = opts.samples;
    var timescale = fps * 1000, delta = 1000;
    var duration = samples.length * delta;

    function moov(chunkOffset) {
      var stsd = fullBox('stsd', 0, 0, [u32(1), box('avc1', [
        zeros(6), u16(1), zeros(16), u16(width), u16(height),
        u32(0x00480000), u32(0x00480000), u32(0), u16(1), zeros(32),
        u16(0x0018), u16(0xffff), box('avcC', [avcC])
      ])]);
      var stts = fullBox('stts', 0, 0, [u32(1), u32(samples.length), u32(delta)]);
      var keys = [];
      samples.forEach(function (s, i) { if (s.key) keys.push(i + 1); });
      var stss = fullBox('stss', 0, 0, [u32(keys.length)].concat(keys.map(u32)));
      var stsc = fullBox('stsc', 0, 0, [u32(1), u32(1), u32(samples.length), u32(1)]);
      var stsz = fullBox('stsz', 0, 0, [u32(0), u32(samples.length)].concat(samples.map(function (s) { return u32(s.data.length); })));
      var stco = fullBox('stco', 0, 0, [u32(1), u32(chunkOffset)]);
      var stbl = box('stbl', [stsd, stts, stss, stsc, stsz, stco]);
      var dinf = box('dinf', [fullBox('dref', 0, 0, [u32(1), fullBox('url ', 0, 1, [])])]);
      var minf = box('minf', [fullBox('vmhd', 0, 1, [u16(0), u16(0), u16(0), u16(0)]), dinf, stbl]);
      var hdlr = fullBox('hdlr', 0, 0, [u32(0), str('vide'), zeros(12), str('VideoHandler'), [0]]);
      var mdhd = fullBox('mdhd', 0, 0, [u32(0), u32(0), u32(timescale), u32(duration), u16(0x55c4), u16(0)]);
      var mdia = box('mdia', [mdhd, hdlr, minf]);
      var tkhd = fullBox('tkhd', 0, 3, [u32(0), u32(0), u32(1), u32(0), u32(duration), zeros(8),
        u16(0), u16(0), u16(0), u16(0), MATRIX, u32(width << 16), u32(height << 16)]);
      var trak = box('trak', [tkhd, mdia]);
      var mvhd = fullBox('mvhd', 0, 0, [u32(0), u32(0), u32(timescale), u32(duration), u32(0x00010000), u16(0x0100),
        zeros(10), MATRIX, zeros(24), u32(2)]);
      return box('moov', [mvhd, trak]);
    }

    var ftyp = box('ftyp', [str('isom'), u32(0x200), str('isom'), str('iso2'), str('avc1'), str('mp41')]);
    var mdatSize = 8;
    samples.forEach(function (s) { mdatSize += s.data.length; });
    var moovLen = moov(0).length;
    var offset = ftyp.length + moovLen + 8;
    var moovBox = moov(offset);

    var parts = [new Uint8Array(ftyp), new Uint8Array(moovBox), new Uint8Array(u32(mdatSize).concat(str('mdat')))];
    samples.forEach(function (s) { parts.push(s.data); });
    return new Blob(parts, { type: 'video/mp4' });
  }

  global.Mp4Mux = { buildMp4: buildMp4 };
})(typeof window !== 'undefined' ? window : globalThis);
