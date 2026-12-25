// Sincroniza o modpack com o manifest (mesmas regras do launcher atual).
use crate::util::{bytes, gravar, sha1_arquivo, sha1_hex, texto_json};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf};

pub struct Resultado {
    pub versao: String,
    pub forge: String,
    pub baixados: usize,
}

struct Arquivo {
    caminho: String,
    sha1: String,
    tamanho: u64,
    opcional: Option<String>,
}

// impede que o manifest escreva fora da pasta do jogo
pub fn seguro(pasta: &Path, rel: &str) -> Result<PathBuf, String> {
    let p = Path::new(rel);
    if rel.is_empty() || !p.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(format!("Caminho invalido no manifest: {rel}"));
    }
    Ok(pasta.join(p))
}

fn ler(origem: &str) -> Result<(Value, Vec<Arquivo>), String> {
    let m = texto_json(origem)?;
    let lista = m["arquivos"].as_array().ok_or("manifest sem arquivos")?.iter().map(|f| Arquivo {
        caminho: f["caminho"].as_str().unwrap_or("").to_string(),
        sha1: f["sha1"].as_str().unwrap_or("").to_string(),
        tamanho: f["tamanho"].as_u64().unwrap_or(0),
        opcional: f["opcional"].as_str().map(String::from),
    }).collect();
    Ok((m, lista))
}

fn ativo(f: &Arquivo, off: &[String]) -> bool {
    f.opcional.as_ref().map_or(true, |o| !off.contains(o))
}

fn pastas_limpeza(m: &Value) -> Vec<String> {
    let protegidas = ["saves", "screenshots", "resourcepacks", "options.txt", "servers.dat"];
    m["limpar"].as_array().into_iter().flatten().filter_map(|p| p.as_str()).filter(|p| {
        let partes: Vec<&str> = p.split('/').collect();
        partes.iter().all(|x| !x.is_empty() && *x != "." && *x != ".." && x.chars().all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c)))
            && !protegidas.iter().any(|q| partes[0].eq_ignore_ascii_case(q))
    }).map(String::from).collect()
}

fn listar(dir: &Path, base: &str, r: &mut Vec<String>) {
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        let rel = format!("{base}/{}", e.file_name().to_string_lossy());
        if e.path().is_dir() {
            listar(&e.path(), &rel, r);
        } else {
            r.push(rel);
        }
    }
}

fn igual(alvo: &Path, f: &Arquivo) -> bool {
    fs::metadata(alvo).map_or(false, |m| m.len() == f.tamanho) && sha1_arquivo(alvo).as_deref() == Some(f.sha1.as_str())
}

pub fn comparar(pasta: &Path, origem: &str, off: &[String]) -> Result<Value, String> {
    let (m, lista) = ler(origem)?;
    let (mut novos, mut mudados, mut removidos) = (Vec::new(), Vec::new(), Vec::new());
    for f in lista.iter().filter(|f| ativo(f, off)) {
        let alvo = seguro(pasta, &f.caminho)?;
        if !alvo.exists() {
            novos.push(f.caminho.clone());
        } else if !igual(&alvo, f) {
            mudados.push(f.caminho.clone());
        }
    }
    let desejados: HashSet<&str> = lista.iter().filter(|f| ativo(f, off)).map(|f| f.caminho.as_str()).collect();
    for p in pastas_limpeza(&m) {
        let mut achados = Vec::new();
        listar(&pasta.join(&p), &p, &mut achados);
        removidos.extend(achados.into_iter().filter(|a| !desejados.contains(a.as_str())));
    }
    let mods: Vec<Value> = lista.iter()
        .filter(|f| f.caminho.starts_with("mods/") && (f.caminho.to_lowercase().ends_with(".jar") || f.caminho.to_lowercase().ends_with(".zip")))
        .map(|f| json!({ "caminho": f.caminho, "tamanho": f.tamanho, "opcional": f.opcional })).collect();
    Ok(json!({ "versao": m["versao"], "novos": novos, "mudados": mudados, "removidos": removidos,
        "opcionais": m.get("opcionais").cloned().unwrap_or_else(|| json!([])), "mods": mods }))
}

pub fn sincronizar(pasta: &Path, origem: &str, off: &[String], mut avisa: impl FnMut(usize, usize, bool)) -> Result<Resultado, String> {
    let (m, lista) = ler(origem)?;
    let base = m["urlBase"].as_str().ok_or("manifest sem urlBase")?.to_string();
    if !base.starts_with("https://") {
        return Err("urlBase precisa ser https".into());
    }
    fs::create_dir_all(pasta).map_err(|e| e.to_string())?;
    let ativos: Vec<&Arquivo> = lista.iter().filter(|f| ativo(f, off)).collect();
    let mut pendentes = Vec::new();
    for (i, f) in ativos.iter().enumerate() {
        avisa(i + 1, ativos.len(), false);
        if !igual(&seguro(pasta, &f.caminho)?, f) {
            pendentes.push(*f);
        }
    }
    let total = pendentes.len();
    let mut feitos = 0;
    // 4 downloads por vez
    for grupo in pendentes.chunks(4) {
        let resultados: Vec<Result<(), String>> = std::thread::scope(|s| {
            let tarefas: Vec<_> = grupo.iter().map(|f| {
                let base = &base;
                s.spawn(move || -> Result<(), String> {
                    let alvo = seguro(pasta, &f.caminho)?;
                    if f.tamanho == 0 {
                        return gravar(&alvo, &[]);
                    }
                    for _ in 0..3 {
                        let dados = bytes(&format!("{base}/{}", f.sha1))?;
                        if sha1_hex(&dados) == f.sha1 {
                            return gravar(&alvo, &dados);
                        }
                    }
                    Err(format!("Arquivo corrompido: {}", f.caminho))
                })
            }).collect();
            tarefas.into_iter().map(|t| t.join().unwrap_or_else(|_| Err("falha no download".into()))).collect()
        });
        for r in resultados {
            r?;
            feitos += 1;
            avisa(feitos, total, true);
        }
    }
    let desejados: HashSet<&str> = ativos.iter().map(|f| f.caminho.as_str()).collect();
    for p in pastas_limpeza(&m) {
        let mut achados = Vec::new();
        listar(&pasta.join(&p), &p, &mut achados);
        for a in achados.iter().filter(|a| !desejados.contains(a.as_str())) {
            let _ = fs::remove_file(seguro(pasta, a)?);
        }
    }
    Ok(Resultado { versao: m["versao"].as_str().unwrap_or("?").into(), forge: m["forge"].as_str().ok_or("manifest sem forge")?.into(), baixados: total })
}