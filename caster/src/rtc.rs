use crate::capture::{run_capture_loop, CaptureConfig, CasterStats};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tokio::sync::{mpsc, Mutex};
use tokio_tungstenite::{connect_async, tungstenite::Message};
use webrtc::api::interceptor_registry::register_default_interceptors;
use webrtc::api::media_engine::{MediaEngine, MIME_TYPE_H264};
use webrtc::api::APIBuilder;
use webrtc::ice_transport::ice_candidate::RTCIceCandidateInit;
use webrtc::ice_transport::ice_server::RTCIceServer;
use webrtc::interceptor::registry::Registry;
use webrtc::peer_connection::configuration::RTCConfiguration;
use webrtc::peer_connection::peer_connection_state::RTCPeerConnectionState;
use webrtc::peer_connection::sdp::session_description::RTCSessionDescription;
use webrtc::peer_connection::RTCPeerConnection;
use webrtc::rtp_transceiver::rtp_codec::{RTCRtpCodecCapability, RTCRtpCodecParameters, RTPCodecType};
use webrtc::track::track_local::track_local_static_sample::TrackLocalStaticSample;
use webrtc::track::track_local::TrackLocal;

#[derive(Debug, Clone)]
pub struct SessionConfig {
    pub server_url: String,
    pub room_code: String,
    pub password: String,
    pub display_name: String,
    pub capture: CaptureConfig,
}

fn build_ws_url(cfg: &SessionConfig) -> String {
    let base = cfg.server_url.trim().trim_end_matches('/');
    let ws_base = if let Some(rest) = base.strip_prefix("https://") {
        format!("wss://{rest}")
    } else if let Some(rest) = base.strip_prefix("http://") {
        format!("ws://{rest}")
    } else if base.starts_with("ws://") || base.starts_with("wss://") {
        base.to_string()
    } else {
        format!("wss://{base}")
    };

    let code = urlencoding::encode(cfg.room_code.trim());
    let name = urlencoding::encode(cfg.display_name.trim());
    let avatar = urlencoding::encode("🎬");
    let mut url = format!("{ws_base}/ws/{code}?name={name}&avatar={avatar}");
    if !cfg.password.trim().is_empty() {
        let pw = urlencoding::encode(cfg.password.trim());
        url.push_str(&format!("&password={pw}"));
    }
    url
}

fn build_webrtc_api() -> Result<webrtc::api::API, String> {
    let mut m = MediaEngine::default();
    // Register H.264 Constrained Baseline (42e01f) so iOS Safari, Android, and PC Chrome all HW-decode at 60fps
    m.register_codec(
        RTCRtpCodecParameters {
            capability: RTCRtpCodecCapability {
                mime_type: MIME_TYPE_H264.to_owned(),
                clock_rate: 90000,
                channels: 0,
                sdp_fmtp_line: "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f".to_owned(),
                rtcp_feedback: vec![],
            },
            payload_type: 102,
            ..Default::default()
        },
        RTPCodecType::Video,
    )
    .map_err(|e| e.to_string())?;

    let mut registry = Registry::new();
    registry = register_default_interceptors(registry, &mut m).map_err(|e| e.to_string())?;
    Ok(APIBuilder::new()
        .with_media_engine(m)
        .with_interceptor_registry(registry)
        .build())
}

