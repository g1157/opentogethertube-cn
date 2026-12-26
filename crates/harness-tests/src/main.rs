use std::collections::HashMap;

use harness::{Client, Monolith, TestRunner, WebsocketSender};
use ott_balancer_protocol::{client::*, monolith::MsgB2M};
use test_context::test_context;

mod connection;
mod routing;
mod state;

#[macro_use]
extern crate harness;

#[test_context(TestRunner)]
#[tokio::test]
async fn sample_test(ctx: &mut TestRunner) {
    let mut m = Monolith::new(ctx).await.unwrap();
    println!("monolith port: {}", m.balancer_port());
    assert_ne!(m.balancer_port(), 0);
    m.show().await;

    let mut c = Client::new(ctx).unwrap();
    c.join("foo").await;

    m_wait_until_msg_matching!(m, MsgB2M::Join(_));

    let recvd = m.collect_recv();
    let msg_count = recvd.len();
    assert!(msg_count > 0);

    assert!(c.connected());
    let msg = ClientMessageOther {
        action: "chat".to_owned(),
        extra: HashMap::from([("message".to_owned(), "hello".into())]),
    };
    c.send(msg).await;

    m.wait_recv().await;
    let recvd = m.collect_recv();
    assert_eq!(recvd.len(), msg_count + 1);
}

/// Add and remove a monolith a bunch of times to make sure that monolith discovery works.
#[test_context(TestRunner)]
#[tokio::test]
async fn discovery_add_remove(ctx: &mut TestRunner) {
    let mut m = Monolith::new(ctx).await.unwrap();
    println!("monolith port: {}", m.balancer_port());
    assert_ne!(m.balancer_port(), 0);

    for _ in 0..10 {
        m.show().await;
        assert!(m.connected());
        m.hide().await;
        assert!(!m.connected());
    }
}

#[test_context(TestRunner)]
#[tokio::test]
async fn sample_http(ctx: &mut TestRunner) {
    let mut m = Monolith::new(ctx).await.unwrap();
    println!(
        "monolith port: {} http: {}",
        m.balancer_port(),
        m.http_port()
    );
    m.show().await;

    // show() returns once the monolith handshake starts, but the balancer may not have
    // registered the monolith for routing yet. Retry briefly to avoid a startup race.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        let response = reqwest::get(ctx.http_url("/"))
            .await
            .expect("http request failed");
        if response.status().is_success() {
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "bad http status: {}",
            response.status()
        );
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }
}

fn main() {}
