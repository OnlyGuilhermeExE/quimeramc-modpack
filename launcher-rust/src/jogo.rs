// Java 8, arquivos do Minecraft/Forge 1.7.10 e a linha de comando do jogo.
use crate::conta::Sessao;
use crate::modpack::seguro;
use crate::util::{bytes, gravar, sha1_arquivo, sha1_hex, texto_json, Config};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

fn achar_javaw(d: &Path) -> Option<PathBuf> {
    for e in fs::read_dir(d).ok()?.flatten() {
        let p = e.path();
        if p.is_dir() {
            if let Some(r) = achar_javaw(&p) {
                return Some(r);
            }
        } else if e.file_name().to_string_lossy().eq_ignore_ascii_case("javaw.exe") {
            return Some(p);
        }
    }
    None
}

fn extrair(zip_bytes: Vec<u8>, destino: &Path, filtro: impl Fn(&str) -> bool) -> Result<(), String> {
    let mut z = zip::ZipArchive::new(Cursor::new(zip_bytes)).map_err(|e| e.to_string())?;
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(|e| e.to_string())?;
        let Some(nome) = f.enclosed_name() else { continue };
        if f.is_dir() || !filtro(f.name()) {
            continue;
        }
        let mut dados = Vec::new();
        f.read_to_end(&mut dados).map_err(|e| e.to_string())?;
        gravar(&destino.join(nome), &dados)?;
    }
    Ok(())
}

fn pacote_java() -> Result<(String, String), String> {
    let api = "https://api.adoptium.net/v3/assets/latest/8/hotspot?architecture=x64&image_type=jre&os=windows&vendor=eclipse";
    if let Ok(v) = texto_json(api) {
        let p = &v[0]["binary"]["package"];
        if let (Some(l), Some(c)) = (p["link"].as_str(), p["checksum"].as_str()) {
            return Ok((l.into(), c.into()));
        }
    }
    let v = texto_json("https://api.github.com/repos/adoptium/temurin8-binaries/releases/latest")?;
    let a = v["assets"].as_array().into_iter().flatten()
        .find(|a| a["name"].as_str().map_or(false, |n| n.starts_with("OpenJDK8U-jre_x64_windows_hotspot_") && n.ends_with(".zip")))
        .ok_or("Nao achei o pacote do Java 8")?;
    let soma = a["digest"].as_str().unwrap_or("").trim_start_matches("sha256:").to_string();
    Ok((a["browser_download_url"].as_str().unwrap_or("").into(), soma))
}

pub fn garantir_java(base: &Path, avisa: impl Fn(&str)) -> Result<PathBuf, String> {
    let dir = base.join("java8");
    if let Some(j) = achar_javaw(&dir) {
        return Ok(j);
    }
    avisa("Baixando o Java 8 (so na primeira vez)...");
    let (link, soma) = pacote_java()?;
    if soma.len() != 64 || !(link.starts_with("https://github.com/adoptium/") || link.contains(".adoptium.net/")) {
        return Err("Nao consegui confirmar o pacote do Java 8.".into());
    }
    let dados = bytes(&link)?;
    let mut h = Sha256::new();
    h.update(&dados);
    let obtido: String = h.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if !obtido.eq_ignore_ascii_case(&soma) {
        return Err("O Java 8 baixado nao confere com o hash oficial.".into());
    }
    let tmp = base.join("java8.tmp");
    let _ = fs::remove_dir_all(&tmp);
    extrair(dados, &tmp, |_| true)?;
    let _ = fs::remove_dir_all(&dir);
    fs::rename(&tmp, &dir).map_err(|e| e.to_string())?;
    achar_javaw(&dir).ok_or_else(|| "Nao consegui instalar o Java 8.".into())
}

fn liberada(lib: &Value) -> bool {
    let Some(regras) = lib["rules"].as_array() else { return true };
    let mut ok = false;
    for r in regras {
        let vale = r["os"]["name"].as_str().map_or(true, |n| n == "windows");
        if vale {
            ok = r["action"] == "allow";
        }
    }
    ok
}

fn caminho_maven(nome: &str, classificador: Option<&str>) -> Option<String> {
    let mut p = nome.split(':');
    let (g, a, v) = (p.next()?, p.next()?, p.next()?);
    let c = classificador.map(|c| format!("-{c}")).unwrap_or_default();
    Some(format!("{}/{a}/{v}/{a}-{v}{c}.jar", g.replace('.', "/")))
}

