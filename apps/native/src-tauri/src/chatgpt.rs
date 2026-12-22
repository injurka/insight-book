// Device-only Sign in with ChatGPT. Never expose OAuth credentials to the webview.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use jsonwebtoken::{decode, decode_header, jwk::JwkSet, Algorithm, DecodingKey, Validation};
use reqwest::{Client, Response};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, sync::Mutex, time::Duration};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
    time::timeout,
};
use url::Url;

type Result<T> = std::result::Result<T, &'static str>;
const AUTH: &str = "https://auth.openai.com";
const API: &str = "https://api.openai.com/v1";
const DYNAMIC: &str = "dynamic_agent_client";

struct Session {
    id: String,
    token: String,
    models: Vec<String>,
}
static SESSION: Mutex<Option<Session>> = Mutex::new(None);
static LOGIN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn random() -> String {
    B64.encode(rand::random::<[u8; 32]>())
}
fn client() -> Result<Client> {
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|_| "network")
}
async fn send(request: reqwest::RequestBuilder) -> Result<Response> {
    let res = request.send().await.map_err(|_| "network")?;
    match res.status().as_u16() {
        200 => Ok(res),
        429 => Err("limit"),
        403 => {
            let body = res.json::<Value>().await.unwrap_or_default();
            if body["error"]["code"] == "unsupported_country_region_territory" {
                Err("region")
            } else {
                Err("permission")
            }
        }
        401 => Err("permission"),
        _ => Err("request"),
    }
}

fn callback(target: &str, state: &str, prior: Option<&str>) -> Result<(String, String)> {
    if !target.starts_with("/auth/callback?") {
        return Err("ignore");
    }
    let url = Url::parse(&format!("http://127.0.0.1{target}")).map_err(|_| "ignore")?;
    let param = |name: &str| {
        url.query_pairs()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.into_owned())
    };
    if param("state").as_deref() != Some(state) {
        return Err("ignore");
    }
    if param("error").is_some() {
        return Err("permission");
    }
    let id = param("client_id")
        .or_else(|| prior.map(str::to_owned))
        .ok_or("identity")?;
    if id.is_empty() || id == DYNAMIC || prior.is_some_and(|p| p != id) {
        return Err("identity");
    }
    Ok((
        param("code").filter(|c| !c.is_empty()).ok_or("identity")?,
        id,
    ))
}

async fn receive(
    listener: TcpListener,
    state: &str,
    prior: Option<&str>,
) -> Result<(String, String)> {
    loop {
        let (mut socket, _) = listener.accept().await.map_err(|_| "listen")?;
        let mut line = String::new();
        let read = BufReader::new((&mut socket).take(16384));
        tokio::pin!(read);
        if !matches!(
            timeout(Duration::from_secs(3), read.read_line(&mut line)).await,
            Ok(Ok(_))
        ) {
            continue;
        }
        let Some(target) = line
            .strip_prefix("GET ")
            .and_then(|s| s.split_once(' '))
            .map(|p| p.0)
        else {
            continue;
        };
        let result = callback(target, state, prior);
        if result == Err("ignore") {
            continue;
        }
        let _=socket.write_all(b"HTTP/1.1 200 OK\r\nCache-Control: no-store\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nReturn to Insight Book to check your connection.").await;
        return result;
    }
}

#[derive(Deserialize)]
struct Tokens {
    access_token: String,
    id_token: String,
    scope: String,
}
#[derive(Deserialize)]
struct Claims {
    sub: String,
    nonce: String,
}

async fn verify(http: &Client, tokens: &Tokens, id: &str, nonce: &str) -> Result<String> {
    if !tokens
        .scope
        .split_whitespace()
        .any(|s| s == "chatgpt.tokens.use.direct")
    {
        return Err("permission");
    }
    let kid = decode_header(&tokens.id_token)
        .map_err(|_| "identity")?
        .kid
        .ok_or("identity")?;
    let keys: JwkSet = send(http.get(format!("{AUTH}/.well-known/jwks.json")))
        .await?
        .json()
        .await
        .map_err(|_| "identity")?;
    let key = DecodingKey::from_jwk(keys.find(&kid).ok_or("identity")?).map_err(|_| "identity")?;
    let mut checks = Validation::new(Algorithm::RS256);
    checks.set_required_spec_claims(&["iss", "aud", "exp", "sub"]);
    checks.set_audience(&[id]);
    checks.set_issuer(&[AUTH]);
    let claims = decode::<Claims>(&tokens.id_token, &key, &checks)
        .map_err(|_| "identity")?
        .claims;
    if claims.nonce != nonce || claims.sub.is_empty() {
        return Err("identity");
    }
    Ok(hex::encode(Sha256::digest(claims.sub)))
}

