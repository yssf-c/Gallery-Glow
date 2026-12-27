// Invented photo files for the tests: real headers around pixels nobody photographed.
import { crc32, deflateSync } from 'node:zlib';

// A camera's note about which way up it was held, placed first in a JPEG. `padding`
// puts other notes in front of the picture's size, as phones do.
export function withOrientation(jpeg, orientation, { little = false, padding = 0 } = {}) {
  const tiff = Buffer.alloc(26);
  tiff.write(little ? 'II' : 'MM', 0, 'latin1');
  const u16 = (value, at) => (little ? tiff.writeUInt16LE(value, at) : tiff.writeUInt16BE(value, at));
  const u32 = (value, at) => (little ? tiff.writeUInt32LE(value, at) : tiff.writeUInt32BE(value, at));
  u16(42, 2); u32(8, 4); u16(1, 8); u16(0x0112, 10); u16(3, 12); u32(1, 14); u16(orientation, 18);
  const segment = (marker, body) => {
    const head = Buffer.from([0xff, marker, 0, 0]);
    head.writeUInt16BE(body.length + 2, 2);
    return Buffer.concat([head, body]);
  };
  const parts = [jpeg.subarray(0, 2), segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]))];
  for (let left = padding; left > 0; left -= 65_000) parts.push(segment(0xe2, Buffer.alloc(Math.min(left, 65_000), 0x20)));
  return Buffer.concat([...parts, jpeg.subarray(2)]);
}

// The first bytes of each kind of picture, claiming any size.
export const header = {
  jpeg(width, height) {
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 0, 0, 0, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xda, 0, 12, 0, 0, 0, 0, 0]);
    bytes.writeUInt16BE(height, 7);
    bytes.writeUInt16BE(width, 9);
    return bytes;
  },
  gif(width, height) {
    const bytes = Buffer.alloc(32);
    bytes.write('GIF89a', 'latin1');
    bytes.writeUInt16LE(width, 6);
    bytes.writeUInt16LE(height, 8);
    return bytes;
  },
  bmp(width, height) {
    const bytes = Buffer.alloc(54);
    bytes.write('BM', 'latin1');
    bytes.writeInt32LE(width, 18);
    bytes.writeInt32LE(height, 22);
    return bytes;
  },
  webp(width, height, kind = 'VP8X') {
    const bytes = Buffer.alloc(40);
    bytes.write('RIFF', 0, 'latin1');
    bytes.write('WEBP', 8, 'latin1');
    bytes.write(kind, 12, 'latin1');
    if (kind === 'VP8X') { bytes.writeUIntLE(width - 1, 24, 3); bytes.writeUIntLE(height - 1, 27, 3); }
    if (kind === 'VP8 ') { bytes.writeUInt16LE(width, 26); bytes.writeUInt16LE(height, 28); }
    if (kind === 'VP8L') { bytes[20] = 0x2f; bytes.writeUInt32LE(((height - 1) << 14 | (width - 1)) >>> 0, 21); }
    return bytes;
  },
  // Phones store large photos in tiles. Each `ispe` box gives one size.
  heif(brand, ...sizes) {
    const type = Buffer.alloc(24);
    type.writeUInt32BE(24, 0);
    type.write(`ftyp${brand}`, 4, 'latin1');
    type.write(`mif1${brand}`, 16, 'latin1');
    const boxes = sizes.map(([width, height]) => {
      const box = Buffer.alloc(20);
      box.writeUInt32BE(20, 0);
      box.write('ispe', 4, 'latin1');
      box.writeUInt32BE(width, 12);
      box.writeUInt32BE(height, 16);
      return box;
    });
    const wrap = (name, data) => {
      const h = Buffer.alloc(8);
      h.writeUInt32BE(8 + data.length);
      h.write(name, 4);
      return Buffer.concat([h, data]);
    };
    const props = wrap('iprp', wrap('ipco', Buffer.concat(boxes)));
    return Buffer.concat([type, wrap('meta', Buffer.concat([Buffer.alloc(4), props]))]);
  },
  // A complete one-bit PNG. Small on disk and, at the right size, enormous in memory.
  png(width, height, { whole = false } = {}) {
    const chunk = (name, body) => {
      const bytes = Buffer.alloc(body.length + 12);
      bytes.writeUInt32BE(body.length, 0);
      bytes.write(name, 4, 'latin1');
      body.copy(bytes, 8);
      bytes.writeUInt32BE(crc32(bytes.subarray(4, body.length + 8)), body.length + 8);
      return bytes;
    };
    const size = Buffer.alloc(13);
    size.writeUInt32BE(width, 0);
    size.writeUInt32BE(height, 4);
    size[8] = 1;
    const rows = whole ? deflateSync(Buffer.alloc((Math.ceil(width / 8) + 1) * height)) : Buffer.alloc(0);
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', size), chunk('IDAT', rows), chunk('IEND', Buffer.alloc(0))]);
  }
};
