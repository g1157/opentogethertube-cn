use std::time::{Duration, Instant};

use futures_util::{SinkExt, StreamExt};
use once_cell::sync::Lazy;
use prometheus::{
    register_histogram, register_int_counter, register_int_counter_vec, Histogram, IntCounter,
    IntCounterVec,
};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::sync::broadcast::error::{RecvError, TryRecvError};
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::protocol::CloseFrame;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::WebSocketStream;
use tracing::{debug, error, info, trace, warn};
use uuid::Uuid;

use crate::messages::*;
use crate::{balancer::BalancerLink, connection::BALANCER_ID};
use ott_balancer_protocol::{client::*, *};
use ott_common::websocket::HyperWebsocket;

#[derive(Clone, Debug)]
pub struct ClientSendHandle {
    client_id: ClientId,
    unicast_tx: tokio::sync::mpsc::Sender<SocketMessage>,
}

impl ClientSendHandle {
    pub fn client_id(&self) -> ClientId {
        self.client_id
    }

    pub async fn send(&self, msg: impl Into<SocketMessage>) -> anyhow::Result<()> {
        let timer = HISTOGRAM_CLIENT_SEND_SECONDS.start_timer();
        let result = self
            .unicast_tx
            .send_timeout(msg.into(), Duration::from_secs(2))
            .await;
        timer.observe_duration();
        if result.is_err() {
            COUNTER_CLIENT_SEND_ERRORS.inc();
        }
        result?;

        Ok(())
    }
}

pub struct UnauthorizedClient {
    pub id: ClientId,
    pub room: RoomName,
    pub edge_region: Region,
    pub reconnect: bool,
}

impl UnauthorizedClient {
    pub fn into_new_client(self, token: String) -> NewClient {
        NewClient {
            id: self.id,
            room: self.room,
            edge_region: self.edge_region,
            token,
            reconnect: self.reconnect,
        }
    }
}

/// Represents a client websocket connection's context. Used by [`crate::Balancer`] to make a [`BalancerClient`].
#[derive(Debug, Clone)]
pub struct NewClient {
    pub id: ClientId,
    pub room: RoomName,
    pub edge_region: Region,
    pub token: String,
    pub reconnect: bool,
}

#[derive(Debug)]
pub struct ClientLink {
    id: ClientId,
    /// Messages to send to the Room this client is in.
    room_tx: tokio::sync::mpsc::Sender<Context<ClientId, SocketMessage>>,
    /// Messages sent by the Balancer that need to be sent to all clients in the same room as this client.
    broadcast_rx: tokio::sync::broadcast::Receiver<SocketMessage>,
    /// Messages sent by the Balancer that need to be sent to this client.
    unicast_rx: tokio::sync::mpsc::Receiver<SocketMessage>,
}

impl ClientLink {
    pub fn new(
        id: ClientId,
        room_tx: tokio::sync::mpsc::Sender<Context<ClientId, SocketMessage>>,
        broadcast_rx: tokio::sync::broadcast::Receiver<SocketMessage>,
        unicast_rx: tokio::sync::mpsc::Receiver<SocketMessage>,
    ) -> Self {
        Self {
            id,
            room_tx,
            broadcast_rx,
            unicast_rx,
        }
    }

    /// Receive the next message from the Balancer that needs to be sent to this client.
    pub async fn outbound_recv(&mut self) -> Result<SocketMessage, RecvError> {
        let msg = tokio::select! {
            _ = self.room_tx.closed() => {
                return Err(RecvError::Closed);
            }
            msg = self.unicast_rx.recv() => {
                match msg {
                    Some(msg) => Ok(msg),
                    None => return Err(RecvError::Closed),
                }
            }
            msg = self.broadcast_rx.recv() => {
                msg
            }
        }?;

        Ok(msg)
    }

    pub fn outbound_try_recv(&mut self) -> Result<SocketMessage, TryRecvError> {
        if self.room_tx.is_closed() {
            return Err(TryRecvError::Closed);
        }

        match self.unicast_rx.try_recv() {
            Ok(msg) => return Ok(msg),
            Err(tokio::sync::mpsc::error::TryRecvError::Disconnected) => {
                return Err(TryRecvError::Closed)
            }
            Err(_) => {}
        }

        self.broadcast_rx.try_recv()
    }