fn host_id(path: &std::path::Path) -> Result<String> {
    match fs::read_to_string(path) {
        Ok(value) if value.starts_with("urn:uuid:") && uuid::Uuid::parse_str(&value).is_ok() => {
            return Ok(value)
        }
        Ok(value) if value.starts_with("urn:ietf:params:oauth:jwk-thumbprint:") => {
            return Ok(value)
        }
        // Replace the unsupported raw base64 value written by the first beta.
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err("storage"),
    }
    let id = uuid::Uuid::new_v4().urn().to_string();
    fs::write(path, &id).map_err(|_| "storage")?;
    Ok(id)
}

fn model_catalog(data: &Value) -> Result<Vec<String>> {
    let models: Vec<_> = data["models"]
        .as_array()
        .ok_or("models")?
        .iter()
        .filter(|m| m["visibility"] == "list")
        .filter_map(|m| m["slug"].as_str())
        .filter(|id| !id.is_empty())
        .map(str::to_owned)
        .collect();
    if models.is_empty() {
        return Err("models");
    }
    Ok(models)
}

#[tauri::command]
pub async fn chatgpt_login(app: tauri::AppHandle, scope: String) -> Result<Value> {
    let _guard = LOGIN.try_lock().map_err(|_| "busy")?;
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "storage")?
        .join("siwc");
    fs::create_dir_all(&dir).map_err(|_| "storage")?;
    let host = host_id(&dir.join("host"))?;
    let path = dir.join(hex::encode(Sha256::digest(scope)));
    let saved: Option<(String, String)> = if path.exists() {
        Some(
            serde_json::from_slice(&fs::read(&path).map_err(|_| "storage")?)
                .map_err(|_| "storage")?,
        )
    } else {
        None
    };
    let prior = saved.as_ref().map(|s| s.0.as_str());
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|_| "listen")?;
    let uri = format!(
        "http://{}/auth/callback",
        listener.local_addr().map_err(|_| "listen")?
    );
    let (state, nonce, verifier) = (random(), random(), random());
    let mut url = Url::parse(&format!("{AUTH}/api/accounts/authorize")).map_err(|_| "request")?;
    url.query_pairs_mut().extend_pairs([
        ("client_id", prior.unwrap_or(DYNAMIC)),
        ("ext_agent_host_id", &host),
        ("response_type", "code"),
        ("redirect_uri", &uri),
        (
            "scope",
            "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
        ),
        ("resource", API),
        ("state", &state),
        ("nonce", &nonce),
        ("code_challenge_method", "S256"),
        ("code_challenge", &B64.encode(Sha256::digest(&verifier))),
    ]);
    if prior.is_none() {
        url.query_pairs_mut()
            .append_pair("agent_name_hint", "Insight Book");
    }
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|_| "browser")?;
    let (code, id) = timeout(Duration::from_secs(180), receive(listener, &state, prior))
        .await
        .map_err(|_| "timeout")??;
    let http = client()?;
    let tokens: Tokens = send(
        http.post(format!("{AUTH}/api/accounts/oauth/token"))
            .form(&[
                ("grant_type", "authorization_code"),
                ("client_id", &id),
                ("code", &code),
                ("code_verifier", &verifier),
                ("redirect_uri", &uri),
                ("resource", API),
            ]),
    )
    .await?
    .json()
    .await
    .map_err(|_| "identity")?;
    let subject = verify(&http, &tokens, &id, &nonce).await?;
    if saved.is_some_and(|s| s.1 != subject) {
        return Err("identity");
    }
    fs::write(path, json!([id, subject]).to_string()).map_err(|_| "storage")?;
    let data: Value = send(
        http.get(format!("{API}/models"))
            .bearer_auth(&tokens.access_token),
    )
    .await?
    .json()
    .await
    .map_err(|_| "models")?;
    let models = model_catalog(&data)?;
    let sid = random();
    let result = json!({"session":sid,"models":models});
    *SESSION.lock().map_err(|_| "busy")? = Some(Session {
        id: sid,
        token: tokens.access_token,
        models,
    });
    Ok(result)
}

