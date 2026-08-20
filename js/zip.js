/*
 * Minimal store-only ZIP writer (no compression, no dependencies).
 * PNG/JPEG payloads are already compressed, so "store" is the right method
 * and keeps this fully self-contained.
 *
 * Usage: makeZip([{ name: "slide-01.jpg", data: Uint8Array }, ...]) -> Blob
 */
const __zipModule = (function () {
  "use strict";

  var CRC_TABLE = (function () {
    var table = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(data) {
    var crc = 0xffffffff;
    for (var i = 0; i < data.length; i++) {
      crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function dosDateTime(date) {
    var time =
      ((date.getHours() & 0x1f) << 11) |
      ((date.getMinutes() & 0x3f) << 5) |
      ((date.getSeconds() >> 1) & 0x1f);
    var day =
      (((date.getFullYear() - 1980) & 0x7f) << 9) |
      (((date.getMonth() + 1) & 0xf) << 5) |
      (date.getDate() & 0x1f);
    return { time: time, day: day };
  }

  function makeZip(files) {
    var now = dosDateTime(new Date());
    var encoder = new TextEncoder();
    var parts = [];
    var central = [];
    var offset = 0;

    files.forEach(function (file) {
      var nameBytes = encoder.encode(file.name);
      var data = file.data;
      var crc = crc32(data);

      var local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true); // local file header signature
      local.setUint16(4, 20, true); // version needed
      local.setUint16(6, 0x0800, true); // flags: UTF-8 names
      local.setUint16(8, 0, true); // method: store
      local.setUint16(10, now.time, true);
      local.setUint16(12, now.day, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true); // compressed size
      local.setUint32(22, data.length, true); // uncompressed size
      local.setUint16(26, nameBytes.length, true);
      local.setUint16(28, 0, true); // extra length

      var cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true); // central dir signature
      cen.setUint16(4, 20, true); // version made by
      cen.setUint16(6, 20, true); // version needed
      cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, 0, true);
      cen.setUint16(12, now.time, true);
      cen.setUint16(14, now.day, true);
      cen.setUint32(16, crc, true);
      cen.setUint32(20, data.length, true);
      cen.setUint32(24, data.length, true);
      cen.setUint16(28, nameBytes.length, true);
      cen.setUint32(42, offset, true); // local header offset

      parts.push(local.buffer, nameBytes, data);
      central.push(cen.buffer, nameBytes);
      offset += 30 + nameBytes.length + data.length;
    });

    var centralSize = central.reduce(function (sum, part) {
      return sum + (part.byteLength !== undefined ? part.byteLength : part.length);
    }, 0);

    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); // end of central dir signature
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    end.setUint16(20, 0, true);

    return new Blob(parts.concat(central, [end.buffer]), { type: "application/zip" });
  }

  return makeZip;
})();
export const makeZip = __zipModule;
