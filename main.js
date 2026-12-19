// Launcher do QuimeraMC (código aberto, licença MIT).
// Fluxo: login Microsoft oficial -> atualiza o modpack -> garante Java 8 -> abre o jogo já no servidor.
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const config = require('./config.json');
const ICONE = path.join(__dirname, 'icone.png'); // logo da QuimeraMC (barra de tarefas, janelas e bandeja)
const logoBandeja = () => { try { const i = require('electron').nativeImage.createFromPath(ICONE); return i.isEmpty() ? null : i.resize({ width: 32, height: 32 }); } catch { return null; } };
const { sincronizar } = require('./atualizador');
const { garantirJava } = require('./java');

let janela;
let jogando = false;
const pastaJogo = path.join(process.env.APPDATA || app.getPath('appData'), config.pastaJogo);
const arquivoConta = () => path.join(app.getPath('userData'), 'conta.json');

// ---------- console (como o do Technic): etapas do launcher e saída do jogo ao vivo ----------
let janelaConsole = null, ultimoStatus = '';
const linhasConsole = [];
function escreverConsole(texto) {
  const t = String(texto).replace(/--accessToken \S+/g, '--accessToken ***');
  for (const l of t.split(/\r?\n/)) if (l) linhasConsole.push(l);
  while (linhasConsole.length > 6000) linhasConsole.shift();
  if (janelaConsole && !janelaConsole.isDestroyed()) janelaConsole.webContents.send('consola:linha', t);
}
function abrirConsole() {
  if (janelaConsole && !janelaConsole.isDestroyed()) { janelaConsole.show(); janelaConsole.focus(); return; }
  janelaConsole = new BrowserWindow({
    icon: ICONE, width: 900, height: 520, minWidth: 520, minHeight: 280, backgroundColor: '#0c0a12', title: 'QuimeraMC - Console', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload-console.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  janelaConsole.setMenu(null);
  janelaConsole.loadFile('console.html');
  janelaConsole.webContents.on('will-navigate', (e) => e.preventDefault());
  janelaConsole.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  janelaConsole.on('closed', () => { janelaConsole = null; });
}
ipcMain.handle('consola:historico', () => linhasConsole.slice());
ipcMain.handle('consola:limpar', () => { linhasConsole.length = 0; });
ipcMain.handle('consola:abrir', () => abrirConsole());

function status(texto, extra = {}) {
  if (janela) janela.webContents.send('status', { texto, ...extra });
  if (texto !== ultimoStatus && !/^(Baixando mods|Preparando o jogo)/.test(texto)) { ultimoStatus = texto; escreverConsole(`[launcher] ${texto}`); }
}

// Pequena janela de "atualizando o launcher" (só aparece se houver versão nova)
async function atualizarLauncher() {
  let aviso = null;
  const html = '<body style="margin:0;background:#0e0a16;color:#eee;font:15px Segoe UI,sans-serif;display:flex;flex-direction:column;justify-content:center;height:100vh;padding:0 28px;box-sizing:border-box;-webkit-app-region:drag"><div id=t>Procurando atualização...</div><div style="margin-top:14px;height:8px;background:#2a2238;border-radius:4px;overflow:hidden"><div id=b style="height:100%;width:0;background:linear-gradient(90deg,#8b5cf6,#f59e0b)"></div></div></body>';
  const avisar = (d) => {
    if (!aviso) {
      aviso = new BrowserWindow({ icon: ICONE, width: 420, height: 130, frame: false, resizable: false, backgroundColor: '#0e0a16', alwaysOnTop: true, webPreferences: { sandbox: true, contextIsolation: true } });
      aviso.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    }
    if (d.erro || d.fim) return;
    const js = `document.getElementById('t').textContent=${JSON.stringify(d.texto)};document.getElementById('b').style.width='${Math.round((d.progresso || 0) * 100)}%'`;
    aviso.webContents.executeJavaScript(js).catch(() => {});
  };
  let iniciou = false;
  try { iniciou = await require('./autoatualizar').verificar(avisar); } catch { iniciou = false; }
  if (aviso && !aviso.isDestroyed()) aviso.destroy();
  return iniciou;
}

app.whenReady().then(async () => {
  if (await atualizarLauncher()) { app.quit(); return; }
  janela = new BrowserWindow({
    icon: ICONE, width: 1120, height: 720, resizable: false, frame: false, backgroundColor: '#0e0a16', title: 'QuimeraMC Launcher',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  janela.loadFile('index.html');
  // Nenhuma navegação ou janela nova dentro do launcher: links abrem no navegador, só os permitidos
  janela.webContents.on('will-navigate', (e) => e.preventDefault());
  janela.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  janela.on('closed', () => app.quit());
});
app.on('window-all-closed', () => app.quit());
ipcMain.handle('sair', () => app.quit());
ipcMain.handle('minimizar', () => janela && janela.minimize());

// ---------- ajustes do jogador (RAM) ----------
const arquivoAjustes = () => path.join(app.getPath('userData'), 'ajustes.json');
const ramTotalGB = () => Math.floor(require('os').totalmem() / 1024 ** 3);
const ramPadrao = () => Math.max(2, Math.min(parseInt(config.memoria.max, 10) || 4, ramTotalGB() - 4));
const TEMAS = ['auto', 'arcano', 'industrial'];
function lerAjustes() {
  let a = {};
  try { a = JSON.parse(fs.readFileSync(arquivoAjustes(), 'utf8')); } catch { /* sem ajustes ainda */ }
  const ram = Math.min(Math.max(2, Number(a.ram) || ramPadrao()), Math.max(2, ramTotalGB() - 2));
  return {
    ram, tema: TEMAS.includes(a.tema) ? a.tema : 'auto', minimizar: a.minimizar !== false, animacoes: a.animacoes !== false, console: a.console !== false,
    avisarServidor: a.avisarServidor !== false, perfil: PERFIS[a.perfil] ? a.perfil : 'manual',
    desativados: Array.isArray(a.desativados) ? a.desativados.filter((x) => /^[\w-]{1,40}$/.test(x)).slice(0, 100) : [],
  };
}
// Perfis de desempenho: memória e opções de vídeo do jogo (renderDistance em chunks)
const PERFIS = {
  fraco: { ram: 4, opcoes: { renderDistance: 4, fancyGraphics: 'false', particles: 2 } },
  medio: { ram: 6, opcoes: { renderDistance: 8, fancyGraphics: 'true', particles: 1 } },
  forte: { ram: 10, opcoes: { renderDistance: 12, fancyGraphics: 'true', particles: 0 } },
};
function escreverOpcoes(opcoes) {
  const arq = path.join(pastaJogo, 'options.txt');
  let linhas = [];
  try { linhas = fs.readFileSync(arq, 'utf8').split(/\r?\n/).filter((l) => l !== ''); } catch { /* ainda não existe */ }
  for (const [k, v] of Object.entries(opcoes)) {
    const i = linhas.findIndex((l) => l.startsWith(`${k}:`));
    if (i >= 0) linhas[i] = `${k}:${v}`; else linhas.push(`${k}:${v}`);
  }
  fs.mkdirSync(pastaJogo, { recursive: true });
  fs.writeFileSync(arq, linhas.join('\n') + '\n');
}
ipcMain.handle('ajustes:ler', () => ({ ...lerAjustes(), ramTotal: ramTotalGB(), servidor: `${config.servidor.host}:${config.servidor.porta}` }));
ipcMain.handle('ajustes:salvar', (_e, novo) => {
  const atual = lerAjustes();
  const a = { ...atual };
  if (novo && Number.isFinite(Math.round(Number(novo.ram))) && novo.ram !== undefined) { a.ram = Math.round(Number(novo.ram)); a.perfil = 'manual'; }
  if (novo && TEMAS.includes(novo.tema)) a.tema = novo.tema;
  if (novo && typeof novo.minimizar === 'boolean') a.minimizar = novo.minimizar;
  if (novo && typeof novo.animacoes === 'boolean') a.animacoes = novo.animacoes;
  if (novo && typeof novo.console === 'boolean') a.console = novo.console;
  if (novo && typeof novo.avisarServidor === 'boolean') a.avisarServidor = novo.avisarServidor;
  if (novo && Array.isArray(novo.desativados)) a.desativados = novo.desativados;
  if (novo && (novo.perfil === 'manual' || PERFIS[novo.perfil])) a.perfil = novo.perfil;
  fs.writeFileSync(arquivoAjustes(), JSON.stringify(a));
  return lerAjustes();
});
// Perfil de desempenho: um clique ajusta a RAM e as opções de vídeo do jogo
ipcMain.handle('perfil:aplicar', (_e, nome) => {
  const p = PERFIS[nome];
  if (!p) return { erro: 'Perfil desconhecido.' };
  try {
    const ram = Math.max(2, Math.min(p.ram, ramTotalGB() - 2));
    escreverOpcoes(p.opcoes);
    fs.writeFileSync(arquivoAjustes(), JSON.stringify({ ...lerAjustes(), ram, perfil: nome }));
    return { ok: true, ...lerAjustes() };
  } catch (e) { return { erro: e.message }; }
});

// ---------- modpack: o que mudou, mods opcionais e reparo ----------
const { comparar } = require('./atualizador');
ipcMain.handle('modpack:info', async () => {
  try {
    const off = lerAjustes().desativados;
    const c = await comparar(pastaJogo, config.manifestUrl, { desativados: off });
    const nome = (p) => path.basename(p).replace(/\.(jar|zip|disabled)$/i, '');
    return {
      versao: c.versao, novos: c.novos.map(nome).slice(0, 80), mudados: c.mudados.map(nome).slice(0, 80), removidos: c.removidos.map(nome).slice(0, 80),
      opcionais: c.opcionais.map((o) => ({ id: o.id, nome: o.nome, descricao: o.descricao || '', ativo: !off.includes(o.id) })),
    };
  } catch (e) { return { erro: e.message }; }
});
ipcMain.handle('opcional:definir', (_e, id, ativo) => {
  if (!/^[\w-]{1,40}$/.test(String(id))) return { erro: 'Mod inválido.' };
  const off = new Set(lerAjustes().desativados);
  if (ativo) off.delete(id); else off.add(id);
  fs.writeFileSync(arquivoAjustes(), JSON.stringify({ ...lerAjustes(), desativados: [...off] }));
  return { ok: true };
});
// Reparar: confere TODOS os arquivos pelo hash, baixa de novo o que estiver quebrado e refaz o Minecraft base
ipcMain.handle('reparar', async () => {
  if (jogando) return { erro: 'Feche o jogo antes de reparar.' };
  jogando = true;
  try {
    status('Reparando: conferindo todos os arquivos...');
    const r = await sincronizar(pastaJogo, config.manifestUrl, (p) => status(
      p.fase === 'baixando' ? `Reparando: baixando (${p.atual}/${p.total})` : 'Reparando: conferindo arquivos...',
      { progresso: p.total ? p.atual / p.total : 0 }), { desativados: lerAjustes().desativados });
    try { fs.rmSync(path.join(pastaJogo, 'versions', '1.7.10', '1.7.10.jar'), { force: true }); } catch { /* em uso */ }
    status('Reparando: refazendo o Minecraft 1.7.10...');
    await prepararJars(r.manifest.forge);
    status(`Reparo concluído: ${r.refeitos.length} arquivo(s) refeito(s).`);
    return { ok: true, refeitos: r.refeitos.length, lista: r.refeitos.slice(0, 20) };
  } catch (e) { status(`Erro no reparo: ${e.message}`, { erro: true }); return { erro: e.message }; }
  finally { jogando = false; }
});

// ---------- notícias do Discord (via bot) ----------
const urlBot = (rota) => { const u = new URL(config.chatUrl); u.pathname = rota; u.search = ''; return u; };
ipcMain.handle('noticias', async () => {
  try {
    const r = await fetch(urlBot('/api/noticias'), { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    return { itens: (j.itens || []).slice(0, 8).map((n) => ({ titulo: String(n.titulo || ''), texto: String(n.texto || ''), autor: String(n.autor || ''), data: Number(n.data) || 0 })) };
  } catch (e) { return { erro: e.message }; }
});

// ---------- capturas de tela ----------
const pastaPrints = () => path.join(pastaJogo, 'screenshots');
const nomePrintOk = (n) => typeof n === 'string' && /^[\w .()\-]{1,120}\.(png|jpg|jpeg)$/i.test(n);
ipcMain.handle('prints:listar', () => {
  try {
    const { nativeImage } = require('electron');
    const arqs = fs.readdirSync(pastaPrints()).filter(nomePrintOk)
      .map((n) => ({ n, t: fs.statSync(path.join(pastaPrints(), n)).mtimeMs })).sort((a, b) => b.t - a.t).slice(0, 24);
    return { itens: arqs.map((a) => {
      const img = nativeImage.createFromPath(path.join(pastaPrints(), a.n));
      return { nome: a.n, data: a.t, mini: img.isEmpty() ? null : img.resize({ width: 320 }).toDataURL() };
    }) };
  } catch { return { itens: [] }; }
});
ipcMain.handle('prints:pasta', () => { fs.mkdirSync(pastaPrints(), { recursive: true }); return require('electron').shell.openPath(pastaPrints()); });
ipcMain.handle('prints:abrir', (_e, n) => { if (nomePrintOk(n)) return require('electron').shell.openPath(path.join(pastaPrints(), n)); });
ipcMain.handle('prints:enviar', async (_e, n) => {
  try {
    if (!nomePrintOk(n)) return { erro: 'Arquivo inválido.' };
    const { nativeImage } = require('electron');
    let img = nativeImage.createFromPath(path.join(pastaPrints(), n));
    if (img.isEmpty()) return { erro: 'Não consegui abrir a imagem.' };
    if (img.getSize().width > 1280) img = img.resize({ width: 1280 });
    const jpg = img.toJPEG(82);
    const mc = await entrar(); const auth = mc.mclc();
    const { desafio } = await (await fetch(urlBot('/api/chat/desafio'))).json();
    const j = await fetch('https://sessionserver.mojang.com/session/minecraft/join', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessToken: auth.access_token, selectedProfile: auth.uuid, serverId: desafio }) });
    if (j.status !== 204) throw new Error('A Mojang não confirmou a sua sessão. Tente entrar de novo.');
    const r = await fetch(urlBot('/api/chat/print'), { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nick: auth.name, desafio, imagem: jpg.toString('base64') }) });
    const d = await r.json().catch(() => ({}));
    return r.ok ? { ok: true } : { erro: d.erro || `Erro ${r.status}` };
  } catch (e) { return { erro: e.message }; }
});

// ---------- relatório de erro (sem dados sensíveis) ----------
function limpar(t) {
  return String(t)
    .replace(/--accessToken\s+\S+/gi, '--accessToken ***').replace(/eyJ[\w.-]{20,}/g, '***token***')
    .replace(/(access_?token|refresh_?token|session|authorization)(["'=: ]+)[\w.\-]{16,}/gi, '$1$2***')
    .replace(/--uuid\s+[0-9a-f-]{32,36}/gi, '--uuid ***').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '********-uuid')
    .replace(/([A-Za-z]:\\Users\\)[^\\\s"']+/g, '$1***').replace(/(\/Users\/|\/home\/)[^\/\s"']+/g, '$1***')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '***@***');
}
ipcMain.handle('erro:relatorio', () => {
  try {
    let log = '';
    try { log = fs.readFileSync(path.join(pastaJogo, 'launcher.log'), 'utf8'); } catch { /* sem log ainda */ }
    if (!log) log = linhasConsole.join('\n');
    const os = require('os');
    const cab = [`QuimeraMC Launcher ${app.getVersion()} | ${os.type()} ${os.release()} | RAM ${ramTotalGB()} GB | jogo: ${lerAjustes().ram} GB`,
      `Servidor: ${config.servidor.host}:${config.servidor.porta}`, `Gerado em ${new Date().toISOString()}`, '--- últimas linhas ---'].join('\n');
    const texto = limpar(`${cab}\n${log.split(/\r?\n/).slice(-300).join('\n')}`);
    require('electron').clipboard.writeText(texto);
    try { fs.writeFileSync(path.join(pastaJogo, 'relatorio-erro.txt'), texto); } catch { /* só a área de transferência */ }
    return { ok: true, linhas: texto.split('\n').length };
  } catch (e) { return { erro: e.message }; }
});
// Ranking público do bot (tempo jogado, abates, mortes e essência de cada jogador)
ipcMain.handle('ranking', async () => {
  try {
    const url = new URL(config.chatUrl); url.pathname = '/api/ranking'; url.search = '';
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    return { jogadores: (j.jogadores || []).slice(0, 200).map((x) => ({ nick: String(x.nick), segundos: Number(x.segundos) || 0, kills: Number(x.kills) || 0, mortes: Number(x.mortes) || 0, essencia: x.essencia || null })) };
  } catch (e) { return { erro: e.message }; }
});
ipcMain.handle('pasta', () => { fs.mkdirSync(pastaJogo, { recursive: true }); return require('electron').shell.openPath(pastaJogo); });
const LINKS = { discord: 'https://discord.gg/u8jZjSrYTp', site: 'https://quimeramc.com.br', codigo: 'https://github.com/OnlyGuilhermeExE/quimeramc-modpack' };
ipcMain.handle('link', (_e, nome) => { if (LINKS[nome]) require('electron').shell.openExternal(LINKS[nome]); });

// ---------- status do servidor (ping de lista de servidores, protocolo 1.7) ----------
const varint = (n) => { const b = []; do { let t = n & 0x7f; n >>>= 7; if (n) t |= 0x80; b.push(t); } while (n); return Buffer.from(b); };
function pingServidor() {
  return new Promise((resolve) => {
    const net = require('net');
    const t0 = Date.now();
    const s = net.connect({ host: config.servidor.host, port: config.servidor.porta });
    let buf = Buffer.alloc(0);
    const fim = (r) => { s.destroy(); resolve(r); };
    s.setTimeout(5000, () => fim({ online: false }));
    s.on('error', () => fim({ online: false }));
    s.on('connect', () => {
      const host = Buffer.from(config.servidor.host);
      const porta = Buffer.alloc(2); porta.writeUInt16BE(config.servidor.porta);
      const corpo = Buffer.concat([varint(0), varint(5), varint(host.length), host, porta, varint(1)]);
      s.write(Buffer.concat([varint(corpo.length), corpo, Buffer.from([1, 0])]));
    });
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      try {
        let i = 0; const ler = () => { let n = 0, sh = 0, b; do { b = buf[i++]; if (b === undefined) throw new Error('curto'); n |= (b & 0x7f) << sh; sh += 7; } while (b & 0x80); return n; };
        const total = ler(); const ini = i; if (buf.length < ini + total) return;
        ler(); const len = ler();
        const j = JSON.parse(buf.slice(i, i + len).toString('utf8'));
        fim({ online: true, ms: Date.now() - t0, jogadores: j.players ? j.players.online : 0, max: j.players ? j.players.max : 0 });
      } catch { /* espera mais dados */ }
    });
  });
}
ipcMain.handle('servidor:status', pingServidor);

// ---------- bandeja do sistema + aviso quando o servidor volta ----------
// Com o launcher escondido durante o jogo, o ícone da bandeja é o caminho de volta.
let bandeja = null;
function iconeBandeja() {
  // PNG 32x32 gerado na hora (círculo roxo com miolo laranja), sem depender de arquivo de imagem
  const zlib = require('zlib'); const T = 32;
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const bloco = (tipo, dados) => { const t = Buffer.from(tipo); const l = Buffer.alloc(4); l.writeUInt32BE(dados.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, dados]))); return Buffer.concat([l, t, dados, c]); };
  const cru = Buffer.alloc((T * 4 + 1) * T);
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const d = Math.hypot(x - 15.5, y - 15.5), o = y * (T * 4 + 1) + 1 + x * 4;
    const [r, g, b] = d < 6 ? [255, 138, 61] : [165, 107, 255];
    if (d <= 15) { cru[o] = r; cru[o + 1] = g; cru[o + 2] = b; cru[o + 3] = 255; }
  }
  for (let y = 0; y < T; y++) cru[y * (T * 4 + 1)] = 0;
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(T, 0); ihdr.writeUInt32BE(T, 4); ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), bloco('IHDR', ihdr), bloco('IDAT', zlib.deflateSync(cru)), bloco('IEND', Buffer.alloc(0))]);
  return require('electron').nativeImage.createFromBuffer(png);
}
function mostrarJanela() { if (janela && !janela.isDestroyed()) { if (janela.isMinimized()) janela.restore(); janela.show(); janela.focus(); } }
function criarBandeja() {
  try {
    const { Tray, Menu } = require('electron');
    bandeja = new Tray(logoBandeja() || iconeBandeja());
    bandeja.setToolTip('QuimeraMC Launcher');
    bandeja.setContextMenu(Menu.buildFromTemplate([
      { label: 'Abrir o launcher', click: mostrarJanela }, { label: 'Console do jogo', click: () => abrirConsole() },
      { type: 'separator' }, { label: 'Sair', click: () => app.quit() },
    ]));
    bandeja.on('click', mostrarJanela);
  } catch { /* sem bandeja: tudo continua funcionando */ }
}
let servidorEstava = null; // null = ainda não sabemos
function vigiarServidor() {
  const olhar = async () => {
    const s = await pingServidor();
    if (servidorEstava === false && s.online && lerAjustes().avisarServidor) {
      try { const { Notification } = require('electron'); const n = new Notification({ title: 'QuimeraMC', body: 'O servidor voltou e já está online. Bom jogo!' }); n.on('click', mostrarJanela); n.show(); } catch { /* sem notificações */ }
    }
    servidorEstava = s.online;
    if (bandeja && !bandeja.isDestroyed()) bandeja.setToolTip(`QuimeraMC · ${s.online ? `online (${s.jogadores}/${s.max})` : 'servidor offline'}`);
  };
  olhar(); setInterval(olhar, 30000);
}
app.whenReady().then(() => { criarBandeja(); vigiarServidor(); });

