use std::{collections::HashMap, sync::Arc, time::Duration};

use futures_util::{future::join_all, StreamExt};
use once_cell::sync::Lazy;
use ott_balancer_protocol::{collector::BalancerState, RoomName};
use ott_common::discovery::{ConnectionConfig, ServiceDiscoveryMsg};
use serde::Deserialize;
use tokio::sync::Mutex;
use tracing::{debug, error, info, warn};
use tungstenite::handshake::client::{generate_key, Request};
use uuid::Uuid;

use crate::SystemState;

pub static CURRENT_STATE: Lazy<Arc<Mutex<SystemState>>> =
    Lazy::new(|| Arc::new(Mutex::new(SystemState(vec![]))));

pub struct Collector {
    discovery_rx: tokio::sync::mpsc::Receiver<ServiceDiscoveryMsg>,
    events_tx: tokio::sync::mpsc::Sender<String>,
    interval: tokio::time::Duration,
    client: reqwest::Client,
    balancers: Vec<ConnectionConfig>,
    stream_tasks: HashMap<ConnectionConfig, tokio::task::JoinHandle<anyhow::Result<()>>>,
    balancer_api_key: String,
}

impl Collector {
    pub fn new(
        discovery_rx: tokio::sync::mpsc::Receiver<ServiceDiscoveryMsg>,
        events_tx: tokio::sync::mpsc::Sender<String>,
        interval: tokio::time::Duration,
        balancer_api_key: impl ToOwned<Owned = String>,
    ) -> Self {
        Self {
            discovery_rx,
            events_tx,
            interval,
            client: reqwest::Client::new(),
            balancers: Default::default(),
            stream_tasks: Default::default(),
            balancer_api_key: balancer_api_key.to_owned(),
        }
    }

    #[must_use]
    pub fn spawn(mut self) -> tokio::task::JoinHandle<()> {
        tokio::spawn(async move {
            self.run().await;
            warn!("Collector task ended");
        })
    }

    pub async fn run(&mut self) {
        let mut ticker = tokio::time::interval(self.interval);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        ticker.reset();
        loop {
            tokio::select! {
                _ = ticker.tick() => {
                    let new_state = match self.collect().await {
                        Ok(new_state) => new_state,
                        Err(err) => {
                            error!("Unexpected error collecting system state: {}", err);
                            continue;
                        }
                    };
                    let mut current = CURRENT_STATE.lock().await;
                    *current = new_state;
                }
                msg = self.discovery_rx.recv() => {
                    match msg {
                        Some(msg) => self.handle_discovery(msg),
                        None => break,
                    }
                }
            }
        }
        for (_, task) in self.stream_tasks.drain() {
            task.abort();
        }
    }

    pub fn handle_discovery(&mut self, msg: ServiceDiscoveryMsg) {
        debug!(
            "Balancer discovery: {} added, {} removed",
            msg.added.len(),
            msg.removed.len()
        );
        for conf in &msg.removed {
            if let Some(task) = self.stream_tasks.remove(conf) {
                task.abort();
            }
        }
        self.balancers.retain(|conf| !msg.removed.contains(conf));
        for conf in msg.added {
            if !self.balancers.contains(&conf) {
                self.balancers.push(conf);
            }
        }
    }

    async fn fetch_balancer_state(
        client: reqwest::Client,
        conf: ConnectionConfig,
        api_key: String,
    ) -> Option<BalancerState> {
        let mut url = conf.uri();
        url.set_path("/api/state");
        url.set_scheme("http").expect("scheme should be valid");

        let resp = match client
            .get(url)
            .header("Authorization", format!("Bearer {}", api_key))
            .timeout(Duration::from_secs(3))
            .send()
            .await
        {
            Ok(resp) => resp,
            Err(err) => {
                error!("Failed to connect to balancer {:?}: {}", &conf, err);
                return None;
            }
        };
        if !resp.status().is_success() {
            error!(
                "Failed to fetch state from {:?}: HTTP {}",
                &conf,
                resp.status()
            );
            return None;
        }
        match resp.json::<BalancerState>().await {
            Ok(state) => Some(state),
            Err(err) => {
                error!("Failed to decode state from {:?}: {}", &conf, err);
                None
            }
        }
    }