    /// Send a message to the Room this client is in via the Balancer
    pub async fn inbound_send(&mut self, msg: impl Into<SocketMessage>) -> anyhow::Result<()> {
        self.room_tx.send(Context::new(self.id, msg.into())).await?;

        Ok(())
    }
}

#[derive(Debug)]
pub struct BalancerClient {
    pub id: ClientId,
    pub room: RoomName,
    pub edge_region: Region,
    pub token: String,
    pub reconnect: bool,
    pub monolith_id: Option<MonolithId>,
    /// The Sender used to send outbound messages to this client.
    unicast_tx: tokio::sync::mpsc::Sender<SocketMessage>,
}

impl BalancerClient {
    pub fn new(
        new_client: NewClient,
        unicast_tx: tokio::sync::mpsc::Sender<SocketMessage>,
    ) -> Self {
        Self {
            id: new_client.id,
            room: new_client.room,
            edge_region: new_client.edge_region,
            token: new_client.token,
            reconnect: new_client.reconnect,
            monolith_id: None,
            unicast_tx,
        }
    }

    pub async fn send(&self, msg: impl Into<SocketMessage>) -> anyhow::Result<()> {
        self.send_handle().send(msg).await
    }

    pub fn send_handle(&self) -> ClientSendHandle {
        ClientSendHandle {
            client_id: self.id,
            unicast_tx: self.unicast_tx.clone(),
        }
    }
}

