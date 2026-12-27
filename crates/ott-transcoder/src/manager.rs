//! Event-driven FFmpeg session manager with zero-polling segment wakeup and pinned-proxy SSRF defense.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use dashmap::DashMap;
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use ott_media_core::probe::probe_direct_media;
use ott_net_guard::{PinnedLoopbackProxy, SafeHttpClient, SafeHttpConfig};
use prometheus::{Encoder, IntCounter, IntGauge, Registry, TextEncoder};
use rand::RngCore;
use reqwest::header::HeaderMap;
use serde::{Deserialize, Serialize};
use tokio::io::AsyncReadExt;
use tokio::process::{Child, Command};
use tokio::sync::{watch, Mutex, Semaphore};
use tracing::{debug, info, warn};

use crate::config::{
    choose_pipeline, select_safe_demuxer, validate_duration_seconds, HwAccel, PipelineSpec,
    SegmentType, TranscoderConfig,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioStreamSummary {
    pub index: u32,
    pub codec: String,
    pub channels: u32,
    pub is_default: bool,
}

#[derive(Debug, Clone)]
pub struct ProbeSummary {
    pub duration: f64,
    pub demuxer: &'static str,
    pub video_codec: String,
    pub pix_fmt: String,
    pub width: u32,
    pub height: u32,
    pub audio_stream_index: Option<u32>,
    pub audio_streams: Vec<AudioStreamSummary>,
    pub audio_codec: String,
}

#[derive(Debug, Clone)]
pub struct CachedSubtitle {
    pub ext: String,
    pub path: PathBuf,
}

pub struct WorkerHandle {
    pub start_seg: u32,
    pub cursor_seg: Arc<AtomicU32>,
    pub exited: Arc<AtomicBool>,
    kill_tx: Option<tokio::sync::oneshot::Sender<()>>,
}

impl WorkerHandle {
    pub fn is_exited(&self) -> bool {
        self.exited.load(Ordering::Acquire)
    }

    pub fn stop(&mut self) {
        if let Some(tx) = self.kill_tx.take() {
            let _ = tx.send(());
        }
    }
}

impl Drop for WorkerHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

pub struct Session {
    pub id: String,
    pub dedup_key: String,
    pub dir: PathBuf,
    pub source_url: String,
    pub duration: f64,
    pub total_segments: u32,
    pub pipeline: PipelineSpec,
    pub probe: ProbeSummary,
    pub last_access_ms: AtomicU64,
    pub cached_bytes: AtomicU64,
    pub produced_segments: std::sync::Mutex<BTreeSet<u32>>,
    pub init_ready: AtomicBool,
    pub file_events_tx: watch::Sender<u64>,
    pub worker_lock: Mutex<Option<WorkerHandle>>,
    pub subtitle: Mutex<Option<CachedSubtitle>>,
}

impl Session {
    pub fn touch(&self) {
        self.last_access_ms.store(now_ms(), Ordering::Release);
    }

    pub fn last_access(&self) -> u64 {
        self.last_access_ms.load(Ordering::Acquire)
    }

    pub fn record_produced_file(&self, filename: &str, size_bytes: u64) {
        if filename == "init.mp4" {
            self.init_ready.store(true, Ordering::Release);
        } else if let Some(rest) = filename.strip_prefix("seg_") {
            if let Some((num_str, ext)) = rest.split_once('.') {
                if ext == self.pipeline.segment_ext {
                    if let Ok(idx) = num_str.parse::<u32>() {
                        if let Ok(mut set) = self.produced_segments.lock() {
                            if set.insert(idx) {
                                self.cached_bytes.fetch_add(size_bytes, Ordering::Relaxed);
                            }
                        }
                        if let Ok(guard) = self.worker_lock.try_lock() {
                            if let Some(w) = guard.as_ref() {
                                if !w.is_exited() && idx >= w.start_seg {
                                    w.cursor_seg.fetch_max(idx, Ordering::AcqRel);
                                }
                            }
                        }
                    }
                }
            }
        }
        let next_seq = self.file_events_tx.borrow().wrapping_add(1);
        let _ = self.file_events_tx.send(next_seq);
    }
}

pub struct TranscoderMetrics {
    pub registry: Registry,
    pub active_sessions: IntGauge,
    pub fast_probe_hits: IntCounter,
    pub ffprobe_fallbacks: IntCounter,
    pub cache_bytes: IntGauge,
}

impl TranscoderMetrics {
    pub fn new() -> Self {
        let registry = Registry::new();
        let active_sessions = IntGauge::new(
            "ott_transcoder_active_sessions",
            "Number of active transcoder sessions",
        )
        .unwrap();
        let fast_probe_hits = IntCounter::new(
            "ott_transcoder_fast_probe_hits_total",
            "Sessions created via pure-Rust container header probe without spawning ffprobe",
        )
        .unwrap();
        let ffprobe_fallbacks = IntCounter::new(
            "ott_transcoder_ffprobe_fallbacks_total",
            "Sessions that fell back to pinned-proxy ffprobe",
        )
        .unwrap();
        let cache_bytes = IntGauge::new(
            "ott_transcoder_cache_bytes",
            "Tracked disk cache bytes across active transcoder sessions",
        )
        .unwrap();
        let _ = registry.register(Box::new(active_sessions.clone()));
        let _ = registry.register(Box::new(fast_probe_hits.clone()));
        let _ = registry.register(Box::new(ffprobe_fallbacks.clone()));
        let _ = registry.register(Box::new(cache_bytes.clone()));
        Self {
            registry,
            active_sessions,
            fast_probe_hits,
            ffprobe_fallbacks,
            cache_bytes,
        }
    }

    pub fn render(&self) -> String {
        let mut buf = Vec::new();
        let encoder = TextEncoder::new();
        let _ = encoder.encode(&self.registry.gather(), &mut buf);
        String::from_utf8(buf).unwrap_or_default()
    }
}

pub struct TranscoderState {
    pub config: TranscoderConfig,
    pub http: SafeHttpClient,
    pub pinned_proxy: PinnedLoopbackProxy,
    pub sessions: DashMap<String, Arc<Session>>,
    pub dedup_index: DashMap<String, String>,
    pub probe_slots: Semaphore,
    pub worker_admission_lock: Mutex<()>,
    pub shutdown_tx: watch::Sender<bool>,
    pub metrics: TranscoderMetrics,
    _watcher: Option<RecommendedWatcher>,
}

impl TranscoderState {
    pub async fn new(config: TranscoderConfig) -> anyhow::Result<Arc<Self>> {
        tokio::fs::create_dir_all(&config.cache_dir).await?;
        clean_leftover_session_dirs(&config.cache_dir).await;

        let http = SafeHttpClient::new(SafeHttpConfig {
            dns_timeout: Duration::from_secs(5),
            connect_timeout: Duration::from_secs(5),
            request_timeout: config.probe_timeout,
            max_redirects: config.max_redirects,
            allow_loopback: config.allow_loopback,
            ..SafeHttpConfig::default()
        })?;
        let pinned_proxy = PinnedLoopbackProxy::start(http.resolver()).await?;
        let (shutdown_tx, shutdown_rx) = watch::channel(false);

        let sessions: DashMap<String, Arc<Session>> = DashMap::new();
        let state = Arc::new(Self {
            probe_slots: Semaphore::new(config.max_probes),
            worker_admission_lock: Mutex::new(()),
            shutdown_tx,
            config,
            http,
            pinned_proxy,
            sessions,
            dedup_index: DashMap::new(),
            metrics: TranscoderMetrics::new(),
            _watcher: None,
        });

        // Attach filesystem event watcher so segment completions wake waiters in <1ms.
        let watcher = start_cache_watcher(state.clone());
        if let Some(w) = watcher {
            let mut rx = shutdown_rx.clone();
            tokio::spawn(async move {
                let _keep_alive = w;
                while !*rx.borrow() {
                    if rx.changed().await.is_err() {
                        break;
                    }
                }
            });
        }

        // Background idle cleanup loop.
        let cleanup_state = state.clone();
        let mut cleanup_shutdown = shutdown_rx;
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(60));
            loop {
                tokio::select! {
                    _ = interval.tick() => {
                        cleanup_state.cleanup_idle_sessions().await;
                    }
                    _ = cleanup_shutdown.changed() => {
                        if *cleanup_shutdown.borrow() {
                            break;
                        }
                    }
                }
            }
        });

        Ok(state)
    }

    pub async fn probe_source(
        &self,
        source_url: &str,
        caller_duration: Option<f64>,
        caller_video_codec: Option<&str>,
        caller_audio_codec: Option<&str>,
        requested_audio_index: Option<u32>,
    ) -> Result<ProbeSummary, (u16, &'static str, String)> {
        let _permit = tokio::time::timeout(Duration::from_secs(5), self.probe_slots.acquire())
            .await
            .map_err(|_| {
                (
                    503,
                    "PROBE_BUSY",
                    "Transcoder probe queue is busy, please retry".to_owned(),
                )
            })?
            .map_err(|_| (503, "PROBE_BUSY", "Probe semaphore closed".to_owned()))?;

        // Fast path: pure-Rust zero-fork Range container header probe.
        if let Ok(outcome) =
            probe_direct_media(&self.http, source_url, None, self.config.probe_timeout).await
        {
            if let Some(meta) = outcome.metadata {
                if let Some(demuxer) = select_safe_demuxer(&meta.demuxer) {
                    let duration = meta.duration.or(caller_duration).and_then(|d| {
                        validate_duration_seconds(d, self.config.max_duration_seconds)
                    });
                    let video = meta
                        .streams
                        .iter()
                        .find(|s| s.codec_type == "video" && !s.attached_pic);
                    let audio_streams: Vec<AudioStreamSummary> = meta
                        .streams
                        .iter()
                        .filter(|s| s.codec_type == "audio")
                        .map(|s| AudioStreamSummary {
                            index: s.index,
                            codec: s.codec_name.clone(),
                            channels: s.channels.unwrap_or(2),
                            is_default: s.is_default,
                        })
                        .collect();

                    let selected_audio = select_audio(&audio_streams, requested_audio_index);
                    if requested_audio_index.is_some() && selected_audio.is_none() {
                        return Err((
                            400,
                            "AUDIO_STREAM_NOT_FOUND",
                            "Requested audio stream is not available".to_owned(),
                        ));
                    }

                    if let Some(valid_duration) = duration {
                        let video_codec = video
                            .map(|v| v.codec_name.clone())
                            .filter(|c| !c.is_empty() && c != "unknown")
                            .or_else(|| caller_video_codec.map(|s| s.to_ascii_lowercase()))
                            .unwrap_or_default();

                        // If we have both a locked demuxer and known video codec (or caller supplied it),
                        // skip spawning ffprobe completely!
                        if !video_codec.is_empty() {
                            self.metrics.fast_probe_hits.inc();
                            return Ok(ProbeSummary {
                                duration: valid_duration,
                                demuxer,
                                video_codec,
                                pix_fmt: video.and_then(|v| v.pix_fmt.clone()).unwrap_or_default(),
                                width: video.and_then(|v| v.width).unwrap_or(0),
                                height: video.and_then(|v| v.height).unwrap_or(0),
                                audio_stream_index: selected_audio.as_ref().map(|a| a.index),
                                audio_codec: selected_audio
                                    .as_ref()
                                    .map(|a| a.codec.clone())
                                    .or_else(|| caller_audio_codec.map(|s| s.to_ascii_lowercase()))
                                    .unwrap_or_default(),
                                audio_streams,
                            });
                        }
                    }
                }
            }
        }

        // Fallback path: ffprobe routed strictly through our local PinnedLoopbackProxy.
        self.metrics.ffprobe_fallbacks.inc();
        self.run_pinned_ffprobe(
            source_url,
            caller_duration,
            caller_video_codec,
            caller_audio_codec,
            requested_audio_index,
        )
        .await
    }

    async fn run_pinned_ffprobe(
        &self,
        source_url: &str,
        caller_duration: Option<f64>,
        caller_video_codec: Option<&str>,
        caller_audio_codec: Option<&str>,
        requested_audio_index: Option<u32>,
    ) -> Result<ProbeSummary, (u16, &'static str, String)> {
        let rw_timeout_us = (self.config.probe_timeout.as_micros()).to_string();
        let proxy_url = self.pinned_proxy.proxy_url();
        let mut cmd = Command::new("ffprobe");
        cmd.kill_on_drop(true)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            // Pass loopback proxy credentials via env (owner-only /proc/<pid>/environ) rather than CLI args.
            .env("http_proxy", &proxy_url)
            .env("https_proxy", &proxy_url)
            .args([
                "-v",
                "error",
                "-protocol_whitelist",
                "http,https,tcp,tls,httpproxy",
                "-user_agent",
                ott_net_guard::client::DEFAULT_BROWSER_UA,
                "-rw_timeout",
                &rw_timeout_us,
                "-max_redirects",
                "0",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                "-i",
                source_url,
            ]);

        let mut child = cmd
            .spawn()
            .map_err(|e| (502, "PROBE_FAILED", format!("failed to spawn ffprobe: {e}")))?;

        let mut stdout = child.stdout.take().unwrap();
        let output_res = tokio::time::timeout(self.config.probe_timeout, async {
            let mut buf = Vec::with_capacity(16 * 1024);
            let mut chunk = [0u8; 8192];
            loop {
                let n = stdout.read(&mut chunk).await?;
                if n == 0 {
                    break;
                }
                if buf.len() + n > 1024 * 1024 {
                    return Err(std::io::Error::other(
                        "ffprobe stdout exceeded safety limit",
                    ));
                }
                buf.extend_from_slice(&chunk[..n]);
            }
            let status = child.wait().await?;
            Ok::<_, std::io::Error>((status, buf))
        })
        .await;

        let (status, buf) = match output_res {
            Ok(Ok(pair)) => pair,
            Ok(Err(e)) => {
                let _ = child.kill().await;
                return Err((502, "PROBE_FAILED", format!("ffprobe error: {e}")));
            }
            Err(_) => {
                let _ = child.kill().await;
                return Err((502, "PROBE_FAILED", "ffprobe timed out".to_owned()));
            }
        };

        if !status.success() {
            return Err((
                502,
                "PROBE_FAILED",
                format!("ffprobe exited with status {status}"),
            ));
        }

        let parsed: serde_json::Value = serde_json::from_slice(&buf)
            .map_err(|e| (502, "PROBE_FAILED", format!("invalid ffprobe json: {e}")))?;

        let format_name = parsed["format"]["format_name"].as_str().unwrap_or("");
        let Some(demuxer) = select_safe_demuxer(format_name) else {
            return Err((
                502,
                "PROBE_FAILED",
                format!("Disallowed or unsupported container format: {format_name}"),
            ));
        };

        let streams = parsed["streams"].as_array().cloned().unwrap_or_default();
        let video = streams
            .iter()
            .find(|s| s["codec_type"].as_str() == Some("video"));

        let audio_streams: Vec<AudioStreamSummary> = streams
            .iter()
            .filter(|s| s["codec_type"].as_str() == Some("audio"))
            .filter_map(|s| {
                let idx = s["index"].as_u64()? as u32;
                Some(AudioStreamSummary {
                    index: idx,
                    codec: s["codec_name"].as_str().unwrap_or("").to_ascii_lowercase(),
                    channels: s["channels"].as_u64().unwrap_or(0) as u32,
                    is_default: s["disposition"]["default"].as_i64() == Some(1),
                })
            })
            .collect();

        let selected_audio = select_audio(&audio_streams, requested_audio_index);
        if requested_audio_index.is_some() && selected_audio.is_none() {
            return Err((
                400,
                "AUDIO_STREAM_NOT_FOUND",
                "Requested audio stream is not available".to_owned(),
            ));
        }

        let probed_duration = parsed["format"]["duration"]
            .as_str()
            .and_then(|s| s.parse::<f64>().ok())
            .or_else(|| {
                video.and_then(|v| v["duration"].as_str().and_then(|s| s.parse::<f64>().ok()))
            })
            .or(caller_duration)
            .and_then(|d| validate_duration_seconds(d, self.config.max_duration_seconds));

        let Some(duration) = probed_duration else {
            return Err((
                400,
                "NO_DURATION",
                "Could not determine a valid media duration".to_owned(),
            ));
        };

        Ok(ProbeSummary {
            duration,
            demuxer,
            video_codec: video
                .and_then(|v| v["codec_name"].as_str())
                .map(|s| s.to_ascii_lowercase())
                .filter(|s| !s.is_empty())
                .or_else(|| caller_video_codec.map(|s| s.to_ascii_lowercase()))
                .unwrap_or_default(),
            pix_fmt: video
                .and_then(|v| v["pix_fmt"].as_str())
                .unwrap_or("")
                .to_ascii_lowercase(),
            width: video.and_then(|v| v["width"].as_u64()).unwrap_or(0) as u32,
            height: video.and_then(|v| v["height"].as_u64()).unwrap_or(0) as u32,
            audio_stream_index: selected_audio.as_ref().map(|a| a.index),
            audio_codec: selected_audio
                .as_ref()
                .map(|a| a.codec.clone())
                .or_else(|| caller_audio_codec.map(|s| s.to_ascii_lowercase()))
                .unwrap_or_default(),
            audio_streams,
        })
    }

    pub async fn start_worker(&self, session: &Arc<Session>, start_seg: u32) -> anyhow::Result<()> {
        let mut guard = session.worker_lock.lock().await;
        self.start_worker_locked(session, &mut guard, start_seg)
            .await
    }

    async fn start_worker_locked(
        &self,
        session: &Arc<Session>,
        guard: &mut Option<WorkerHandle>,
        start_seg: u32,
    ) -> anyhow::Result<()> {
        self.enforce_max_workers(&session.id).await;

        if let Some(mut old) = guard.take() {
            old.stop();
        }

        let start_sec = u64::from(start_seg) * u64::from(self.config.seg_seconds);
        let pipeline = session.pipeline;
        let out_pattern = session
            .dir
            .join(format!("seg_%05d.{}", pipeline.segment_ext));
        let dummy_playlist = session.dir.join(format!("worker_{start_seg}.m3u8"));
        let proxy_url = self.pinned_proxy.proxy_url();

        let mut args: Vec<String> = vec![
            "-hide_banner".into(),
            "-loglevel".into(),
            "warning".into(),
            "-protocol_whitelist".into(),
            "http,https,tcp,tls,httpproxy".into(),
            "-max_redirects".into(),
            "0".into(),
            "-user_agent".into(),
            ott_net_guard::client::DEFAULT_BROWSER_UA.into(),
            "-reconnect".into(),
            "1".into(),
            "-reconnect_streamed".into(),
            "1".into(),
            "-reconnect_delay_max".into(),
            "5".into(),
            "-f".into(),
            session.probe.demuxer.into(),
        ];

        if start_sec > 0 {
            args.push("-ss".into());
            args.push(start_sec.to_string());
        }

        let audio_map = match session.probe.audio_stream_index {
            Some(idx) => format!("0:{idx}?"),
            None => "0:a:0?".into(),
        };
        args.extend([
            "-i".into(),
            session.source_url.clone(),
            "-map".into(),
            "0:v:0".into(),
            "-map".into(),
            audio_map,
        ]);

        if pipeline.copy_video {
            args.extend(["-c:v".into(), "copy".into()]);
            if pipeline.codec == Some("h264") {
                args.extend(["-bsf:v".into(), "h264_mp4toannexb".into()]);
            } else if pipeline.codec == Some("hevc") {
                args.extend(["-tag:v".into(), "hvc1".into()]);
            }
        } else {
            append_transcode_video_args(&mut args, &self.config);
        }

        args.extend([
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            "192k".into(),
            "-ac".into(),
            "2".into(),
            "-ar".into(),
            "48000".into(),
        ]);

        match pipeline.segment_type {
            SegmentType::Fmp4 => {
                let init_exists = tokio::fs::try_exists(session.dir.join("init.mp4"))
                    .await
                    .unwrap_or(false);
                let init_name = if init_exists {
                    format!("init_{start_seg}.mp4")
                } else {
                    "init.mp4".to_owned()
                };
                args.extend([
                    "-f".into(),
                    "hls".into(),
                    "-hls_time".into(),
                    self.config.seg_seconds.to_string(),
                    "-hls_list_size".into(),
                    "0".into(),
                    "-hls_segment_type".into(),
                    "fmp4".into(),
                    "-hls_fmp4_init_filename".into(),
                    init_name,
                    "-start_number".into(),
                    start_seg.to_string(),
                    "-hls_flags".into(),
                    "temp_file+independent_segments".into(),
                    "-hls_segment_filename".into(),
                    out_pattern.to_string_lossy().into_owned(),
                ]);
            }
            SegmentType::MpegTs => {
                if start_sec > 0 {
                    args.extend(["-output_ts_offset".into(), start_sec.to_string()]);
                }
                args.extend([
                    "-f".into(),
                    "hls".into(),
                    "-hls_time".into(),
                    self.config.seg_seconds.to_string(),
                    "-hls_list_size".into(),
                    "0".into(),
                    "-start_number".into(),
                    start_seg.to_string(),
                    "-hls_flags".into(),
                    "temp_file+independent_segments".into(),
                    "-hls_segment_filename".into(),
                    out_pattern.to_string_lossy().into_owned(),
                ]);
            }
        }
        args.push(dummy_playlist.to_string_lossy().into_owned());

        info!(
            session_id = %session.id,
            start_seg,
            mode = pipeline.mode,
            "starting FFmpeg worker"
        );

        let child = Command::new("ffmpeg")
            .kill_on_drop(true)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .env("http_proxy", &proxy_url)
            .env("https_proxy", &proxy_url)
            .args(&args)
            .spawn()?;

        let exited = Arc::new(AtomicBool::new(false));
        let cursor_seg = Arc::new(AtomicU32::new(start_seg));
        let last_stderr = Arc::new(std::sync::Mutex::new(String::new()));
        let (kill_tx, kill_rx) = tokio::sync::oneshot::channel::<()>();

        spawn_worker_supervisor(
            child,
            session.clone(),
            exited.clone(),
            last_stderr,
            kill_rx,
            self.config.worker_idle_kill,
        );

        *guard = Some(WorkerHandle {
            start_seg,
            cursor_seg,
            exited,
            kill_tx: Some(kill_tx),
        });
        Ok(())
    }

    pub async fn ensure_segment_ready(
        &self,
        session: &Arc<Session>,
        seg_index: u32,
    ) -> anyhow::Result<PathBuf> {
        let filename = format!("seg_{seg_index:05}.{}", session.pipeline.segment_ext);
        let file_path = session.dir.join(&filename);
        if file_is_ready(&file_path).await {
            return Ok(file_path);
        }

        // Hold `worker_lock` across the check-and-spawn decision so concurrent viewers seeking
        // to the same segment do not thrash/restart FFmpeg repeatedly.
        {
            let mut guard = session.worker_lock.lock().await;
            if file_is_ready(&file_path).await {
                return Ok(file_path);
            }
            let heading_here = guard.as_ref().is_some_and(|w| {
                let cursor = w.cursor_seg.load(Ordering::Acquire).max(w.start_seg);
                !w.is_exited() && seg_index >= w.start_seg && seg_index <= cursor.saturating_add(5)
            });
            if !heading_here {
                self.start_worker_locked(session, &mut guard, seg_index)
                    .await?;
            }
        }

        self.wait_for_ready_file(session, &file_path).await?;
        Ok(file_path)
    }

    pub async fn ensure_init_ready(&self, session: &Arc<Session>) -> anyhow::Result<PathBuf> {
        let file_path = session.dir.join("init.mp4");
        if file_is_ready(&file_path).await {
            return Ok(file_path);
        }

        {
            let mut guard = session.worker_lock.lock().await;
            if file_is_ready(&file_path).await {
                return Ok(file_path);
            }
            if guard.as_ref().is_none_or(|w| w.is_exited()) {
                self.start_worker_locked(session, &mut guard, 0).await?;
            }
        }

        self.wait_for_ready_file(session, &file_path).await?;
        Ok(file_path)
    }

    async fn wait_for_ready_file(
        &self,
        session: &Arc<Session>,
        file_path: &Path,
    ) -> anyhow::Result<()> {
        let mut rx = session.file_events_tx.subscribe();
        let deadline = tokio::time::Instant::now() + self.config.segment_wait_timeout;

        loop {
            if file_is_ready(file_path).await {
                return Ok(());
            }
            let exited = {
                let guard = session.worker_lock.lock().await;
                guard.as_ref().is_none_or(|w| w.is_exited())
            };
            if exited {
                if file_is_ready(file_path).await {
                    return Ok(());
                }
                anyhow::bail!("FFmpeg exited before producing {}", file_path.display());
            }
            let now = tokio::time::Instant::now();
            if now >= deadline {
                anyhow::bail!("Timed out waiting for {}", file_path.display());
            }
            // Wait for instant inotify/kqueue wakeup, with a 100ms fallback tick.
            let step = (deadline - now).min(Duration::from_millis(100));
            let _ = tokio::time::timeout(step, rx.changed()).await;
        }
    }

    pub async fn download_subtitle(
        &self,
        session: &Arc<Session>,
        subtitle_url: &str,
    ) -> Option<CachedSubtitle> {
        let parsed = self.http.assert_public_url(subtitle_url).await.ok()?;
        let ext = Path::new(parsed.path())
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .filter(|e| matches!(e.as_str(), "ass" | "ssa" | "vtt"))?;

        let resp = self
            .http
            .fetch_bounded(
                subtitle_url,
                HeaderMap::new(),
                self.config.max_subtitle_bytes,
                self.config.max_redirects,
                Some(Duration::from_secs(15)),
            )
            .await
            .ok()?;

        if !resp.status.is_success() || resp.body.is_empty() {
            return None;
        }

        let out_path = session.dir.join(format!("subtitle.{ext}"));
        tokio::fs::write(&out_path, &resp.body).await.ok()?;
        session
            .cached_bytes
            .fetch_add(resp.body.len() as u64, Ordering::Relaxed);

        let sub = CachedSubtitle {
            ext,
            path: out_path,
        };
        *session.subtitle.lock().await = Some(sub.clone());
        Some(sub)
    }

    async fn enforce_max_workers(&self, exclude_id: &str) {
        let _admission = self.worker_admission_lock.lock().await;
        let mut active: Vec<(u64, Arc<Session>)> = Vec::new();
        for entry in self.sessions.iter() {
            let s = entry.value();
            if s.id == exclude_id {
                continue;
            }
            if let Ok(guard) = s.worker_lock.try_lock() {
                if guard.as_ref().is_some_and(|w| !w.is_exited()) {
                    active.push((s.last_access(), s.clone()));
                }
            }
        }
        if active.len() < self.config.max_workers {
            return;
        }
        active.sort_by_key(|(ts, _)| *ts);
        let to_evict = active.len() + 1 - self.config.max_workers;
        for (_, victim) in active.into_iter().take(to_evict) {
            info!(session_id = %victim.id, "evicting idle FFmpeg worker for MAX_WORKERS");
            if let Ok(mut guard) = victim.worker_lock.try_lock() {
                if let Some(mut w) = guard.take() {
                    w.stop();
                }
            }
        }
    }

    pub async fn enforce_budgets(&self, exclude_id: Option<&str>) {
        // Evict sessions if over disk cache budget (O(sessions) in-memory accounting, no disk scan).
        let mut entries: Vec<(u64, u64, Arc<Session>)> = self
            .sessions
            .iter()
            .map(|e| {
                let s = e.value();
                (
                    s.last_access(),
                    s.cached_bytes.load(Ordering::Relaxed),
                    s.clone(),
                )
            })
            .collect();

        let mut total_bytes: u64 = entries.iter().map(|(_, b, _)| *b).sum();
        self.metrics.cache_bytes.set(total_bytes as i64);

        if total_bytes > self.config.max_cache_bytes {
            entries.sort_by_key(|(ts, _, _)| *ts);
            for (_, bytes, session) in &entries {
                if total_bytes <= self.config.max_cache_bytes {
                    break;
                }
                if exclude_id == Some(session.id.as_str()) {
                    continue;
                }
                info!(session_id = %session.id, bytes, "evicting oldest session for MAX_CACHE_BYTES");
                self.destroy_session(session).await;
                total_bytes = total_bytes.saturating_sub(*bytes);
            }
        }

        while self.sessions.len() >= self.config.max_sessions {
            let oldest = self
                .sessions
                .iter()
                .filter(|e| exclude_id != Some(e.key().as_str()))
                .min_by_key(|e| e.value().last_access())
                .map(|e| e.value().clone());
            match oldest {
                Some(victim) => self.destroy_session(&victim).await,
                None => break,
            }
        }

        self.metrics.active_sessions.set(self.sessions.len() as i64);
    }

    pub async fn cleanup_idle_sessions(&self) {
        let now = now_ms();
        let ttl_ms = self.config.session_ttl.as_millis() as u64;
        let expired: Vec<Arc<Session>> = self
            .sessions
            .iter()
            .filter(|e| now.saturating_sub(e.value().last_access()) > ttl_ms)
            .map(|e| e.value().clone())
            .collect();
        for session in expired {
            info!(session_id = %session.id, "cleaning up expired session");
            self.destroy_session(&session).await;
        }
        self.enforce_budgets(None).await;
    }

    pub async fn destroy_session(&self, session: &Arc<Session>) {
        self.sessions.remove(&session.id);
        self.dedup_index
            .remove_if(&session.dedup_key, |_, existing_id| {
                existing_id == &session.id
            });
        {
            let mut guard = session.worker_lock.lock().await;
            if let Some(mut w) = guard.take() {
                w.stop();
            }
        }
        let _ = tokio::fs::remove_dir_all(&session.dir).await;
        self.metrics.active_sessions.set(self.sessions.len() as i64);
    }

    pub async fn shutdown(&self) {
        let _ = self.shutdown_tx.send(true);
        let all: Vec<Arc<Session>> = self.sessions.iter().map(|e| e.value().clone()).collect();
        for session in all {
            self.destroy_session(&session).await;
        }
    }

    pub fn make_session(
        &self,
        source_url: String,
        dedup_key: String,
        requested_mode: &str,
        probe: ProbeSummary,
    ) -> Arc<Session> {
        let id = random_session_id();
        let dir = self.config.cache_dir.join(&id);
        let pipeline = choose_pipeline(requested_mode, &probe.video_codec, &probe.pix_fmt);
        let total_segments =
            ((probe.duration / f64::from(self.config.seg_seconds)).ceil() as u32).max(1);
        let (tx, _rx) = watch::channel(0u64);
        Arc::new(Session {
            id,
            dedup_key,
            dir,
            source_url,
            duration: probe.duration,
            total_segments,
            pipeline,
            probe,
            last_access_ms: AtomicU64::new(now_ms()),
            cached_bytes: AtomicU64::new(0),
            produced_segments: std::sync::Mutex::new(BTreeSet::new()),
            init_ready: AtomicBool::new(false),
            file_events_tx: tx,
            worker_lock: Mutex::new(None),
            subtitle: Mutex::new(None),
        })
    }
}

