// Garante um Java 8 (o Forge 1.7.10 não roda em Java moderno). Baixa o Temurin 8 oficial se precisar.
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execFileSync } = require('child_process');

const URL_JAVA8 = 'https://api.adoptium.net/v3/binary/latest/8/ga/windows/x64/jre/hotspot/normal/eclipse';

function baixar(url, destino, redirs = 6) {
  return new Promise((ok, erro) => {
    https.get(url, { headers: { 'User-Agent': 'QuimeraMC-Launcher' } }, (r) => {
      if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location && redirs > 0) {
        r.resume(); return baixar(new URL(r.headers.location, url).toString(), destino, redirs - 1).then(ok, erro);
      }
      if (r.statusCode !== 200) { r.resume(); return erro(new Error(`HTTP ${r.statusCode} ao baixar o Java`)); }
      const f = fs.createWriteStream(destino);
      r.pipe(f); f.on('finish', () => f.close(ok)); f.on('error', erro);
    }).on('error', erro);
  });
}

function acharJavaw(dir) {
  if (!fs.existsSync(dir)) return null;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const r = acharJavaw(p); if (r) return r; } else if (e.name.toLowerCase() === 'javaw.exe') return p;
  }
  return null;
}

async function garantirJava(pastaBase, aviso = () => {}) {
  const dir = path.join(pastaBase, 'java8');
  const ja = acharJavaw(dir);
  if (ja) return ja;
  aviso('Baixando o Java 8 (só na primeira vez)...');
  fs.mkdirSync(pastaBase, { recursive: true });
  const zip = path.join(pastaBase, 'java8.zip');
  await baixar(URL_JAVA8, zip);
  execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${dir}' -Force`]);
  fs.unlinkSync(zip);
  const novo = acharJavaw(dir);
  if (!novo) throw new Error('Não consegui instalar o Java 8.');
  return novo;
}

module.exports = { garantirJava };
