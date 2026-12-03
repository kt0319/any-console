//! ログ出力の初期化。
//!
//! `ANY_CONSOLE_LOG_DIR` が設定されていれば（macOS の launchd 常駐）、そのディレクトリへ
//! 日付ごとのファイル `any-console.YYYY-MM-DD.log` に書き出し、`ANY_CONSOLE_LOG_RETENTION_DAYS`
//! （既定 90）を超えた古いファイルを自動削除する。未設定なら標準出力（systemd は journald）。

use std::path::PathBuf;

use tracing_appender::rolling::{Builder, Rotation};
use tracing_subscriber::EnvFilter;

pub const LOG_DIR_ENV: &str = "ANY_CONSOLE_LOG_DIR";
pub const LOG_RETENTION_DAYS_ENV: &str = "ANY_CONSOLE_LOG_RETENTION_DAYS";
pub const DEFAULT_LOG_RETENTION_DAYS: usize = 90;
const LOG_FILE_PREFIX: &str = "any-console";
const LOG_FILE_SUFFIX: &str = "log";

#[derive(Debug, PartialEq, Eq)]
pub struct FileLogSettings {
    pub dir: PathBuf,
    pub retention_days: usize,
}

/// 値が空・未設定のログディレクトリは「ファイル出力なし」。保持日数が 0 や数値以外ならエラー。
pub fn resolve_file_log_settings(
    dir: Option<&str>,
    retention_days: Option<&str>,
) -> Result<Option<FileLogSettings>, String> {
    let Some(dir) = dir.map(str::trim).filter(|d| !d.is_empty()) else {
        return Ok(None);
    };
    let retention_days = match retention_days.map(str::trim).filter(|d| !d.is_empty()) {
        None => DEFAULT_LOG_RETENTION_DAYS,
        Some(raw) => raw
            .parse::<usize>()
            .ok()
            .filter(|days| *days > 0)
            .ok_or_else(|| {
                format!("{LOG_RETENTION_DAYS_ENV} must be a positive integer, got '{raw}'")
            })?,
    };
    Ok(Some(FileLogSettings {
        dir: PathBuf::from(dir),
        retention_days,
    }))
}

pub fn init_from_env() -> Result<(), String> {
    let settings = resolve_file_log_settings(
        std::env::var(LOG_DIR_ENV).ok().as_deref(),
        std::env::var(LOG_RETENTION_DAYS_ENV).ok().as_deref(),
    )?;
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    match settings {
        None => tracing_subscriber::fmt().with_env_filter(filter).init(),
        Some(settings) => {
            let appender = Builder::new()
                .rotation(Rotation::DAILY)
                .filename_prefix(LOG_FILE_PREFIX)
                .filename_suffix(LOG_FILE_SUFFIX)
                .max_log_files(settings.retention_days)
                .build(&settings.dir)
                .map_err(|e| format!("cannot open log dir {}: {e}", settings.dir.display()))?;
            tracing_subscriber::fmt()
                .with_env_filter(filter)
                .with_writer(appender)
                .with_ansi(false)
                .init();
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unset_or_blank_dir_means_stdout_logging() {
        assert_eq!(resolve_file_log_settings(None, Some("30")), Ok(None));
        assert_eq!(resolve_file_log_settings(Some("  "), None), Ok(None));
    }

    #[test]
    fn retention_defaults_to_90_days() {
        let settings = resolve_file_log_settings(Some("/logs"), None)
            .unwrap()
            .unwrap();
        assert_eq!(settings.dir, PathBuf::from("/logs"));
        assert_eq!(settings.retention_days, 90);
        let blank = resolve_file_log_settings(Some("/logs"), Some(" "))
            .unwrap()
            .unwrap();
        assert_eq!(blank.retention_days, 90);
    }

    #[test]
    fn retention_is_taken_from_env_value() {
        let settings = resolve_file_log_settings(Some("/logs"), Some("30"))
            .unwrap()
            .unwrap();
        assert_eq!(settings.retention_days, 30);
    }

    #[test]
    fn invalid_retention_is_an_error_not_a_fallback() {
        for bad in ["0", "-1", "abc", "1.5"] {
            let err = resolve_file_log_settings(Some("/logs"), Some(bad)).unwrap_err();
            assert!(
                err.contains(LOG_RETENTION_DAYS_ENV) && err.contains(bad),
                "{err}"
            );
        }
    }

    #[test]
    fn daily_files_beyond_retention_are_pruned() {
        let dir = std::env::temp_dir().join(format!("ac-log-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for day in ["2026-01-01", "2026-01-02", "2026-01-03"] {
            std::fs::write(dir.join(format!("any-console.{day}.log")), "x").unwrap();
        }
        let _appender = Builder::new()
            .rotation(Rotation::DAILY)
            .filename_prefix(LOG_FILE_PREFIX)
            .filename_suffix(LOG_FILE_SUFFIX)
            .max_log_files(2)
            .build(&dir)
            .unwrap();
        let mut names: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n.starts_with("any-console."))
            .collect();
        names.sort();
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(names.len(), 2, "{names:?}");
        assert!(
            !names.contains(&"any-console.2026-01-01.log".to_string()),
            "{names:?}"
        );
    }
}
