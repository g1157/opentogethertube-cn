//! HTTP routes and streaming Range file server for `ott-transcoder`.

use std::path::Path;
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Path as AxumPath, State};
use axum::http::header::{
    ACCEPT_RANGES, ACCESS_CONTROL_ALLOW_HEADERS, ACCESS_CONTROL_ALLOW_METHODS,
    ACCESS_CONTROL_ALLOW_ORIGIN, ACCESS_CONTROL_EXPOSE_HEADERS, ACCESS_CONTROL_MAX_AGE,
    CACHE_CONTROL, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, ETAG, IF_NONE_MATCH, RANGE,
};
use axum::http::{HeaderMap, HeaderValue, Method, Response, StatusCode};
use axum::routing::{any, get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;
use tracing::error;

use crate::config::{
    build_vod_playlist, is_authorized, is_valid_session_id, resolve_public_base,
    validate_duration_seconds, SegmentType,
};
use crate::manager::{AudioStreamSummary, Session, TranscoderState};

const STREAM_BUF_SIZE: usize = 128 * 1024;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSessionRequest {
    pub source_url: Option<String>,
    pub mode: Option<String>,
    pub duration_seconds: Option<f64>,
    pub video_codec: Option<String>,
    pub audio_codec: Option<String>,
    pub audio_stream_index: Option<i64>,
    pub subtitle_url: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CreateSessionResponse {
    ok: bool,
    session_id: String,
    hls_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    subtitle_url: Option<String>,
    duration: f64,
    mode: &'static str,
    segment_type: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    video_codec: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    audio_codec: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    audio_stream_index: Option<u32>,
    audio_streams: Vec<AudioStreamSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    height: Option<u32>,
}

pub fn build_router(state: Arc<TranscoderState>) -> Router {
    Router::new()
        .route("/api/health", get(handle_health).head(handle_health))
        .route("/api/sessions", post(handle_create_session))
        .route("/metrics", get(handle_metrics))
        .route(
            "/hls/{id}/index.m3u8",
            get(handle_playlist).head(handle_playlist),
        )
        .route("/hls/{id}/init.mp4", get(handle_init).head(handle_init))
        .route("/hls/{id}/{seg}", get(handle_segment).head(handle_segment))
        .route("/sub/{file}", get(handle_subtitle).head(handle_subtitle))
        .fallback(any(handle_fallback))
        .with_state(state)
}

fn with_cors(mut builder: axum::http::response::Builder) -> axum::http::response::Builder {
    builder = builder
        .header(ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, POST, OPTIONS")
        .header(
            ACCESS_CONTROL_ALLOW_HEADERS,
            "Content-Type, Authorization, X-Transcoder-Token, Range",
        )
        .header(
            ACCESS_CONTROL_EXPOSE_HEADERS,
            "Content-Length, Content-Range, Content-Type, ETag",
        )
        .header(ACCESS_CONTROL_MAX_AGE, "86400");
    builder
}

fn json_response(status: StatusCode, payload: serde_json::Value) -> Response<Body> {
    let body = serde_json::to_vec(&payload).unwrap_or_default();
    with_cors(Response::builder())
        .status(status)
        .header(CONTENT_TYPE, "application/json; charset=utf-8")
        .header(CACHE_CONTROL, "no-store")
        .header(CONTENT_LENGTH, body.len())
        .body(Body::from(body))
        .unwrap()
}

fn error_response(status: StatusCode, message: impl Into<String>, code: &str) -> Response<Body> {
    json_response(
        status,
        serde_json::json!({
            "ok": false,
            "error": message.into(),
            "code": code,
        }),
    )
}

async fn handle_fallback(method: Method) -> Response<Body> {
    if method == Method::OPTIONS {
        return with_cors(Response::builder())
            .status(StatusCode::NO_CONTENT)
            .body(Body::empty())
            .unwrap();
    }
    error_response(StatusCode::NOT_FOUND, "Not found", "NOT_FOUND")
}

async fn handle_health(
    State(state): State<Arc<TranscoderState>>,
    headers: HeaderMap,
) -> Response<Body> {
    let authorized = is_authorized(
        &headers,
        &state.config.token,
        state.config.allow_unauthenticated,
    );
    json_response(
        StatusCode::OK,
        serde_json::json!({
            "ok": true,
            "service": "ott-transcoder",
            "engine": "rust",
            "authRequired": !state.config.token.is_empty(),
            "authorized": authorized,
            "activeSessions": state.sessions.len(),
            "modes": ["auto", "remux", "transcode"],
        }),
    )
}

async fn handle_metrics(
    State(state): State<Arc<TranscoderState>>,
    headers: HeaderMap,
) -> Response<Body> {
    if !is_authorized(
        &headers,
        &state.config.token,
        state.config.allow_unauthenticated,
    ) {
        return error_response(
            StatusCode::UNAUTHORIZED,
            "Invalid or missing transcoder token",
            "UNAUTHORIZED",
        );
    }
    let text = state.metrics.render();
    with_cors(Response::builder())
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, "text/plain; version=0.0.4; charset=utf-8")
        .header(CACHE_CONTROL, "no-store")
        .body(Body::from(text))
        .unwrap()
}

async fn handle_create_session(
    State(state): State<Arc<TranscoderState>>,
    headers: HeaderMap,
    Json(body): Json<CreateSessionRequest>,
) -> Response<Body> {
    if !is_authorized(
        &headers,
        &state.config.token,
        state.config.allow_unauthenticated,
    ) {
        return error_response(
            StatusCode::UNAUTHORIZED,
            "Invalid or missing transcoder token",
            "UNAUTHORIZED",
        );
    }

    let raw_url = body.source_url.as_deref().unwrap_or("").trim();
    let requested_mode = match body.mode.as_deref() {
        Some("remux") => "remux",
        Some("transcode") => "transcode",
        _ => "auto",
    };

    let resolved_url = match state
        .http
        .resolve_redirect_chain(raw_url, Some(state.config.max_redirects), true, true)
        .await
    {
        Ok(url) => url,
        Err(err) => {
            return error_response(StatusCode::BAD_REQUEST, err.to_string(), "INVALID_URL");
        }
    };

    let caller_duration = match body.duration_seconds {
        Some(v) if v != 0.0 => {
            match validate_duration_seconds(v, state.config.max_duration_seconds) {
                Some(valid) => Some(valid),
                None => {
                    return error_response(
                        StatusCode::BAD_REQUEST,
                        "Invalid or excessive durationSeconds",
                        "INVALID_DURATION",
                    );
                }
            }
        }
        _ => None,
    };

    let requested_audio_index = match body.audio_stream_index {
        None => None,
        Some(v) if (0..=1024).contains(&v) => Some(v as u32),
        Some(_) => {
            return error_response(
                StatusCode::BAD_REQUEST,
                "Invalid audioStreamIndex",
                "INVALID_AUDIO_STREAM",
            );
        }
    };

    let subtitle_trimmed = body
        .subtitle_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let dedup_key = format!(
        "{}|{}|{:?}|{}",
        resolved_url.as_str(),
        requested_mode,
        requested_audio_index,
        subtitle_trimmed.unwrap_or("")
    );

    let base = resolve_public_base(&headers, &state.config.public_base_url, state.config.port);

    // Optional session deduplication: reuse an already-warmed session for the exact same stream.
    if state.config.dedup_sessions {
        if let Some(existing_id) = state.dedup_index.get(&dedup_key).map(|e| e.value().clone()) {
            if let Some(existing) = state.sessions.get(&existing_id).map(|e| e.value().clone()) {
                existing.touch();
                let sub_url = existing
                    .subtitle
                    .lock()
                    .await
                    .as_ref()
                    .map(|s| format!("{base}/sub/{}.{}", existing.id, s.ext));
                return build_session_json(&existing, &base, sub_url);
            }
        }
    }

    let probe = match state
        .probe_source(
            resolved_url.as_str(),
            caller_duration,
            body.video_codec.as_deref(),
            body.audio_codec.as_deref(),
            requested_audio_index,
        )
        .await
    {
        Ok(p) => p,
        Err((status, code, msg)) => {
            return error_response(
                StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY),
                msg,
                code,
            );
        }
    };

    state.enforce_budgets(None).await;

    let session = state.make_session(
        resolved_url.to_string(),
        dedup_key.clone(),
        requested_mode,
        probe,
    );
    if let Err(err) = tokio::fs::create_dir_all(&session.dir).await {
        return error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to prepare session directory: {err}"),
            "INTERNAL",
        );
    }

    state.sessions.insert(session.id.clone(), session.clone());
    state
        .metrics
        .active_sessions
        .set(state.sessions.len() as i64);

    // Launch segment 0 pre-warming AND subtitle download concurrently to slash startup latency!
    let worker_fut = state.start_worker(&session, 0);
    let sub_fut = async {
        if let Some(sub_url) = subtitle_trimmed {
            state.download_subtitle(&session, sub_url).await
        } else {
            None
        }
    };

    let (worker_res, sub_res) = tokio::join!(worker_fut, sub_fut);
    if let Err(err) = worker_res {
        state.destroy_session(&session).await;
        return error_response(
            StatusCode::BAD_GATEWAY,
            format!("Failed to start FFmpeg worker: {err}"),
            "WORKER_START_FAILED",
        );
    }

    if state.config.dedup_sessions {
        state.dedup_index.insert(dedup_key, session.id.clone());
    }

    let proxied_sub = sub_res.map(|s| format!("{base}/sub/{}.{}", session.id, s.ext));
    build_session_json(&session, &base, proxied_sub)
}

