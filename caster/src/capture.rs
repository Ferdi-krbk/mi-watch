use bytes::Bytes;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::AsyncReadExt;
use tokio::process::Command;
use tokio::sync::mpsc;
use webrtc::media::Sample;
use webrtc::track::track_local::track_local_static_sample::TrackLocalStaticSample;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VideoEncoder {
    Nvenc,
    Qsv,
    Amf,
    X264,
}

impl VideoEncoder {
    pub fn label(&self) -> &'static str {
        match self {
            Self::Nvenc => "NVIDIA NVENC (GPU)",
            Self::Qsv => "Intel QuickSync (GPU)",
            Self::Amf => "AMD AMF (GPU)",
            Self::X264 => "CPU (libx264)",
        }
    }

    pub fn short_tag(&self) -> &'static str {
        match self {
            Self::Nvenc => "NVENC",
            Self::Qsv => "QSV",
            Self::Amf => "AMF",
            Self::X264 => "x264",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CaptureMode {
    Auto,
    Ddagrab,
    Gdigrab,
}

impl CaptureMode {
    pub fn label(&self) -> &'static str {
        match self {
            Self::Auto => "Otomatik (DXGI → GDI)",
            Self::Ddagrab => "DXGI Desktop Duplication",
            Self::Gdigrab => "GDI Windows Yakalama",
        }
    }
}

#[derive(Debug, Clone)]
pub struct CaptureConfig {
    pub fps: u32,
    pub bitrate_mbps: u32,
    pub encoder: VideoEncoder,
    pub capture_mode: CaptureMode,
    pub scale_1080p: bool,
}

#[derive(Default)]
pub struct CasterStats {
    pub fps: AtomicU64,
    pub kbps: AtomicU64,
    pub viewers: AtomicU64,
    pub running: AtomicBool,
}

/// Build FFmpeg argument list for ultra-low-latency Annex-B H.264 Constrained Baseline (42e0)
/// compatible with iPhone Safari VideoToolbox, Android MediaCodec, and Chrome/Firefox WebRTC.
fn build_ffmpeg_args(cfg: &CaptureConfig, use_ddagrab: bool) -> Vec<String> {
    let fps = cfg.fps.clamp(15, 144);
    let bitrate = format!("{}M", cfg.bitrate_mbps.clamp(2, 35));
    let bufsize = format!("{}M", (cfg.bitrate_mbps / 2).max(2));
    let gop = fps.to_string();

    let mut args: Vec<String> = vec![
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-fflags".into(),
        "nobuffer".into(),
    ];

    if use_ddagrab {
        args.extend([
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            format!("ddagrab=framerate={fps}:draw_mouse=1"),
        ]);
    } else {
        args.extend([
            "-f".into(),
            "gdigrab".into(),
            "-framerate".into(),
            fps.to_string(),
            "-draw_mouse".into(),
            "1".into(),
            "-i".into(),
            "desktop".into(),
        ]);
    }

    // Video filter chain: ensure yuv420p (required by Baseline H.264 & Safari/iOS WebRTC)
    let mut vf_parts: Vec<String> = Vec::new();
    if use_ddagrab {
        vf_parts.push("hwdownload".into());
        vf_parts.push("format=bgra".into());
    }
    if cfg.scale_1080p {
        vf_parts.push("scale='min(1920,iw)':-2".into());
    }
    vf_parts.push("format=yuv420p".into());
    args.extend(["-vf".into(), vf_parts.join(",")]);

    // Encoder flags (ZERO B-frames, 1-sec GOP, repeat SPS/PPS before every IDR)
    match cfg.encoder {
        VideoEncoder::Nvenc => {
            args.extend([
                "-c:v".into(),
                "h264_nvenc".into(),
                "-preset".into(),
                "p3".into(),
                "-tune".into(),
                "ull".into(),
                "-profile:v".into(),
                "baseline".into(),
                "-bf".into(),
                "0".into(),
                "-rc".into(),
                "cbr".into(),
                "-b:v".into(),
                bitrate.clone(),
                "-maxrate".into(),
                bitrate,
                "-bufsize".into(),
                bufsize,
                "-g".into(),
                gop,
                "-zerolatency".into(),
                "1".into(),
            ]);
        }
        VideoEncoder::Qsv => {
            args.extend([
                "-c:v".into(),
                "h264_qsv".into(),
                "-preset".into(),
                "veryfast".into(),
                "-profile:v".into(),
                "baseline".into(),
                "-bf".into(),
                "0".into(),
                "-b:v".into(),
                bitrate.clone(),
                "-maxrate".into(),
                bitrate,
                "-bufsize".into(),
                bufsize,
                "-g".into(),
                gop,
            ]);
        }
        VideoEncoder::Amf => {
            args.extend([
                "-c:v".into(),
                "h264_amf".into(),
                "-usage".into(),
                "ultralowlatency".into(),
                "-quality".into(),
                "speed".into(),
                "-profile:v".into(),
                "constrained_baseline".into(),
                "-bf".into(),
                "0".into(),
                "-rc".into(),
                "cbr".into(),
                "-b:v".into(),
                bitrate.clone(),
                "-maxrate".into(),
                bitrate,
                "-bufsize".into(),
                bufsize,
                "-g".into(),
                gop,
            ]);
        }
        VideoEncoder::X264 => {
            args.extend([
                "-c:v".into(),
                "libx264".into(),
                "-preset".into(),
                "ultrafast".into(),
                "-tune".into(),
                "zerolatency".into(),
                "-profile:v".into(),
                "baseline".into(),
                "-bf".into(),
                "0".into(),
                "-b:v".into(),
                bitrate.clone(),
                "-maxrate".into(),
                bitrate,
                "-bufsize".into(),
                bufsize,
                "-g".into(),
                gop,
            ]);
        }
    }

    args.extend([
        "-bsf:v".into(),
        "h264_mp4toannexb,dump_extra".into(),
        "-f".into(),
        "h264".into(),
        "pipe:1".into(),
    ]);
    args
}

