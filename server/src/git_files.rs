//! ワークスペースのファイル閲覧・操作 API。

use std::path::{Path as FsPath, PathBuf};
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Multipart, Path, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use unicode_normalization::UnicodeNormalization;

use crate::auth::RequireAuth;
use crate::errors::{
    bad_request, conflict, forbidden, not_found, server_error, too_large, ApiError,
};
use crate::git_helpers::{
    resolve_and_validate_workspace_path, resolve_workspace_file, validate_commit_ref,
};
use crate::git_utils::{resolve_workspace_path, run_git_raw, GIT_SHORT_TIMEOUT_SEC};
use crate::state::AppState;
use crate::util::{base64_standard, JsonBody, QueryParams, MAX_UPLOAD_SIZE, MSG_UPLOAD_TOO_LARGE};

const MAX_ZIP_DOWNLOAD_SIZE: u64 = 200 * 1024 * 1024;
const MAX_FILE_SIZE: u64 = 512 * 1024;
const MAX_IMAGE_PREVIEW_SIZE: u64 = 5 * 1024 * 1024;
const MAX_AUDIO_PREVIEW_SIZE: u64 = 20 * 1024 * 1024;

const BINARY_EXTENSIONS: &[&str] = &[
    ".zip", ".gz", ".tar", ".bz2", ".7z", ".rar", ".exe", ".dll", ".so", ".dylib", ".bin", ".pdf",
    ".doc", ".docx", ".xls", ".xlsx", ".mp4", ".m4v", ".webm", ".avi", ".mov", ".mkv", ".woff",
    ".woff2", ".ttf", ".otf", ".eot",
];
const IMAGE_EXTENSIONS: &[&str] = &[
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".svg",
];
const AUDIO_EXTENSIONS: &[&str] = &[".wav", ".mp3"];

/// ダウンロード経路から `<video>` / `<img>` で直接再生する拡張子の Content-Type。
/// `nosniff` が付くため、ここに無いものは `application/octet-stream` で返す。
fn streamable_media_type(ext: &str) -> Option<&'static str> {
    match ext {
        ".mp4" | ".m4v" => Some("video/mp4"),
        ".mov" => Some("video/quicktime"),
        ".webm" => Some("video/webm"),
        ".gif" => Some("image/gif"),
        _ => None,
    }
}

/// 作業ツリーのファイルにだけ付ける（git ref 版の内容はダウンロード経路で取得できないため）。
/// GIF はサイズ超過で data URL を返せない時だけ対象。
fn mark_streamable(response: &mut Value, ext: &str) {
    let Some(media_type) = streamable_media_type(ext) else {
        return;
    };
    if media_type.starts_with("video/") {
        response["video"] = json!(true);
    } else if response["too_large"] != true {
        return;
    }
    response["streamable"] = json!(true);
}

/// インラインプレビュー（data URL で返す）する種別。`flag` は応答に立てる真偽フィールド名。
fn media_preview_kind(ext: &str) -> Option<(&'static str, u64)> {
    if IMAGE_EXTENSIONS.contains(&ext) {
        Some(("image", MAX_IMAGE_PREVIEW_SIZE))
    } else if AUDIO_EXTENSIONS.contains(&ext) {
        Some(("audio", MAX_AUDIO_PREVIEW_SIZE))
    } else {
        None
    }
}

fn ext_of(path: &str) -> String {
    FsPath::new(path)
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy().to_lowercase()))
        .unwrap_or_default()
}

/// PermissionError → 403 / その他 OS エラー → 500。
fn map_io_error(operation_name: &str, e: std::io::Error) -> ApiError {
    if e.kind() == std::io::ErrorKind::PermissionDenied {
        forbidden("Permission denied")
    } else {
        server_error(format!("{operation_name}: {e}"))
    }
}

/// 空・None は None、それ以外は commit ref として検証（`validate_optional_commit_ref`）。
fn validate_optional_commit_ref(git_ref: Option<&str>) -> Result<Option<String>, ApiError> {
    match git_ref.map(str::trim).filter(|s| !s.is_empty()) {
        Some(v) => validate_commit_ref(v).map(Some),
        None => Ok(None),
    }
}

async fn run_raw_git_checked(
    args: &[&str],
    cwd: &FsPath,
) -> Result<crate::git_utils::GitOutput, ApiError> {
    run_git_raw(args, cwd, GIT_SHORT_TIMEOUT_SEC, &[])
        .await
        .map_err(|e| crate::git_utils::map_git_error(e, "Git operation"))
}

/// バイナリ安全な raw 実行（stdout をバイト列で返す）。実体は
/// `git_utils::run_git_raw_bytes`（C ロケール強制などの実行設定を共有）。
async fn run_raw_git_bytes(args: &[&str], cwd: &FsPath) -> Result<(i32, Vec<u8>), ApiError> {
    crate::git_utils::run_git_raw_bytes(args, cwd, GIT_SHORT_TIMEOUT_SEC)
        .await
        .map_err(|e| crate::git_utils::map_git_error(e, "Git operation"))
}

