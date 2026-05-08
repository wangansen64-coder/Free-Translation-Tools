// 生成 PNG 图标，仅用 Node.js 内置模块（zlib）
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function crc32(buf) {
  if (!crc32.table) {
    crc32.table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let j = 0; j < 8; j++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crc32.table[i] = c;
    }
  }
  let c = 0xffffffff;
  for (const b of buf) c = crc32.table[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}

function writePNG(size, outputPath) {
  const w = size, h = size;
  const pixels = Buffer.alloc(w * h * 4);
  const cornerR = size * 0.22;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      // 圆角裁剪
      const cx = Math.min(x, w - 1 - x);
      const cy = Math.min(y, h - 1 - y);
      let alpha = 255;
      if (cx < cornerR && cy < cornerR) {
        const dist = Math.sqrt((cx - cornerR) ** 2 + (cy - cornerR) ** 2);
        if (dist > cornerR) { alpha = 0; }
      }
      // 纯黑 #1a1a1a
      pixels[i]   = 26;
      pixels[i+1] = 26;
      pixels[i+2] = 26;
      pixels[i+3] = alpha;
    }
  }

  // 在图标中央画一个简单的"T"字形（代表翻译）
  const cx = Math.floor(w / 2);
  const cy = Math.floor(h / 2);
  const strokeW = Math.max(1, Math.floor(size / 12));
  const barH = Math.floor(size * 0.5);
  const barW = Math.floor(size * 0.55);

  function setPixel(px, py) {
    if (px < 0 || py < 0 || px >= w || py >= h) return;
    const i = (py * w + px) * 4;
    pixels[i] = 255; pixels[i+1] = 255; pixels[i+2] = 255; pixels[i+3] = 255;
  }

  // 横线
  for (let dx = -Math.floor(barW/2); dx <= Math.floor(barW/2); dx++) {
    for (let s = 0; s < strokeW; s++) setPixel(cx + dx, cy - Math.floor(barH/2) + s);
  }
  // 竖线
  for (let dy = 0; dy < barH; dy++) {
    for (let s = 0; s < strokeW; s++) setPixel(cx - Math.floor(strokeW/2) + s, cy - Math.floor(barH/2) + dy);
  }

  // 构建 PNG
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // RGBA

  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0;
    pixels.copy(raw, y * (1 + w * 4) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });

  const png = Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);

  fs.writeFileSync(outputPath, png);
  console.log(`✓ ${path.basename(outputPath)} (${size}x${size})`);
}

const iconsDir = path.join(__dirname, 'icons');
if (!fs.existsSync(iconsDir)) fs.mkdirSync(iconsDir);

writePNG(16,  path.join(iconsDir, 'icon16.png'));
writePNG(48,  path.join(iconsDir, 'icon48.png'));
writePNG(128, path.join(iconsDir, 'icon128.png'));
console.log('图标生成完成！');
