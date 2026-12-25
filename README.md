# QuimeraMC Launcher

Launcher **de código aberto** do servidor QuimeraMC (Minecraft 1.7.10 + Forge).
Você clica em **Jogar**, ele atualiza o modpack, instala o Java 8 se precisar e abre o jogo já conectado ao servidor.

> Status: **v0.4.1 (beta)**. Notícias, mods opcionais, reparar instalação, prints com envio ao Discord, perfis de desempenho, aviso de servidor online, ranking, skin, chat e console do jogo.

> **A partir da versão 0.9.0** o launcher é feito em Rust e o código está em [launcher-rust/](launcher-rust/). Os arquivos na raiz são do launcher anterior (0.8).

## Baixar e jogar
1. Baixe o `QuimeraMC-Launcher.exe` na [página de Releases](https://github.com/OnlyGuilhermeExE/quimeramc-modpack/releases/tag/launcher-v0.4.1).
2. Dê dois cliques. É um arquivo único, não instala nada.
3. **Aviso do Windows:** como o programa ainda não tem assinatura digital (ela é paga), o Windows pode mostrar
   "O Windows protegeu o seu PC". Clique em **Mais informações** e depois em **Executar assim mesmo**.
   Se preferir não confiar, o código está aqui inteiro e você pode gerar o seu próprio `.exe` (veja abaixo).
4. Clique em **Jogar** e entre com a sua conta Microsoft (precisa ter o Minecraft Java original).

SHA-256 do `QuimeraMC-Launcher.exe` da v0.4.1, para você conferir:
`4dcf173cd33fa80d0f2b8748402a7e3046844451cf0d4ad8a581c2a89194b5e5`
(no PowerShell: `Get-FileHash QuimeraMC-Launcher.exe -Algorithm SHA256`)

O jogo usa 10 GB de memória por padrão (limitado pela RAM do seu PC); ajuste no launcher, em **Ajustes**.
Ao clicar em Jogar, abre uma janela de **console** com a saída do jogo (dá para desligar em Ajustes).

O launcher **se atualiza sozinho**: ao abrir, confere o GitHub e, se houver versão nova, baixa, confere o SHA-256 e reabre.

## Por que o código é aberto
Para você poder conferir o que o launcher faz antes de usar. Em resumo:

- **Login:** é o login oficial da Microsoft, numa janela da própria Microsoft. O launcher **nunca vê a sua senha**.
  Ele guarda só um token de sessão no seu computador (pasta de dados do app) para você não logar toda vez.
- **Rede:** o launcher só acessa (1) a lista do modpack neste repositório, (2) os arquivos dos mods listados nela,
  (3) o Java 8 oficial (Eclipse Temurin / Adoptium), (4) os servidores da Microsoft e da Mojang para entrar no jogo
  e trocar a skin e (5) o bot do QuimeraMC (`quimerabot.discloud.dev`), que entrega o chat ao vivo e o ranking.
- **Chat:** você lê o chat geral do jogo e do Discord. Para enviar uma mensagem, o launcher prova que você é o dono
  da conta com a Mojang (o token da sua conta nunca sai do seu computador) e só contas vinculadas podem falar.
- **Arquivos:** cada arquivo baixado é conferido por assinatura SHA-1. Se não bater, é recusado.
  O launcher só escreve dentro da pasta do jogo (`%APPDATA%\.quimeramc`).
- **Sem telemetria**, sem anúncios, sem coleta de dados.

## Como funciona
1. `manifest.json` lista cada arquivo do modpack (caminho, tamanho e SHA-1).
2. O launcher compara com a pasta do jogo e baixa **só o que mudou ou falta**.
3. Mods que saíram do modpack são removidos das pastas `mods` e `coremods`.
4. Os arquivos são guardados pelo nome = SHA-1, então nomes com espaço ou colchetes não dão problema.

## Para a equipe: publicar uma versão do modpack
```
node gerar-manifest.js "<pasta da instância do Technic>" "https://github.com/OnlyGuilhermeExE/quimeramc-modpack/releases/download/arquivos" 1.0.1
```
Isso cria `saida/manifest.json` e `saida/arquivos/<sha1>`.
Depois, na página de Releases do repositório:
- suba os arquivos novos de `saida/arquivos` na release de tag `arquivos` (só os que ainda não estão lá);
- suba `manifest.json` na release mais recente (`latest`).

## Rodar o launcher
Precisa do [Node.js](https://nodejs.org).
```
npm install
npm start
```
Para gerar um executável: `npm run dist`. No Windows, rode de uma pasta com caminho curto (ex.: `C:\ql`),
senão o instalador do electron-builder falha com caminhos longos.

## Licença
[MIT](LICENSE). Minecraft é marca da Mojang/Microsoft; este projeto não é afiliado a elas.
Você precisa de uma conta Minecraft Java original para jogar.