    pub async fn collect(&mut self) -> anyhow::Result<SystemState> {
        info!("Collecting system state");
        let fetches = self.balancers.iter().cloned().map(|conf| {
            Self::fetch_balancer_state(self.client.clone(), conf, self.balancer_api_key.clone())
        });
        let states: Vec<BalancerState> = join_all(fetches).await.into_iter().flatten().collect();
        info!("Collected state from {} balancers", states.len());

        // cleanup stream tasks that have finished or belong to removed balancers before spawning
        self.stream_tasks
            .retain(|conf, task| self.balancers.contains(conf) && !task.is_finished());

        // start stream tasks for new or disconnected balancers
        for conf in &self.balancers {
            if self.stream_tasks.contains_key(conf) {
                continue;
            }
            debug!("Starting stream from balancer: {:?}", &conf);
            let _conf = conf.clone();
            let events_tx = self.events_tx.clone();
            let _balancer_api_key = self.balancer_api_key.clone();
            let task = tokio::spawn(async move {
                let result =
                    Self::start_stream_events_from_balancer(_conf, events_tx, _balancer_api_key)
                        .await;
                if let Err(err) = result {
                    error!("Event stream failed: {}", err);
                    return Err(err);
                }
                Ok(())
            });
            self.stream_tasks.insert(conf.clone(), task);
        }

        Ok(SystemState(states))
    }

    async fn start_stream_events_from_balancer(
        balancer: ConnectionConfig,
        events_tx: tokio::sync::mpsc::Sender<String>,
        balancer_api_key: impl ToOwned<Owned = String>,
    ) -> anyhow::Result<()> {
        info!("starting stream from balancer: {:?}", &balancer);
        let mut url = balancer.uri();
        url.set_path("/api/state/stream");
        let req = Request::builder()
            .uri(url.to_string())
            .header("Host", url.host().expect("no host").to_string())
            .header("Connection", "Upgrade")
            .header("Upgrade", "websocket")
            .header("Sec-WebSocket-Version", "13")
            .header("Sec-WebSocket-Key", generate_key())
            .header(
                "Authorization",
                format!("Bearer {}", balancer_api_key.to_owned()),
            )
            .body(())?;
        let (mut ws, _) = tokio_tungstenite::connect_async(req).await?;

        while let Some(msg) = ws.next().await {
            match msg {
                Ok(msg) => {
                    if msg.is_close() {
                        break;
                    }
                    let msg = msg.to_string();
                    if !should_send(&msg) {
                        continue;
                    }
                    if let Err(err) = events_tx.try_send(msg) {
                        match err {
                            tokio::sync::mpsc::error::TrySendError::Full(_) => {
                                warn!("Event bus is full, dropping event");
                            }
                            tokio::sync::mpsc::error::TrySendError::Closed(_) => {
                                warn!("Event bus is closed, stopping stream");
                                break;
                            }
                        }
                    }
                }
                Err(_) => break,
            }
        }
        warn!("stream from balancer {:?} ended", &balancer);

        Ok(())
    }
}

fn should_send(event: &str) -> bool {
    serde_json::from_str::<Event>(event).is_ok()
}

#[derive(Debug, Deserialize)]
#[serde(tag = "event", rename_all = "lowercase")]
#[allow(dead_code)]
#[non_exhaustive]
enum Event {
    Ws(EventWebsocketMessage),
    Proxy(EventProxyRequest),
    Broadcast(EventBroadcast),
}