#[tracing::instrument(skip(balancer, ws), fields(client_id))]
pub async fn client_entry<'r>(
    room_name: RoomName,
    ws: HyperWebsocket,
    balancer: BalancerLink,
    edge_region: Region,
    reconnect: bool,
) -> anyhow::Result<()> {
    trace!("websocket connection received");
    let mut stream = ws.await?;

    let client_id = Uuid::new_v4().into();
    let client = UnauthorizedClient {
        id: client_id,
        room: room_name.clone(),
        edge_region,
        reconnect,
    };
    tracing::Span::current()
        .record("client_id", client_id.to_string())
        .record("edge_region", client.edge_region.to_string());
    info!("client connected");

    let auth_deadline = tokio::time::Instant::now() + Duration::from_secs(20);
    let auth_text = loop {
        let remaining = auth_deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            close(
                &mut stream,
                CloseFrame {
                    code: CloseCode::Library(4004),
                    reason: "did not send auth token".into(),
                },
            )
            .await?;
            return Ok(());
        }
        let result = tokio::time::timeout(remaining, stream.next()).await;
        match result {
            Ok(Some(Ok(Message::Ping(ping)))) => {
                if stream.send(Message::Pong(ping)).await.is_err() {
                    return Ok(());
                }
                continue;
            }
            Ok(Some(Ok(Message::Pong(_)))) => continue,
            Ok(Some(Ok(Message::Text(text)))) => break text,
            Ok(Some(Ok(Message::Close(_)))) | Ok(None) => return Ok(()),
            _ => {
                close(
                    &mut stream,
                    CloseFrame {
                        code: CloseCode::Library(4004),
                        reason: "did not send auth token".into(),
                    },
                )
                .await?;
                return Ok(());
            }
        }
    };

    let jd = &mut serde_json::Deserializer::from_str(&auth_text);
    let message: ClientMessage = match serde_path_to_error::deserialize(jd) {
        Ok(msg) => msg,
        Err(err) => {
            warn!("failed to deserialize client message: {:?}", err);
            close(
                &mut stream,
                CloseFrame {
                    code: CloseCode::Protocol,
                    reason: "failed to deserialize message".into(),
                },
            )
            .await?;
            return Ok(());
        }
    };

    let mut client_link = match message {
        ClientMessage::Auth(message) => {
            let Some(token) = message
                .token
                .map(|t| t.trim().to_owned())
                .filter(|t| !t.is_empty())
            else {
                debug!("empty or null auth token");
                close(
                    &mut stream,
                    CloseFrame {
                        code: CloseCode::Library(4004),
                        reason: "did not send auth token".into(),
                    },
                )
                .await?;
                return Ok(());
            };
            debug!("client authenticated, handing off to balancer");
            let client = client.into_new_client(token);
            let Ok(rx) = balancer.send_client(client).await else {
                error!("failed to send client to balancer");
                close(
                    &mut stream,
                    CloseFrame {
                        code: CloseCode::Library(4000),
                        reason: "failed to send client to balancer".into(),
                    },
                )
                .await?;
                return Ok(());
            };
            rx
        }
        _ => {
            debug!("did not send auth token");
            close(
                &mut stream,
                CloseFrame {
                    code: CloseCode::Library(4004),
                    reason: "did not send auth token".into(),
                },
            )
            .await?;
            return Ok(());
        }
    };

    let mut already_sent_close = false;
    let mut edge_pong_bucket = TokenBucket::new(EDGE_PONG_BURST_CAPACITY);
    let mut message_budget = MessageBudget::new();
    let mut heartbeat = tokio::time::interval(Duration::from_secs(10));
    heartbeat.tick().await;
    let mut is_alive = true;
    loop {
        tokio::select! {
            _ = heartbeat.tick() => {
                if !is_alive {
                    warn!(client_id = %client_id, "client missed websocket pong heartbeat; disconnecting");
                    break;
                }
                is_alive = false;
                if let Err(err) = stream.send(Message::Ping(Vec::new())).await {
                    debug!("Error sending heartbeat ping to client: {:?}", err);
                    break;
                }
            }

            msg = client_link.outbound_recv() => {
                match msg {
                    Ok(SocketMessage::Message(msg)) => {
                        debug!(event = "ws", balancer_id = %*BALANCER_ID,  node_id = %client_id, room = %room_name, direction = "tx");

                        let mut close_code = None;
                        if let Message::Close(Some(frame)) = &msg {
                            close_code = Some(frame.code);
                        }
                        if let Err(err) = stream.send(msg).await {
                            error!("Error sending ws message to client: {:?}", err);
                            break;
                        }
                        if let Some(frame) = close_code {
                            already_sent_close = true;
                            COUNTER_WS_CLOSE_CODES
                                .with_label_values(&[&frame.to_string()])
                                .inc();
                            break;
                        }
                    }
                    Err(RecvError::Closed) => {
                        debug!("Client outbound stream ended");
                        break;
                    }
                    Err(RecvError::Lagged(_)) => {
                        error!("Client outbound stream lagged");
                        break;
                    }
                    _ => {
                        break;
                    }
                }
            }

            Some(msg) = stream.next() => {
                if let Ok(msg) = msg {
                    is_alive = true;
                    match &msg {
                        Message::Ping(ping) => {
                            if let Err(err) = stream.send(Message::Pong(ping.clone())).await {
                                error!("Error sending pong to client: {:?}", err);
                                break;
                            }
                            continue;
                        }
                        Message::Pong(_) => continue,
                        Message::Binary(_) => {
                            let _ = close(
                                &mut stream,
                                CloseFrame {
                                    code: CloseCode::Unsupported,
                                    reason: "binary frames not supported".into(),
                                },
                            )
                            .await;
                            already_sent_close = true;
                            break;
                        }
                        _ => {}
                    }

                    // Enforce the per-connection message budget at the edge so a flooding
                    // socket never reaches the monolith. Mirrors `server/clientmanager.ts`:
                    // 40 general messages (10/s refill) and a separate 5-message chat bucket
                    // (0.5/s refill) keyed on numeric `RoomRequestType.ChatRequest` (11).
                    if let Message::Text(ref text) = msg {
                        let is_chat = is_chat_message(text);
                        if !message_budget.consume(is_chat) {
                            COUNTER_RATE_LIMITED.inc();
                            let error = Message::Text(TOO_MANY_REQUESTS_MESSAGE.to_owned());
                            if let Err(err) = stream.send(error).await {
                                error!("Error sending rate-limit error to client: {:?}", err);
                                break;
                            }
                            continue;
                        }

                        // Answer application-level latency probes (`{"action":"ping","t0":...}`) right at
                        // the Rust edge (allowing the 4-probe join burst, 1/s steady-state) and drop
                        // excess probes at the edge rather than forwarding them to Node.
                        match try_edge_pong(text, &mut edge_pong_bucket) {
                            EdgePongAction::Reply(pong_payload) => {
                                if let Err(err) = stream.send(Message::Text(pong_payload)).await {
                                    error!("Error sending edge pong to client: {:?}", err);
                                    break;
                                }
                                continue;
                            }
                            EdgePongAction::Drop => continue,
                            EdgePongAction::NotPing => {}
                        }
                    }

                    debug!(event = "ws", balancer_id = %*BALANCER_ID,  node_id = %client_id, room = %room_name, direction = "rx");
                    if let Err(err) = client_link.inbound_send(msg).await {
                        error!("Error sending client message to balancer: {:?}", err);
                        break;
                    }
                } else {
                    debug!("Client inbound websocket stream ended");
                    break;
                }
            }

            else => {
                debug!("Client websocket stream ended");
                break;
            }
        }
    }

    // Drain any remaining messages from the client link, because it might include a Close message.
    while let Ok(SocketMessage::Message(msg)) = client_link.outbound_try_recv() {
        let mut close_code = None;
        if let Message::Close(Some(frame)) = &msg {
            close_code = Some(frame.code);
        }
        if let Err(err) = stream.send(msg).await {
            error!("Error sending ws message to client: {:?}", err);
            break;
        }
        if let Some(frame) = close_code {
            already_sent_close = true;
            COUNTER_WS_CLOSE_CODES
                .with_label_values(&[&frame.to_string()])
                .inc();
            break;
        }
    }

    info!("ending client connection");
    // Always notify the monolith so it can drop this client and the balancer can release
    // its context entry. This also runs after a monolith-initiated Kick close frame,
    // where the stream close was already sent outbound.
    if !client_link.room_tx.is_closed() {
        client_link
            .room_tx
            .send(Context::new(
                client_id,
                SocketMessage::Message(Message::Close(Some(CloseFrame {
                    code: CloseCode::Normal,
                    reason: "client connection ended".into(),
                }))),
            ))
            .await?;
    }

    if !already_sent_close {
        close(
            &mut stream,
            CloseFrame {
                code: CloseCode::Normal,
                reason: "client connection ended".into(),
            },
        )
        .await?;
    }

    Ok(())
}