fn biblioteca(pasta: &Path, rel: &str, extra: Option<&str>) -> Result<PathBuf, String> {
    let alvo = seguro(pasta, &format!("libraries/{rel}"))?;
    if fs::metadata(&alvo).map_or(false, |m| m.len() >= 1000) {
        return Ok(alvo);
    }
    let mut fontes = Vec::new();
    if let Some(e) = extra {
        fontes.push(format!("{}{rel}", e.replacen("http://", "https://", 1)));
    }
    fontes.push(format!("https://libraries.minecraft.net/{rel}"));
    fontes.push(format!("https://repo1.maven.org/maven2/{rel}"));
    for u in &fontes {
        if let Ok(d) = bytes(u) {
            if d.len() >= 1000 && d.starts_with(b"PK") {
                gravar(&alvo, &d)?;
                return Ok(alvo);
            }
        }
    }
    Err(format!("Nao consegui baixar a biblioteca {rel}"))
}

pub fn preparar(pasta: &Path, forge: &str, s: &Sessao, ram: u64, cfg: &Config, avisa: impl Fn(&str, f64)) -> Result<Vec<String>, String> {
    let json_forge = seguro(pasta, &format!("versions/{forge}/{forge}.json"))?;
    let fj: Value = serde_json::from_str(&fs::read_to_string(&json_forge).map_err(|e| format!("Forge nao encontrado no modpack: {e}"))?).map_err(|e| e.to_string())?;

    // Minecraft 1.7.10 original, direto da Mojang
    let manifesto = texto_json("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json")?;
    let url_v = manifesto["versions"].as_array().into_iter().flatten().find(|v| v["id"] == "1.7.10")
        .and_then(|v| v["url"].as_str()).ok_or("Versao 1.7.10 nao encontrada")?.to_string();
    let vj = texto_json(&url_v)?;
    let cliente = pasta.join("versions/1.7.10/1.7.10.jar");
    let soma = vj["downloads"]["client"]["sha1"].as_str().ok_or("sem sha1 do cliente")?;
    if sha1_arquivo(&cliente).as_deref() != Some(soma) {
        avisa("Baixando o Minecraft 1.7.10...", 0.0);
        let d = bytes(vj["downloads"]["client"]["url"].as_str().ok_or("sem url do cliente")?)?;
        if sha1_hex(&d) != soma {
            return Err("Minecraft 1.7.10 baixado corrompido".into());
        }
        gravar(&cliente, &d)?;
    }

    // o jar "universal" do Forge que vem no modpack vai para a pasta de bibliotecas
    let numero = forge.replacen("1.7.10-Forge", "1.7.10-", 1);
    let origem_forge = pasta.join(format!("versions/{forge}/{forge}.jar"));
    let forge_lib = seguro(pasta, &format!("libraries/net/minecraftforge/forge/{numero}/forge-{numero}.jar"))?;
    let tam = fs::metadata(&origem_forge).map_err(|e| format!("jar do Forge: {e}"))?.len();
    if fs::metadata(&forge_lib).map_or(true, |m| m.len() != tam) {
        gravar(&forge_lib, &fs::read(&origem_forge).map_err(|e| e.to_string())?)?;
    }

    let mut cp = vec![forge_lib.clone()];
    let fl = fj["libraries"].as_array().cloned().unwrap_or_default();
    for lib in &fl {
        let nome = lib["name"].as_str().unwrap_or("");
        if nome.starts_with("net.minecraftforge:forge:") {
            continue;
        }
        let rel = caminho_maven(nome, None).ok_or("biblioteca invalida")?;
        avisa("Preparando o jogo (bibliotecas do Forge)", 0.2);
        cp.push(biblioteca(pasta, &rel, lib["url"].as_str())?);
    }

    let natives = pasta.join("natives-1.7.10");
    fs::create_dir_all(&natives).map_err(|e| e.to_string())?;
    let libs = vj["libraries"].as_array().cloned().unwrap_or_default();
    for (i, lib) in libs.iter().enumerate() {
        if !liberada(lib) {
            continue;
        }
        avisa("Preparando o jogo (bibliotecas)", i as f64 / libs.len().max(1) as f64);
        if let Some(c) = lib["natives"]["windows"].as_str() {
            let c = c.replace("${arch}", "64");
            let Some(a) = lib["downloads"]["classifiers"][&c].as_object() else { continue };
            let jar = biblioteca(pasta, a["path"].as_str().ok_or("native sem caminho")?, None)?;
            extrair(fs::read(jar).map_err(|e| e.to_string())?, &natives, |n| !n.starts_with("META-INF")).ok();
        }
        if let Some(rel) = lib["downloads"]["artifact"]["path"].as_str() {
            let jar = biblioteca(pasta, rel, None)?;
            // nao repete bibliotecas que o Forge ja trouxe em outra versao
            let artefato = jar.parent().and_then(Path::parent).map(Path::to_path_buf);
            if !cp.iter().any(|x| x.parent().and_then(Path::parent).map(Path::to_path_buf) == artefato) {
                cp.push(jar);
            }
        }
    }
    cp.push(cliente);

    // assets (sons, idiomas)
    let id_assets = vj["assetIndex"]["id"].as_str().unwrap_or("1.7.10").to_string();
    let assets = pasta.join("assets");
    let indice = assets.join(format!("indexes/{id_assets}.json"));
    if !indice.exists() {
        gravar(&indice, &bytes(vj["assetIndex"]["url"].as_str().ok_or("sem indice de assets")?)?)?;
    }
    let ij: Value = serde_json::from_str(&fs::read_to_string(&indice).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let faltam: Vec<String> = ij["objects"].as_object().into_iter().flatten()
        .filter_map(|(_, o)| o["hash"].as_str().map(String::from))
        .filter(|h| h.len() == 40 && h.chars().all(|c| c.is_ascii_hexdigit()) && !assets.join(format!("objects/{}/{h}", &h[..2])).exists())
        .collect::<std::collections::BTreeSet<_>>() // o indice repete hashes; sem isto dois downloads brigam pelo mesmo arquivo
        .into_iter().collect();
    for (i, grupo) in faltam.chunks(8).enumerate() {
        avisa("Preparando o jogo (assets)", (i * 8) as f64 / faltam.len().max(1) as f64);
        let rs: Vec<Result<(), String>> = std::thread::scope(|sc| {
            let t: Vec<_> = grupo.iter().map(|h| {
                let assets = &assets;
                sc.spawn(move || {
                    let d = bytes(&format!("https://resources.download.minecraft.net/{}/{h}", &h[..2]))?;
                    if sha1_hex(&d) != *h {
                        return Err("asset corrompido".to_string());
                    }
                    gravar(&assets.join(format!("objects/{}/{h}", &h[..2])), &d)
                })
            }).collect();
            t.into_iter().map(|x| x.join().unwrap_or_else(|_| Err("falha".into()))).collect()
        });
        for r in rs {
            r?;
        }
    }

    let mut args: Vec<String> = vec![
        format!("-Xms{ram}G"), format!("-Xmx{ram}G"),
        "-XX:+UseG1GC".into(), "-XX:+UnlockExperimentalVMOptions".into(), "-XX:G1NewSizePercent=20".into(),
        "-XX:G1ReservePercent=20".into(), "-XX:MaxGCPauseMillis=50".into(), "-XX:G1HeapRegionSize=32M".into(),
        "-Dfml.ignoreInvalidMinecraftCertificates=true".into(), "-Dfml.ignorePatchDiscrepancies=true".into(),
        format!("-Djava.library.path={}", natives.display()),
        "-cp".into(), cp.iter().map(|p| p.to_string_lossy().into_owned()).collect::<Vec<_>>().join(";"),
        fj["mainClass"].as_str().ok_or("Forge sem mainClass")?.into(),
    ];
    for a in fj["minecraftArguments"].as_str().ok_or("Forge sem argumentos")?.split_whitespace() {
        args.push(match a {
            "${auth_player_name}" => s.nome.clone(),
            "${version_name}" => forge.to_string(),
            "${game_directory}" => pasta.to_string_lossy().into_owned(),
            "${assets_root}" => assets.to_string_lossy().into_owned(),
            "${assets_index_name}" => id_assets.clone(),
            "${auth_uuid}" => s.uuid.clone(),
            "${auth_access_token}" => s.token.clone(),
            // o 1.7.10 quebra (NullPointerException) se vier vazio
            "${user_properties}" => "{}".into(),
            "${user_type}" => if s.xuid.is_empty() { "mojang".into() } else { "msa".into() },
            outro => outro.to_string(),
        });
    }
    args.extend(["--server".into(), cfg.host.into(), "--port".into(), cfg.porta.to_string()]);
    Ok(args)
}

pub fn abrir(java: &Path, pasta: &Path, args: Vec<String>) -> Result<Child, String> {
    // a saida do jogo vai para um arquivo; a linha de comando (com o token) nao e gravada
    let log = fs::File::create(pasta.join("launcher.log")).map_err(|e| e.to_string())?;
    let erros = log.try_clone().map_err(|e| e.to_string())?;
    Command::new(java).args(args).current_dir(pasta).stdin(Stdio::null()).stdout(log).stderr(erros).spawn().map_err(|e| format!("Nao consegui abrir o Java: {e}"))
}