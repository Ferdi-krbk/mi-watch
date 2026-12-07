#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod capture;
mod rtc;

use capture::{CaptureConfig, CaptureMode, CasterStats, VideoEncoder};
use eframe::egui::{self, Color32, CornerRadius, RichText, Stroke, Vec2};
use rtc::{run_caster_session, SessionConfig};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tokio::runtime::Runtime;
use tokio::sync::mpsc;

const BG_DARK: Color32 = Color32::from_rgb(17, 16, 25);
const PANEL_BG: Color32 = Color32::from_rgb(29, 27, 41);
const INPUT_BG: Color32 = Color32::from_rgb(15, 14, 23);
const CORAL: Color32 = Color32::from_rgb(255, 126, 121);
const LAVENDER: Color32 = Color32::from_rgb(167, 139, 250);
const MINT: Color32 = Color32::from_rgb(94, 234, 212);
const TEXT_MAIN: Color32 = Color32::from_rgb(246, 244, 251);
const TEXT_MUTED: Color32 = Color32::from_rgb(156, 152, 178);

struct CasterApp {
    rt: Runtime,
    server_url: String,
    room_code: String,
    password: String,
    display_name: String,
    encoder: VideoEncoder,
    capture_mode: CaptureMode,
    fps: u32,
    bitrate_mbps: u32,
    scale_1080p: bool,

    stats: Arc<CasterStats>,
    stop_flag: Option<Arc<AtomicBool>>,
    log_rx: Option<mpsc::UnboundedReceiver<String>>,
    logs: Vec<String>,
}

impl CasterApp {
    fn new(cc: &eframe::CreationContext<'_>) -> Self {
        let mut visuals = egui::Visuals::dark();
        visuals.panel_fill = BG_DARK;
        visuals.window_fill = PANEL_BG;
        visuals.extreme_bg_color = INPUT_BG;
        visuals.widgets.inactive.bg_fill = Color32::from_rgb(38, 35, 54);
        visuals.widgets.hovered.bg_fill = Color32::from_rgb(48, 44, 68);
        visuals.widgets.active.bg_fill = Color32::from_rgb(60, 54, 84);
        visuals.selection.bg_fill = Color32::from_rgba_unmultiplied(167, 139, 250, 80);
        cc.egui_ctx.set_visuals(visuals);

        let rt = Runtime::new().expect("tokio runtime");

        Self {
            rt,
            server_url: "https://mirawatch.onrender.com".to_string(),
            room_code: String::new(),
            password: String::new(),
            display_name: "Ferdi (Caster)".to_string(),
            encoder: VideoEncoder::Nvenc,
            capture_mode: CaptureMode::Auto,
            fps: 60,
            bitrate_mbps: 12,
            scale_1080p: false,
            stats: Arc::new(CasterStats::default()),
            stop_flag: None,
            log_rx: None,
            logs: vec!["Hazır — MiraWatch oda kodunu girip GPU yayınını başlat.".into()],
        }
    }

    fn start_stream(&mut self) {
        let code = self.room_code.trim().to_uppercase();
        if code.is_empty() {
            self.logs.push("Önce bir oda kodu gir (ör. RQYAVH).".into());
            return;
        }
        self.room_code = code.clone();

        let stop_flag = Arc::new(AtomicBool::new(false));
        let (log_tx, log_rx) = mpsc::unbounded_channel();
        self.stop_flag = Some(stop_flag.clone());
        self.log_rx = Some(log_rx);

        let cfg = SessionConfig {
            server_url: self.server_url.clone(),
            room_code: code,
            password: self.password.clone(),
            display_name: self.display_name.clone(),
            capture: CaptureConfig {
                fps: self.fps,
                bitrate_mbps: self.bitrate_mbps,
                encoder: self.encoder,
                capture_mode: self.capture_mode,
                scale_1080p: self.scale_1080p,
            },
        };

        let stats = self.stats.clone();
        self.rt.spawn(async move {
            run_caster_session(cfg, stats, stop_flag, log_tx).await;
        });
    }

    fn stop_stream(&mut self) {
        if let Some(flag) = &self.stop_flag {
            flag.store(true, Ordering::Relaxed);
        }
    }
}