fn build_session_json(
    session: &Session,
    base: &str,
    proxied_subtitle_url: Option<String>,
) -> Response<Body> {
    let payload = CreateSessionResponse {
        ok: true,
        session_id: session.id.clone(),
        hls_url: format!("{base}/hls/{}/index.m3u8", session.id),
        subtitle_url: proxied_subtitle_url,
        duration: (session.duration * 1000.0).round() / 1000.0,
        mode: session.pipeline.mode,
        segment_type: match session.pipeline.segment_type {
            SegmentType::Fmp4 => "fmp4",
            SegmentType::MpegTs => "mpegts",
        },
        video_codec: (!session.probe.video_codec.is_empty())
            .then(|| session.probe.video_codec.clone()),
        audio_codec: (!session.probe.audio_codec.is_empty())
            .then(|| session.probe.audio_codec.clone()),
        audio_stream_index: session.probe.audio_stream_index,
        audio_streams: session.probe.audio_streams.clone(),
        width: (session.probe.width > 0).then_some(session.probe.width),
        height: (session.probe.height > 0).then_some(session.probe.height),
    };
    json_response(
        StatusCode::OK,
        serde_json::to_value(payload).unwrap_or_default(),
    )
}

async fn handle_playlist(
    State(state): State<Arc<TranscoderState>>,
    AxumPath(id): AxumPath<String>,
    method: Method,
) -> Response<Body> {
    if !is_valid_session_id(&id) {
        return error_response(
            StatusCode::NOT_FOUND,
            "Session not found or expired",
            "NOT_FOUND",
        );
    }
    let Some(session) = state.sessions.get(&id).map(|e| e.value().clone()) else {
        return error_response(
            StatusCode::NOT_FOUND,
            "Session not found or expired",
            "NOT_FOUND",
        );
    };
    session.touch();
    let Ok(body) = build_vod_playlist(
        session.total_segments,
        session.duration,
        state.config.seg_seconds,
        session.pipeline,
    ) else {
        return error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Invalid playlist state",
            "INTERNAL",
        );
    };
    let len = body.len();
    with_cors(Response::builder())
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, "application/vnd.apple.mpegurl; charset=utf-8")
        .header(CACHE_CONTROL, "no-cache")
        .header(CONTENT_LENGTH, len)
        .body(if method == Method::HEAD {
            Body::empty()
        } else {
            Body::from(body)
        })
        .unwrap()
}