// ---------- chat ao vivo (jogo + Discord) ----------
// Recebe as mensagens por SSE do bot. O launcher nunca tem o token do bot; só lê, e para falar
// prova quem é pela Mojang (o token da conta fica no PC, só um desafio passa pelo bot).
let chatAtivo = false;
async function conectarChat() {
  if (chatAtivo || !config.chatUrl) return;
  chatAtivo = true;
  const aoLinha = (l) => {
    if (!l.startsWith('data: ')) return;
    try { const m = JSON.parse(l.slice(6)); if (janela && !janela.isDestroyed()) janela.webContents.send('chat:msg', m); } catch { /* linha inválida */ }
  };
  for (;;) {
    try {
      if (janela && !janela.isDestroyed()) janela.webContents.send('chat:estado', 'conectando');
      const r = await fetch(config.chatUrl, { headers: { Accept: 'text/event-stream' } });
      if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
      if (janela && !janela.isDestroyed()) janela.webContents.send('chat:estado', 'ligado');
      const dec = new TextDecoder(); let resto = '';
      for await (const pedaco of r.body) {
        resto += dec.decode(pedaco, { stream: true });
        let i;
        while ((i = resto.indexOf('\n\n')) >= 0) { resto.slice(0, i).split('\n').forEach(aoLinha); resto = resto.slice(i + 2); }
      }
    } catch { /* cai e tenta de novo */ }
    if (janela && !janela.isDestroyed()) janela.webContents.send('chat:estado', 'caiu');
    await new Promise((ok) => setTimeout(ok, 5000));
  }
}
ipcMain.handle('chat:iniciar', () => { conectarChat(); });
ipcMain.handle('chat:enviar', async (_e, texto) => {
  try {
    const t = String(texto || '').trim().slice(0, 220);
    if (!t) return { erro: 'Mensagem vazia.' };
    const mc = await entrar();
    const auth = mc.mclc();
    const base = config.chatUrl;
    const { desafio } = await (await fetch(`${base}/desafio`)).json();
    // "join" na Mojang: prova que somos o dono da conta sem entregar o token a ninguém
    const j = await fetch('https://sessionserver.mojang.com/session/minecraft/join', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessToken: auth.access_token, selectedProfile: auth.uuid, serverId: desafio }),
    });
    if (j.status !== 204) throw new Error('A Mojang não confirmou a sua sessão. Tente entrar de novo.');
    const r = await fetch(`${base}/enviar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nick: auth.name, desafio, texto: t }) });
    const d = await r.json().catch(() => ({}));
    return r.ok ? { ok: true } : { erro: d.erro || `Erro ${r.status}` };
  } catch (e) { return { erro: e.message }; }
});

// ---------- conta e skin ----------
const mcPerfil = async (mc) => {
  const r = await fetch('https://api.minecraftservices.com/minecraft/profile', { headers: { Authorization: `Bearer ${mc.mclc().access_token}` } });
  if (!r.ok) throw new Error(`Perfil recusado (HTTP ${r.status})`);
  return r.json();
};
const dataUrl = (buf) => `data:image/png;base64,${Buffer.from(buf).toString('base64')}`;
async function skinDoPerfil(p) {
  const ativa = (p.skins || []).find((x) => x.state === 'ACTIVE') || (p.skins || [])[0];
  // A Mojang devolve o endereço como http://textures.minecraft.net/...; aceitamos e baixamos por https
  const url = ativa && typeof ativa.url === 'string' ? ativa.url.replace(/^http:\/\//i, 'https://') : '';
  if (!/^https:\/\/textures\.minecraft\.net\//.test(url)) return { imagem: null, modelo: 'classic' };
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return { imagem: dataUrl(Buffer.from(await r.arrayBuffer())), modelo: ativa.variant === 'SLIM' ? 'slim' : 'classic' };
  } catch { return { imagem: null, modelo: 'classic' }; }
}
// Conta já salva: mostra o nick sem abrir janela de login
ipcMain.handle('conta:salva', async () => {
  try {
    if (!fs.existsSync(arquivoConta())) return null;
    const { Auth } = require('msmc');
    const xbox = await new Auth('select_account').refresh(JSON.parse(fs.readFileSync(arquivoConta(), 'utf8')).token);
    const mc = await xbox.getMinecraft();
    fs.writeFileSync(arquivoConta(), JSON.stringify({ token: xbox.save() }));
    const p = await mcPerfil(mc);
    return { nome: p.name, ...(await skinDoPerfil(p)) };
  } catch { return null; }
});
ipcMain.handle('conta:entrar', async () => {
  try { const mc = await entrar(); const p = await mcPerfil(mc); return { nome: p.name, ...(await skinDoPerfil(p)) }; }
  catch (e) { return { erro: e.message }; }
});
ipcMain.handle('conta:sair', () => { try { fs.unlinkSync(arquivoConta()); } catch { /* já estava deslogado */ } return true; });

let skinPendente = null; // arquivo validado, esperando o jogador confirmar
ipcMain.handle('skin:escolher', async () => {
  const { dialog } = require('electron');
  const r = await dialog.showOpenDialog(janela, { title: 'Escolha a skin (PNG)', filters: [{ name: 'Skin (PNG)', extensions: ['png'] }], properties: ['openFile'] });
  if (r.canceled || !r.filePaths[0]) return { cancelado: true };
  try {
    const png = fs.readFileSync(r.filePaths[0]);
    const ok = png.length > 24 && png.readUInt32BE(0) === 0x89504e47 && png.readUInt32BE(4) === 0x0d0a1a0a;
    const larg = ok ? png.readUInt32BE(16) : 0, alt = ok ? png.readUInt32BE(20) : 0;
    if (!ok || larg !== 64 || (alt !== 64 && alt !== 32)) throw new Error('A skin precisa ser um PNG de 64x64 (ou 64x32).');
    if (png.length > 24 * 1024) throw new Error('Arquivo grande demais para uma skin (máximo 24 KB).');
    skinPendente = png;
    return { imagem: dataUrl(png), nome: path.basename(r.filePaths[0]) };
  } catch (e) { skinPendente = null; return { erro: e.message }; }
});
ipcMain.handle('skin:aplicar', async (_e, modelo) => {
  if (!skinPendente) return { erro: 'Escolha um arquivo primeiro.' };
  try {
    const mc = await entrar();
    const form = new FormData();
    form.append('variant', modelo === 'slim' ? 'slim' : 'classic');
    form.append('file', new Blob([skinPendente], { type: 'image/png' }), 'skin.png');
    const r = await fetch('https://api.minecraftservices.com/minecraft/profile/skins', { method: 'POST', headers: { Authorization: `Bearer ${mc.mclc().access_token}` }, body: form });
    if (!r.ok) throw new Error(`A Mojang recusou a skin (HTTP ${r.status}).`);
    const p = await r.json();
    skinPendente = null;
    return { ok: true, ...(await skinDoPerfil(p)) };
  } catch (e) { return { erro: e.message }; }
});

// Login Microsoft oficial. O launcher nunca vê a senha: ela é digitada na janela da Microsoft.
async function entrar() {
  const { Auth } = require('msmc');
  const auth = new Auth('select_account');
  try {
    if (fs.existsSync(arquivoConta())) {
      const salvo = JSON.parse(fs.readFileSync(arquivoConta(), 'utf8'));
      const xbox = await auth.refresh(salvo.token);
      const mc = await xbox.getMinecraft();
      fs.writeFileSync(arquivoConta(), JSON.stringify({ token: xbox.save() }));
      return mc;
    }
  } catch { /* sessão expirou: pede login de novo */ }
  const xbox = await auth.launch('electron');
  const mc = await xbox.getMinecraft();
  fs.writeFileSync(arquivoConta(), JSON.stringify({ token: xbox.save() }));
  return mc;
}

// O modpack.jar do Technic é o Forge "universal" (~3 MB), não o Minecraft. O jogo precisa dos dois:
// o Forge vai para a pasta de bibliotecas e o Minecraft original (1.7.10) é baixado da Mojang.
async function prepararJars(forgeId) {
  const forgeNaVersao = path.join(pastaJogo, 'versions', forgeId, `${forgeId}.jar`);
  const numero = forgeId.replace(/^1\.7\.10-Forge/, '1.7.10-'); // ex.: 1.7.10-10.13.4.1614-1.7.10
  const forgeNaLib = path.join(pastaJogo, 'libraries', 'net', 'minecraftforge', 'forge', numero, `forge-${numero}.jar`);
  if (fs.existsSync(forgeNaVersao)) {
    const tam = fs.statSync(forgeNaVersao).size;
    if (!fs.existsSync(forgeNaLib) || fs.statSync(forgeNaLib).size !== tam) {
      fs.mkdirSync(path.dirname(forgeNaLib), { recursive: true });
      fs.copyFileSync(forgeNaVersao, forgeNaLib);
    }
  }
  // Bibliotecas do Forge: os servidores antigos (files.minecraftforge.net) saíram do ar, então baixamos
  // nós mesmos de fontes que funcionam. Depois tiramos o "url" do JSON para o MCLC não sobrescrever.
  const jsonForge = path.join(pastaJogo, 'versions', forgeId, `${forgeId}.json`);
  const vj = JSON.parse(fs.readFileSync(jsonForge, 'utf8'));
  for (const lib of vj.libraries || []) {
    const [g, a, ver] = lib.name.split(':');
    if (a === 'forge' && g === 'net.minecraftforge') { delete lib.url; continue; }
    const rel = path.join('libraries', ...g.split('.'), a, ver, `${a}-${ver}.jar`);
    const alvo = path.join(pastaJogo, rel);
    if (!fs.existsSync(alvo) || fs.statSync(alvo).size < 1000) {
      const sub = [...g.split('.'), a, ver, `${a}-${ver}.jar`].join('/');
      const fontes = [lib.url && lib.url.replace(/^http:/, 'https:') + sub, `https://libraries.minecraft.net/${sub}`, `https://repo1.maven.org/maven2/${sub}`].filter(Boolean);
      let ok = false;
      for (const u of fontes) {
        try {
          const resp = await fetch(u);
          if (!resp.ok) continue;
          const b = Buffer.from(await resp.arrayBuffer());
          if (b.length < 1000 || b[0] !== 0x50 || b[1] !== 0x4b) continue; // precisa ser um zip/jar
          fs.mkdirSync(path.dirname(alvo), { recursive: true });
          fs.writeFileSync(alvo, b);
          ok = true; break;
        } catch { /* tenta a próxima fonte */ }
      }
      if (!ok) throw new Error(`Não consegui baixar a biblioteca ${lib.name}`);
    }
    delete lib.url;
  }
  fs.writeFileSync(jsonForge, JSON.stringify(vj, null, 2));

  const vanilla = path.join(pastaJogo, 'versions', '1.7.10', '1.7.10.jar');
  if (!fs.existsSync(vanilla)) {
    const lista = await (await fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json')).json();
    const v = lista.versions.find((x) => x.id === '1.7.10');
    const info = await (await fetch(v.url)).json();
    const dados = Buffer.from(await (await fetch(info.downloads.client.url)).arrayBuffer());
    if (require('crypto').createHash('sha1').update(dados).digest('hex') !== info.downloads.client.sha1) throw new Error('Minecraft 1.7.10 baixado corrompido');
    fs.mkdirSync(path.dirname(vanilla), { recursive: true });
    fs.writeFileSync(vanilla, dados);
  }
  return vanilla;
}