pub async fn run_caster_session(
    cfg: SessionConfig,
    stats: Arc<CasterStats>,
    stop_flag: Arc<AtomicBool>,
    log_tx: mpsc::UnboundedSender<String>,
) {
    stats.running.store(true, Ordering::Relaxed);
    stats.viewers.store(0, Ordering::Relaxed);

    let ws_url = build_ws_url(&cfg);
    let _ = log_tx.send(format!("Odaya bağlanılıyor: {} (#{})", cfg.server_url, cfg.room_code));

    let ws_stream = match connect_async(&ws_url).await {
        Ok((s, _)) => s,
        Err(e) => {
            let _ = log_tx.send(format!("WebSocket bağlantı hatası: {e}"));
            stats.running.store(false, Ordering::Relaxed);
            return;
        }
    };

    let api = match build_webrtc_api() {
        Ok(a) => Arc::new(a),
        Err(e) => {
            let _ = log_tx.send(format!("WebRTC motoru başlatılamadı: {e}"));
            stats.running.store(false, Ordering::Relaxed);
            return;
        }
    };

    // Single shared GPU-encoded video track fanned out to ALL viewers with 1x GPU encode!
    let video_track = Arc::new(TrackLocalStaticSample::new(
        RTCRtpCodecCapability {
            mime_type: MIME_TYPE_H264.to_owned(),
            ..Default::default()
        },
        "video".to_owned(),
        "mirawatch-caster".to_owned(),
    ));

    let (mut ws_write, mut ws_read) = ws_stream.split();
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<String>();

    let writer_task = tokio::spawn(async move {
        while let Some(txt) = out_rx.recv().await {
            if ws_write.send(Message::Text(txt.into())).await.is_err() {
                break;
            }
        }
    });

    // Spawn FFmpeg GPU capture loop
    let cap_track = video_track.clone();
    let cap_stats = stats.clone();
    let cap_stop = stop_flag.clone();
    let cap_log = log_tx.clone();
    let cap_cfg = cfg.capture.clone();
    let capture_task = tokio::spawn(async move {
        run_capture_loop(cap_cfg, cap_track, cap_stats, cap_stop, cap_log).await;
    });

    let peers: Arc<Mutex<HashMap<String, Arc<RTCPeerConnection>>>> =
        Arc::new(Mutex::new(HashMap::new()));

    // Keepalive ping every 5s
    let ping_tx = out_tx.clone();
    let ping_stop = stop_flag.clone();
    let ping_task = tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(5));
        loop {
            interval.tick().await;
            if ping_stop.load(Ordering::Relaxed) {
                break;
            }
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64;
            let _ = ping_tx.send(json!({ "type": "ping", "t0": now }).to_string());
        }
    });

    let mut stop_poll = tokio::time::interval(std::time::Duration::from_millis(200));

    loop {
        tokio::select! {
            _ = stop_poll.tick() => {
                if stop_flag.load(Ordering::Relaxed) {
                    let _ = out_tx.send(json!({ "type": "rtc_stop_stream" }).to_string());
                    let _ = log_tx.send("Yayın durduruldu.".into());
                    break;
                }
            }
            maybe_msg = ws_read.next() => {
                let Some(Ok(msg)) = maybe_msg else {
                    let _ = log_tx.send("Sunucu bağlantısı kapandı.".into());
                    break;
                };
                if let Message::Text(text) = msg {
                    if let Ok(v) = serde_json::from_str::<Value>(&text) {
                        let ev_type = v.get("type").and_then(|t| t.as_str()).unwrap_or("");
                        match ev_type {
                            "welcome" => {
                                let _ = log_tx.send("Odaya bağlandı! Yayın duyuruluyor...".into());
                                let title = format!(
                                    "MiraWatch Caster · {} {}fps",
                                    cfg.capture.encoder.short_tag(),
                                    cfg.capture.fps
                                );
                                let _ = out_tx.send(
                                    json!({
                                        "type": "rtc_announce_stream",
                                        "title": title,
                                        "has_audio": false
                                    })
                                    .to_string(),
                                );
                            }
                            "rtc_request_offer" => {
                                if let Some(viewer_id) = v.get("from_peer_id").and_then(|s| s.as_str()) {
                                    let viewer_id = viewer_id.to_string();
                                    let _ = log_tx.send(format!("Yeni izleyici bağlanıyor: {}", &viewer_id[..viewer_id.len().min(8)]));
                                    if let Ok(pc) = create_viewer_pc(
                                        &api,
                                        video_track.clone(),
                                        viewer_id.clone(),
                                        out_tx.clone(),
                                        peers.clone(),
                                        stats.clone(),
                                        log_tx.clone(),
                                    ).await {
                                        if let Ok(offer) = pc.create_offer(None).await {
                                            if pc.set_local_description(offer.clone()).await.is_ok() {
                                                let _ = out_tx.send(
                                                    json!({
                                                        "type": "rtc_offer",
                                                        "target_peer_id": viewer_id,
                                                        "sdp": { "type": "offer", "sdp": offer.sdp }
                                                    })
                                                    .to_string(),
                                                );
                                            }
                                        }
                                        let mut guard = peers.lock().await;
                                        guard.insert(viewer_id, pc);
                                        stats.viewers.store(guard.len() as u64, Ordering::Relaxed);
                                    }
                                }
                            }
                            "rtc_answer" => {
                                if let (Some(viewer_id), Some(sdp_obj)) = (
                                    v.get("from_peer_id").and_then(|s| s.as_str()),
                                    v.get("sdp"),
                                ) {
                                    if let Some(sdp_str) = sdp_obj.get("sdp").and_then(|s| s.as_str()) {
                                        let guard = peers.lock().await;
                                        if let Some(pc) = guard.get(viewer_id) {
                                            if let Ok(desc) = RTCSessionDescription::answer(sdp_str.to_string()) {
                                                let _ = pc.set_remote_description(desc).await;
                                            }
                                        }
                                    }
                                }
                            }
                            "rtc_ice" => {
                                if let (Some(viewer_id), Some(cand_val)) = (
                                    v.get("from_peer_id").and_then(|s| s.as_str()),
                                    v.get("candidate"),
                                ) {
                                    if let Some(cand_str) = cand_val.get("candidate").and_then(|s| s.as_str()) {
                                        let init = RTCIceCandidateInit {
                                            candidate: cand_str.to_string(),
                                            sdp_mid: cand_val.get("sdpMid").and_then(|s| s.as_str()).map(|s| s.to_string()),
                                            sdp_mline_index: cand_val.get("sdpMLineIndex").and_then(|n| n.as_u64()).map(|n| n as u16),
                                            username_fragment: None,
                                        };
                                        let guard = peers.lock().await;
                                        if let Some(pc) = guard.get(viewer_id) {
                                            let _ = pc.add_ice_candidate(init).await;
                                        }
                                    }
                                }
                            }
                            "peer_left" => {
                                if let Some(left_id) = v.get("peer_id").and_then(|s| s.as_str()) {
                                    let mut guard = peers.lock().await;
                                    if let Some(pc) = guard.remove(left_id) {
                                        let _ = pc.close().await;
                                    }
                                    stats.viewers.store(guard.len() as u64, Ordering::Relaxed);
                                }
                            }
                            "error" => {
                                let m = v.get("message").and_then(|s| s.as_str()).unwrap_or("Hata");
                                let readable = match m {
                                    "ROOM_NOT_FOUND" => "Oda bulunamadı! Kodu kontrol et.",
                                    "WRONG_PASSWORD" => "Oda şifresi yanlış!",
                                    other => other,
                                };
                                let _ = log_tx.send(format!("Hata: {readable}"));
                                if m == "ROOM_NOT_FOUND" || m == "WRONG_PASSWORD" {
                                    break;
                                }
                            }
                            _ => {}
                        }
                    }
                }
            }
        }
    }

    stop_flag.store(true, Ordering::Relaxed);
    capture_task.abort();
    ping_task.abort();
    {
        let mut guard = peers.lock().await;
        for (_, pc) in guard.drain() {
            let _ = pc.close().await;
        }
    }
    tokio::time::sleep(std::time::Duration::from_millis(120)).await;
    writer_task.abort();
    stats.viewers.store(0, Ordering::Relaxed);
    stats.fps.store(0, Ordering::Relaxed);
    stats.kbps.store(0, Ordering::Relaxed);
    stats.running.store(false, Ordering::Relaxed);
}

