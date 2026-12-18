//! preview proxy（dev server への TLS 終端）で使う証明書探索とロード
//! （`preview.rs` から分離。`SSL_CERTFILE`/`SSL_KEYFILE` env var →
//! `data/certs/*.crt`+`.key` の優先順位で探す）。

use std::path::{Path, PathBuf};
use std::sync::Arc;

/// TLS 証明書の起動時ロード結果。ロード自体に失敗した場合も再試行はしない。
pub type TlsConfig = Option<Arc<tokio_rustls::rustls::ServerConfig>>;

pub fn find_cert_pair(data_dir: &Path) -> Option<(PathBuf, PathBuf)> {
    if let (Ok(cert), Ok(key)) = (std::env::var("SSL_CERTFILE"), std::env::var("SSL_KEYFILE")) {
        let (cert, key) = (PathBuf::from(cert), PathBuf::from(key));
        if cert.is_file() && key.is_file() {
            return Some((cert, key));
        }
    }
    let cert_dir = data_dir.join("certs");
    let Ok(entries) = std::fs::read_dir(&cert_dir) else {
        return None;
    };
    let mut crt_files: Vec<PathBuf> = entries
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|ext| ext == "crt"))
        .collect();
    crt_files.sort();
    for cert in crt_files {
        let key = cert.with_extension("key");
        if key.is_file() {
            return Some((cert, key));
        }
    }
    None
}

