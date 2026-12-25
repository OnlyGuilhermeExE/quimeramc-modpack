// Atualizacao do proprio launcher, com as mesmas regras do launcher antigo:
// release "launcher-vX.Y.Z", arquivo QuimeraMC-Launcher.exe e "SHA-256: <hex>" no texto da release.
use crate::util::{bytes, http};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::os::windows::process::CommandExt;

const API: &str = "https://api.github.com/repos/OnlyGuilhermeExE/quimeramc-modpack/releases?per_page=30";
const BASE: &str = "https://github.com/OnlyGuilhermeExE/quimeramc-modpack/releases/download/";

fn partes(v: &str) -> Option<Vec<u32>> {
    v.split('.').map(|n| n.parse().ok()).collect()
}

fn procurar() -> Option<(String, String, String)> {
    let r = http().get(API).timeout(std::time::Duration::from_secs(10)).header("Accept", "application/vnd.github+json").send().ok()?;
    let lista: Value = r.error_for_status().ok()?.json().ok()?;
    let atual = partes(env!("CARGO_PKG_VERSION"))?;
    let (nova, rel) = lista.as_array()?.iter()
        .filter(|x| x["draft"] != true && x["prerelease"] != true)
        .filter_map(|x| Some((partes(x["tag_name"].as_str()?.strip_prefix("launcher-v")?)?, x)))
        .max_by(|a, b| a.0.cmp(&b.0))?;
    if nova <= atual {
        return None;
    }
    let url = rel["assets"].as_array()?.iter().find(|a| a["name"] == "QuimeraMC-Launcher.exe")?["browser_download_url"].as_str()?;
    let texto = rel["body"].as_str()?;
    let resto = texto[texto.find("SHA-256:")? + 8..].trim_start();
    let hash: String = resto.chars().take_while(|c| c.is_ascii_hexdigit()).collect();
    if hash.len() != 64 || !url.starts_with(BASE) {
        return None; // sem hash publicado nao atualiza
    }
    let versao = nova.iter().map(u32::to_string).collect::<Vec<_>>().join(".");
    Some((versao, url.to_string(), hash.to_lowercase()))
}

/// true = a troca do .exe foi iniciada e o launcher precisa fechar.
pub fn verificar(avisa: impl Fn(&str, f64)) -> Result<bool, String> {
    let Some((versao, url, hash)) = procurar() else { return Ok(false) };
    let alvo = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut novo = alvo.clone().into_os_string();
    novo.push(".novo");
    avisa(&format!("Baixando a versao {versao} do launcher..."), 0.1);
    let dados = bytes(&url)?;
    let obtido: String = Sha256::digest(&dados).iter().map(|b| format!("{b:02x}")).collect();
    if obtido != hash {
        return Err("a atualizacao do launcher nao confere com o hash publicado".into());
    }
    std::fs::write(&novo, &dados).map_err(|e| e.to_string())?;
    // o Windows nao deixa trocar um programa aberto: um VBS copia depois que ele fechar (sem janela preta)
    let limpo = |p: &std::ffi::OsStr| p.to_string_lossy().replace('"', "");
    let script = [
        "On Error Resume Next".to_string(),
        "Set fso = CreateObject(\"Scripting.FileSystemObject\")".to_string(),
        format!("alvo = \"{}\"", limpo(alvo.as_os_str())),
        format!("novo = \"{}\"", limpo(&novo)),
        "For i = 1 To 60".to_string(),
        "  Err.Clear".to_string(),
        "  fso.CopyFile novo, alvo, True".to_string(),
        "  If Err.Number = 0 Then Exit For".to_string(),
        "  WScript.Sleep 1000".to_string(),
        "Next".to_string(),
        "If Err.Number = 0 Then".to_string(),
        "  fso.DeleteFile novo, True".to_string(),
        "  CreateObject(\"WScript.Shell\").Run \"\"\"\" & alvo & \"\"\"\", 1, False".to_string(),
        "End If".to_string(),
        "fso.DeleteFile WScript.ScriptFullName, True".to_string(),
    ].join("\r\n");
    let vbs = std::env::temp_dir().join(format!("quimera-atualizar-{}.vbs", std::process::id()));
    let mut utf16 = vec![0xFFu8, 0xFE];
    utf16.extend(script.encode_utf16().flat_map(u16::to_le_bytes));
    std::fs::write(&vbs, utf16).map_err(|e| e.to_string())?;
    std::process::Command::new("wscript.exe").args(["//B", "//Nologo"]).arg(&vbs)
        .creation_flags(0x0800_0000)
        .spawn().map_err(|e| e.to_string())?;
    Ok(true)
}