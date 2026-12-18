//! TLS trust for every outbound HTTPS client (reqwest over rustls).
//!
//! Before, reqwest used only the bundled webpki roots. Behind a corporate or inspecting proxy
//! (TLS is re-signed by the proxy's own CA) every REST call then failed with "fetch failed",
//! while curl and Node (with `NODE_EXTRA_CA_CERTS`) worked. Clients now trust, in this order:
//!
//! - the platform's native roots (`rustls-native-certs`: the OS store on macOS and Windows; on
//!   Linux the OpenSSL locations, which honour `SSL_CERT_FILE` / `SSL_CERT_DIR`),
//! - the bundled webpki roots, as a fallback where the OS store is empty (iOS, minimal containers),
//! - every certificate in the PEM bundles named by `SSL_CERT_FILE`, `SSL_CERT_DIR` (`:`-separated
//!   directories) and `NODE_EXTRA_CA_CERTS`, added explicitly so they count on every platform and
//!   so one variable configures both proxies.
//!
//! Proxies themselves come from `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY`, which reqwest reads.

use rustls_pki_types::pem::PemObject;
use rustls_pki_types::CertificateDer;
use std::path::Path;

/// DER certificates from the PEM files named by these settings. Unreadable or malformed entries
/// are skipped, never fatal: a bad path must not take the data proxy down.
pub fn extra_root_ders(
    cert_file: Option<&str>,
    cert_dirs: Option<&str>,
    node_extra: Option<&str>,
) -> Vec<CertificateDer<'static>> {
    let mut out = Vec::new();
    let mut add_pem = |path: &Path| {
        if let Ok(iter) = CertificateDer::pem_file_iter(path) {
            out.extend(iter.flatten());
        }
    };
    for f in [cert_file, node_extra].into_iter().flatten() {
        if !f.is_empty() {
            add_pem(Path::new(f));
        }
    }
    for dir in cert_dirs.unwrap_or("").split(':').filter(|d| !d.is_empty()) {
        if let Ok(entries) = std::fs::read_dir(dir) {
            for e in entries.flatten() {
                if e.path().is_file() {
                    add_pem(&e.path());
                }
            }
        }
    }
    out
}

/// The extra roots from this process's environment.
pub fn extra_roots_from_env() -> Vec<CertificateDer<'static>> {
    let var = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
    extra_root_ders(
        var("SSL_CERT_FILE").as_deref(),
        var("SSL_CERT_DIR").as_deref(),
        var("NODE_EXTRA_CA_CERTS").as_deref(),
    )
}

/// `reqwest::Client::builder()` with native + webpki roots and `extra` added.
pub fn client_builder_with(extra: &[CertificateDer<'static>]) -> reqwest::ClientBuilder {
    let mut b = reqwest::Client::builder()
        .use_rustls_tls()
        .tls_built_in_root_certs(true);
    for der in extra {
        if let Ok(c) = reqwest::Certificate::from_der(der.as_ref()) {
            b = b.add_root_certificate(c);
        }
    }
    b
}

/// The client builder every outbound HTTPS client starts from.
pub fn client_builder() -> reqwest::ClientBuilder {
    client_builder_with(&extra_roots_from_env())
}

#[cfg(test)]
mod tests {
    use super::*;

    const CA: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/tls/ca.pem");

    #[test]
    fn reads_cert_file_node_extra_and_dirs() {
        assert_eq!(extra_root_ders(Some(CA), None, None).len(), 1);
        assert_eq!(extra_root_ders(None, None, Some(CA)).len(), 1);
        assert_eq!(extra_root_ders(Some(CA), None, Some(CA)).len(), 2);
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/tls");
        assert!(extra_root_ders(None, Some(&format!("/nonexistent:{dir}")), None).len() >= 2);
    }

    #[test]
    fn skips_missing_or_malformed_files() {
        assert!(extra_root_ders(Some("/nonexistent.pem"), Some(""), Some("")).is_empty());
        let not_pem = concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.toml");
        assert!(extra_root_ders(Some(not_pem), None, None).is_empty());
    }

    #[test]
    fn builds_a_client_with_extra_roots() {
        let extra = extra_root_ders(Some(CA), None, None);
        assert!(client_builder_with(&extra).build().is_ok());
        assert!(client_builder_with(&[]).build().is_ok());
    }
}