fn build_content_response(path: &str, ext: &str, raw: &[u8], size: u64) -> Value {
    let filename = FsPath::new(path)
        .file_name()
        .map(|f| f.to_string_lossy())
        .unwrap_or_default();
    if let Some((flag, max_size)) = media_preview_kind(ext) {
        if size > max_size {
            return json!({"status": "ok", "path": path, flag: true, "too_large": true, "size": size});
        }
        let mime_type = mime_guess::from_path(filename.as_ref())
            .first_raw()
            .unwrap_or("application/octet-stream");
        let data_url = format!("data:{mime_type};base64,{}", base64_standard(raw));
        return json!({
            "status": "ok", "path": path, flag: true, "size": size,
            "mime_type": mime_type, "data_url": data_url,
        });
    }
    if BINARY_EXTENSIONS.contains(&ext) {
        return json!({"status": "ok", "path": path, "binary": true, "size": size});
    }
    if size > MAX_FILE_SIZE {
        return json!({"status": "ok", "path": path, "too_large": true, "size": size});
    }
    let content = String::from_utf8_lossy(raw);
    json!({"status": "ok", "path": path, "content": content, "size": size})
}

pub(crate) fn read_file_content_response(path: &str, target: &FsPath) -> Result<Value, ApiError> {
    let size = target
        .metadata()
        .map_err(|e| map_io_error("Stat failed", e))?
        .len();
    let ext = ext_of(path);
    let max_size = media_preview_kind(&ext).map_or(MAX_FILE_SIZE, |(_, max)| max);
    let needs_read = !BINARY_EXTENSIONS.contains(&ext.as_str()) && size <= max_size;
    let raw = if needs_read {
        std::fs::read(target).map_err(|e| map_io_error("Read failed", e))?
    } else {
        Vec::new()
    };
    let mut response = build_content_response(path, &ext, &raw, size);
    mark_streamable(&mut response, &ext);
    Ok(response)
}

async fn gitignored_names(target: &FsPath) -> std::collections::HashSet<String> {
    let result = run_git_raw(
        &[
            "ls-files",
            "--others",
            "--ignored",
            "--exclude-standard",
            "--directory",
        ],
        target,
        GIT_SHORT_TIMEOUT_SEC,
        &[],
    )
    .await;
    let Ok(out) = result else {
        return Default::default();
    };
    if out.code != 0 {
        return Default::default();
    }
    out.stdout
        .lines()
        .filter_map(|line| {
            let name = line.trim_end_matches('/');
            (!name.is_empty() && !name.contains('/')).then(|| name.to_string())
        })
        .collect()
}

fn count_directory_entries(path: &FsPath) -> Option<i64> {
    let mut count = 0;
    for entry in std::fs::read_dir(path).ok()? {
        let entry = entry.ok()?;
        if entry.file_name() == ".git" {
            continue;
        }
        count += 1;
    }
    Some(count)
}

fn build_symlink_entry(
    ws_path: &FsPath,
    target: &FsPath,
    entry: &std::fs::DirEntry,
    is_ignored: bool,
) -> Value {
    let mut item = json!({"name": entry.file_name().to_string_lossy(), "type": "symlink"});
    if is_ignored {
        item["gitignored"] = json!(true);
    }
    match std::fs::read_link(entry.path()) {
        Ok(link_target) => {
            let target_raw = link_target.to_string_lossy().into_owned();
            item["link_target"] = json!(target_raw);
            let resolved = target.join(&link_target);
            let resolved = resolved.canonicalize().unwrap_or(resolved);
            let ws_root = ws_path
                .canonicalize()
                .unwrap_or_else(|_| ws_path.to_path_buf());
            match resolved.strip_prefix(&ws_root) {
                Err(_) => {
                    item["target_type"] = json!("outside");
                }
                Ok(rel) => {
                    let rel_str = rel.to_string_lossy();
                    item["target_path"] = json!(if rel_str.is_empty() || rel_str == "." {
                        "".to_string()
                    } else {
                        rel_str.into_owned()
                    });
                    item["target_type"] = if resolved.is_dir() {
                        json!("dir")
                    } else if resolved.is_file() {
                        json!("file")
                    } else {
                        json!("missing")
                    };
                }
            }
        }
        Err(_) => {
            item["target_type"] = json!("missing");
        }
    }
    item
}

fn build_file_or_dir_entry(entry: &std::fs::DirEntry, is_ignored: bool) -> Value {
    let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
    let entry_type = if is_dir { "dir" } else { "file" };
    let mut item = json!({"name": entry.file_name().to_string_lossy(), "type": entry_type});
    if is_ignored {
        item["gitignored"] = json!(true);
    }
    if let Ok(stat) = entry.metadata() {
        let mtime = stat
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs_f64())
            .unwrap_or(0.0);
        item["mtime"] = json!(mtime);
        if entry_type == "file" {
            item["size"] = json!(stat.len());
        } else if let Some(count) = count_directory_entries(&entry.path()) {
            item["count"] = json!(count);
        }
    }
    item
}

