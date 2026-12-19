// Launcher do QuimeraMC (código aberto, licença MIT).
// Fluxo: login Microsoft oficial -> atualiza o modpack -> garante Java 8 -> abre o jogo já no servidor.
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const config = require('./config.json');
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
    width: 900, height: 520, minWidth: 520, minHeight: 280, backgroundColor: '#0c0a12', title: 'QuimeraMC - Console', autoHideMenuBar: true,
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
      aviso = new BrowserWindow({ width: 420, height: 130, frame: false, resizable: false, backgroundColor: '#0e0a16', alwaysOnTop: true, webPreferences: { sandbox: true, contextIsolation: true } });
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
    width: 1120, height: 720, resizable: false, frame: false, backgroundColor: '#0e0a16', title: 'QuimeraMC Launcher',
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
  return { ram, tema: TEMAS.includes(a.tema) ? a.tema : 'auto', minimizar: a.minimizar !== false, animacoes: a.animacoes !== false, console: a.console !== false };
}
ipcMain.handle('ajustes:ler', () => ({ ...lerAjustes(), ramTotal: ramTotalGB(), servidor: `${config.servidor.host}:${config.servidor.porta}` }));
ipcMain.handle('ajustes:salvar', (_e, novo) => {
  const atual = lerAjustes();
  const a = { ...atual };
  if (novo && Number.isFinite(Math.round(Number(novo.ram))) && novo.ram !== undefined) a.ram = Math.round(Number(novo.ram));
  if (novo && TEMAS.includes(novo.tema)) a.tema = novo.tema;
  if (novo && typeof novo.minimizar === 'boolean') a.minimizar = novo.minimizar;
  if (novo && typeof novo.animacoes === 'boolean') a.animacoes = novo.animacoes;
  if (novo && typeof novo.console === 'boolean') a.console = novo.console;
  fs.writeFileSync(arquivoAjustes(), JSON.stringify(a));
  return lerAjustes();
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
  if (!ativa || !/^https:\/\/textures\.minecraft\.net\//.test(ativa.url)) return { imagem: null, modelo: 'classic' };
  const img = Buffer.from(await (await fetch(ativa.url)).arrayBuffer());
  return { imagem: dataUrl(img), modelo: ativa.variant === 'SLIM' ? 'slim' : 'classic' };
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
      { progresso: p.total ? p.atual / p.total : 0 }));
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
