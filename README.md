# QuimeraMC Launcher

Launcher **de código aberto** do servidor QuimeraMC (Minecraft 1.7.10 + Forge).
Você clica em **Jogar**, ele atualiza o modpack, instala o Java 8 se precisar e abre o jogo já conectado ao servidor.

> Status: **base inicial (v0.1)**. A atualização do modpack está testada; o login e a abertura do jogo ainda estão em teste.

## Por que o código é aberto
Para você poder conferir o que o launcher faz antes de usar. Em resumo:

- **Login:** é o login oficial da Microsoft, numa janela da própria Microsoft. O launcher **nunca vê a sua senha**.
  Ele guarda só um token de sessão no seu computador (pasta de dados do app) para você não logar toda vez.
- **Rede:** o launcher só acessa (1) a lista do modpack neste repositório, (2) os arquivos dos mods listados nela,
  (3) o Java 8 oficial (Eclipse Temurin / Adoptium) e (4) os servidores da Microsoft e da Mojang para entrar no jogo.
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
Para gerar um executável: `npm run dist`.

## Licença
[MIT](LICENSE). Minecraft é marca da Mojang/Microsoft; este projeto não é afiliado a elas.
Você precisa de uma conta Minecraft Java original para jogar.
