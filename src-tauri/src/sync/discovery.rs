use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tokio::net::UdpSocket as TokioUdpSocket;
use tokio::sync::oneshot;

use crate::security;

use super::SharedServerRuntime;
use super::protocol::{BeaconPacket, DiscoveredEntry, DiscoveredPeer};

pub(super) const DISCOVERY_UDP_PORT: u16 = 47822;
pub(super) const DISCOVERY_MAGIC: &str = "BODO_CONNECT_V2";
pub(super) const DISCOVERY_PROBE: &str = "BODO_DISCOVER_V2";
pub(super) const PEER_TTL: Duration = Duration::from_secs(14);

pub(super) fn broadcast_targets(local_ip: Option<&str>) -> Vec<SocketAddr> {
    let mut targets = vec![SocketAddr::from(([255, 255, 255, 255], DISCOVERY_UDP_PORT))];
    if let Some(ip_str) = local_ip
        && let Ok(ip) = ip_str.parse::<Ipv4Addr>() {
            let octets = ip.octets();
            let subnet_bcast = Ipv4Addr::new(octets[0], octets[1], octets[2], 255);
            if subnet_bcast != Ipv4Addr::BROADCAST && !ip.is_loopback() {
                targets.push(SocketAddr::from((subnet_bcast, DISCOVERY_UDP_PORT)));
            }
        }
    targets
}

pub(super) fn send_udp_probe(local_ip: Option<&str>) {
    let Ok(sock) = UdpSocket::bind("0.0.0.0:0") else {
        return;
    };
    let _ = sock.set_broadcast(true);
    for target in broadcast_targets(local_ip) {
        let _ = sock.send_to(DISCOVERY_PROBE.as_bytes(), target);
    }
}

pub(super) async fn run_udp_discovery_loop(
    runtime: Arc<SharedServerRuntime>,
    mut shutdown_rx: oneshot::Receiver<()>,
) {
    let listener = match TokioUdpSocket::bind(("0.0.0.0", DISCOVERY_UDP_PORT)).await {
        Ok(sock) => {
            let _ = sock.set_broadcast(true);
            Some(sock)
        }
        Err(_) => match TokioUdpSocket::bind(("0.0.0.0", 0)).await {
            Ok(sock) => {
                let _ = sock.set_broadcast(true);
                Some(sock)
            }
            Err(_) => None,
        },
    };

    let Some(sock) = listener else {
        return;
    };

    let targets = broadcast_targets(Some(&runtime.ip));
    let mut tick = tokio::time::interval(Duration::from_millis(2600));
    let mut buf = [0u8; 2048];

    loop {
        tokio::select! {
            _ = &mut shutdown_rx => {
                break;
            }
            _ = tick.tick() => {
                let packet = runtime.build_beacon().await;
                if let Ok(bytes) = serde_json::to_vec(&packet) {
                    for target in &targets {
                        let _ = sock.send_to(&bytes, target).await;
                    }
                }
                // Evict stale entries
                let now = Instant::now();
                runtime.discovered.write().await.retain(|_, e| now.duration_since(e.seen_at) <= PEER_TTL);
            }
            recv = sock.recv_from(&mut buf) => {
                let Ok((n, src_addr)) = recv else {
                    continue;
                };
                let raw = &buf[..n];
                if raw == DISCOVERY_PROBE.as_bytes() {
                    let packet = runtime.build_beacon().await;
                    if let Ok(bytes) = serde_json::to_vec(&packet) {
                        let _ = sock.send_to(&bytes, src_addr).await;
                        for target in &targets {
                            let _ = sock.send_to(&bytes, target).await;
                        }
                    }
                    continue;
                }

                let Ok(beacon) = serde_json::from_slice::<BeaconPacket>(raw) else {
                    continue;
                };
                if beacon.magic != DISCOVERY_MAGIC || beacon.device_id == runtime.device_id {
                    continue;
                }

                let peer_ip = match src_addr.ip() {
                    IpAddr::V4(v4) if security::is_private_lan_ip(IpAddr::V4(v4)) && !v4.is_unspecified() => v4.to_string(),
                    _ => continue,
                };
                let now_ms = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);

                let peer = DiscoveredPeer {
                    device_id: beacon.device_id.clone(),
                    device_name: beacon.device_name,
                    os: beacon.os,
                    ip: peer_ip,
                    port: beacon.port,
                    now_playing_title: beacon.now_playing_title,
                    now_playing_artist: beacon.now_playing_artist,
                    is_playing: beacon.is_playing,
                    playlists_count: beacon.playlists_count,
                    likes_count: beacon.likes_count,
                    last_seen_ms: now_ms,
                };

                runtime.discovered.write().await.insert(
                    beacon.device_id,
                    DiscoveredEntry {
                        peer,
                        seen_at: Instant::now(),
                    },
                );
            }
        }
    }
}