fn spawn_worker_supervisor(
    mut child: Child,
    session: Arc<Session>,
    exited: Arc<AtomicBool>,
    last_stderr: Arc<std::sync::Mutex<String>>,
    mut kill_rx: tokio::sync::oneshot::Receiver<()>,
    idle_kill: Duration,
) {
    if let Some(mut stderr) = child.stderr.take() {
        let err_buf = last_stderr.clone();
        tokio::spawn(async move {
            let mut chunk = [0u8; 2048];
            while let Ok(n) = stderr.read(&mut chunk).await {
                if n == 0 {
                    break;
                }
                let text = String::from_utf8_lossy(&chunk[..n]);
                if let Ok(mut guard) = err_buf.lock() {
                    guard.push_str(&text);
                    if guard.len() > 1024 {
                        let mut start = guard.len() - 1024;
                        while start < guard.len() && !guard.is_char_boundary(start) {
                            start += 1;
                        }
                        guard.drain(..start);
                    }
                }
            }
        });
    }

    tokio::spawn(async move {
        let mut idle_tick = tokio::time::interval(Duration::from_secs(15));
        idle_tick.tick().await; // skip initial immediate tick
        loop {
            tokio::select! {
                _ = &mut kill_rx => {
                    let _ = child.kill().await;
                    let _ = child.wait().await;
                    break;
                }
                status = child.wait() => {
                    debug!(session_id = %session.id, ?status, "FFmpeg worker exited");
                    break;
                }
                _ = idle_tick.tick() => {
                    let idle_ms = now_ms().saturating_sub(session.last_access());
                    if idle_ms > idle_kill.as_millis() as u64 {
                        info!(session_id = %session.id, "stopping inactive FFmpeg worker");
                        let _ = child.kill().await;
                        let _ = child.wait().await;
                        break;
                    }
                }
            }
        }
        exited.store(true, Ordering::Release);
        let next = session.file_events_tx.borrow().wrapping_add(1);
        let _ = session.file_events_tx.send(next);
    });
}

