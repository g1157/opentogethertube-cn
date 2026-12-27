//! Strict origin-allowlist CORS and constant-time inbound API key verification for `ott-collector`.

use axum::http::header::{
    ACCESS_CONTROL_ALLOW_HEADERS, ACCESS_CONTROL_ALLOW_METHODS, ACCESS_CONTROL_ALLOW_ORIGIN,
    ACCESS_CONTROL_MAX_AGE, AUTHORIZATION, ORIGIN, VARY,
};
use axum::http::{HeaderMap, HeaderValue};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

/// Verifies `Authorization: Bearer <key>` or `X-API-Key: <key>` in constant time.
/// Fails closed if `expected_key` is `None` or empty.
pub fn is_authorized(headers: &HeaderMap, expected_key: Option<&str>) -> bool {
    let Some(expected) = expected_key.map(str::trim).filter(|k| !k.is_empty()) else {
        return false;
    };
    let provided = headers
        .get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| {
            s.strip_prefix("Bearer ")
                .or_else(|| s.strip_prefix("bearer "))
        })
        .or_else(|| headers.get("x-api-key").and_then(|v| v.to_str().ok()))
        .map(str::trim);

    match provided {
        Some(token) if !token.is_empty() => {
            let ha = Sha256::digest(token.as_bytes());
            let hb = Sha256::digest(expected.as_bytes());
            ha.as_slice().ct_eq(hb.as_slice()).into()
        }
        _ => false,
    }
}

/// Applies strict CORS headers only when the request `Origin` matches the configured allowlist.
pub fn apply_cors_headers(
    req_headers: &HeaderMap,
    resp_headers: &mut HeaderMap,
    allowed_origins: &[String],
) {
    resp_headers.insert(VARY, HeaderValue::from_static("Origin"));
    let Some(origin) = req_headers.get(ORIGIN).and_then(|v| v.to_str().ok()) else {
        return;
    };
    if allowed_origins
        .iter()
        .any(|allowed| allowed.eq_ignore_ascii_case(origin))
    {
        if let Ok(val) = HeaderValue::from_str(origin) {
            resp_headers.insert(ACCESS_CONTROL_ALLOW_ORIGIN, val);
            resp_headers.insert(
                ACCESS_CONTROL_ALLOW_METHODS,
                HeaderValue::from_static("GET, OPTIONS"),
            );
            resp_headers.insert(
                ACCESS_CONTROL_ALLOW_HEADERS,
                HeaderValue::from_static("Authorization, X-API-Key, Content-Type"),
            );
            resp_headers.insert(ACCESS_CONTROL_MAX_AGE, HeaderValue::from_static("7200"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_missing_or_wrong_keys_and_allows_exact_match() {
        let mut h = HeaderMap::new();
        assert!(!is_authorized(&h, Some("secret")));
        assert!(!is_authorized(&h, None));

        h.insert(AUTHORIZATION, HeaderValue::from_static("Bearer wrong"));
        assert!(!is_authorized(&h, Some("secret")));

        h.insert(AUTHORIZATION, HeaderValue::from_static("Bearer secret"));
        assert!(is_authorized(&h, Some("secret")));

        let mut h2 = HeaderMap::new();
        h2.insert("x-api-key", HeaderValue::from_static("secret"));
        assert!(is_authorized(&h2, Some("secret")));
    }

    #[test]
    fn only_reflects_allowlisted_origins() {
        let allowed = vec!["https://ops.example.com".to_owned()];
        let mut req = HeaderMap::new();
        req.insert(ORIGIN, HeaderValue::from_static("https://evil.example"));
        let mut resp = HeaderMap::new();
        apply_cors_headers(&req, &mut resp, &allowed);
        assert!(resp.get(ACCESS_CONTROL_ALLOW_ORIGIN).is_none());

        req.insert(ORIGIN, HeaderValue::from_static("https://ops.example.com"));
        let mut resp2 = HeaderMap::new();
        apply_cors_headers(&req, &mut resp2, &allowed);
        assert_eq!(
            resp2.get(ACCESS_CONTROL_ALLOW_ORIGIN).unwrap(),
            "https://ops.example.com"
        );
    }
}