pub(crate) async fn list_directory_entries(
    ws_path: &FsPath,
    target: &FsPath,
) -> Result<Vec<Value>, ApiError> {
    let ignored = gitignored_names(target).await;
    let mut entries = Vec::new();
    let read_dir =
        std::fs::read_dir(target).map_err(|e| map_io_error("List directory failed", e))?;
    for entry in read_dir {
        let entry = entry.map_err(|e| map_io_error("List directory failed", e))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == ".git" {
            continue;
        }
        let is_ignored = ignored.contains(&name);
        let is_symlink = entry.file_type().map(|t| t.is_symlink()).unwrap_or(false);
        if is_symlink {
            entries.push(build_symlink_entry(ws_path, target, &entry, is_ignored));
        } else {
            entries.push(build_file_or_dir_entry(&entry, is_ignored));
        }
    }
    let type_order = |t: &str| match t {
        "dir" => 0,
        "symlink" => 1,
        "file" => 2,
        _ => 3,
    };
    entries.sort_by_key(|e| {
        (
            type_order(e["type"].as_str().unwrap_or("")),
            e["name"].as_str().unwrap_or("").to_lowercase(),
        )
    });
    Ok(entries)
}

fn git_tree_spec(git_ref: &str, rel_path: &str) -> String {
    if rel_path.is_empty() {
        git_ref.to_string()
    } else {
        format!("{git_ref}:{rel_path}")
    }
}

async fn list_directory_entries_at_ref(
    ws_path: &FsPath,
    rel_path: &str,
    git_ref: &str,
) -> Result<Vec<Value>, ApiError> {
    let tree_spec = git_tree_spec(git_ref, rel_path);
    let result = run_raw_git_checked(&["ls-tree", "-z", &tree_spec], ws_path).await?;
    if result.code != 0 {
        return Err(not_found("Directory not found"));
    }
    let mut entries = Vec::new();
    for record in result.stdout.split('\0') {
        if record.is_empty() {
            continue;
        }
        let Some((meta, entry_name)) = record.split_once('\t') else {
            continue;
        };
        let mut meta_parts = meta.splitn(3, ' ');
        let (_mode, obj_type) = (meta_parts.next(), meta_parts.next().unwrap_or(""));
        entries.push(json!({
            "name": entry_name,
            "type": if obj_type == "tree" { "dir" } else { "file" },
        }));
    }
    entries.sort_by_key(|e| {
        (
            if e["type"] == "dir" { 0 } else { 1 },
            e["name"].as_str().unwrap_or("").to_lowercase(),
        )
    });
    Ok(entries)
}

async fn read_file_content_at_ref(
    ws_path: &FsPath,
    path: &str,
    git_ref: &str,
) -> Result<Value, ApiError> {
    let blob_spec = git_tree_spec(git_ref, path);
    let type_result = run_raw_git_checked(&["cat-file", "-t", &blob_spec], ws_path).await?;
    if type_result.code != 0 || type_result.stdout.trim() != "blob" {
        return Err(not_found("File not found"));
    }
    let (code, raw) = run_raw_git_bytes(&["show", &blob_spec], ws_path).await?;
    if code != 0 {
        return Err(not_found("File not found"));
    }
    let size = raw.len() as u64;
    Ok(build_content_response(path, &ext_of(path), &raw, size))
}

/// `resolve_*` が返した相対パスを応答用文字列にする（"." はルート = 空文字）。
pub(crate) fn rel_path_string(rel: &FsPath) -> String {
    let s = rel.to_string_lossy();
    if s == "." {
        String::new()
    } else {
        s.into_owned()
    }
}

/// ルート配下のディレクトリ一覧応答（workspace / terminal session 共用）。
pub(crate) async fn list_dir_response(
    root: &FsPath,
    target: &FsPath,
    rel: &FsPath,
) -> Result<Value, ApiError> {
    let rel_path = rel_path_string(rel);
    if !target.is_dir() {
        return Err(not_found("Directory not found"));
    }
    let entries = list_directory_entries(root, target).await?;
    Ok(json!({"status": "ok", "path": rel_path, "entries": entries}))
}

/// ルート配下のファイル内容応答（workspace / terminal session 共用）。
/// symlink は 400 で拒否する。`path_label` は応答の `path` フィールドに
/// そのまま載せる表示用文字列。
pub(crate) fn file_content_or_error(
    path_label: &str,
    target: &FsPath,
    rel: &FsPath,
) -> Result<Value, ApiError> {
    if rel.to_string_lossy() == "." {
        return Err(not_found("File not found"));
    }
    if target.is_symlink() {
        return Err(bad_request("Symlinks not supported"));
    }
    if !target.is_file() {
        return Err(not_found("File not found"));
    }
    read_file_content_response(path_label, target)
}

#[derive(Deserialize)]
pub struct FilesQuery {
    #[serde(default)]
    path: String,
    #[serde(default)]
    r#ref: Option<String>,
}

