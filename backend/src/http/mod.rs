use axum::{
    Router,
    routing::{get, post},
};

mod create;
mod image;
mod local;
mod melody_relay;
mod public;
mod socket;

/// Configuration function for configuring
/// all the routes
pub fn router() -> Router {
    Router::new()
        .route("/api/quiz", post(create::create_quiz))
        .route("/api/quiz/{token}/{image}", get(image::quiz_image))
        .route("/api/quiz/{token}/media/{uuid}", get(image::quiz_media))
        .route("/api/network-info", get(local::network_info))
        .route("/api/network-step", get(local::network_step))
        .route("/api/network-detect", get(local::network_detect))
        .route("/api/network-start", post(local::start_local_network))
        .route("/api/network-stop", post(local::stop_local_network))
        .route("/api/quiz/socket", get(socket::quiz_socket))
        .route("/api/melody/socket", get(melody_relay::melody_socket))
        .route("/api/melody/check-name", get(melody_relay::check_name))
        .route("/api/export", post(local::export_quiz))
        .route("/api/save-file", post(local::save_file))
        .route("/api/pick-folder", get(local::pick_folder))
        .route("/api/logs/save", post(local::save_log))
        .route("/api/logs/auto", post(local::auto_log))
        .route("/api/shutdown", post(local::shutdown))
        .route("/api/page-ping", get(local::page_ping))
        .route("/api/page-bye", post(local::page_bye))
        .fallback_service(public::Assets)
}