impl eframe::App for CasterApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        if let Some(rx) = &mut self.log_rx {
            while let Ok(line) = rx.try_recv() {
                self.logs.push(line);
                if self.logs.len() > 60 {
                    self.logs.remove(0);
                }
            }
        }

        let running = self.stats.running.load(Ordering::Relaxed);
        if running {
            ctx.request_repaint_after(std::time::Duration::from_millis(250));
        }

        egui::CentralPanel::default()
            .frame(egui::Frame::new().fill(BG_DARK).inner_margin(18.0))
            .show(ctx, |ui| {
                // Header
                ui.horizontal(|ui| {
                    ui.label(
                        RichText::new("mira.watch")
                            .size(22.0)
                            .strong()
                            .color(TEXT_MAIN),
                    );
                    ui.label(
                        RichText::new("CASTER")
                            .size(11.0)
                            .strong()
                            .color(CORAL),
                    );
                    ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                        let (status_txt, status_col) = if running {
                            ("● CANLI", MINT)
                        } else {
                            ("● HAZIR", TEXT_MUTED)
                        };
                        ui.label(RichText::new(status_txt).size(12.0).strong().color(status_col));
                    });
                });

                ui.add_space(4.0);
                ui.label(
                    RichText::new(
                        "Tarayıcı sınırı olmadan GPU (NVENC/QSV/AMF) ile 60–120 FPS doğrudan odaya yayınla.",
                    )
                    .size(12.0)
                    .color(TEXT_MUTED),
                );

                ui.add_space(12.0);

                // Connection Card
                egui::Frame::new()
                    .fill(PANEL_BG)
                    .corner_radius(CornerRadius::same(14))
                    .stroke(Stroke::new(1.0, Color32::from_rgba_unmultiplied(255, 255, 255, 22)))
                    .inner_margin(14.0)
                    .show(ui, |ui| {
                        ui.add_enabled_ui(!running, |ui| {
                            egui::Grid::new("conn_grid")
                                .num_columns(2)
                                .spacing([12.0, 8.0])
                                .show(ui, |ui| {
                                    ui.label(RichText::new("Sunucu").color(TEXT_MUTED).size(12.0));
                                    ui.add(
                                        egui::TextEdit::singleline(&mut self.server_url)
                                            .desired_width(300.0),
                                    );
                                    ui.end_row();

                                    ui.label(RichText::new("Oda Kodu").color(TEXT_MUTED).size(12.0));
                                    ui.add(
                                        egui::TextEdit::singleline(&mut self.room_code)
                                            .hint_text("Örn: RQYAVH")
                                            .desired_width(140.0),
                                    );
                                    ui.end_row();

                                    ui.label(RichText::new("Oda Şifresi").color(TEXT_MUTED).size(12.0));
                                    ui.add(
                                        egui::TextEdit::singleline(&mut self.password)
                                            .password(true)
                                            .hint_text("Şifresizse boş bırak")
                                            .desired_width(140.0),
                                    );
                                    ui.end_row();

                                    ui.label(RichText::new("Yayıncı Adı").color(TEXT_MUTED).size(12.0));
                                    ui.add(
                                        egui::TextEdit::singleline(&mut self.display_name)
                                            .desired_width(200.0),
                                    );
                                    ui.end_row();
                                });
                        });
                    });

                ui.add_space(10.0);

                // GPU Encoding Settings Card
                egui::Frame::new()
                    .fill(PANEL_BG)
                    .corner_radius(CornerRadius::same(14))
                    .stroke(Stroke::new(1.0, Color32::from_rgba_unmultiplied(255, 255, 255, 22)))
                    .inner_margin(14.0)
                    .show(ui, |ui| {
                        ui.add_enabled_ui(!running, |ui| {
                            egui::Grid::new("enc_grid")
                                .num_columns(2)
                                .spacing([12.0, 8.0])
                                .show(ui, |ui| {
                                    ui.label(RichText::new("GPU Encoder").color(TEXT_MUTED).size(12.0));
                                    egui::ComboBox::from_id_salt("enc_cb")
                                        .selected_text(self.encoder.label())
                                        .width(220.0)
                                        .show_ui(ui, |ui| {
                                            for enc in [
                                                VideoEncoder::Nvenc,
                                                VideoEncoder::Qsv,
                                                VideoEncoder::Amf,
                                                VideoEncoder::X264,
                                            ] {
                                                ui.selectable_value(&mut self.encoder, enc, enc.label());
                                            }
                                        });
                                    ui.end_row();

                                    ui.label(RichText::new("Yakalama").color(TEXT_MUTED).size(12.0));
                                    egui::ComboBox::from_id_salt("cap_cb")
                                        .selected_text(self.capture_mode.label())
                                        .width(220.0)
                                        .show_ui(ui, |ui| {
                                            for m in [
                                                CaptureMode::Auto,
                                                CaptureMode::Ddagrab,
                                                CaptureMode::Gdigrab,
                                            ] {
                                                ui.selectable_value(&mut self.capture_mode, m, m.label());
                                            }
                                        });
                                    ui.end_row();

                                    ui.label(RichText::new("FPS").color(TEXT_MUTED).size(12.0));
                                    ui.horizontal(|ui| {
                                        for f in [30u32, 60, 90, 120] {
                                            ui.selectable_value(&mut self.fps, f, format!("{f} fps"));
                                        }
                                    });
                                    ui.end_row();

                                    ui.label(RichText::new("Bitrate").color(TEXT_MUTED).size(12.0));
                                    ui.add(
                                        egui::Slider::new(&mut self.bitrate_mbps, 4..=25)
                                            .suffix(" Mbps"),
                                    );
                                    ui.end_row();

                                    ui.label("");
                                    ui.checkbox(&mut self.scale_1080p, "1080p'ye ölçekle (2K/4K monitörde daha hafif)");
                                    ui.end_row();
                                });
                        });
                    });

                ui.add_space(12.0);

                // Start / Stop CTA Button
                let btn_color = if running {
                    Color32::from_rgb(239, 68, 68)
                } else {
                    CORAL
                };
                let btn_text = if running {
                    "Yayını Durdur"
                } else {
                    "GPU Yayınını Başlat"
                };
                let btn = egui::Button::new(
                    RichText::new(btn_text)
                        .size(14.5)
                        .strong()
                        .color(if running { Color32::WHITE } else { BG_DARK }),
                )
                .fill(btn_color)
                .corner_radius(CornerRadius::same(12))
                .min_size(Vec2::new(ui.available_width(), 42.0));

                if ui.add(btn).clicked() {
                    if running {
                        self.stop_stream();
                    } else {
                        self.start_stream();
                    }
                }

                ui.add_space(10.0);

                // Live Telemetry Pill Bar
                let fps = self.stats.fps.load(Ordering::Relaxed);
                let mbps = self.stats.kbps.load(Ordering::Relaxed) as f64 / 1000.0;
                let viewers = self.stats.viewers.load(Ordering::Relaxed);
                egui::Frame::new()
                    .fill(INPUT_BG)
                    .corner_radius(CornerRadius::same(10))
                    .stroke(Stroke::new(1.0, Color32::from_rgba_unmultiplied(94, 234, 212, 45)))
                    .inner_margin(10.0)
                    .show(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.label(RichText::new(format!("İzleyici: {viewers}")).color(LAVENDER).strong().size(12.0));
                            ui.separator();
                            ui.label(RichText::new(format!("{fps} fps")).color(MINT).strong().size(12.0));
                            ui.separator();
                            ui.label(RichText::new(format!("{mbps:.1} Mbps")).color(TEXT_MAIN).strong().size(12.0));
                            ui.separator();
                            ui.label(RichText::new(self.encoder.short_tag()).color(CORAL).strong().size(12.0));
                        });
                    });

                ui.add_space(10.0);

                // Mini Log Output
                egui::Frame::new()
                    .fill(INPUT_BG)
                    .corner_radius(CornerRadius::same(10))
                    .inner_margin(8.0)
                    .show(ui, |ui| {
                        egui::ScrollArea::vertical()
                            .max_height(105.0)
                            .stick_to_bottom(true)
                            .show(ui, |ui| {
                                for line in &self.logs {
                                    ui.label(RichText::new(line).size(11.0).color(TEXT_MUTED));
                                }
                            });
                    });
            });
    }
}

fn main() -> eframe::Result<()> {
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([470.0, 560.0])
            .with_resizable(false)
            .with_title("MiraWatch Caster"),
        ..Default::default()
    };

    eframe::run_native(
        "MiraWatch Caster",
        options,
        Box::new(|cc| Ok(Box::new(CasterApp::new(cc)))),
    )
}
