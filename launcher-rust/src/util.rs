// Pastas, ajustes, downloads e status do servidor.
use serde_json::{json, Value};
use sha1::{Digest, Sha1};
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

pub const MANIFEST: &str = "https://github.com/OnlyGuilhermeExE/quimeramc-modpack/releases/download/v1/manifest.json";
pub const HOST: &str = "br1.xmxcloud.net";
pub const PORTA: u16 = 25583;

pub struct Config {
    pub host: &'static str,
    pub porta: u16,
}

pub fn config() -> Config {
    Config { host: HOST, porta: PORTA }
}

fn appdata() -> PathBuf {
    PathBuf::from(std::env::var("APPDATA").unwrap_or_else(|_| ".".into()))
}
// mesmas pastas do launcher antigo: quem atualiza mantem mundos, teclas e mods ja baixados
pub fn pasta_jogo() -> PathBuf {
    appdata().join(".quimeramc")
}
pub fn pasta_runtime() -> PathBuf {
    appdata().join(".quimeramc-runtime")
}
pub fn pasta_dados() -> PathBuf {
    let p = appdata().join("quimeramc-launcher-rust");
    let _ = fs::create_dir_all(&p);
    p
}

pub fn anotar(linha: &str) {
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(pasta_dados().join("launcher-rust.log")) {
        let _ = writeln!(f, "{linha}");
    }
}

pub fn http() -> reqwest::blocking::Client {
    reqwest::blocking::Client::builder()
        .user_agent("QuimeraMC-Launcher-Rust")
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(600))
        .build()
        .expect("cliente http")
}

pub fn texto_json(url: &str) -> Result<Value, String> {
    let r = http().get(url).timeout(Duration::from_secs(30)).send().map_err(|e| e.to_string())?;
    if !r.status().is_success() {
        return Err(format!("HTTP {} em {url}", r.status().as_u16()));
    }
    r.json().map_err(|e| e.to_string())
}

pub fn bytes(url: &str) -> Result<Vec<u8>, String> {
    let mut ultimo = String::new();
    for _ in 0..3 {
        match http().get(url).send() {
            Ok(r) if r.status().is_success() => match r.bytes() {
                Ok(b) => return Ok(b.to_vec()),
                Err(e) => ultimo = e.to_string(),
            },
            Ok(r) => ultimo = format!("HTTP {}", r.status().as_u16()),
            Err(e) => ultimo = e.to_string(),
        }
    }
    Err(format!("{ultimo} em {url}"))
}

