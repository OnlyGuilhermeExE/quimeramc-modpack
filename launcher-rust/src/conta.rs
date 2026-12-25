// Login Microsoft oficial: a senha e digitada na janela da Microsoft, o launcher nunca a ve.
use crate::util::{bytes, http, pasta_dados};
use base64::Engine;
use serde_json::{json, Value};
use std::sync::mpsc;
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const CLIENTE: &str = "00000000402b5328";
const RETORNO: &str = "https://login.live.com/oauth20_desktop.srf";

pub struct Sessao {
    pub nome: String,
    pub uuid: String,
    pub token: String,
    pub xuid: String,
    perfil: Value,
}

impl Sessao {

    // o que a tela recebe: nick e skin, nunca o token
    pub fn publico(&self) -> Value {
        let skins = self.perfil["skins"].as_array().cloned().unwrap_or_default();
        let ativa = skins.iter().find(|s| s["state"] == "ACTIVE").or_else(|| skins.first());
        let mut imagem = Value::Null;
        let mut modelo = "classic";
        if let Some(s) = ativa {
            let url = s["url"].as_str().unwrap_or("").replacen("http://", "https://", 1);
            if url.starts_with("https://textures.minecraft.net/") {
                if let Ok(b) = bytes(&url) {
                    imagem = json!(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(b)));
                }
            }
            if s["variant"] == "SLIM" {
                modelo = "slim";
            }
        }
        json!({ "nome": self.nome, "imagem": imagem, "modelo": modelo })
    }
}

fn arquivo() -> std::path::PathBuf {
    pasta_dados().join("conta.bin")
}

// guarda o token de renovacao protegido pela conta do Windows (DPAPI)
#[repr(C)]
struct Blob {
    n: u32,
    p: *mut u8,
}
#[link(name = "crypt32")]
extern "system" {
    fn CryptProtectData(e: *const Blob, d: *const u16, o: *const Blob, r: *const u8, p: *const u8, f: u32, s: *mut Blob) -> i32;
    fn CryptUnprotectData(e: *const Blob, d: *mut *mut u16, o: *const Blob, r: *const u8, p: *const u8, f: u32, s: *mut Blob) -> i32;
}
#[link(name = "kernel32")]
extern "system" {
    fn LocalFree(p: *mut u8) -> *mut u8;
}

fn dpapi(dados: &[u8], proteger: bool) -> Option<Vec<u8>> {
    let entrada = Blob { n: dados.len() as u32, p: dados.as_ptr() as *mut u8 };
    let mut saida = Blob { n: 0, p: std::ptr::null_mut() };
    unsafe {
        let ok = if proteger {
            CryptProtectData(&entrada, std::ptr::null(), std::ptr::null(), std::ptr::null(), std::ptr::null(), 1, &mut saida)
        } else {
            CryptUnprotectData(&entrada, std::ptr::null_mut(), std::ptr::null(), std::ptr::null(), std::ptr::null(), 1, &mut saida)
        };
        if ok == 0 {
            return None;
        }
        let r = std::slice::from_raw_parts(saida.p, saida.n as usize).to_vec();
        LocalFree(saida.p);
        Some(r)
    }
}

pub fn sair() {
    let _ = std::fs::remove_file(arquivo());
}

fn guardar(renovacao: &str) {
    if let Some(c) = dpapi(renovacao.as_bytes(), true) {
        let _ = std::fs::write(arquivo(), c);
    }
}

fn guardado() -> Option<String> {
    let c = std::fs::read(arquivo()).ok()?;
    String::from_utf8(dpapi(&c, false)?).ok()
}

fn resposta(r: reqwest::Result<reqwest::blocking::Response>, etapa: &str) -> Result<Value, String> {
    let r = r.map_err(|e| format!("{etapa}: {e}"))?;
    let codigo = r.status();
    let v: Value = r.json().unwrap_or(Value::Null);
    if !codigo.is_success() {
        let x = v["XErr"].as_u64().map(|x| format!(" (XErr {x})")).unwrap_or_default();
        return Err(format!("{etapa}: HTTP {}{x}", codigo.as_u16()));
    }
    Ok(v)
}

fn token_ms(campo: &str, valor: &str, tipo: &str) -> Result<Value, String> {
    let form = [("client_id", CLIENTE), (campo, valor), ("grant_type", tipo), ("redirect_uri", RETORNO)];
    resposta(http().post("https://login.live.com/oauth20_token.srf").form(&form).send(), "Login Microsoft")
}

