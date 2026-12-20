//! 管理ワークスペースのディレクトリの `.env` へ、トークンなどの値を書き込む（画面にトークンを出さないため）。
//!
//! 秘密を含むため 0600 で書き、シンボリックリンクは辿らない。git のリポジトリ内なら、`.env` が
//! 無視されていない場合に限って `.gitignore` へ足す（誤ってコミットされないように）。

use std::io::Write;
use std::path::{Path, PathBuf};

use crate::subprocess::run_subprocess_safe;

const ENV_FILE_NAME: &str = ".env";
const GITIGNORE_FILE_NAME: &str = ".gitignore";
const GIT_TIMEOUT_SEC: f64 = 5.0;

/// `existing` の `KEY=...` 行を差し替え、無ければ末尾へ足す。他の行は変えない。
pub fn upsert_env_entries(existing: &str, entries: &[(&str, &str)]) -> String {
    let mut lines: Vec<String> = existing.lines().map(str::to_string).collect();
    for (key, value) in entries {
        let prefix = format!("{key}=");
        let new_line = format!("{key}={value}");
        match lines.iter().position(|line| line.starts_with(&prefix)) {
            Some(idx) => lines[idx] = new_line,
            None => lines.push(new_line),
        }
    }
    let mut out = lines.join("\n");
    out.push('\n');
    out
}

/// `dir/.env` を（無ければ作って）更新し、そのパスを返す。
pub async fn write_env_file(dir: &Path, entries: &[(&str, &str)]) -> Result<PathBuf, String> {
    let path = dir.join(ENV_FILE_NAME);
    if std::fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err(format!("{} is a symbolic link", path.display()));
    }
    ensure_env_git_ignored(dir).await?;
    let existing = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(format!("Failed to read {}: {e}", path.display())),
    };
    let content = upsert_env_entries(&existing, entries);
    write_private_file(&path, &content)
        .map_err(|e| format!("Failed to write {}: {e}", path.display()))?;
    Ok(path)
}

/// `dir/.env` の `key` の値を返す。ファイルが無い・シンボリックリンク・キーが無い・値が空のときは None。
pub fn read_env_value(dir: &Path, key: &str) -> Option<String> {
    let path = dir.join(ENV_FILE_NAME);
    if std::fs::symlink_metadata(&path)
        .ok()?
        .file_type()
        .is_symlink()
    {
        return None;
    }
    let prefix = format!("{key}=");
    std::fs::read_to_string(&path)
        .ok()?
        .lines()
        .find_map(|line| line.strip_prefix(&prefix))
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

/// `dir/<file_name>` が無いときだけ作る。既にあれば何もしない（利用者が編集した内容を壊さない）。作ったら true。
pub fn write_file_if_missing(dir: &Path, file_name: &str, content: &str) -> Result<bool, String> {
    let path = dir.join(file_name);
    if std::fs::symlink_metadata(&path).is_ok() {
        return Ok(false);
    }
    std::fs::write(&path, content)
        .map_err(|e| format!("Failed to write {}: {e}", path.display()))?;
    Ok(true)
}

fn write_private_file(path: &Path, content: &str) -> std::io::Result<()> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(std::fs::Permissions::from_mode(0o600))?;
    }
    file.write_all(content.as_bytes())
}