pub fn sha1_hex(dados: &[u8]) -> String {
    let mut h = Sha1::new();
    h.update(dados);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

pub fn sha1_arquivo(p: &Path) -> Option<String> {
    let mut f = fs::File::open(p).ok()?;
    let mut h = Sha1::new();
    let mut buf = vec![0u8; 1 << 16];
    loop {
        let n = f.read(&mut buf).ok()?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Some(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

pub fn gravar(p: &Path, dados: &[u8]) -> Result<(), String> {
    if let Some(d) = p.parent() {
        fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    let mut tmp = p.as_os_str().to_owned();
    tmp.push(".baixando");
    fs::write(&tmp, dados).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(p);
    fs::rename(&tmp, p).map_err(|e| e.to_string())
}

fn ram_total() -> u64 {
    let mut s = sysinfo::System::new();
    s.refresh_memory();
    s.total_memory() / (1024 * 1024 * 1024)
}

fn arquivo_ajustes() -> PathBuf {
    pasta_dados().join("ajustes.json")
}

pub fn ler_ajustes() -> Value {
    // na primeira abertura aproveita os ajustes do launcher antigo (memoria e mods opcionais desligados)
    let a: Value = fs::read_to_string(arquivo_ajustes()).or_else(|_| fs::read_to_string(appdata().join("quimeramc-launcher").join("ajustes.json"))).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_else(|| json!({}));
    let total = ram_total();
    let padrao = 6u64.min(total.saturating_sub(4)).max(2);
    let ram = a["ram"].as_u64().unwrap_or(padrao).min(total.saturating_sub(2).max(2)).max(2);
    let liga = |k: &str| a[k].as_bool().unwrap_or(true);
    json!({
        "ram": ram, "tema": a["tema"].as_str().unwrap_or("auto"), "minimizar": liga("minimizar"), "animacoes": liga("animacoes"),
        "console": liga("console"), "avisarServidor": liga("avisarServidor"), "presenca": liga("presenca"),
        "perfil": a["perfil"].as_str().unwrap_or("manual"), "desativados": a.get("desativados").cloned().unwrap_or_else(|| json!([])),
        "ramTotal": total, "servidor": format!("{HOST}:{PORTA}")
    })
}

pub fn salvar_ajustes(novo: &Value) -> Value {
    let mut a = ler_ajustes();
    if let Some(o) = novo.as_object() {
        for (k, v) in o {
            a[k.as_str()] = v.clone();
        }
        if o.contains_key("ram") {
            a["ram"] = json!(novo["ram"].as_f64().unwrap_or(4.0).round() as u64);
            a["perfil"] = json!("manual");
        }
    }
    let _ = fs::write(arquivo_ajustes(), a.to_string());
    ler_ajustes()
}

pub fn desativados(a: &Value) -> Vec<String> {
    a["desativados"].as_array().map(|l| l.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
}

pub fn definir_opcional(d: &Value) -> Value {
    let mut atual = desativados(&ler_ajustes());
    let ativo = d["ativo"].as_bool().unwrap_or(true);
    for id in d["ids"].as_array().into_iter().flatten().filter_map(|x| x.as_str()) {
        atual.retain(|x| x != id);
        if !ativo {
            atual.push(id.to_string());
        }
    }
    salvar_ajustes(&json!({ "desativados": atual }))
}

pub fn aplicar_perfil(nome: &str) -> Value {
    let (ram, dist, fancy, part) = match nome {
        "fraco" => (4u64, 4, "false", 2),
        "medio" => (6, 8, "true", 1),
        "forte" => (10, 12, "true", 0),
        _ => return json!({ "erro": "Perfil desconhecido." }),
    };
    let arq = pasta_jogo().join("options.txt");
    let mut linhas: Vec<String> = fs::read_to_string(&arq).unwrap_or_default().lines().filter(|l| !l.is_empty()).map(String::from).collect();
    for (k, v) in [("renderDistance", dist.to_string()), ("fancyGraphics", fancy.to_string()), ("particles", part.to_string())] {
        let nova = format!("{k}:{v}");
        match linhas.iter_mut().find(|l| l.starts_with(&format!("{k}:"))) {
            Some(l) => *l = nova,
            None => linhas.push(nova),
        }
    }
    let _ = fs::create_dir_all(pasta_jogo());
    let _ = fs::write(&arq, linhas.join("\n") + "\n");
    let mut r = salvar_ajustes(&json!({ "ram": ram }));
    r = { let _ = r; salvar_ajustes(&json!({ "perfil": nome })) };
    r["ok"] = json!(true);
    r
}

fn varint(mut n: u32, v: &mut Vec<u8>) {
    loop {
        let mut b = (n & 0x7f) as u8;
        n >>= 7;
        if n != 0 {
            b |= 0x80;
        }
        v.push(b);
        if n == 0 {
            break;
        }
    }
}

fn ler_varint(r: &mut impl Read) -> Option<u32> {
    let mut n = 0u32;
    for i in 0..5 {
        let mut b = [0u8; 1];
        r.read_exact(&mut b).ok()?;
        n |= ((b[0] & 0x7f) as u32) << (7 * i);
        if b[0] & 0x80 == 0 {
            return Some(n);
        }
    }
    None
}

fn tentar_ping() -> Option<Value> {
    let t0 = Instant::now();
    let end = (HOST, PORTA).to_socket_addrs().ok()?.next()?;
    let mut s = TcpStream::connect_timeout(&end, Duration::from_secs(5)).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    let mut corpo = Vec::new();
    varint(0, &mut corpo);
    varint(5, &mut corpo);
    varint(HOST.len() as u32, &mut corpo);
    corpo.extend_from_slice(HOST.as_bytes());
    corpo.extend_from_slice(&PORTA.to_be_bytes());
    varint(1, &mut corpo);
    let mut pacote = Vec::new();
    varint(corpo.len() as u32, &mut pacote);
    pacote.extend(corpo);
    pacote.extend_from_slice(&[1, 0]);
    s.write_all(&pacote).ok()?;
    ler_varint(&mut s)?;
    ler_varint(&mut s)?;
    let n = ler_varint(&mut s)? as usize;
    if n > 2_000_000 {
        return None;
    }
    let mut texto = vec![0u8; n];
    s.read_exact(&mut texto).ok()?;
    let j: Value = serde_json::from_slice(&texto).ok()?;
    Some(json!({ "online": true, "ms": t0.elapsed().as_millis() as u64, "jogadores": j["players"]["online"].as_u64().unwrap_or(0), "max": j["players"]["max"].as_u64().unwrap_or(0) }))
}

pub fn ping() -> Value {
    tentar_ping().unwrap_or_else(|| json!({ "online": false }))
}