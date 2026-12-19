// Atualização automática do próprio launcher (versão portátil, um único .exe).
// Ao abrir, olha as Releases deste repositório; se existir uma versão nova (tag launcher-vX.Y.Z),
// baixa o .exe, confere o SHA-256 publicado na release e troca o arquivo sozinho.
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const REPO = 'OnlyGuilhermeExE/quimeramc-modpack';
const NOME_EXE = 'QuimeraMC-Launcher.exe';

const partes = (v) => String(v).split('.').map((n) => parseInt(n, 10) || 0);
function maior(a, b) {
  const x = partes(a), y = partes(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0;
  }
  return false;
}
const hostPermitido = (u) => { try { const h = new URL(u).hostname; return h === 'github.com' || h.endsWith('.github.com') || h.endsWith('.githubusercontent.com'); } catch { return false; } };

// Procura a release de launcher mais nova (ignora rascunhos, pré-lançamentos e as releases do modpack)
async function procurar() {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, {
    headers: { 'User-Agent': 'QuimeraMC-Launcher', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`GitHub respondeu ${r.status}`);
  let melhor = null;
  for (const rel of await r.json()) {
    const m = /^launcher-v(\d+(?:\.\d+){1,2})$/.exec(rel.tag_name || '');
    if (!m || rel.draft || rel.prerelease) continue;
    if (!melhor || maior(m[1], melhor.versao)) melhor = { versao: m[1], rel };
  }
  if (!melhor || !maior(melhor.versao, app.getVersion())) return null;
  const asset = (melhor.rel.assets || []).find((a) => a.name === NOME_EXE);
  const hash = /SHA-256:\s*([0-9a-f]{64})/i.exec(melhor.rel.body || '');
  if (!asset || !hash || !hostPermitido(asset.browser_download_url)) return null; // sem hash publicado não atualiza
  return { versao: melhor.versao, url: asset.browser_download_url, tamanho: asset.size, hash: hash[1].toLowerCase() };
}

async function baixar(info, destino, aoProgresso) {
  const r = await fetch(info.url, { headers: { 'User-Agent': 'QuimeraMC-Launcher' }, signal: AbortSignal.timeout(15 * 60 * 1000) });
  if (!r.ok || !r.body || !hostPermitido(r.url)) throw new Error('download recusado');
  const h = crypto.createHash('sha256'); const saida = fs.createWriteStream(destino);
  let lido = 0;
  try {
    for await (const pedaco of r.body) {
      h.update(pedaco); lido += pedaco.length;
      if (!saida.write(pedaco)) await new Promise((ok) => saida.once('drain', ok));
      aoProgresso(info.tamanho ? Math.min(lido / info.tamanho, 1) : 0);
    }
  } finally { await new Promise((ok) => saida.end(ok)); }
  if (h.digest('hex') !== info.hash) { fs.rmSync(destino, { force: true }); throw new Error('o arquivo baixado não confere com o hash publicado'); }
}

// Troca o .exe depois que este processo fechar (o Windows não deixa substituir um programa em uso)
function trocarEReabrir(alvo, novo) {
  const bat = path.join(os.tmpdir(), `quimera-atualizar-${process.pid}.bat`);
  const q = (p) => p.replace(/"/g, '');
  fs.writeFileSync(bat, [
    '@echo off', 'chcp 65001 >nul', `set "ALVO=${q(alvo)}"`, `set "NOVO=${q(novo)}"`, 'set /a n=0', ':tenta',
    'move /Y "%NOVO%" "%ALVO%" >nul 2>&1', 'if not errorlevel 1 goto pronto', 'set /a n+=1', 'if %n% GEQ 40 goto fim',
    'timeout /t 1 /nobreak >nul', 'goto tenta', ':pronto', 'start "" "%ALVO%"', ':fim', '(goto) 2>nul & del "%~f0"', '',
  ].join('\r\n'), 'utf8');
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^PORTABLE_EXECUTABLE/i.test(k) || k === 'ELECTRON_RUN_AS_NODE') delete env[k];
  spawn('cmd.exe', ['/c', bat], { detached: true, stdio: 'ignore', windowsHide: true, env }).unref();
}

// Devolve true se começou a atualização (o launcher vai fechar e reabrir sozinho)
async function verificar(avisar) {
  const alvo = process.env.PORTABLE_EXECUTABLE_FILE;
  if (!app.isPackaged || !alvo || !fs.existsSync(alvo)) return false; // só vale para o .exe portátil
  const novo = `${alvo}.novo`;
  fs.rmSync(novo, { force: true });
  let info;
  try { info = await procurar(); } catch { return false; } // sem internet: abre normal
  if (!info) return false;
  try {
    avisar({ texto: `Atualizando o launcher para a versão ${info.versao}...`, progresso: 0 });
    await baixar(info, novo, (p) => avisar({ texto: `Baixando a versão ${info.versao}...`, progresso: p }));
    avisar({ texto: 'Instalando e reabrindo...', progresso: 1 });
    trocarEReabrir(alvo, novo);
    return true;
  } catch (e) {
    fs.rmSync(novo, { force: true });
    avisar({ fim: true, erro: e.message });
    return false;
  }
}

module.exports = { verificar };