pub async fn list_files(
    State(state): State<Arc<AppState>>,
    Path(name): Path<String>,
    _auth: RequireAuth,
    QueryParams(q): QueryParams<FilesQuery>,
) -> Result<Json<Value>, ApiError> {
    let (ws_path, target, rel) = resolve_workspace_file(&state, &name, &q.path).await?;
    if let Some(ref_value) = validate_optional_commit_ref(q.r#ref.as_deref())? {
        let rel_path = rel_path_string(&rel);
        let entries = list_directory_entries_at_ref(&ws_path, &rel_path, &ref_value).await?;
        return Ok(Json(
            json!({"status": "ok", "path": rel_path, "entries": entries}),
        ));
    }
    list_dir_response(&ws_path, &target, &rel).await.map(Json)
}

#[derive(Deserialize)]
pub struct FileContentQuery {
    path: String,
    #[serde(default)]
    r#ref: Option<String>,
}

pub async fn file_content(
    State(state): State<Arc<AppState>>,
    Path(name): Path<String>,
    _auth: RequireAuth,
    QueryParams(q): QueryParams<FileContentQuery>,
) -> Result<Json<Value>, ApiError> {
    let (ws_path, target, rel) = resolve_workspace_file(&state, &name, &q.path).await?;
    let rel_path = rel.to_string_lossy().into_owned();
    if rel_path == "." {
        return Err(not_found("File not found"));
    }
    if let Some(ref_value) = validate_optional_commit_ref(q.r#ref.as_deref())? {
        return read_file_content_at_ref(&ws_path, &rel_path, &ref_value)
            .await
            .map(Json);
    }
    file_content_or_error(&q.path, &target, &rel).map(Json)
}

pub async fn upload(
    State(state): State<Arc<AppState>>,
    Path(name): Path<String>,
    _auth: RequireAuth,
    multipart: Multipart,
) -> Result<Json<Value>, ApiError> {
    let ws_path = resolve_workspace_path(&state.config, &name).await?;
    save_multipart_upload(&ws_path, multipart).await
}

/// multipart（path / overwrite / file）を `root` 配下へ保存する。
/// ワークスペースとターミナルセッションのカレントディレクトリの両方が共有する。
pub async fn save_multipart_upload(
    root: &FsPath,
    multipart: Multipart,
) -> Result<Json<Value>, ApiError> {
    let form = read_upload_form(multipart).await?;
    write_uploaded_file(root, form)
}

pub struct UploadForm {
    pub path: String,
    overwrite: bool,
    file_name: Option<String>,
    data: axum::body::Bytes,
}

pub async fn read_upload_form(mut multipart: Multipart) -> Result<UploadForm, ApiError> {
    let mut path = String::new();
    let mut overwrite = false;
    let mut file_name: Option<String> = None;
    let mut data: Option<axum::body::Bytes> = None;
    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| bad_request(format!("Invalid multipart body: {e}")))?
    {
        match field.name().unwrap_or("") {
            "path" => path = field.text().await.unwrap_or_default(),
            "overwrite" => {
                let v = field.text().await.unwrap_or_default().to_lowercase();
                overwrite = matches!(v.as_str(), "true" | "1" | "on" | "yes");
            }
            "file" => {
                file_name = field.file_name().map(String::from);
                data = Some(
                    field
                        .bytes()
                        .await
                        .map_err(|_| too_large(MSG_UPLOAD_TOO_LARGE))?,
                );
            }
            _ => {}
        }
    }
    let Some(data) = data else {
        return Err(crate::errors::unprocessable("file field required"));
    };
    Ok(UploadForm {
        path,
        overwrite,
        file_name,
        data,
    })
}

/// `form.path`（root 相対のディレクトリ）へ、アップロードされたファイルを保存する。
pub fn write_uploaded_file(root: &FsPath, form: UploadForm) -> Result<Json<Value>, ApiError> {
    let UploadForm {
        path,
        overwrite,
        file_name,
        data,
    } = form;
    let path = path.as_str();
    let ws_path = root;
    let (target_dir, rel_dir) = resolve_and_validate_workspace_path(ws_path, path)?;
    if target_dir.exists() && !target_dir.is_dir() {
        return Err(bad_request(format!("Not a directory: {path}")));
    }
    if !target_dir.is_dir() {
        // フォルダごとドロップ時にサブディレクトリを作成する
        std::fs::create_dir_all(&target_dir)
            .map_err(|e| map_io_error("Cannot create directory", e))?;
    }

    let filename: String = file_name.unwrap_or_default().trim().nfc().collect();
    if filename.is_empty()
        || filename == "."
        || filename == ".."
        || filename.contains('/')
        || filename.contains('\\')
    {
        return Err(bad_request("Invalid file name"));
    }

    let target_file = target_dir.join(&filename);
    resolve_and_validate_workspace_path(ws_path, &rel_dir.join(&filename).to_string_lossy())?;
    if target_file.exists() {
        if target_file.is_dir() {
            return Err(conflict(format!("Directory exists at: {filename}")));
        }
        if !overwrite {
            return Err(conflict(format!("File already exists: {filename}")));
        }
    }

    if data.len() > MAX_UPLOAD_SIZE {
        return Err(too_large(MSG_UPLOAD_TOO_LARGE));
    }
    std::fs::write(&target_file, &data).map_err(|e| map_io_error("Cannot write file", e))?;

    let rel_path = rel_dir.join(&filename).to_string_lossy().into_owned();
    Ok(Json(
        json!({"status": "ok", "path": rel_path, "size": data.len()}),
    ))
}

