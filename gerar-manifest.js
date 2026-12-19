#!/usr/bin/env node
// Gera o manifest.json do modpack a partir de uma pasta de instância (ex.: a do Technic).
// Uso: node gerar-manifest.js <pasta-do-pack> <url-base-dos-arquivos> [versao] [pasta-de-saida]
// Os arquivos são nomeados pelo SHA-1 (conteúdo), então nomes com espaço ou colchetes não dão problema
// e um arquivo que não mudou nunca precisa ser enviado de novo.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const [, , pasta, urlBase, versao = new Date().toISOString().slice(0, 10), saida = path.join(__dirname, 'saida')] = process.argv;
if (!pasta || !urlBase) {
  console.error('Uso: node gerar-manifest.js <pasta-do-pack> <url-base-dos-arquivos> [versao] [pasta-de-saida]');
  process.exit(1);
}

const FORGE_ID = '1.7.10-Forge10.13.4.1614-1.7.10';
// Pastas do pack que o launcher mantém sincronizadas
const PASTAS = ['mods', 'coremods', 'config', 'scripts', 'structures', 'asm', 'blueprints'];
// Pastas em que arquivos que NÃO estão na lista são apagados (mods antigos não podem ficar)
const LIMPAR = ['mods', 'coremods'];
const IGNORAR = [/\.rar$/i, /\.7z$/i, /\.log$/i, /^mods\/\.(.*)$/, /Thumbs\.db$/i, /\.DS_Store$/,
  // fora do pacote: licença "todos os direitos reservados" ou origem desconhecida
  /xaero/i, /(^|[\\/])fpsplus\.zip$/i];

const sha1 = (arq) => new Promise((ok, erro) => {
  const h = crypto.createHash('sha1');
  fs.createReadStream(arq).on('data', (d) => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', erro);
});

function listar(dir, base = '') {
  const r = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) r.push(...listar(path.join(dir, e.name), rel));
    else if (!IGNORAR.some((re) => re.test(rel))) r.push(rel);
  }
  return r;
}

// Mods opcionais: arquivo opcionais.json ao lado deste script, ex.:
// [{ "id": "minimapa", "nome": "Minimapa", "descricao": "...", "padrao": true, "contem": ["mods/Xaero"] }]
const OPCIONAIS = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'opcionais.json'), 'utf8')); } catch { return []; } })();

(async () => {
  const entradas = []; // { origem (absoluta), destino (relativo à pasta do jogo) }
  for (const p of PASTAS) {
    const dir = path.join(pasta, p);
    if (!fs.existsSync(dir)) continue;
    for (const rel of listar(dir)) entradas.push({ origem: path.join(dir, ...rel.split('/')), destino: `${p}/${rel}` });
  }
  // Forge: o Technic guarda em bin/. O launcher usa como uma "versão" customizada.
  const bin = path.join(pasta, 'bin');
  if (fs.existsSync(path.join(bin, 'version.json')) && fs.existsSync(path.join(bin, 'modpack.jar'))) {
    entradas.push({ origem: path.join(bin, 'version.json'), destino: `versions/${FORGE_ID}/${FORGE_ID}.json` });
    entradas.push({ origem: path.join(bin, 'modpack.jar'), destino: `versions/${FORGE_ID}/${FORGE_ID}.jar` });
  }

  fs.mkdirSync(path.join(saida, 'arquivos'), { recursive: true });
  const arquivos = [];
  for (const e of entradas) {
    const hash = await sha1(e.origem);
    const tamanho = fs.statSync(e.origem).size;
    const alvo = path.join(saida, 'arquivos', hash);
    if (!fs.existsSync(alvo)) fs.copyFileSync(e.origem, alvo);
    const item = { caminho: e.destino, sha1: hash, tamanho };
    const grupo = OPCIONAIS.find((o) => (o.contem || []).some((s) => e.destino.toLowerCase().includes(String(s).toLowerCase())));
    if (grupo) item.opcional = grupo.id;
    arquivos.push(item);
  }
  arquivos.sort((a, b) => a.caminho.localeCompare(b.caminho));
  const manifest = {
    nome: 'QuimeraMC', versao, minecraft: '1.7.10', forge: FORGE_ID, java: 8,
    servidor: 'br1.xmxcloud.net:25583', urlBase: urlBase.replace(/\/$/, ''), limpar: LIMPAR, arquivos,
    opcionais: OPCIONAIS.map(({ id, nome, descricao, padrao }) => ({ id, nome, descricao, padrao: padrao !== false })),
  };
  fs.writeFileSync(path.join(saida, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const total = arquivos.reduce((a, f) => a + f.tamanho, 0);
  console.log(`manifest.json: ${arquivos.length} arquivos, ${(total / 1048576).toFixed(1)} MB, versão ${versao}`);
  console.log(`Arquivos para publicar: ${path.join(saida, 'arquivos')} (cada um com o nome = SHA-1)`);
})();