#[tauri::command]
pub fn chatgpt_logout(session: String) {
    if let Ok(mut active) = SESSION.lock() {
        if active.as_ref().is_some_and(|s| s.id == session) {
            *active = None;
        }
    }
}

fn completed(body: &str) -> Result<Value> {
    for line in body.lines() {
        let Some(data) = line.strip_prefix("data:") else {
            continue;
        };
        let Ok(event) = serde_json::from_str::<Value>(data) else {
            continue;
        };
        match event["type"].as_str() {
            Some("response.completed") => {
                let mut text = String::new();
                for item in event["response"]["output"].as_array().ok_or("output")? {
                    if item["type"] != "message" {
                        continue;
                    }
                    for part in item["content"].as_array().ok_or("output")? {
                        if part["type"] == "output_text" {
                            text.push_str(part["text"].as_str().ok_or("output")?)
                        }
                    }
                }
                return if text.is_empty() {
                    Err("output")
                } else {
                    let usage = &event["response"]["usage"];
                    Ok(json!({
                        "text":text,
                        "input":usage["input_tokens"].as_u64(),
                        "output":usage["output_tokens"].as_u64()
                    }))
                };
            }
            Some("response.failed" | "response.incomplete" | "error") => {
                let code = event["response"]["error"]["code"]
                    .as_str()
                    .or_else(|| event["code"].as_str());
                return Err(
                    if code == Some("subscription_sharing_usage_limit_exceeded") {
                        "limit"
                    } else {
                        "output"
                    },
                );
            }
            _ => {}
        }
    }
    Err("output")
}

fn analysis_request(
    model: &str,
    instructions: &str,
    input: &str,
    images: &[String],
) -> Result<Value> {
    let content = if images.is_empty() {
        json!(input)
    } else {
        if images.len() > 3
            || images.iter().any(|img| {
                img.len() > 8 * 1024 * 1024 || !img.starts_with("data:image/jpeg;base64,")
            })
        {
            return Err("image");
        }
        let mut parts = vec![json!({"type":"input_text","text":input})];
        parts.extend(
            images
                .iter()
                .map(|img| json!({"type":"input_image","image_url":img})),
        );
        Value::Array(parts)
    };
    let mut request = json!({
        "model": model,
        "store": false,
        "stream": true,
        "instructions": instructions,
        "input": [{"role":"user","content":content}]
    });
    if model == "gpt-6.1-terra" {
        request["reasoning"] = json!({"effort": "none"});
    }
    Ok(request)
}

#[derive(Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
enum HistoryRole {
    User,
    Assistant,
}

#[derive(Deserialize, serde::Serialize)]
pub struct HistoryMessage {
    role: HistoryRole,
    content: String,
}