/// Runs FFmpeg capture and pushes H.264 access units directly into the shared WebRTC video track.
pub async fn run_capture_loop(
    cfg: CaptureConfig,
    track: Arc<TrackLocalStaticSample>,
    stats: Arc<CasterStats>,
    stop_flag: Arc<AtomicBool>,
    log_tx: mpsc::UnboundedSender<String>,
) {
    let modes: Vec<bool> = match cfg.capture_mode {
        CaptureMode::Auto => vec![true, false],
        CaptureMode::Ddagrab => vec![true],
        CaptureMode::Gdigrab => vec![false],
    };

    for (idx, use_ddagrab) in modes.iter().enumerate() {
        if stop_flag.load(Ordering::Relaxed) {
            return;
        }
        let mode_name = if *use_ddagrab { "DXGI (ddagrab)" } else { "GDI (gdigrab)" };
        let _ = log_tx.send(format!(
            "Yakalama başlatılıyor: {mode_name} · {} · {} fps · {} Mbps",
            cfg.encoder.short_tag(),
            cfg.fps,
            cfg.bitrate_mbps
        ));

        let produced = run_single_ffmpeg(&cfg, *use_ddagrab, &track, &stats, &stop_flag, &log_tx).await;
        if stop_flag.load(Ordering::Relaxed) || produced {
            return;
        }
        if idx + 1 < modes.len() {
            let _ = log_tx.send("DXGI bu GPU yapılandırmasında açılamadı, GDI yakalamaya geçiliyor...".into());
        }
    }
}

