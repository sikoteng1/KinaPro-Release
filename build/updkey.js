// Kunci tanda tangan update (Ed25519). Kunci pribadi disimpan terenkripsi password (scrypt + AES-256-GCM)
// di luar repo: %USERPROFILE%\KinaPro-Keys. Berkas itu yang dicadangkan; password tidak disimpan di mana pun.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const KEY_FILE = path.join(os.homedir(), 'KinaPro-Keys', 'kinapro-update.key');
const PUBLIC_FILE = path.resolve(__dirname, '..', 'src', 'update_key.js');
const SCRYPT = { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

function createKey(password) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', crypto.scryptSync(password, salt, 32, SCRYPT), iv);
  const data = Buffer.concat([cipher.update(privateKey.export({ type: 'pkcs8', format: 'der' })), cipher.final()]);
  const file = JSON.stringify({ type: 'kinapro-update-key', v: 1, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') }, null, 2);
  return { file, publicPem: publicKey.export({ type: 'spki', format: 'pem' }) };
}

function openKey(fileText, password) {
  const k = JSON.parse(fileText);
  if (k.type !== 'kinapro-update-key') throw new Error('Bukan berkas kunci Kina Pro');
  const b = (s) => Buffer.from(s, 'base64');
  const dec = crypto.createDecipheriv('aes-256-gcm', crypto.scryptSync(password, b(k.salt), 32, SCRYPT), b(k.iv));
  dec.setAuthTag(b(k.tag));
  let der;
  try { der = Buffer.concat([dec.update(b(k.data)), dec.final()]); } catch { throw new Error('Password salah atau berkas kunci rusak'); }
  return crypto.createPrivateKey({ key: der, type: 'pkcs8', format: 'der' });
}

// Isi KinaPro-update.json: manifest (teks) + tanda tangannya
function signRelease(privateKey, version, exeBytes) {
  const manifest = JSON.stringify({ app: 'KinaPro', version, name: 'KinaPro-Setup.exe', size: exeBytes.length, sha256: crypto.createHash('sha256').update(exeBytes).digest('hex') });
  return JSON.stringify({ manifest, signature: crypto.sign(null, Buffer.from(manifest, 'utf8'), privateKey).toString('base64') });
}

// Ketik password tanpa tampil di layar
function askHidden(question) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) { reject(new Error('Jalankan langsung di terminal (password harus diketik)')); return; }
    process.stdout.write(question);
    let value = '';
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.removeListener('data', onData);
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u0003') { process.stdout.write('\n'); process.exit(1); }
        if (ch === '\b' || ch === '\u007f') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    };
    process.stdin.on('data', onData);
  });
}

module.exports = { KEY_FILE, PUBLIC_FILE, createKey, openKey, signRelease, askHidden, fs };