pub fn load_tls_server_config(
    cert: &Path,
    key: &Path,
) -> Option<Arc<tokio_rustls::rustls::ServerConfig>> {
    use tokio_rustls::rustls;
    // 2回目以降は「既にインストール済み」の Err になるだけ
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    let cert_pem = std::fs::read(cert).ok()?;
    let key_pem = std::fs::read(key).ok()?;
    let certs: Vec<_> = rustls_pemfile::certs(&mut cert_pem.as_slice())
        .filter_map(|r| r.ok())
        .collect();
    if certs.is_empty() {
        tracing::warn!("TLS disabled: no certificate found in {}", cert.display());
        return None;
    }
    let private_key = match rustls_pemfile::private_key(&mut key_pem.as_slice()) {
        Ok(Some(key)) => key,
        Ok(None) => {
            return None;
        }
        Err(e) => {
            tracing::warn!("TLS disabled: key load failed: {e}");
            return None;
        }
    };
    let builder = match rustls::ServerConfig::builder_with_provider(Arc::new(
        rustls::crypto::aws_lc_rs::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    {
        Ok(builder) => builder,
        Err(e) => {
            tracing::warn!("TLS disabled: protocol versions rejected: {e}");
            return None;
        }
    };
    match builder
        .with_no_client_auth()
        .with_single_cert(certs, private_key)
    {
        Ok(cfg) => {
            tracing::info!(
                "TLS certificate loaded cert={}",
                cert.file_name()
                    .map(|n| n.to_string_lossy())
                    .unwrap_or_default()
            );
            Some(Arc::new(cfg))
        }
        Err(e) => {
            tracing::warn!("TLS disabled: cert load failed: {e}");
            None
        }
    }
}

/// 設定画面に出す証明書の情報。`hostname` は証明書ファイル名の拡張子を除いた部分
/// （`https-setup` は `<tailscale ホスト名>.crt` で保存する）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CertInfo {
    pub hostname: String,
    /// 有効期限（epoch 秒）。
    pub expires_at: i64,
}

pub fn read_cert_info(cert: &Path) -> Option<CertInfo> {
    let pem = std::fs::read(cert).ok()?;
    let der = rustls_pemfile::certs(&mut pem.as_slice()).next()?.ok()?;
    let expires_at = not_after_epoch(der.as_ref())?;
    let hostname = cert.file_stem()?.to_string_lossy().into_owned();
    Some(CertInfo {
        hostname,
        expires_at,
    })
}

/// DER の TLV を 1 つ読み、(タグ, 中身, 残り) を返す。
fn read_tlv(buf: &[u8]) -> Option<(u8, &[u8], &[u8])> {
    let (&tag, rest) = buf.split_first()?;
    let (&first, rest) = rest.split_first()?;
    let (len, rest) = if first < 0x80 {
        (first as usize, rest)
    } else {
        let n = (first & 0x7f) as usize;
        if n == 0 || n > 4 || rest.len() < n {
            return None;
        }
        let len = rest[..n]
            .iter()
            .fold(0usize, |acc, b| (acc << 8) | *b as usize);
        (len, &rest[n..])
    };
    if rest.len() < len {
        return None;
    }
    Some((tag, &rest[..len], &rest[len..]))
}

/// X.509 の TBSCertificate から validity.notAfter を取り出して epoch 秒にする。
fn not_after_epoch(der: &[u8]) -> Option<i64> {
    let (_, cert, _) = read_tlv(der)?;
    let (_, tbs, _) = read_tlv(cert)?;
    let mut rest = tbs;
    let (tag, _, after) = read_tlv(rest)?;
    // 先頭の [0] は version（省略されることもある）。
    if tag == 0xA0 {
        rest = after;
    }
    // serialNumber, signature, issuer の 3 つを読み飛ばす。
    for _ in 0..3 {
        rest = read_tlv(rest)?.2;
    }
    let (_, validity, _) = read_tlv(rest)?;
    let (_, _, after_not_before) = read_tlv(validity)?;
    let (tag, not_after, _) = read_tlv(after_not_before)?;
    parse_asn1_time(tag, not_after)
}

fn parse_asn1_time(tag: u8, bytes: &[u8]) -> Option<i64> {
    let text = std::str::from_utf8(bytes).ok()?;
    let (year, rest) = match tag {
        0x17 if text.len() == 13 => {
            let yy: i64 = text[..2].parse().ok()?;
            (if yy >= 50 { 1900 + yy } else { 2000 + yy }, &text[2..])
        }
        0x18 if text.len() == 15 => (text[..4].parse().ok()?, &text[4..]),
        _ => return None,
    };
    if !rest.ends_with('Z') {
        return None;
    }
    let field = |i: usize| rest[i..i + 2].parse::<i64>().ok();
    let (month, day, hour, minute, second) =
        (field(0)?, field(2)?, field(4)?, field(6)?, field(8)?);
    Some(days_from_civil(year, month, day) * 86400 + hour * 3600 + minute * 60 + second)
}

/// 1970-01-01 からの経過日数（Howard Hinnant の days_from_civil）。
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Mutex, OnceLock};

    // SSL_CERTFILE/SSL_KEYFILE はプロセス全体で共有される環境変数のため、
    // cargo test のデフォルト並列実行では他の find_cert_pair テストと
    // レースして誤検出しうる（実際にCIで発生した）。この4テストだけ
    // Mutexで直列化する。
    fn cert_pair_env_lock() -> &'static Mutex<()> {
        static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
        LOCK.get_or_init(|| Mutex::new(()))
    }

    struct CertEnvGuard {
        cert: Option<String>,
        key: Option<String>,
    }

    impl CertEnvGuard {
        fn clear() -> Self {
            let guard = Self {
                cert: std::env::var("SSL_CERTFILE").ok(),
                key: std::env::var("SSL_KEYFILE").ok(),
            };
            unsafe {
                std::env::remove_var("SSL_CERTFILE");
                std::env::remove_var("SSL_KEYFILE");
            }
            guard
        }
    }

    impl Drop for CertEnvGuard {
        fn drop(&mut self) {
            unsafe {
                match &self.cert {
                    Some(v) => std::env::set_var("SSL_CERTFILE", v),
                    None => std::env::remove_var("SSL_CERTFILE"),
                }
                match &self.key {
                    Some(v) => std::env::set_var("SSL_KEYFILE", v),
                    None => std::env::remove_var("SSL_KEYFILE"),
                }
            }
        }
    }

    #[test]
    fn find_cert_pair_prefers_env_over_certs_dir() {
        let _guard = cert_pair_env_lock()
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let _env = CertEnvGuard::clear();
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("env.crt"), b"cert").unwrap();
        std::fs::write(dir.path().join("env.key"), b"key").unwrap();
        unsafe {
            std::env::set_var("SSL_CERTFILE", dir.path().join("env.crt"));
            std::env::set_var("SSL_KEYFILE", dir.path().join("env.key"));
        }
        let found = find_cert_pair(dir.path());
        assert_eq!(
            found,
            Some((dir.path().join("env.crt"), dir.path().join("env.key")))
        );
    }

    #[test]
    fn find_cert_pair_falls_back_to_certs_dir() {
        let _guard = cert_pair_env_lock()
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let _env = CertEnvGuard::clear();
        let dir = tempfile::tempdir().unwrap();
        let certs_dir = dir.path().join("certs");
        std::fs::create_dir(&certs_dir).unwrap();
        std::fs::write(certs_dir.join("host.crt"), b"cert").unwrap();
        std::fs::write(certs_dir.join("host.key"), b"key").unwrap();
        assert_eq!(
            find_cert_pair(dir.path()),
            Some((certs_dir.join("host.crt"), certs_dir.join("host.key")))
        );
    }

    #[test]
    fn find_cert_pair_none_when_key_missing() {
        let _guard = cert_pair_env_lock()
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let _env = CertEnvGuard::clear();
        let dir = tempfile::tempdir().unwrap();
        let certs_dir = dir.path().join("certs");
        std::fs::create_dir(&certs_dir).unwrap();
        std::fs::write(certs_dir.join("host.crt"), b"cert").unwrap();
        assert_eq!(find_cert_pair(dir.path()), None);
    }

    #[test]
    fn find_cert_pair_none_when_certs_dir_missing() {
        let _guard = cert_pair_env_lock()
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let _env = CertEnvGuard::clear();
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(find_cert_pair(dir.path()), None);
    }

    /// openssl が無い実行環境ではスキップする（CI/開発機には通常入っている）。
    fn generate_self_signed_cert(cert: &Path, key: &Path) -> bool {
        let key_ok = std::process::Command::new("openssl")
            .args([
                "ecparam",
                "-name",
                "prime256v1",
                "-genkey",
                "-noout",
                "-out",
                key.to_str().unwrap(),
            ])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
        if !key_ok {
            return false;
        }
        std::process::Command::new("openssl")
            .args([
                "req",
                "-x509",
                "-new",
                "-key",
                key.to_str().unwrap(),
                "-out",
                cert.to_str().unwrap(),
                "-days",
                "1",
                "-nodes",
                "-subj",
                "/CN=localhost",
                "-addext",
                "subjectAltName=DNS:localhost",
            ])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }

    #[test]
    fn load_tls_server_config_accepts_valid_self_signed_cert() {
        // rustls 0.23 は複数 crypto backend が同居しうるため、provider は明示的に選ぶ
        // （本番は main.rs の起動直後にプロセス既定を一度だけ設定する — ここではテスト用に模する）。
        static INIT: std::sync::Once = std::sync::Once::new();
        INIT.call_once(|| {
            let _ = tokio_rustls::rustls::crypto::aws_lc_rs::default_provider().install_default();
        });
        let dir = tempfile::tempdir().unwrap();
        let cert = dir.path().join("test.crt");
        let key = dir.path().join("test.key");
        if !generate_self_signed_cert(&cert, &key) {
            eprintln!("openssl not available, skipping");
            return;
        }
        assert!(load_tls_server_config(&cert, &key).is_some());
    }

    #[test]
    fn load_tls_server_config_none_for_garbage_pem() {
        let dir = tempfile::tempdir().unwrap();
        let cert = dir.path().join("bad.crt");
        let key = dir.path().join("bad.key");
        std::fs::write(&cert, b"not a certificate").unwrap();
        std::fs::write(&key, b"not a key").unwrap();
        assert!(load_tls_server_config(&cert, &key).is_none());
    }

    #[test]
    fn load_tls_server_config_none_for_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        assert!(
            load_tls_server_config(&dir.path().join("nope.crt"), &dir.path().join("nope.key"))
                .is_none()
        );
    }

    const TEST_CERT_PEM: &str = "-----BEGIN CERTIFICATE-----