async fn run_single_ffmpeg(
    cfg: &CaptureConfig,
    use_ddagrab: bool,
    track: &Arc<TrackLocalStaticSample>,
    stats: &Arc<CasterStats>,
    stop_flag: &Arc<AtomicBool>,
    log_tx: &mpsc::UnboundedSender<String>,
) -> bool {
    let args = build_ffmpeg_args(cfg, use_ddagrab);

    #[cfg(target_os = "windows")]
    let mut cmd = {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let mut c = Command::new("ffmpeg");
        c.creation_flags(CREATE_NO_WINDOW);
        c
    };
    #[cfg(not(target_os = "windows"))]
    let mut cmd = Command::new("ffmpeg");

    let mut child = match cmd
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
    {
        Ok(c) => c,
        Err(e) => {
            let _ = log_tx.send(format!("FFmpeg başlatılamadı (PATH'te mi?): {e}"));
            return false;
        }
    };

    let Some(mut stdout) = child.stdout.take() else {
        let _ = child.kill().await;
        return false;
    };

    // Drain stderr asynchronously for diagnostics
    if let Some(mut stderr) = child.stderr.take() {
        let log_err = log_tx.clone();
        tokio::spawn(async move {
            let mut buf = Vec::new();
            if stderr.read_to_end(&mut buf).await.is_ok() {
                let text = String::from_utf8_lossy(&buf).trim().to_string();
                if !text.is_empty() {
                    let first = text.lines().next().unwrap_or("").to_string();
                    let _ = log_err.send(format!("FFmpeg: {first}"));
                }
            }
        });
    }

    let frame_dur = Duration::from_secs_f64(1.0 / (cfg.fps.max(1) as f64));
    let mut read_buf = vec![0u8; 64 * 1024];
    let mut pending = Vec::<u8>::with_capacity(256 * 1024);
    let mut au_buf = Vec::<u8>::with_capacity(256 * 1024);
    let mut au_has_vcl = false;

    let mut produced_any = false;
    let mut sec_start = Instant::now();
    let mut sec_frames: u64 = 0;
    let mut sec_bytes: u64 = 0;

    loop {
        if stop_flag.load(Ordering::Relaxed) {
            let _ = child.kill().await;
            break;
        }

        let n = match stdout.read(&mut read_buf).await {
            Ok(0) => break,
            Ok(n) => n,
            Err(_) => break,
        };
        pending.extend_from_slice(&read_buf[..n]);

        // Extract complete Annex-B NAL units from `pending`
        let nalus = drain_annexb_nalus(&mut pending);
        for nalu in nalus {
            let nal_type = nalu_type(&nalu);
            let is_vcl = nal_type == 1 || nal_type == 5;

            // Start of a new frame when we already collected a VCL slice and see SPS/PPS/AUD or next VCL
            if au_has_vcl && (is_vcl || nal_type == 7 || nal_type == 8 || nal_type == 9) {
                let frame_bytes = au_buf.len() as u64;
                let data = Bytes::copy_from_slice(&au_buf);
                au_buf.clear();
                au_has_vcl = false;

                if track
                    .write_sample(&Sample {
                        data,
                        duration: frame_dur,
                        ..Default::default()
                    })
                    .await
                    .is_ok()
                {
                    produced_any = true;
                    sec_frames += 1;
                    sec_bytes += frame_bytes;
                }
            }

            au_buf.extend_from_slice(&nalu);
            if is_vcl {
                au_has_vcl = true;
            }
        }

        let elapsed = sec_start.elapsed().as_secs_f64();
        if elapsed >= 1.0 {
            let fps = (sec_frames as f64 / elapsed).round() as u64;
            let kbps = ((sec_bytes as f64 * 8.0) / elapsed / 1000.0).round() as u64;
            stats.fps.store(fps, Ordering::Relaxed);
            stats.kbps.store(kbps, Ordering::Relaxed);
            sec_start = Instant::now();
            sec_frames = 0;
            sec_bytes = 0;
        }
    }

    stats.fps.store(0, Ordering::Relaxed);
    stats.kbps.store(0, Ordering::Relaxed);
    produced_any
}

fn nalu_type(nalu: &[u8]) -> u8 {
    let header_idx = if nalu.starts_with(&[0, 0, 0, 1]) {
        4
    } else if nalu.starts_with(&[0, 0, 1]) {
        3
    } else {
        0
    };
    nalu.get(header_idx).map(|b| b & 0x1F).unwrap_or(0)
}

/// Drains all complete Annex-B NAL units from `buf`, leaving the trailing incomplete NAL in `buf`.
fn drain_annexb_nalus(buf: &mut Vec<u8>) -> Vec<Vec<u8>> {
    let mut starts: Vec<usize> = Vec::new();
    let len = buf.len();
    let mut i = 0;
    while i + 3 < len {
        if buf[i] == 0 && buf[i + 1] == 0 {
            if buf[i + 2] == 1 {
                starts.push(i);
                i += 3;
                continue;
            } else if buf[i + 2] == 0 && i + 3 < len && buf[i + 3] == 1 {
                starts.push(i);
                i += 4;
                continue;
            }
        }
        i += 1;
    }

    if starts.len() < 2 {
        return Vec::new();
    }

    let mut out = Vec::with_capacity(starts.len() - 1);
    for w in starts.windows(2) {
        out.push(buf[w[0]..w[1]].to_vec());
    }
    let last_start = *starts.last().unwrap();
    let tail = buf[last_start..].to_vec();
    *buf = tail;
    out
}