async fn close<S>(stream: &mut WebSocketStream<S>, frame: CloseFrame<'static>) -> anyhow::Result<()>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let code = frame.code;
    stream.send(Message::Close(Some(frame))).await?;
    COUNTER_WS_CLOSE_CODES
        .with_label_values(&[&code.to_string()])
        .inc();
    Ok(())
}

const MESSAGE_BUCKET_CAPACITY: f64 = 40.0;
const MESSAGE_BUCKET_REFILL_PER_SEC: f64 = 10.0;
const CHAT_BUCKET_CAPACITY: f64 = 5.0;
const CHAT_BUCKET_REFILL_PER_SEC: f64 = 0.5;
const EDGE_PONG_BURST_CAPACITY: f64 = 4.0;
const EDGE_PONG_REFILL_PER_SEC: f64 = 1.0;
const CHAT_REQUEST_TYPE: u64 = 11;
const TOO_MANY_REQUESTS_MESSAGE: &str =
    r#"{"action":"error","name":"TooManyRequests","message":"Too many requests. Slow down."}"#;

struct TokenBucket {
    tokens: f64,
    updated_at: Instant,
}

impl TokenBucket {
    fn new(capacity: f64) -> Self {
        Self {
            tokens: capacity,
            updated_at: Instant::now(),
        }
    }

    fn take_at(&mut self, now: Instant, capacity: f64, refill_per_sec: f64) -> bool {
        let elapsed_sec = now.saturating_duration_since(self.updated_at).as_secs_f64();
        self.tokens = (self.tokens + elapsed_sec * refill_per_sec).min(capacity);
        self.updated_at = now;
        if self.tokens < 1.0 {
            return false;
        }
        self.tokens -= 1.0;
        true
    }
}

struct MessageBudget {
    general: TokenBucket,
    chat: TokenBucket,
}

impl MessageBudget {
    fn new() -> Self {
        Self {
            general: TokenBucket::new(MESSAGE_BUCKET_CAPACITY),
            chat: TokenBucket::new(CHAT_BUCKET_CAPACITY),
        }
    }

    /// Returns false when the connection is over its message budget.
    fn consume(&mut self, is_chat: bool) -> bool {
        self.consume_at(Instant::now(), is_chat)
    }

    fn consume_at(&mut self, now: Instant, is_chat: bool) -> bool {
        if !self
            .general
            .take_at(now, MESSAGE_BUCKET_CAPACITY, MESSAGE_BUCKET_REFILL_PER_SEC)
        {
            return false;
        }
        if is_chat {
            return self
                .chat
                .take_at(now, CHAT_BUCKET_CAPACITY, CHAT_BUCKET_REFILL_PER_SEC);
        }
        true
    }
}

