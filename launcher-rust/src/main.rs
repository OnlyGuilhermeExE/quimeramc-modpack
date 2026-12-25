// QuimeraMC Launcher em Rust (versao de teste). Usa a mesma tela do launcher atual.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod atualiza;
mod conta;
mod jogo;
mod modpack;
mod util;

use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager};

static JOGANDO: AtomicBool = AtomicBool::new(false);

pub fn status(app: &AppHandle, texto: &str, progresso: Option<f64>, erro: bool) {
    let mut v = json!({ "texto": texto, "erro": erro });
    if let Some(p) = progresso {
        v["progresso"] = json!(p);
    }
    let _ = app.emit("status", v);
    if progresso.is_none() {
        util::anotar(&format!("[launcher] {texto}"));
    }
}

fn abrir(alvo: &str) {
    let _ = std::process::Command::new("explorer").arg(alvo).spawn();
}

fn jogar(app: &AppHandle) -> Result<(), String> {
    let cfg = util::config();
    let pasta = util::pasta_jogo();
    match atualiza::verificar(|t, p| status(app, t, Some(p), false)) {
        Ok(true) => {
            status(app, "Instalando... o launcher reabre sozinho. Depois aperte Jogar de novo.", None, false);
            std::thread::sleep(std::time::Duration::from_secs(2));
            app.exit(0);
            return Ok(());
        }
        Ok(false) => {}
        Err(e) => util::anotar(&format!("[launcher] atualizacao falhou: {e}")),
    }
    status(app, "Entrando com a sua conta Microsoft...", None, false);
    let sessao = conta::entrar(app)?;
    status(app, "Verificando o modpack...", None, false);
    let ajustes = util::ler_ajustes();
    let desativados = util::desativados(&ajustes);
    let r = modpack::sincronizar(&pasta, util::MANIFEST, &desativados, |feito, total, baixando| {
        let texto = if baixando { format!("Baixando mods ({feito}/{total})") } else { "Verificando arquivos...".to_string() };
        status(app, &texto, Some(feito as f64 / total.max(1) as f64), false);
    })?;
    status(app, &format!("Modpack {} pronto.", r.versao), None, false);
    let java = jogo::garantir_java(&util::pasta_runtime(), |t| status(app, t, None, false))?;
    status(app, "Preparando o Minecraft 1.7.10...", None, false);
    let ram = ajustes["ram"].as_u64().unwrap_or(4);
    let cmd = jogo::preparar(&pasta, &r.forge, &sessao, ram, &cfg, |t, p| status(app, t, Some(p), false))?;
    status(app, "Abrindo o jogo...", None, false);
    let mut filho = jogo::abrir(&java, &pasta, cmd)?;
    status(app, "Jogo iniciado. Bom jogo!", None, false);
    let janela = app.get_webview_window("main");
    if ajustes["minimizar"].as_bool().unwrap_or(true) {
        std::thread::sleep(std::time::Duration::from_secs(3));
        if let Some(j) = &janela {
            let _ = j.hide();
        }
    }
    let codigo = filho.wait().map(|s| s.code().unwrap_or(-1)).map_err(|e| e.to_string())?;
    if let Some(j) = &janela {
        let _ = j.show();
        let _ = j.set_focus();
    }
    if codigo == 0 {
        status(app, "Jogo fechado. Pronto para jogar de novo.", None, false);
    } else {
        status(app, &format!("O jogo fechou com erro (codigo {codigo}). Veja {}", pasta.join("launcher.log").display()), None, true);
    }
    Ok(())
}

fn executar(app: AppHandle, acao: String, dado: Value) -> Value {
    let erro = |e: String| json!({ "erro": e });
    match acao.as_str() {
        "jogar" => {
            if !JOGANDO.swap(true, Ordering::SeqCst) {
                if let Err(e) = jogar(&app) {
                    if let Some(j) = app.get_webview_window("main") {
                        let _ = j.show();
                    }
                    status(&app, &format!("Erro: {e}"), None, true);
                }
                JOGANDO.store(false, Ordering::SeqCst);
            }
            Value::Null
        }
        "sair" => {
            app.exit(0);
            Value::Null
        }
        "minimizar" => {
            if let Some(j) = app.get_webview_window("main") {
                let _ = j.minimize();
            }
            Value::Null
        }
        "ajustes:ler" => util::ler_ajustes(),
        "ajustes:salvar" => util::salvar_ajustes(&dado),
        "perfil" => util::aplicar_perfil(dado.as_str().unwrap_or("")),
        "servidor" => util::ping(),
        "conta:salva" => conta::salva(),
        "conta:entrar" => match conta::entrar(&app) {
            Ok(s) => s.publico(),
            Err(e) => erro(e),
        },
        "conta:sair" => {
            conta::sair();
            json!(true)
        }
        "modpack:info" => {
            let d = util::desativados(&util::ler_ajustes());
            modpack::comparar(&util::pasta_jogo(), util::MANIFEST, &d).unwrap_or_else(erro)
        }
        "opcional" => util::definir_opcional(&dado),
        "reparar" => {
            let d = util::desativados(&util::ler_ajustes());
            match modpack::sincronizar(&util::pasta_jogo(), util::MANIFEST, &d, |_, _, _| {}) {
                Ok(r) => json!({ "refeitos": r.baixados }),
                Err(e) => erro(e),
            }
        }
        "pasta" => {
            let p = util::pasta_jogo();
            let _ = std::fs::create_dir_all(&p);
            abrir(&p.to_string_lossy());
            Value::Null
        }
        "registro" => {
            abrir(&util::pasta_jogo().join("launcher.log").to_string_lossy());
            Value::Null
        }
        "link" => {
            match dado.as_str() {
                Some("discord") => abrir("https://discord.gg/u8jZjSrYTp"),
                Some("site") => abrir("https://quimeramc.com.br"),
                Some("codigo") => abrir("https://github.com/OnlyGuilhermeExE/quimeramc-modpack"),
                _ => {}
            }
            Value::Null
        }
        _ => erro("Ainda nao disponivel na versao Rust.".into()),
    }
}

#[tauri::command]
async fn acao(app: AppHandle, acao: String, dado: Value) -> Value {
    tauri::async_runtime::spawn_blocking(move || executar(app, acao, dado))
        .await
        .unwrap_or_else(|e| json!({ "erro": e.to_string() }))
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![acao])
        .run(tauri::generate_context!())
        .expect("falha ao abrir o launcher");
}