/// Indicates that a message was sent or received on a websocket connection to a balancer.
#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct EventWebsocketMessage {
    node_id: Uuid,
    direction: MsgDirection,
    room: Option<RoomName>,
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct EventProxyRequest {
    node_id: Uuid,
    direction: MsgDirection,
    room: Option<RoomName>,
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct EventBroadcast {
    node_id: String,
    direction: MsgDirection,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
enum MsgDirection {
    Tx,
    Rx,
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::uuid;

    #[test]
    fn test_deserialize_event_ws() {
        let event =
            r#"{"event":"ws","node_id":"f47ac10b-58cc-4372-a567-0e02b2c3d479", "direction": "tx"}"#;
        let event: Event = serde_json::from_str(event).unwrap();
        #[allow(unreachable_patterns)]
        match event {
            Event::Ws(EventWebsocketMessage { node_id, .. }) => {
                assert_eq!(node_id, uuid!("f47ac10b-58cc-4372-a567-0e02b2c3d479"));
            }
            _ => {
                panic!("unexpected event type: {:?}", event);
            }
        }
    }

    #[test]
    fn test_deserialize_event_ws2() {
        let event = r#"{"event":"ws","node_id":"f47ac10b-58cc-4372-a567-0e02b2c3d479", "room": "foo", "direction": "tx"}"#;
        let event: Event = serde_json::from_str(event).unwrap();
        #[allow(unreachable_patterns)]
        match event {
            Event::Ws(EventWebsocketMessage { node_id, room, .. }) => {
                assert_eq!(node_id, uuid!("f47ac10b-58cc-4372-a567-0e02b2c3d479"));
                assert_eq!(room, Some("foo".into()));
            }
            _ => {
                panic!("unexpected event type: {:?}", event);
            }
        }
    }

    #[test]
    fn test_deserialize_event_proxy() {
        let event = r#"{"event":"proxy","node_id":"f47ac10b-58cc-4372-a567-0e02b2c3d479", "direction": "tx"}"#;
        let event: Event = serde_json::from_str(event).unwrap();
        #[allow(unreachable_patterns)]
        match event {
            Event::Proxy(EventProxyRequest { node_id, .. }) => {
                assert_eq!(node_id, uuid!("f47ac10b-58cc-4372-a567-0e02b2c3d479"));
            }
            _ => {
                panic!("unexpected event type: {:?}", event);
            }
        }
    }

    #[test]
    fn test_deserialize_event_proxy2() {
        let event = r#"{"event":"proxy","node_id":"f47ac10b-58cc-4372-a567-0e02b2c3d479", "room": "foo", "direction": "tx"}"#;
        let event: Event = serde_json::from_str(event).unwrap();
        #[allow(unreachable_patterns)]
        match event {
            Event::Proxy(EventProxyRequest { node_id, room, .. }) => {
                assert_eq!(node_id, uuid!("f47ac10b-58cc-4372-a567-0e02b2c3d479"));
                assert_eq!(room, Some("foo".into()));
            }
            _ => {
                panic!("unexpected event type: {:?}", event);
            }
        }
    }

    #[test]
    fn test_deserialize_event_broadcast() {
        let event = r#"{"event":"broadcast","node_id":"foo", "direction": "tx"}"#;
        let event: Event = serde_json::from_str(event).unwrap();
        #[allow(unreachable_patterns)]
        match event {
            Event::Broadcast(EventBroadcast { node_id, .. }) => {
                assert_eq!(node_id, "foo");
            }
            _ => {
                panic!("unexpected event type: {:?}", event);
            }
        }
    }

    #[tokio::test]
    async fn test_collect_keeps_healthy_nodes_when_other_nodes_fail() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let healthy_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let healthy_addr = healthy_listener.local_addr().unwrap();
        let healthy_id = uuid!("f47ac10b-58cc-4372-a567-0e02b2c3d479");
        let body = serde_json::json!({
            "id": healthy_id,
            "region": "test",
            "monoliths": []
        })
        .to_string();
        let healthy_server = tokio::spawn(async move {
            if let Ok((mut stream, _)) = healthy_listener.accept().await {
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf).await;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(resp.as_bytes()).await;
            }
        });

        let bad_json_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let bad_json_addr = bad_json_listener.local_addr().unwrap();
        let bad_json_server = tokio::spawn(async move {
            if let Ok((mut stream, _)) = bad_json_listener.accept().await {
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf).await;
                let resp = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 7\r\nConnection: close\r\n\r\nnotjson";
                let _ = stream.write_all(resp.as_bytes()).await;
            }
        });

        // Bind and immediately drop to guarantee an unreachable port.
        let dead_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let dead_addr = dead_listener.local_addr().unwrap();
        drop(dead_listener);

        let (_discovery_tx, discovery_rx) = tokio::sync::mpsc::channel(2);
        let (events_tx, _events_rx) = tokio::sync::mpsc::channel(8);
        let mut collector = Collector::new(
            discovery_rx,
            events_tx,
            Duration::from_secs(5),
            "key".to_owned(),
        );
        collector.handle_discovery(ServiceDiscoveryMsg {
            added: vec![dead_addr.into(), bad_json_addr.into(), healthy_addr.into()],
            removed: vec![],
        });

        let result = collector.collect().await.expect("collect should succeed");
        assert_eq!(result.0.len(), 1);
        assert_eq!(result.0[0].id, healthy_id.into());

        // Removing a balancer aborts and clears its stream task.
        collector.handle_discovery(ServiceDiscoveryMsg {
            added: vec![],
            removed: vec![healthy_addr.into(), bad_json_addr.into(), dead_addr.into()],
        });
        assert!(collector.stream_tasks.is_empty());
        assert!(collector.balancers.is_empty());

        healthy_server.abort();
        bad_json_server.abort();
    }
}
