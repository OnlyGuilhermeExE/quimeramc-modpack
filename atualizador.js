// Atualizador do modpack: compara a pasta do jogo com o manifest e baixa só o que falta ou mudou.
// Aceita um manifest por URL (https) ou por pasta local (útil para testes).
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const crypto = require('crypto');

const ehUrl = (s) => /^https?:\/\//i.test(s);

function baixar(url, destino, tentativas = 3, redirecionamentos = 5) {
  return new Promise((ok, erro) => {
    const cliente = url.startsWith('https') ? https : http;
    cliente.get(url, { headers: { 'User-Agent': 'QuimeraMC-Launcher' } }, (r) => {
      if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location && redirecionamentos > 0) {
        r.resume();
        return baixar(new URL(r.headers.location, url).toString(), destino, tentativas, redirecionamentos - 1).then(ok, erro);
      }
      if (r.statusCode !== 200) {
        r.resume();
        return tentativas > 1 ? baixar(url, destino, tentativas - 1).then(ok, erro) : erro(new Error(`HTTP ${r.statusCode} em ${url}`));
      }
      const f = fs.createWriteStream(destino);
      r.pipe(f);
      f.on('finish', () => f.close(ok));
      f.on('error', erro);
    }).on('error', (e) => (tentativas > 1 ? baixar(url, destino, tentativas - 1).then(ok, erro) : erro(e)));
  });
}

const sha1 = (arq) => new Promise((ok, erro) => {
  const h = crypto.createHash('sha1');
  fs.createReadStream(arq).on('data', (d) => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', erro);
});

async function lerManifest(origem) {
  if (ehUrl(origem)) {
    const tmp = path.join(require('os').tmpdir(), `quimera-manifest-${Date.now()}.json`);
    await baixar(origem, tmp);
    const m = JSON.parse(fs.readFileSync(tmp, 'utf8'));
    fs.unlinkSync(tmp);
    return m;
  }
  return JSON.parse(fs.readFileSync(path.join(origem, 'manifest.json'), 'utf8'));
}

// Impede que um manifest malicioso escreva fora da pasta do jogo.
function seguro(pasta, rel) {
  const alvo = path.resolve(pasta, ...rel.split('/'));
  if (!alvo.startsWith(path.resolve(pasta) + path.sep)) throw new Error(`Caminho inválido no manifest: ${rel}`);
  return alvo;
}

function listarArquivos(dir, base = '') {
  const r = [];
  if (!fs.existsSync(dir)) return r;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) r.push(...listarArquivos(path.join(dir, e.name), rel)); else r.push(rel);
  }
  return r;
}

// origem: URL do manifest.json (https) ou pasta com saida do gerar-manifest.js
// Mods opcionais: no manifest, `opcionais` descreve cada grupo e cada arquivo do grupo traz `opcional: "<id>"`.
// Os grupos que o jogador desligou (opcoes.desativados) saem da lista e, por isso, são removidos da pasta.
function filtrar(manifest, opcoes = {}) {
  const off = new Set(opcoes.desativados || []);
  return { ...manifest, arquivos: manifest.arquivos.filter((f) => !(f.opcional && off.has(f.opcional))) };
}

// Só compara (não baixa nada nem apaga): diz o que mudaria na próxima vez que o jogador clicar em Jogar
async function comparar(pastaJogo, origem, opcoes = {}) {
  const manifest = filtrar(await lerManifest(origem), opcoes);
  const novos = [], mudados = [], removidos = [];
  for (const f of manifest.arquivos) {
    const alvo = seguro(pastaJogo, f.caminho);
    if (!fs.existsSync(alvo)) { novos.push(f.caminho); continue; }
    if (fs.statSync(alvo).size !== f.tamanho || (await sha1(alvo)) !== f.sha1) mudados.push(f.caminho);
  }
  const desejados = new Set(manifest.arquivos.map((f) => f.caminho));
  for (const p of manifest.limpar || []) for (const rel of listarArquivos(path.join(pastaJogo, p), p)) if (!desejados.has(rel)) removidos.push(rel);
  return { versao: manifest.versao, novos, mudados, removidos, opcionais: manifest.opcionais || [] };
}

async function sincronizar(pastaJogo, origem, progresso = () => {}, opcoes = {}) {
  const manifest = filtrar(await lerManifest(origem), opcoes);
  const local = !ehUrl(origem);
  fs.mkdirSync(pastaJogo, { recursive: true });

  // 1. o que falta ou está diferente
  const pendentes = [];
  let i = 0;
  for (const f of manifest.arquivos) {
    progresso({ fase: 'verificando', atual: ++i, total: manifest.arquivos.length, arquivo: f.caminho });
    const alvo = seguro(pastaJogo, f.caminho);
    const existe = fs.existsSync(alvo) && fs.statSync(alvo).size === f.tamanho && (await sha1(alvo)) === f.sha1;
    if (!existe) pendentes.push(f);
  }

  // 2. baixa e confere a assinatura antes de colocar no lugar
  let feitos = 0;
  const fila = [...pendentes];
  const trabalhador = async () => {
    for (let f = fila.shift(); f; f = fila.shift()) {
      const alvo = seguro(pastaJogo, f.caminho);
      fs.mkdirSync(path.dirname(alvo), { recursive: true });
      const tmp = `${alvo}.baixando`;
      if (f.tamanho === 0) fs.writeFileSync(tmp, ''); // arquivo vazio: o GitHub não aceita upload dele
      else if (local) fs.copyFileSync(path.join(origem, 'arquivos', f.sha1), tmp);
      else await baixar(`${manifest.urlBase}/${f.sha1}`, tmp);
      if ((await sha1(tmp)) !== f.sha1) { fs.unlinkSync(tmp); throw new Error(`Arquivo corrompido: ${f.caminho}`); }
      fs.renameSync(tmp, alvo);
      progresso({ fase: 'baixando', atual: ++feitos, total: pendentes.length, arquivo: f.caminho });
    }
  };
  await Promise.all([trabalhador(), trabalhador(), trabalhador(), trabalhador()]);

  // 3. remove mods antigos que não estão mais na lista (só nas pastas de limpeza)
  const desejados = new Set(manifest.arquivos.map((f) => f.caminho));
  const removidos = [];
  for (const p of manifest.limpar || []) {
    for (const rel of listarArquivos(path.join(pastaJogo, p), p)) {
      if (!desejados.has(rel)) { fs.unlinkSync(seguro(pastaJogo, rel)); removidos.push(rel); }
    }
  }
  return { versao: manifest.versao, baixados: pendentes.length, removidos, manifest, refeitos: pendentes.map((f) => f.caminho) };
}

module.exports = { sincronizar, lerManifest, comparar };
