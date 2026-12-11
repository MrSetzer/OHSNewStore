'use strict';
// Upload checks. Only PNG, JPEG and WebP are accepted, identified by their
// magic bytes (never by the file name or the browser's claimed type). SVG and
// everything else is refused. Dimensions are read from the header so huge
// "decompression bomb" images are refused before anything opens them.

const { ValidationError } = require('./validate');

const MAX_SIDE = 8000;
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function jpegSize(buf) {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    if (marker === 0xff) { i += 1; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const len = buf.readUInt16BE(i + 2);
    if (len < 2) return null;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

function sniff(buf) {
  if (buf.length >= 24 && buf.subarray(0, 8).equals(PNG_SIG) && buf.toString('ascii', 12, 16) === 'IHDR') {
    return { type: 'image/png', ext: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length >= 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    const size = jpegSize(buf);
    return size && { type: 'image/jpeg', ext: 'jpg', ...size };
  }
  if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    let width, height;
    if (chunk === 'VP8 ') {
      width = buf.readUInt16LE(26) & 0x3fff;
      height = buf.readUInt16LE(28) & 0x3fff;
    } else if (chunk === 'VP8L') {
      const b = buf.readUInt32LE(21);
      width = (b & 0x3fff) + 1;
      height = ((b >> 14) & 0x3fff) + 1;
    } else if (chunk === 'VP8X') {
      width = 1 + buf.readUIntLE(24, 3);
      height = 1 + buf.readUIntLE(27, 3);
    } else return null;
    return { type: 'image/webp', ext: 'webp', width, height };
  }
  return null;
}

// Accepts "data:image/png;base64,...." (what the browser's FileReader
// produces) or bare base64. Returns { buf, type, ext, width, height }.
function decodeImage(value, { maxBytes, field = 'image' }) {
  if (typeof value !== 'string') throw new ValidationError('Image is missing.', field);
  const m = /^data:([a-z0-9.+/-]*);base64,/i.exec(value);
  const b64 = m ? value.slice(m[0].length) : value;
  if (m && /svg/i.test(m[1])) throw new ValidationError('SVG files are not accepted. Use PNG, JPEG or WebP.', field);
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) throw new ValidationError('Image data is corrupt.', field);
  if (Math.floor((b64.length * 3) / 4) > maxBytes + 2) {
    throw new ValidationError(`Images must be ${Math.round(maxBytes / 1048576)} MB or smaller.`, field);
  }
  const buf = Buffer.from(b64, 'base64');
  if (buf.length > maxBytes) throw new ValidationError(`Images must be ${Math.round(maxBytes / 1048576)} MB or smaller.`, field);
  const info = sniff(buf);
  if (!info) throw new ValidationError('Only PNG, JPEG or WebP images are accepted.', field);
  if (!(info.width > 0 && info.height > 0) || info.width > MAX_SIDE || info.height > MAX_SIDE) {
    throw new ValidationError(`Images must be at most ${MAX_SIDE}×${MAX_SIDE} pixels.`, field);
  }
  return { buf, ...info };
}

const TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

module.exports = { sniff, decodeImage, TYPES };