fn append_transcode_video_args(args: &mut Vec<String>, cfg: &TranscoderConfig) {
    let keyframe_expr = format!("expr:gte(t,n_forced*{})", cfg.seg_seconds);
    match cfg.hwaccel {
        HwAccel::Nvenc => {
            args.extend([
                "-c:v".into(),
                "h264_nvenc".into(),
                "-preset".into(),
                "p4".into(),
                "-cq".into(),
                cfg.x264_crf.clone(),
                "-pix_fmt".into(),
                "yuv420p".into(),
                "-vf".into(),
                "scale='min(1920,iw)':-2".into(),
                "-g".into(),
                "48".into(),
                "-force_key_frames".into(),
                keyframe_expr,
            ]);
        }
        HwAccel::VideoToolbox => {
            args.extend([
                "-c:v".into(),
                "h264_videotoolbox".into(),
                "-b:v".into(),
                "5000k".into(),
                "-pix_fmt".into(),
                "yuv420p".into(),
                "-vf".into(),
                "scale='min(1920,iw)':-2".into(),
                "-g".into(),
                "48".into(),
                "-force_key_frames".into(),
                keyframe_expr,
            ]);
        }
        HwAccel::Vaapi => {
            args.extend([
                "-vaapi_device".into(),
                "/dev/dri/renderD128".into(),
                "-vf".into(),
                "format=nv12,hwupload,scale_vaapi=w='min(1920,iw)':h=-2".into(),
                "-c:v".into(),
                "h264_vaapi".into(),
                "-qp".into(),
                cfg.x264_crf.clone(),
                "-g".into(),
                "48".into(),
                "-force_key_frames".into(),
                keyframe_expr,
            ]);
        }
        HwAccel::Qsv => {
            args.extend([
                "-c:v".into(),
                "h264_qsv".into(),
                "-global_quality".into(),
                cfg.x264_crf.clone(),
                "-pix_fmt".into(),
                "nv12".into(),
                "-vf".into(),
                "scale='min(1920,iw)':-2".into(),
                "-g".into(),
                "48".into(),
                "-force_key_frames".into(),
                keyframe_expr,
            ]);
        }
        HwAccel::None => {
            args.extend([
                "-c:v".into(),
                "libx264".into(),
                "-preset".into(),
                cfg.x264_preset.clone(),
                "-crf".into(),
                cfg.x264_crf.clone(),
                "-pix_fmt".into(),
                "yuv420p".into(),
                "-vf".into(),
                "scale='min(1920,iw)':-2".into(),
                "-g".into(),
                "48".into(),
                "-keyint_min".into(),
                "48".into(),
                "-sc_threshold".into(),
                "0".into(),
                "-force_key_frames".into(),
                keyframe_expr,
            ]);
        }
    }
}