async fn create_viewer_pc(
    api: &Arc<webrtc::api::API>,
    video_track: Arc<TrackLocalStaticSample>,
    viewer_id: String,
    out_tx: mpsc::UnboundedSender<String>,
    peers: Arc<Mutex<HashMap<String, Arc<RTCPeerConnection>>>>,
    stats: Arc<CasterStats>,
    log_tx: mpsc::UnboundedSender<String>,
) -> Result<Arc<RTCPeerConnection>, String> {
    let config = RTCConfiguration {
        ice_servers: vec![
            RTCIceServer {
                urls: vec![
                    "stun:stun.l.google.com:19302".to_owned(),
                    "stun:stun.cloudflare.com:3478".to_owned(),
                ],
                ..Default::default()
            },
        ],
        ..Default::default()
    };

    let pc = Arc::new(
        api.new_peer_connection(config)
            .await
            .map_err(|e| e.to_string())?,
    );

    pc.add_track(Arc::clone(&video_track) as Arc<dyn TrackLocal + Send + Sync>)
        .await
        .map_err(|e| e.to_string())?;

    let ice_viewer = viewer_id.clone();
    let ice_tx = out_tx.clone();
    pc.on_ice_candidate(Box::new(move |cand| {
        let target = ice_viewer.clone();
        let tx = ice_tx.clone();
        Box::pin(async move {
            if let Some(c) = cand {
                if let Ok(json_cand) = c.to_json() {
                    let _ = tx.send(
                        json!({
                            "type": "rtc_ice",
                            "target_peer_id": target,
                            "candidate": {
                                "candidate": json_cand.candidate,
                                "sdpMid": json_cand.sdp_mid,
                                "sdpMLineIndex": json_cand.sdp_mline_index,
                            }
                        })
                        .to_string(),
                    );
                }
            }
        })
    }));

    let st_viewer = viewer_id.clone();
    pc.on_peer_connection_state_change(Box::new(move |state: RTCPeerConnectionState| {
        let vid = st_viewer.clone();
        let peers_c = peers.clone();
        let stats_c = stats.clone();
        let log_c = log_tx.clone();
        Box::pin(async move {
            match state {
                RTCPeerConnectionState::Connected => {
                    let _ = log_c.send(format!("İzleyici bağlandı (P2P aktif): {}", &vid[..vid.len().min(8)]));
                }
                RTCPeerConnectionState::Failed | RTCPeerConnectionState::Closed => {
                    let mut guard = peers_c.lock().await;
                    guard.remove(&vid);
                    stats_c.viewers.store(guard.len() as u64, Ordering::Relaxed);
                }
                _ => {}
            }
        })
    }));

    Ok(pc)
}