/// git の作業ツリー内で `.env` が無視されていなければ、`dir/.gitignore` に足す。
async fn ensure_env_git_ignored(dir: &Path) -> Result<(), String> {
    let inside = run_subprocess_safe(
        &["git", "rev-parse", "--is-inside-work-tree"],
        GIT_TIMEOUT_SEC,
        Some(dir),
    )
    .await;
    if !inside.is_some_and(|r| r.success() && r.stdout.trim() == "true") {
        return Ok(());
    }
    let ignored = run_subprocess_safe(
        &["git", "check-ignore", "-q", ENV_FILE_NAME],
        GIT_TIMEOUT_SEC,
        Some(dir),
    )
    .await;
    if ignored.is_some_and(|r| r.success()) {
        return Ok(());
    }
    let gitignore = dir.join(GITIGNORE_FILE_NAME);
    let mut existing = match std::fs::read_to_string(&gitignore) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(format!("Failed to read {}: {e}", gitignore.display())),
    };
    if !existing.is_empty() && !existing.ends_with('\n') {
        existing.push('\n');
    }
    existing.push_str(ENV_FILE_NAME);
    existing.push('\n');
    std::fs::write(&gitignore, existing)
        .map_err(|e| format!("Failed to write {}: {e}", gitignore.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upsert_replaces_existing_keys_and_keeps_other_lines() {
        let out = upsert_env_entries(
            "A=1\nTOKEN=old\n# note\n",
            &[("TOKEN", "new"), ("URL", "u")],
        );
        assert_eq!(out, "A=1\nTOKEN=new\n# note\nURL=u\n");
        assert_eq!(upsert_env_entries("", &[("K", "v")]), "K=v\n");
        // 先頭が同じでも、別のキーは置き換えない。
        assert_eq!(
            upsert_env_entries("TOKEN_EXTRA=1", &[("TOKEN", "x")]),
            "TOKEN_EXTRA=1\nTOKEN=x\n"
        );
    }

    #[tokio::test]
    async fn writes_private_env_and_ignores_it_in_a_git_repo() {
        let dir = tempfile::tempdir().unwrap();
        crate::git_utils::sh_git(dir.path(), &["init", "-q"]);
        let path = write_env_file(dir.path(), &[("K", "v")]).await.unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "K=v\n");
        assert_eq!(
            std::fs::read_to_string(dir.path().join(".gitignore")).unwrap(),
            ".env\n"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        // 2 回目は .gitignore を増やさず、値だけ更新する。
        write_env_file(dir.path(), &[("K", "v2")]).await.unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "K=v2\n");
        assert_eq!(
            std::fs::read_to_string(dir.path().join(".gitignore")).unwrap(),
            ".env\n"
        );
    }

    #[test]
    fn read_env_value_returns_the_value_for_the_key_only() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(read_env_value(dir.path(), "A"), None);
        std::fs::write(dir.path().join(".env"), "A=1\nAB=2\nEMPTY=\n").unwrap();
        assert_eq!(read_env_value(dir.path(), "A").as_deref(), Some("1"));
        assert_eq!(read_env_value(dir.path(), "AB").as_deref(), Some("2"));
        assert_eq!(read_env_value(dir.path(), "EMPTY"), None);
        assert_eq!(read_env_value(dir.path(), "MISSING"), None);
    }

    #[test]
    fn write_file_if_missing_keeps_existing_content() {
        let dir = tempfile::tempdir().unwrap();
        assert!(write_file_if_missing(dir.path(), "AGENTS.md", "first").unwrap());
        assert!(!write_file_if_missing(dir.path(), "AGENTS.md", "second").unwrap());
        assert_eq!(
            std::fs::read_to_string(dir.path().join("AGENTS.md")).unwrap(),
            "first"
        );
    }

    #[tokio::test]
    async fn plain_directory_gets_no_gitignore_and_symlinks_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        write_env_file(dir.path(), &[("K", "v")]).await.unwrap();
        assert!(!dir.path().join(".gitignore").exists());

        #[cfg(unix)]
        {
            let other = tempfile::tempdir().unwrap();
            let target = other.path().join("target");
            std::fs::write(&target, "keep").unwrap();
            let linked = tempfile::tempdir().unwrap();
            std::os::unix::fs::symlink(&target, linked.path().join(".env")).unwrap();
            assert!(write_env_file(linked.path(), &[("K", "v")]).await.is_err());
            assert_eq!(std::fs::read_to_string(&target).unwrap(), "keep");
        }
    }
}
