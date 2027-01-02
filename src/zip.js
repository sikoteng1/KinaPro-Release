// ZIP sederhana untuk ekspor: tulis tanpa kompresi (PDF dan JPG sudah padat), baca "store" dan "deflate".
const fs = require('fs');
const zlib = require('zlib');

const LIMIT = 2 * 1024 * 1024 * 1024 - 1;

// entries: [{ name, data: Buffer }] atau [{ name, file: path }]
function writeZip(dest, entries) {
  if (entries.length > 65000) throw new Error('Terlalu banyak berkas untuk satu ekspor');
  const tmp = dest + '.tmp';
  const fd = fs.openSync(tmp, 'w');
  const central = [];
  let offset = 0;
  const put = (buf) => { fs.writeSync(fd, buf); offset += buf.length; };
  try {
    for (const e of entries) {
      const data = e.data || fs.readFileSync(e.file);
      const name = Buffer.from(e.name, 'utf8');
      if (offset + data.length > LIMIT) throw new Error('Isi folder Results lebih dari 2 GB. Ekspor tanpa Results lalu salin foldernya sendiri');
      const crc = zlib.crc32(data);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
      local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
      local.writeUInt16LE(name.length, 26);
      const head = Buffer.alloc(46);
      head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(20, 6); head.writeUInt16LE(0x0800, 8);
      head.writeUInt32LE(crc, 16); head.writeUInt32LE(data.length, 20); head.writeUInt32LE(data.length, 24);
      head.writeUInt16LE(name.length, 28); head.writeUInt32LE(offset, 42);
      central.push(head, name);
      put(local); put(name); put(data);
    }
    const start = offset;
    for (const c of central) put(c);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(offset - start, 12); end.writeUInt32LE(start, 16);
    put(end);
    fs.fsyncSync(fd);
  } catch (err) {
    fs.closeSync(fd);
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  fs.closeSync(fd);
  fs.renameSync(tmp, dest);
  return offset;
}

function readZip(file) {
  if (fs.statSync(file).size > LIMIT) throw new Error('Berkas terlalu besar');
  const buf = fs.readFileSync(file);
  const bad = () => new Error('Berkas bukan cadangan Kina Pro yang valid');
  let e = buf.length - 22;
  while (e >= 0 && e > buf.length - 66000 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0 || buf.readUInt32LE(e) !== 0x06054b50) throw bad();
  const count = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const entries = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw bad();
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    total += size;
    if (total > LIMIT || (method !== 0 && method !== 8)) throw bad();
    const read = () => {
      const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
      const raw = buf.subarray(start, start + csize);
      const data = method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: size || 1 }) : raw;
      if (data.length !== size) throw bad();
      return data;
    };
    entries.push({ name, size, read });
  }
  return entries;
}

module.exports = { writeZip, readZip };