fn completar(ms: &Value) -> Result<Sessao, String> {
    let acesso = ms["access_token"].as_str().ok_or("Login Microsoft sem token")?;
    let xbl = resposta(http().post("https://user.auth.xboxlive.com/user/authenticate").header("Accept", "application/json").json(&json!({
        "Properties": { "AuthMethod": "RPS", "SiteName": "user.auth.xboxlive.com", "RpsTicket": format!("d={acesso}") },
        "RelyingParty": "http://auth.xboxlive.com", "TokenType": "JWT" })).send(), "Xbox Live")?;
    let xsts = resposta(http().post("https://xsts.auth.xboxlive.com/xsts/authorize").header("Accept", "application/json").json(&json!({
        "Properties": { "SandboxId": "RETAIL", "UserTokens": [xbl["Token"]] },
        "RelyingParty": "rp://api.minecraftservices.com/", "TokenType": "JWT" })).send(), "Xbox (XSTS)")?;
    let uhs = xsts["DisplayClaims"]["xui"][0]["uhs"].as_str().ok_or("Xbox sem identificacao")?;
    let identidade = format!("XBL3.0 x={uhs};{}", xsts["Token"].as_str().unwrap_or(""));
    let mc = resposta(http().post("https://api.minecraftservices.com/authentication/login_with_xbox").json(&json!({ "identityToken": identidade })).send(), "Minecraft")?;
    let token = mc["access_token"].as_str().ok_or("Minecraft sem token")?.to_string();
    let perfil = resposta(http().get("https://api.minecraftservices.com/minecraft/profile").bearer_auth(&token).send(), "Perfil do Minecraft")
        .map_err(|e| format!("Esta conta nao tem o Minecraft Java ({e})"))?;
    Ok(Sessao {
        nome: perfil["name"].as_str().ok_or("Conta sem perfil do Minecraft")?.into(),
        uuid: perfil["id"].as_str().unwrap_or("").into(),
        token,
        xuid: uhs.into(),
        perfil,
    })
}

fn renovar() -> Option<Sessao> {
    let ms = token_ms("refresh_token", &guardado()?, "refresh_token").ok()?;
    let s = completar(&ms).ok()?;
    if let Some(r) = ms["refresh_token"].as_str() {
        guardar(r);
    }
    Some(s)
}

pub fn salva() -> Value {
    renovar().map(|s| s.publico()).unwrap_or(Value::Null)
}

pub fn entrar(app: &AppHandle) -> Result<Sessao, String> {
    if let Some(s) = renovar() {
        return Ok(s);
    }
    let codigo = janela_login(app)?;
    let ms = token_ms("code", &codigo, "authorization_code")?;
    let s = completar(&ms)?;
    if let Some(r) = ms["refresh_token"].as_str() {
        guardar(r);
    }
    Ok(s)
}

fn janela_login(app: &AppHandle) -> Result<String, String> {
    if let Some(j) = app.get_webview_window("login") {
        let _ = j.destroy();
    }
    let url = tauri::Url::parse_with_params("https://login.live.com/oauth20_authorize.srf", &[
        ("client_id", CLIENTE), ("response_type", "code"), ("redirect_uri", RETORNO),
        ("scope", "XboxLive.signin offline_access"), ("prompt", "select_account")]).map_err(|e| e.to_string())?;
    let (tx, rx) = mpsc::channel::<Option<String>>();
    let tx_nav = tx.clone();
    let janela = WebviewWindowBuilder::new(app, "login", WebviewUrl::External(url))
        .title("Entrar com a Microsoft")
        .inner_size(500.0, 650.0)
        .center()
        .on_navigation(move |u| {
            if u.as_str().starts_with(RETORNO) {
                let codigo = u.query_pairs().find(|(k, _)| k == "code").map(|(_, v)| v.into_owned());
                let _ = tx_nav.send(codigo);
            }
            true
        })
        .build()
        .map_err(|e| e.to_string())?;
    janela.on_window_event(move |e| {
        if matches!(e, WindowEvent::Destroyed) {
            let _ = tx.send(None);
        }
    });
    let r = rx.recv_timeout(Duration::from_secs(600)).unwrap_or(None);
    let _ = janela.destroy();
    r.ok_or_else(|| "Login cancelado.".to_string())
}