ipcMain.handle('jogar', async () => {
  if (jogando) return;
  jogando = true;
  try {
    if (lerAjustes().console) abrirConsole();
    status('Entrando com a sua conta Microsoft...');
    const mc = await entrar();
    if (!mc.validate()) throw new Error('Esta conta não tem o Minecraft Java. É preciso ter o jogo original.');

    status('Verificando o modpack...');
    const r = await sincronizar(pastaJogo, config.manifestUrl, (p) => status(
      p.fase === 'baixando' ? `Baixando mods (${p.atual}/${p.total})` : 'Verificando arquivos...',
      { progresso: p.total ? p.atual / p.total : 0 }), { desativados: lerAjustes().desativados });
    status(`Modpack ${r.versao} pronto${r.baixados ? ` (${r.baixados} arquivos atualizados)` : ''}.`);

    const java = await garantirJava(path.join(pastaJogo, '..', `${config.pastaJogo}-runtime`), (t) => status(t));

    status('Preparando o Minecraft 1.7.10...');
    const jarMinecraft = await prepararJars(r.manifest.forge);

    status('Abrindo o jogo...');
    const { Client } = require('minecraft-launcher-core');
    const jogo = new Client();
    // Guarda a saída do jogo num arquivo (sem a linha de comando, que contém o token de sessão)
    const registro = path.join(pastaJogo, 'launcher.log');
    fs.writeFileSync(registro, '');
    const anotar = (m) => fs.appendFileSync(registro, String(m).replace(/--accessToken \S+/g, '--accessToken ***') + '\n');
    jogo.on('debug', (m) => console.log(String(m).replace(/--accessToken \S+/g, '--accessToken ***')));
    jogo.on('data', (m) => { anotar(m); escreverConsole(m); });
    jogo.on('progress', (p) => status(`Preparando o jogo (${p.type})`, { progresso: p.total ? p.task / p.total : 0 }));
    jogo.on('close', (codigo) => {
      jogando = false;
      anotar(`[fim] código de saída ${codigo}`); escreverConsole(`[fim] código de saída ${codigo}`);
      status(codigo ? `O jogo fechou com erro (código ${codigo}). Veja ${registro}` : 'Jogo fechado. Pronto para jogar de novo.', { erro: !!codigo });
      if (janela && !janela.isDestroyed()) { if (janela.isMinimized()) janela.restore(); janela.show(); janela.focus(); }
    });
    await jogo.launch({
      // o Minecraft 1.7.10 quebra (NullPointerException) se --userProperties vier vazio
      authorization: { ...mc.mclc(), user_properties: '{}' },
      root: pastaJogo,
      javaPath: java,
      version: { number: '1.7.10', type: 'release', custom: r.manifest.forge },
      overrides: { minecraftJar: jarMinecraft },
      memory: { min: `${lerAjustes().ram}G`, max: `${lerAjustes().ram}G` },
      // Java 8 puro usa o coletor de lixo padrão, que dá engasgos num pack com 100+ mods; o G1 é bem mais suave
      customArgs: ['-XX:+UseG1GC', '-XX:+UnlockExperimentalVMOptions', '-XX:G1NewSizePercent=20', '-XX:G1ReservePercent=20',
        '-XX:MaxGCPauseMillis=50', '-XX:G1HeapRegionSize=32M'],
      server: { host: config.servidor.host, port: String(config.servidor.porta) },
    });
    status('Jogo iniciado. Bom jogo!');
    // Some da tela enquanto o jogo roda (o launcher continua vivo, sem janela) e volta quando o Minecraft fechar
    if (lerAjustes().minimizar && jogando && janela && !janela.isDestroyed()) setTimeout(() => { if (jogando && janela && !janela.isDestroyed()) janela.hide(); }, 3000);
  } catch (e) {
    jogando = false;
    if (janela && !janela.isDestroyed()) janela.show();
    status(`Erro: ${e.message}`, { erro: true });
  }
});