async fn handle_init(
    State(state): State<Arc<TranscoderState>>,
    AxumPath(id): AxumPath<String>,
    method: Method,
    headers: HeaderMap,
) -> Response<Body> {
    if !is_valid_session_id(&id) {
        return error_response(StatusCode::NOT_FOUND, "Init segment not found", "NOT_FOUND");
    }
    let Some(session) = state.sessions.get(&id).map(|e| e.value().clone()) else {
        return error_response(StatusCode::NOT_FOUND, "Init segment not found", "NOT_FOUND");
    };
    if session.pipeline.segment_type != SegmentType::Fmp4 {
        return error_response(StatusCode::NOT_FOUND, "Init segment not found", "NOT_FOUND");
    }
    session.touch();
    match state.ensure_init_ready(&session).await {
        Ok(path) => {
            stream_file(
                method,
                &headers,
                &path,
                "video/mp4",
                "private, max-age=3600",
            )
            .await
        }
        Err(err) => error_response(StatusCode::BAD_GATEWAY, err.to_string(), "INIT_FAILED"),
    }
}

async fn handle_segment(
    State(state): State<Arc<TranscoderState>>,
    AxumPath((id, seg)): AxumPath<(String, String)>,
    method: Method,
    headers: HeaderMap,
) -> Response<Body> {
    if !is_valid_session_id(&id) {
        return error_response(StatusCode::NOT_FOUND, "Segment not found", "NOT_FOUND");
    }
    let Some(rest) = seg.strip_prefix("seg_") else {
        return error_response(StatusCode::NOT_FOUND, "Segment not found", "NOT_FOUND");
    };
    let Some((num_str, ext)) = rest.split_once('.') else {
        return error_response(StatusCode::NOT_FOUND, "Segment not found", "NOT_FOUND");
    };
    if num_str.len() != 5 || !num_str.bytes().all(|b| b.is_ascii_digit()) {
        return error_response(StatusCode::NOT_FOUND, "Segment not found", "NOT_FOUND");
    }
    let Ok(seg_index) = num_str.parse::<u32>() else {
        return error_response(StatusCode::NOT_FOUND, "Segment not found", "NOT_FOUND");
    };
    let Some(session) = state.sessions.get(&id).map(|e| e.value().clone()) else {
        return error_response(StatusCode::NOT_FOUND, "Segment not found", "NOT_FOUND");
    };
    if ext != session.pipeline.segment_ext || seg_index >= session.total_segments {
        return error_response(StatusCode::NOT_FOUND, "Segment not found", "NOT_FOUND");
    }
    session.touch();
    match state.ensure_segment_ready(&session, seg_index).await {
        Ok(path) => {
            let ct = if ext == "m4s" {
                "video/iso.segment"
            } else {
                "video/mp2t"
            };
            stream_file(method, &headers, &path, ct, "private, max-age=3600").await
        }
        Err(err) => {
            error!(session_id = %id, seg_index, error = %err, "segment generation failed");
            error_response(
                StatusCode::BAD_GATEWAY,
                "Segment generation failed",
                "ERROR",
            )
        }
    }
}

