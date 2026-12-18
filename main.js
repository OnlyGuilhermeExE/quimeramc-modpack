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

function status(texto, extra = {}) { if (janela) janela.webContents.send('status', { texto, ...extra }); }

app.whenReady().then(() => {
  janela = new BrowserWindow({
    width: 560, height: 420, resizable: false, backgroundColor: '#14101c', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  janela.loadFile('index.html');
});
app.on('window-all-closed', () => app.quit());
ipcMain.handle('sair', () => app.quit());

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
    jogo.on('data', anotar);
    jogo.on('progress', (p) => status(`Preparando o jogo (${p.type})`, { progresso: p.total ? p.task / p.total : 0 }));
    jogo.on('close', (codigo) => {
      jogando = false;
      anotar(`[fim] código de saída ${codigo}`);
      status(codigo ? `O jogo fechou com erro (código ${codigo}). Veja ${registro}` : 'Jogo fechado. Pronto para jogar de novo.', { erro: !!codigo });
    });
    await jogo.launch({
      // o Minecraft 1.7.10 quebra (NullPointerException) se --userProperties vier vazio
      authorization: { ...mc.mclc(), user_properties: '{}' },
      root: pastaJogo,
      javaPath: java,
      version: { number: '1.7.10', type: 'release', custom: r.manifest.forge },
      overrides: { minecraftJar: jarMinecraft },
      memory: config.memoria,
      // Java 8 puro usa o coletor de lixo padrão, que dá engasgos num pack com 100+ mods; o G1 é bem mais suave
      customArgs: ['-XX:+UseG1GC', '-XX:+UnlockExperimentalVMOptions', '-XX:G1NewSizePercent=20', '-XX:G1ReservePercent=20',
        '-XX:MaxGCPauseMillis=50', '-XX:G1HeapRegionSize=32M'],
      server: { host: config.servidor.host, port: String(config.servidor.porta) },
    });
    status('Jogo iniciado. Bom jogo!');
  } catch (e) {
    jogando = false;
    status(`Erro: ${e.message}`, { erro: true });
  }
});