MIIBejCCASCgAwIBAgIUEgCOrW7QMzvsOP4uKoFNKOO2cpswCgYIKoZIzj0EAwIw
IzEhMB8GA1UEAwwYdGVzdC1ob3N0LmV4YW1wbGUudHMubmV0MB4XDTI2MTIxNzIz
MDAyNFoXDTI3MDMxNzIzMDAyNFowIzEhMB8GA1UEAwwYdGVzdC1ob3N0LmV4YW1w
bGUudHMubmV0MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEvJCglK9SHN/ATZZE
XP4IWJX9qvcgKjttNxsB+GFgIQ4BZKQhJbHFDwCm1hAko7L48aKgeg6xIkWf/4Bs
YQxS8qMyMDAwHQYDVR0OBBYEFFxCo7OKt0B0tH6VZ5EaUP7qv/7tMA8GA1UdEwEB
/wQFMAMBAf8wCgYIKoZIzj0EAwIDSAAwRQIhAL5Gi+vHs1ZlKnPb36WoIGoCC9Q/
Nd4tIvlU39vWEYVRAiArn8dSMNcXJWk9y0wM92YlC+keZ1j8ePW8/b/ShQBQwA==
-----END CERTIFICATE-----
";

    #[test]
    fn read_cert_info_returns_hostname_and_expiry() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test-host.example.ts.net.crt");
        std::fs::write(&path, TEST_CERT_PEM).unwrap();
        let info = read_cert_info(&path).expect("cert info");
        assert_eq!(info.hostname, "test-host.example.ts.net");
        // 2027-03-17 23:00:24 UTC
        assert_eq!(info.expires_at, 1_805_324_424);
    }

    #[test]
    fn read_cert_info_rejects_non_certificate() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("broken.crt");
        std::fs::write(&path, b"not a certificate").unwrap();
        assert_eq!(read_cert_info(&path), None);
        assert_eq!(read_cert_info(&dir.path().join("missing.crt")), None);
    }

    #[test]
    fn parse_asn1_time_handles_utc_and_generalized_time() {
        assert_eq!(parse_asn1_time(0x17, b"700101000000Z"), Some(0));
        assert_eq!(parse_asn1_time(0x18, b"20000301000000Z"), Some(951_868_800));
        assert_eq!(parse_asn1_time(0x17, b"491231235959Z"), Some(2_524_607_999));
        assert_eq!(parse_asn1_time(0x17, b"7001010000Z"), None);
        assert_eq!(parse_asn1_time(0x13, b"700101000000Z"), None);
    }
}