#[tauri::command]
pub async fn chatgpt_analysis(
    session: String,
    model: String,
    instructions: String,
    input: String,
    images: Option<Vec<String>>,
    history: Option<Vec<HistoryMessage>>,
) -> Result<Value> {
    let token = SESSION
        .lock()
        .map_err(|_| "busy")?
        .as_ref()
        .filter(|s| s.id == session && s.models.contains(&model))
        .ok_or("permission")?
        .token
        .clone();
    let mut request = analysis_request(
        &model,
        &instructions,
        &input,
        images.as_deref().unwrap_or_default(),
    )?;
    if let Some(history) = history {
        let messages = request["input"].as_array_mut().ok_or("input")?;
        messages.splice(0..0, history.into_iter().map(|message| json!(message)));
    }
    let mut response = send(
        client()?
            .post(format!("{API}/responses"))
            .bearer_auth(token)
            .json(&request),
    )
    .await?;
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "network")? {
        if body.len() + chunk.len() > 8 * 1024 * 1024 {
            return Err("output");
        }
        body.extend_from_slice(&chunk);
    }
    completed(std::str::from_utf8(&body).map_err(|_| "output")?)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_list_visible_models() {
        assert_eq!(model_catalog(&json!({"models":[{"slug":"a","visibility":"list"},{"slug":"b","visibility":"hide"}]})).unwrap(),vec!["a"]);
        assert!(model_catalog(&json!({"models":[]})).is_err());
    }
    #[test]
    fn supports_inline_jpeg_without_remote_image_urls() {
        let image = "data:image/jpeg;base64,/9j/".to_owned();
        let body =
            analysis_request("gpt-6.1-terra", "OCR", "text", std::slice::from_ref(&image)).unwrap();
        assert_eq!(body["input"][0]["content"][1]["image_url"], image);
        assert!(analysis_request("model", "OCR", "text", &["https://example.org".into()]).is_err());
    }
    #[test]
    fn disables_reasoning_only_for_terra() {
        let terra = analysis_request("gpt-6.1-terra", "prompt", "书", &[]).unwrap();
        assert_eq!(terra["reasoning"]["effort"], "none");
        let other = analysis_request("gpt-6.3-astra", "prompt", "书", &[]).unwrap();
        assert!(other.get("reasoning").is_none());
    }
    #[test]
    fn plan_request_uses_message_input_and_disables_storage() {
        let body = analysis_request("model", "prompt", "书", &[]).unwrap();
        assert_eq!(body["input"], json!([{"role":"user","content":"书"}]));
        assert_eq!(body["instructions"], "prompt");
        assert_eq!(body["stream"], true);
        assert_eq!(body["store"], false);
    }
    #[test]
    fn replaces_legacy_host_once_and_reuses_uuid_urn() {
        let path = std::env::temp_dir().join(random());
        fs::write(&path, random()).unwrap();
        let host = host_id(&path).unwrap();
        assert!(host.starts_with("urn:uuid:"));
        assert_eq!(uuid::Uuid::parse_str(&host).unwrap().get_version_num(), 4);
        assert_eq!(host_id(&path).unwrap(), host);
        fs::remove_file(path).unwrap();
    }
    #[test]
    fn rejects_unbound_callbacks() {
        for target in [
            "/auth/callback?state=x&code=c&client_id=a",
            "/other?state=s&code=c&client_id=a",
            "/auth/callback?state=s&code=c",
            "/auth/callback?state=s&code=c&client_id=dynamic_agent_client",
            "/auth/callback?state=s&error=access_denied&client_id=a&code=c",
        ] {
            assert!(callback(target, "s", None).is_err());
        }
        let target = "/auth/callback?state=s&code=c&client_id=a";
        assert!(callback(target, "s", Some("b")).is_err());
        assert_eq!(
            callback(target, "s", None).unwrap(),
            ("c".into(), "a".into())
        );
        assert_eq!(
            callback("/auth/callback?state=s&code=c", "s", Some("a"))
                .unwrap()
                .1,
            "a"
        );
    }
    #[tokio::test]
    async fn receives_real_loopback_redirect() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let uri = format!(
            "http://{}/auth/callback?state=s&code=c&client_id=a",
            listener.local_addr().unwrap()
        );
        let task = tokio::spawn(receive(listener, "s", None));
        let res = Client::builder()
            .no_proxy()
            .build()
            .unwrap()
            .get(uri)
            .send()
            .await
            .unwrap();
        assert_eq!(res.status(), 200);
        assert_eq!(task.await.unwrap().unwrap().0, "c");
    }
    #[test]
    fn requires_completed_response() {
        assert!(
            completed("data: {\"type\":\"response.output_text.delta\",\"delta\":\"partial\"}")
                .is_err()
        );
        assert!(completed("data: {\"type\":\"response.failed\"}").is_err());
        let event = json!({"type":"response.completed","response":{"usage":{"input_tokens":42,"output_tokens":12},"output":[{"type":"reasoning"},{"type":"message","content":[{"type":"output_text","text":"你好"}]}]}});
        assert_eq!(
            completed(&format!("event: response.completed\r\ndata: {event}\r\n")).unwrap(),
            json!({"text":"你好","input":42,"output":12})
        );
    }
}
