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

    status('Abrindo o jogo...');
    const { Client } = require('minecraft-launcher-core');
    const jogo = new Client();
    jogo.on('debug', (m) => console.log(m));
    jogo.on('progress', (p) => status(`Preparando o jogo (${p.type})`, { progresso: p.total ? p.task / p.total : 0 }));
    jogo.on('close', () => { jogando = false; status('Jogo fechado. Pronto para jogar de novo.'); });
    await jogo.launch({
      authorization: mc.mclc(),
      root: pastaJogo,
      javaPath: java,
      version: { number: '1.7.10', type: 'release', custom: r.manifest.forge },
      memory: config.memoria,
      server: { host: config.servidor.host, port: String(config.servidor.porta) },
    });
    status('Jogo iniciado. Bom jogo!');
  } catch (e) {
    jogando = false;
    status(`Erro: ${e.message}`, { erro: true });
  }
});