#[derive(Deserialize)]
pub struct RenameRequest {
    pub src: String,
    pub dest: String,
}

pub async fn rename(
    State(state): State<Arc<AppState>>,
    Path(name): Path<String>,
    _auth: RequireAuth,
    JsonBody(body): JsonBody<RenameRequest>,
) -> Result<Json<Value>, ApiError> {
    let ws_path = resolve_workspace_path(&state.config, &name).await?;
    rename_under(&ws_path, &body)
}

/// `root` 配下でリネーム／移動する。root 自体は対象にできない。
pub fn rename_under(root: &FsPath, body: &RenameRequest) -> Result<Json<Value>, ApiError> {
    let (src_target, src_rel) = resolve_and_validate_workspace_path(root, &body.src)?;
    let (dest_target, _) = resolve_and_validate_workspace_path(root, &body.dest)?;
    if src_rel.as_os_str().is_empty() {
        return Err(bad_request("Invalid path"));
    }
    if !src_target.exists() {
        return Err(not_found("Source not found"));
    }
    if !dest_target.parent().is_some_and(FsPath::exists) {
        return Err(bad_request("Destination directory not found"));
    }
    if dest_target.exists() {
        return Err(conflict("Destination already exists"));
    }
    std::fs::rename(&src_target, &dest_target).map_err(|e| map_io_error("Rename failed", e))?;
    Ok(Json(json!({"status": "ok"})))
}

#[derive(Deserialize)]
pub struct MkdirRequest {
    pub path: String,
}

pub async fn mkdir(
    State(state): State<Arc<AppState>>,
    Path(name): Path<String>,
    _auth: RequireAuth,
    JsonBody(body): JsonBody<MkdirRequest>,
) -> Result<Json<Value>, ApiError> {
    let ws_path = resolve_workspace_path(&state.config, &name).await?;
    mkdir_under(&ws_path, &body.path)
}

/// `root` 配下にディレクトリを1つ作る。親ディレクトリは作らない。
pub fn mkdir_under(root: &FsPath, path: &str) -> Result<Json<Value>, ApiError> {
    let (target, rel) = resolve_and_validate_workspace_path(root, path)?;
    if rel.as_os_str().is_empty() {
        return Err(bad_request("Invalid path"));
    }
    create_new_dir(&target)
}

/// 呼び出し側で検証済みのパスにディレクトリを作る。
pub(crate) fn create_new_dir(target: &FsPath) -> Result<Json<Value>, ApiError> {
    if target.symlink_metadata().is_ok() {
        return Err(conflict("Destination already exists"));
    }
    if !target.parent().is_some_and(FsPath::is_dir) {
        return Err(bad_request("Parent directory not found"));
    }
    std::fs::create_dir(target).map_err(|e| map_io_error("Create directory failed", e))?;
    Ok(Json(json!({"status": "ok"})))
}

#[derive(Deserialize)]
pub struct DeleteFileRequest {
    pub path: String,
}

pub async fn delete_file(
    State(state): State<Arc<AppState>>,
    Path(name): Path<String>,
    _auth: RequireAuth,
    JsonBody(body): JsonBody<DeleteFileRequest>,
) -> Result<Json<Value>, ApiError> {
    let ws_path = resolve_workspace_path(&state.config, &name).await?;
    delete_under(&ws_path, &body.path)
}

/// `root` 配下のファイル／ディレクトリを削除する。root 自体は削除できない。
pub fn delete_under(root: &FsPath, path: &str) -> Result<Json<Value>, ApiError> {
    let (target, rel) = resolve_and_validate_workspace_path(root, path)?;
    if rel.as_os_str().is_empty() {
        return Err(bad_request("Invalid path"));
    }
    if !target.exists() {
        return Err(not_found("File not found"));
    }
    let result = if target.is_dir() {
        std::fs::remove_dir_all(&target)
    } else {
        std::fs::remove_file(&target)
    };
    result.map_err(|e| map_io_error("Delete failed", e))?;
    Ok(Json(json!({"status": "ok"})))
}

#[derive(Deserialize)]
pub struct DownloadQuery {
    pub path: String,
}

/// TempDir を応答ストリーム終了まで保持し、drop で自動削除するボディストリーム。
struct TempDirStream {
    inner: tokio_util::io::ReaderStream<tokio::fs::File>,
    _tmp: tempfile::TempDir,
}

impl futures_util::Stream for TempDirStream {
    type Item = Result<axum::body::Bytes, std::io::Error>;