fn start_cache_watcher(state: Arc<TranscoderState>) -> Option<RecommendedWatcher> {
    let cache_dir = state.config.cache_dir.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
        let Ok(event) = res else {
            return;
        };
        if !matches!(event.kind, EventKind::Create(_) | EventKind::Modify(_)) {
            return;
        }
        for path in event.paths {
            let Some(file_name) = path.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            if file_name.ends_with(".tmp") {
                continue;
            }
            let Some(parent_name) = path
                .parent()
                .and_then(|p| p.file_name())
                .and_then(|s| s.to_str())
            else {
                continue;
            };
            if let Some(session) = state.sessions.get(parent_name) {
                let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                if size > 0 {
                    session.record_produced_file(file_name, size);
                }
            }
        }
    })
    .ok()?;

    if let Err(err) = watcher.watch(&cache_dir, RecursiveMode::Recursive) {
        warn!("failed to watch cache_dir {}: {err}", cache_dir.display());
        return None;
    }
    Some(watcher)
}

async fn file_is_ready(path: &Path) -> bool {
    tokio::fs::metadata(path)
        .await
        .is_ok_and(|m| m.is_file() && m.len() > 0)
}

async fn clean_leftover_session_dirs(cache_dir: &Path) {
    let Ok(mut entries) = tokio::fs::read_dir(cache_dir).await else {
        return;
    };
    while let Ok(Some(entry)) = entries.next_entry().await {
        if let Some(name) = entry.file_name().to_str() {
            if crate::config::is_valid_session_id(name) {
                let _ = tokio::fs::remove_dir_all(entry.path()).await;
            }
        }
    }
}

fn select_audio(
    streams: &[AudioStreamSummary],
    requested: Option<u32>,
) -> Option<AudioStreamSummary> {
    match requested {
        None => streams
            .iter()
            .find(|s| s.is_default)
            .or_else(|| streams.first())
            .cloned(),
        Some(idx) => streams.iter().find(|s| s.index == idx).cloned(),
    }
}

fn random_session_id() -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut raw = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut raw);
    let mut out = String::with_capacity(24);
    for b in raw {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