/// True when the text frame is a room chat request (numeric `RoomRequestType.ChatRequest`).
fn is_chat_message(text: &str) -> bool {
    if text.len() > 256 * 1024 {
        return false;
    }
    let Ok(value) = serde_json::from_str::<serde_json::Value>(text) else {
        return false;
    };
    value.get("action").and_then(|v| v.as_str()) == Some("req")
        && value
            .get("request")
            .and_then(|request| request.get("type"))
            .and_then(|kind| kind.as_u64())
            == Some(CHAT_REQUEST_TYPE)
}

#[derive(Debug, PartialEq, Eq)]
enum EdgePongAction {
    Reply(String),
    Drop,
    NotPing,
}

/// Fast-path edge responder for client latency probes (`{"action":"ping","t0":123456}`).
/// Allows the client's 4-probe join calibration burst, then refills at 1/s and drops excess
/// probes at the edge rather than leaking them to Node.
fn try_edge_pong(text: &str, bucket: &mut TokenBucket) -> EdgePongAction {
    if text.len() > 256 {
        return EdgePongAction::NotPing;
    }
    let Ok(val) = serde_json::from_str::<serde_json::Value>(text) else {
        return EdgePongAction::NotPing;
    };
    if val.get("action").and_then(|v| v.as_str()) != Some("ping") {
        return EdgePongAction::NotPing;
    }
    let Some(t0) = val.get("t0").and_then(|v| v.as_f64()) else {
        return EdgePongAction::NotPing;
    };
    if !t0.is_finite() {
        return EdgePongAction::NotPing;
    }
    if !bucket.take_at(
        Instant::now(),
        EDGE_PONG_BURST_CAPACITY,
        EDGE_PONG_REFILL_PER_SEC,
    ) {
        return EdgePongAction::Drop;
    }
    let server_time = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    EdgePongAction::Reply(
        serde_json::json!({
            "action": "pong",
            "t0": t0,
            "serverTime": server_time,
        })
        .to_string(),
    )
}

static COUNTER_RATE_LIMITED: Lazy<IntCounter> = Lazy::new(|| {
    register_int_counter!(
        "balancer_client_rate_limited_total",
        "Count of client messages rejected by the edge message budget"
    )
    .unwrap()
});

static COUNTER_WS_CLOSE_CODES: Lazy<IntCounterVec> = Lazy::new(|| {
    register_int_counter_vec!(
        "balancer_client_websocket_close_codes",
        "Count of client websocket close codes",
        &["code"]
    )
    .unwrap()
});

static COUNTER_CLIENT_SEND_ERRORS: Lazy<IntCounter> = Lazy::new(|| {
    register_int_counter!(
        "balancer_client_send_errors_total",
        "Count of balancer-to-client send errors"
    )
    .unwrap()
});

static HISTOGRAM_CLIENT_SEND_SECONDS: Lazy<Histogram> = Lazy::new(|| {
    register_histogram!(
        "balancer_client_send_seconds",
        "Balancer-to-client send latency in seconds"
    )
    .unwrap()
});

#[cfg(test)]
mod test {
    use super::*;

    #[test]
    fn token_bucket_enforces_capacity_and_refills_linearly() {
        let start = Instant::now();
        let mut bucket = TokenBucket::new(2.0);
        bucket.updated_at = start;

        assert!(bucket.take_at(start, 2.0, 1.0));
        assert!(bucket.take_at(start, 2.0, 1.0));
        assert!(!bucket.take_at(start, 2.0, 1.0));

        // Half a second refills half a token, which still is not enough.
        let half = start + Duration::from_millis(500);
        assert!(!bucket.take_at(half, 2.0, 1.0));

        // One more second crosses the token threshold.
        let full = start + Duration::from_secs(1);
        assert!(bucket.take_at(full, 2.0, 1.0));
        assert!(!bucket.take_at(full, 2.0, 1.0));

        // Refill never exceeds capacity even after a long idle period.
        let later = start + Duration::from_secs(60);
        assert!(bucket.take_at(later, 2.0, 1.0));
        assert!(bucket.take_at(later, 2.0, 1.0));
        assert!(!bucket.take_at(later, 2.0, 1.0));
    }