    fn poll_next(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Option<Self::Item>> {
        std::pin::Pin::new(&mut self.inner).poll_next(cx)
    }
}

/// `urllib.parse.quote(s, safe="/")` と同じ規則（未予約文字 + `/` はそのまま、それ以外は UTF-8 バイト単位で
/// `%XX`（大文字16進））。`quote()` の結果が元の文字列と一致するかで ASCII セーフかどうかを判定する。
fn percent_encode_like_python_quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for byte in s.as_bytes() {
        let b = *byte;
        let is_safe = b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~' | b'/');
        if is_safe {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `Content-Disposition` のファイル名部分を組み立てる。非 ASCII・`"` 等を含み `quote()` 後の値が元と変わる場合は
/// RFC 5987 の `filename*=utf-8''<percent-encoded>` のみを使う（生の UTF-8 を `filename="..."` に入れると
/// ヘッダ値として無効になり 500 になる）。ASCII セーフな場合は `filename="..."` のみ。
fn content_disposition(disposition_type: &str, filename: &str) -> String {
    let encoded = percent_encode_like_python_quote(filename);
    if encoded != filename {
        format!("{disposition_type}; filename*=utf-8''{encoded}")
    } else {
        format!("{disposition_type}; filename=\"{filename}\"")
    }
}

fn attachment_response(body: Body, filename: &str, media_type: &str) -> Response {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, media_type)
        .header(
            header::CONTENT_DISPOSITION,
            content_disposition("attachment", filename),
        )
        .body(body)
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

/// ディレクトリを zip 化する（.git は除外・symlink はスキップ・圧縮前合計が上限超過なら 413）。
fn create_zip_archive(target: &FsPath, tmp_dir: &FsPath) -> Result<PathBuf, ApiError> {
    use zip::write::SimpleFileOptions;
    let target_name = target
        .file_name()
        .map(|n| n.to_string_lossy())
        .unwrap_or_default();
    let archive_path = tmp_dir.join(format!("{target_name}.zip"));
    let parent = target.parent().unwrap_or(target);
    let file = std::fs::File::create(&archive_path)
        .map_err(|e| map_io_error("Cannot create archive", e))?;
    let mut zf = zip::ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let mut total_size: u64 = 0;
    let mut stack = vec![target.to_path_buf()];
    while let Some(current) = stack.pop() {
        let rel = current
            .strip_prefix(parent)
            .unwrap_or(&current)
            .to_string_lossy();
        zf.add_directory(rel.as_ref(), options)
            .map_err(|e| server_error(format!("Cannot create archive: {e}")))?;
        let mut children: Vec<_> = std::fs::read_dir(&current)
            .map_err(|e| map_io_error("Cannot create archive", e))?
            .filter_map(Result::ok)
            .collect();
        children.sort_by_key(|e| e.file_name());
        for entry in children {
            let epath = entry.path();
            let ftype = entry
                .file_type()
                .map_err(|e| map_io_error("Cannot create archive", e))?;
            if ftype.is_symlink() {
                continue;
            }
            if ftype.is_dir() {
                if entry.file_name() == ".git" {
                    continue;
                }
                stack.push(epath);
            } else if ftype.is_file() {
                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                total_size += size;
                if total_size > MAX_ZIP_DOWNLOAD_SIZE {
                    return Err(too_large(format!(
                        "Folder too large to download (max {}MB)",
                        MAX_ZIP_DOWNLOAD_SIZE / (1024 * 1024)
                    )));
                }
                let erel = epath
                    .strip_prefix(parent)
                    .unwrap_or(&epath)
                    .to_string_lossy()
                    .into_owned();
                zf.start_file(erel, options)
                    .map_err(|e| server_error(format!("Cannot create archive: {e}")))?;
                let mut src = std::fs::File::open(&epath)
                    .map_err(|e| map_io_error("Cannot create archive", e))?;
                std::io::copy(&mut src, &mut zf)
                    .map_err(|e| map_io_error("Cannot create archive", e))?;
            }
        }
    }
    zf.finish()
        .map_err(|e| server_error(format!("Cannot create archive: {e}")))?;
    Ok(archive_path)
}

pub async fn download(
    State(state): State<Arc<AppState>>,
    Path(name): Path<String>,
    _auth: RequireAuth,
    QueryParams(q): QueryParams<DownloadQuery>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let ws_path = resolve_workspace_path(&state.config, &name).await?;
    download_under(&ws_path, &q.path, &headers).await
}

#[derive(Debug, PartialEq)]
enum ByteRange {
    Full,
    Partial { start: u64, end: u64 },
    Unsatisfiable,
}

/// 単一の `bytes=` 範囲だけを扱う。解釈できない指定と複数範囲は RFC 9110 に従い無視して全体を返す。
fn parse_byte_range(header_value: Option<&str>, size: u64) -> ByteRange {
    let Some((first, last)) = header_value
        .and_then(|v| v.strip_prefix("bytes="))
        .and_then(|v| v.split_once('-'))
    else {
        return ByteRange::Full;
    };
    let number = |s: &str| s.trim().parse::<u64>().ok();
    let (start, end) = match (first.trim(), last.trim()) {
        ("", suffix) => match number(suffix) {
            Some(0) => return ByteRange::Unsatisfiable,
            Some(length) => (size.saturating_sub(length), size.saturating_sub(1)),
            None => return ByteRange::Full,
        },
        (first, "") => match number(first) {
            Some(start) => (start, size.saturating_sub(1)),
            None => return ByteRange::Full,
        },
        (first, last) => match (number(first), number(last)) {
            (Some(start), Some(end)) if start <= end => (start, end.min(size.saturating_sub(1))),
            _ => return ByteRange::Full,
        },
    };
    if start >= size {
        return ByteRange::Unsatisfiable;
    }
    ByteRange::Partial { start, end }
}

/// 検証済みのファイルを添付ファイルとして返す。動画のシークのため Range に対応する。
pub async fn download_file(target: &FsPath, headers: &HeaderMap) -> Result<Response, ApiError> {
    let mut file = tokio::fs::File::open(target)
        .await
        .map_err(|e| map_io_error("Read failed", e))?;
    let size = file
        .metadata()
        .await
        .map_err(|e| map_io_error("Stat failed", e))?
        .len();
    let filename = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let media_type =
        streamable_media_type(&ext_of(&filename)).unwrap_or("application/octet-stream");
    let requested = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    let (status, start, length) = match parse_byte_range(requested, size) {
        ByteRange::Full => (StatusCode::OK, 0, size),
        ByteRange::Partial { start, end } => (StatusCode::PARTIAL_CONTENT, start, end - start + 1),
        ByteRange::Unsatisfiable => {
            return Ok((
                StatusCode::RANGE_NOT_SATISFIABLE,
                [(header::CONTENT_RANGE, format!("bytes */{size}"))],
            )
                .into_response());
        }
    };
    file.seek(std::io::SeekFrom::Start(start))
        .await
        .map_err(|e| map_io_error("Read failed", e))?;
    let stream = tokio_util::io::ReaderStream::new(file.take(length));
    let mut response = attachment_response(Body::from_stream(stream), &filename, media_type);
    *response.status_mut() = status;
    let response_headers = response.headers_mut();
    response_headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    response_headers.insert(header::CONTENT_LENGTH, HeaderValue::from(length));
    if status == StatusCode::PARTIAL_CONTENT {
        let content_range = format!("bytes {start}-{}/{size}", start + length - 1);
        if let Ok(value) = HeaderValue::from_str(&content_range) {
            response_headers.insert(header::CONTENT_RANGE, value);
        }
    }
    Ok(response)
}

/// `root` 配下のファイルを返す。ディレクトリは zip 化して返す。
pub async fn download_under(
    root: &FsPath,
    path: &str,
    headers: &HeaderMap,
) -> Result<Response, ApiError> {
    let (target, _) = resolve_and_validate_workspace_path(root, path)?;

    if target.is_file() {
        return download_file(&target, headers).await;
    }

    if target.is_dir() {
        let tmp = tempfile::Builder::new()
            .prefix("any-console-zip-")
            .tempdir()
            .map_err(|e| map_io_error("Cannot create archive", e))?;
        let tmp_path = tmp.path().to_path_buf();
        let target_clone = target.clone();
        // zip 生成は同期 I/O のため blocking スレッドで行う
        let archive_path =
            tokio::task::spawn_blocking(move || create_zip_archive(&target_clone, &tmp_path))
                .await
                .map_err(|e| server_error(format!("Cannot create archive: {e}")))??;
        let file = tokio::fs::File::open(&archive_path)
            .await
            .map_err(|e| map_io_error("Cannot create archive", e))?;
        let stream = TempDirStream {
            inner: tokio_util::io::ReaderStream::new(file),
            _tmp: tmp,
        };
        let dirname = target
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        return Ok(attachment_response(
            Body::from_stream(stream),
            &format!("{dirname}.zip"),
            "application/zip",
        ));
    }

    Err(not_found("File not found"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn percent_encode_matches_python_quote_examples() {
        assert_eq!(
            percent_encode_like_python_quote("日本語.txt"),
            "%E6%97%A5%E6%9C%AC%E8%AA%9E.txt"
        );
        assert_eq!(percent_encode_like_python_quote("a b.txt"), "a%20b.txt");
        assert_eq!(percent_encode_like_python_quote("a\"b.txt"), "a%22b.txt");
        assert_eq!(percent_encode_like_python_quote("simple.txt"), "simple.txt");
        assert_eq!(percent_encode_like_python_quote("a/b.txt"), "a/b.txt");
    }

    #[test]
    fn content_disposition_uses_plain_filename_when_ascii_safe() {
        assert_eq!(
            content_disposition("attachment", "simple.txt"),
            "attachment; filename=\"simple.txt\""
        );
    }

    #[test]
    fn content_disposition_uses_rfc5987_for_non_ascii_filename() {
        // これが本来の目的: 非ASCIIファイル名でも有効な HTTP ヘッダ値になり
        // （生の UTF-8 を直接埋め込んで 500 になっていた回帰の修正確認）、
        // RFC 5987 の filename* だけを使う（filename= は付けない）。
        assert_eq!(
            content_disposition("attachment", "日本語.txt"),
            "attachment; filename*=utf-8''%E6%97%A5%E6%9C%AC%E8%AA%9E.txt"
        );
    }

    #[test]
    fn content_disposition_uses_rfc5987_when_filename_contains_quote() {
        assert_eq!(
            content_disposition("attachment", "a\"b.txt"),
            "attachment; filename*=utf-8''a%22b.txt"
        );
    }

    #[test]
    fn content_response_by_extension() {
        let img = build_content_response("logo.png", ".png", b"\x89PNG", 4);
        assert_eq!(img["image"], true);
        assert!(img["data_url"]
            .as_str()
            .unwrap()
            .starts_with("data:image/png;base64,"));

        let audio = build_content_response("a.mp3", ".mp3", b"ID3", 3);
        assert_eq!(audio["audio"], true);
        assert!(audio.get("image").is_none());
        assert!(audio["data_url"]
            .as_str()
            .unwrap()
            .starts_with("data:audio/mpeg;base64,"));
        let wav = build_content_response("a.wav", ".wav", b"RIFF", 4);
        assert!(wav["data_url"].as_str().unwrap().starts_with("data:audio/"));
        let large_audio =
            build_content_response("big.mp3", ".mp3", b"", MAX_AUDIO_PREVIEW_SIZE + 1);
        assert_eq!(large_audio["audio"], true);
        assert_eq!(large_audio["too_large"], true);

        let bin = build_content_response("app.zip", ".zip", b"", 100);
        assert_eq!(bin["binary"], true);
        assert!(bin.get("content").is_none());

        let text = build_content_response("main.rs", ".rs", b"fn main() {}", 12);
        assert_eq!(text["content"], "fn main() {}");

        let large = build_content_response("big.txt", ".txt", b"", MAX_FILE_SIZE + 1);
        assert_eq!(large["too_large"], true);

        let large_img = build_content_response("big.png", ".png", b"", MAX_IMAGE_PREVIEW_SIZE + 1);
        assert_eq!(large_img["image"], true);
        assert_eq!(large_img["too_large"], true);
    }

    #[test]
    fn byte_range_parsing() {
        let partial = |start, end| ByteRange::Partial { start, end };
        assert_eq!(parse_byte_range(None, 10), ByteRange::Full);
        assert_eq!(parse_byte_range(Some("bytes=0-1"), 10), partial(0, 1));
        assert_eq!(parse_byte_range(Some("bytes=4-"), 10), partial(4, 9));
        assert_eq!(parse_byte_range(Some("bytes=-3"), 10), partial(7, 9));
        assert_eq!(parse_byte_range(Some("bytes=-30"), 10), partial(0, 9));
        assert_eq!(parse_byte_range(Some("bytes=5-100"), 10), partial(5, 9));
        assert_eq!(
            parse_byte_range(Some("bytes=10-"), 10),
            ByteRange::Unsatisfiable
        );
        assert_eq!(
            parse_byte_range(Some("bytes=-0"), 10),
            ByteRange::Unsatisfiable
        );
        assert_eq!(
            parse_byte_range(Some("bytes=0-"), 0),
            ByteRange::Unsatisfiable
        );
        assert_eq!(parse_byte_range(Some("bytes=5-2"), 10), ByteRange::Full);
        assert_eq!(parse_byte_range(Some("bytes=0-1,4-5"), 10), ByteRange::Full);
        assert_eq!(parse_byte_range(Some("items=0-1"), 10), ByteRange::Full);
    }

    #[test]
    fn streamable_flag_only_for_video_and_oversized_gif() {
        let marked = |path: &str, ext: &str, size: u64| {
            let mut response = build_content_response(path, ext, b"", size);
            mark_streamable(&mut response, ext);
            response
        };
        for ext in [".mp4", ".m4v", ".mov", ".webm"] {
            let video = marked("a", ext, 10);
            assert_eq!(video["video"], true);
            assert_eq!(video["streamable"], true);
            assert_eq!(video["binary"], true);
        }
        let large_gif = marked("a.gif", ".gif", MAX_IMAGE_PREVIEW_SIZE + 1);
        assert_eq!(large_gif["streamable"], true);
        assert!(marked("a.gif", ".gif", 10).get("streamable").is_none());
        let large_png = marked("a.png", ".png", MAX_IMAGE_PREVIEW_SIZE + 1);
        assert!(large_png.get("streamable").is_none());
        assert!(build_content_response("a.mp4", ".mp4", b"", 10)
            .get("streamable")
            .is_none());
    }

    #[test]
    fn tree_spec_building() {
        assert_eq!(git_tree_spec("abc123", ""), "abc123");
        assert_eq!(git_tree_spec("abc123", "src/lib.rs"), "abc123:src/lib.rs");
    }

    #[test]
    fn optional_ref_validation() {
        assert_eq!(validate_optional_commit_ref(None).unwrap(), None);
        assert_eq!(validate_optional_commit_ref(Some(" ")).unwrap(), None);
        assert_eq!(
            validate_optional_commit_ref(Some("abcd12")).unwrap(),
            Some("abcd12".to_string())
        );
        assert!(validate_optional_commit_ref(Some("no!")).is_err());
    }
}