async fn handle_subtitle(
    State(state): State<Arc<TranscoderState>>,
    AxumPath(file): AxumPath<String>,
    method: Method,
    headers: HeaderMap,
) -> Response<Body> {
    let Some((id, ext)) = file.split_once('.') else {
        return error_response(StatusCode::NOT_FOUND, "Subtitle not found", "NOT_FOUND");
    };
    if !is_valid_session_id(id) || !matches!(ext, "ass" | "ssa" | "vtt") {
        return error_response(StatusCode::NOT_FOUND, "Subtitle not found", "NOT_FOUND");
    }
    let Some(session) = state.sessions.get(id).map(|e| e.value().clone()) else {
        return error_response(StatusCode::NOT_FOUND, "Subtitle not found", "NOT_FOUND");
    };
    session.touch();
    let sub = session.subtitle.lock().await.clone();
    let Some(sub) = sub.filter(|s| s.ext == ext) else {
        return error_response(StatusCode::NOT_FOUND, "Subtitle not found", "NOT_FOUND");
    };
    let ct = if ext == "vtt" {
        "text/vtt; charset=utf-8"
    } else {
        "text/plain; charset=utf-8"
    };
    stream_file(method, &headers, &sub.path, ct, "private, max-age=3600").await
}

async fn stream_file(
    method: Method,
    req_headers: &HeaderMap,
    path: &Path,
    content_type: &str,
    cache_control: &str,
) -> Response<Body> {
    let meta = match tokio::fs::metadata(path).await {
        Ok(m) if m.is_file() => m,
        _ => return error_response(StatusCode::NOT_FOUND, "File not found", "NOT_FOUND"),
    };
    let total_len = meta.len();
    let mtime_secs = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let etag = format!("\"{total_len:x}-{mtime_secs:x}\"");

    if let Some(inm) = req_headers.get(IF_NONE_MATCH).and_then(|v| v.to_str().ok()) {
        if inm.trim() == etag {
            return with_cors(Response::builder())
                .status(StatusCode::NOT_MODIFIED)
                .header(ETAG, etag)
                .header(CACHE_CONTROL, cache_control)
                .body(Body::empty())
                .unwrap();
        }
    }

    // Support HTTP Range for seamless scrubbing and resilient partial transfers.
    if let Some(raw_range) = req_headers.get(RANGE).and_then(|v| v.to_str().ok()) {
        let Some((start, end)) = parse_byte_range(raw_range, total_len) else {
            return with_cors(Response::builder())
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(
                    CONTENT_RANGE,
                    HeaderValue::from_str(&format!("bytes */{total_len}")).unwrap(),
                )
                .body(Body::empty())
                .unwrap();
        };
        let slice_len = end - start + 1;
        let builder = with_cors(Response::builder())
            .status(StatusCode::PARTIAL_CONTENT)
            .header(CONTENT_TYPE, content_type)
            .header(ACCEPT_RANGES, "bytes")
            .header(ETAG, &etag)
            .header(CACHE_CONTROL, cache_control)
            .header(CONTENT_LENGTH, slice_len)
            .header(
                CONTENT_RANGE,
                HeaderValue::from_str(&format!("bytes {start}-{end}/{total_len}")).unwrap(),
            );
        if method == Method::HEAD {
            return builder.body(Body::empty()).unwrap();
        }
        match tokio::fs::File::open(path).await {
            Ok(mut file) => {
                if file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
                    return error_response(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "Seek failed",
                        "INTERNAL",
                    );
                }
                let limited = file.take(slice_len);
                let stream = ReaderStream::with_capacity(limited, STREAM_BUF_SIZE);
                return builder.body(Body::from_stream(stream)).unwrap();
            }
            Err(_) => return error_response(StatusCode::NOT_FOUND, "File not found", "NOT_FOUND"),
        }
    }

    let builder = with_cors(Response::builder())
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, content_type)
        .header(ACCEPT_RANGES, "bytes")
        .header(ETAG, &etag)
        .header(CACHE_CONTROL, cache_control)
        .header(CONTENT_LENGTH, total_len);

    if method == Method::HEAD {
        return builder.body(Body::empty()).unwrap();
    }

    match tokio::fs::File::open(path).await {
        Ok(file) => {
            let stream = ReaderStream::with_capacity(file, STREAM_BUF_SIZE);
            builder.body(Body::from_stream(stream)).unwrap()
        }
        Err(_) => error_response(StatusCode::NOT_FOUND, "File not found", "NOT_FOUND"),
    }
}

fn parse_byte_range(raw: &str, total: u64) -> Option<(u64, u64)> {
    if total == 0 {
        return None;
    }
    let spec = raw.trim().strip_prefix("bytes=")?;
    let first = spec.split(',').next()?.trim();
    let (start_s, end_s) = first.split_once('-')?;
    if start_s.is_empty() {
        let suffix = end_s.parse::<u64>().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total.saturating_sub(suffix);
        return Some((start, total - 1));
    }
    let start = start_s.parse::<u64>().ok()?;
    if start >= total {
        return None;
    }
    let end = if end_s.is_empty() {
        total - 1
    } else {
        end_s.parse::<u64>().ok()?.min(total - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}