    #[test]
    fn message_budget_matches_monolith_general_and_chat_limits() {
        let start = Instant::now();
        let mut budget = MessageBudget::new();
        budget.general.updated_at = start;
        budget.chat.updated_at = start;

        for _ in 0..MESSAGE_BUCKET_CAPACITY as usize {
            assert!(budget.consume_at(start, false));
        }
        assert!(!budget.consume_at(start, false));

        // After one second the general bucket has ten tokens available again.
        let after_second = start + Duration::from_secs(1);
        for _ in 0..MESSAGE_BUCKET_REFILL_PER_SEC as usize {
            assert!(budget.consume_at(after_second, false));
        }
        assert!(!budget.consume_at(after_second, false));
    }

    #[test]
    fn message_budget_chat_bucket_is_independent_but_spends_general_token() {
        let start = Instant::now();
        let mut budget = MessageBudget::new();
        budget.general.updated_at = start;
        budget.chat.updated_at = start;

        for _ in 0..CHAT_BUCKET_CAPACITY as usize {
            assert!(budget.consume_at(start, true));
        }
        assert!(!budget.consume_at(start, true));
        // The rejected chat attempt still consumed one general token, matching Node.
        assert_eq!(
            budget.general.tokens,
            MESSAGE_BUCKET_CAPACITY - CHAT_BUCKET_CAPACITY - 1.0
        );
        // Non-chat requests are unaffected by the exhausted chat bucket.
        assert!(budget.consume_at(start, false));

        // Chat refills at 0.5/s: one token after two seconds.
        let after_two = start + Duration::from_secs(2);
        assert!(budget.consume_at(after_two, true));
        assert!(!budget.consume_at(after_two, true));
    }

    #[test]
    fn chat_request_detection_uses_numeric_request_type() {
        assert!(is_chat_message(
            r#"{"action":"req","request":{"type":11,"text":"hello"}}"#
        ));
        assert!(!is_chat_message(
            r#"{"action":"req","request":{"type":10,"text":"hello"}}"#
        ));
        assert!(!is_chat_message(
            r#"{"action":"req","request":{"type":"11"}}"#
        ));
        assert!(!is_chat_message(
            r#"{"action":"req","request":{"text":"ChatRequest"}}"#
        ));
        assert!(!is_chat_message(r#"{"action":"status"}"#));
        assert!(!is_chat_message(r#"{"action":"req""#));
        assert!(!is_chat_message(&"x".repeat(256 * 1024 + 1)));
    }

    #[test]
    fn edge_pong_allows_join_burst_drops_excess_and_ignores_malformed_probes() {
        let mut bucket = TokenBucket::new(EDGE_PONG_BURST_CAPACITY);
        for i in 0..4 {
            let payload = format!(r#"{{"action":"ping","t0":{}}}"#, 123.5 + i as f64);
            match try_edge_pong(&payload, &mut bucket) {
                EdgePongAction::Reply(pong) => {
                    let parsed: serde_json::Value = serde_json::from_str(&pong).expect("pong json");
                    assert_eq!(parsed["action"], "pong");
                    assert!(parsed["serverTime"].as_u64().is_some());
                }
                other => panic!("expected Reply for burst probe {i}, got {other:?}"),
            }
        }

        // 5th rapid probe is dropped at the edge (not forwarded to Node).
        assert_eq!(
            try_edge_pong(r#"{"action":"ping","t0":128}"#, &mut bucket),
            EdgePongAction::Drop
        );
        assert_eq!(
            try_edge_pong(r#"{"action":"status"}"#, &mut bucket),
            EdgePongAction::NotPing
        );
        assert_eq!(
            try_edge_pong(r#"{"action":"ping"}"#, &mut bucket),
            EdgePongAction::NotPing
        );
        assert_eq!(
            try_edge_pong(r#"{"action":"ping","t0":"124"}"#, &mut bucket),
            EdgePongAction::NotPing
        );
        assert_eq!(
            try_edge_pong("not json ping", &mut bucket),
            EdgePongAction::NotPing
        );
        // Unicode-escaped chat requests must still be classified as chat.
        assert!(is_chat_message(
            r#"{"action":"\u0072eq","request":{"type":11,"text":"hi"}}"#
        ));
    }
}
