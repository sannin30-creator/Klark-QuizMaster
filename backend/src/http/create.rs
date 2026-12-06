use crate::{
    game::{config::GameConfig, manager::Games},
    types::{ImStr, Image, NameFiltering, Question, QuestionImage, QuizBlock, RoundSettings, VisualTheme},
};
use axum::{
    Json,
    extract::{Multipart, multipart::MultipartError},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use bytes::BytesMut;
use futures_util::TryStreamExt;
use log::debug;
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, sync::Arc};
use thiserror::Error;
use uuid::Uuid;

fn default_true() -> bool { true }

fn default_round_settings() -> RoundSettings {
    RoundSettings {
        show_correct_answers: false,
        background_audio: None,
        answer_audio: None,
        answer_time: 15_000,
        show_intermediate_results: false,
        intro_text: "".into(),
        intro_image: None,
    }
}

/// Intermediate structure for GameConfigs parsed from
/// quiz upload form data
#[derive(Deserialize)]
pub struct GameConfigUpload {
    /// The quiz name
    name: ImStr,
    /// The quiz description
    text: ImStr,
    #[serde(default)]
    organizer_comments_enabled: bool,
    #[serde(default)]
    organizer_comments: ImStr,
    /// The max number of quiz players
    max_players: usize,
    /// The max number of quiz questions (older files and clients do not send it)
    #[serde(default = "crate::game::config::default_max_questions")]
    max_questions: usize,
    /// The quiz name filter
    filtering: NameFiltering,
    #[serde(default = "default_true")]
    show_intermediate_results_at_end: bool,
    #[serde(default = "default_true")]
    start_slide_enabled: bool,
    #[serde(default)]
    start_slide_text: ImStr,
    #[serde(default)]
    start_slide_image: Option<QuestionImage>,
    #[serde(default)]
    animation_preset: ImStr,
    #[serde(default)]
    themes: Box<[VisualTheme]>,
    #[serde(default)]
    default_theme_id: Option<Uuid>,
    #[serde(default)]
    phone_game_mode: ImStr,
    /// Logical blocks/rounds
    #[serde(default)]
    blocks: Box<[QuizBlock]>,
    #[serde(default = "default_round_settings")]
    no_block_settings: RoundSettings,
    /// The quiz questions
    questions: Box<[Arc<Question>]>,
}

/// Errors that can occur when creating a quiz
#[derive(Debug, Error)]
pub enum CreateError {
    /// Quiz was missing its config
    #[error("Missing config data")]
    MissingConfig,
    /// Quiz config was invalid
    #[error(transparent)]
    InvalidConfig(serde_json::Error),
    /// Quiz failed server validation
    #[error("Викторина не прошла проверку на сервере: {0}")]
    ValidationFailed(String),
    /// Uploaded image had an invalid ID
    #[error(transparent)]
    InvalidImageUuid(uuid::Error),
    /// Image was missing its mime type
    #[error("Missing image mime type for {0}")]
    MissingImageType(Uuid),
    /// Multipart read error
    #[error(transparent)]
    Multipart(#[from] MultipartError),
    /// Content was too large
    #[error("Uploaded content was too large")]
    TooLarge,
}

#[derive(Serialize)]
pub struct QuizCreated {
    uuid: Uuid,
}

/// # POST /api/quiz
///
/// Endpoint for uploading and creating a new Quiz.
pub async fn create_quiz(mut payload: Multipart) -> Result<Response, CreateError> {
    // Configuration data
    let mut config: Option<GameConfigUpload> = None;
    // Map of stored uploaded images
    let mut images = HashMap::new();

    while let Some(mut field) = payload.next_field().await? {
        // Skip un-named fields
        if field.name().is_none() {
            continue;
        }

        // Large videos/audio may be uploaded as individual multipart fields.
        // The overall request is independently capped by DefaultBodyLimit.
        const MAX_BUFFER_SIZE_BYTES: usize = 1024 * 1024 * 1024;

        // Read the field content until the max buffer size
        let mut buffer = BytesMut::new();

        while let Some(chunk) = field.try_next().await? {
            buffer.extend_from_slice(&chunk);

            if buffer.len() >= MAX_BUFFER_SIZE_BYTES {
                log::error!("Создание викторины: размер одного поля multipart превысил лимит {} байт", MAX_BUFFER_SIZE_BYTES);
                return Err(CreateError::TooLarge);
            }
        }

        // Name was already checked at start, reading should not have changed this
        let name = field.name().expect("Field was missing its name");

        // Handle the config
        if name == "config" {
            let value: GameConfigUpload =
                serde_json::from_slice(&buffer).map_err(CreateError::InvalidConfig)?;
            config = Some(value);
            continue;
        }

        let uuid: Uuid = name.parse().map_err(CreateError::InvalidImageUuid)?;
        let mime = field
            .content_type()
            .map(str::to_string)
            .unwrap_or_default();
        let mime = if mime.is_empty() || mime == "application/octet-stream" {
            let filename = field.file_name().unwrap_or("").to_ascii_lowercase();
            match filename.rsplit('.').next().unwrap_or("") {
                "mp4" | "m4v" => "video/mp4",
                "mp3" => "audio/mpeg",
                "wav" => "audio/wav",
                "ogg" => "audio/ogg",
                "webm" => "video/webm",
                "png" => "image/png",
                "jpg" | "jpeg" => "image/jpeg",
                "gif" => "image/gif",
                _ => return Err(CreateError::MissingImageType(uuid)),
            }
        } else {
            mime.as_str()
        };

        debug!(
            "Received uploaded file (UUID: {}, Mime: {}, Size: {})",
            uuid,
            mime,
            buffer.len()
        );

        images.insert(
            uuid,
            Image {
                mime: mime.into(),
                data: buffer.freeze(),
            },
        );
    }

    // Create the full configuration
    let config = config.ok_or(CreateError::MissingConfig)?;

    let config = GameConfig {
        name: config.name,
        text: config.text,
        organizer_comments_enabled: config.organizer_comments_enabled,
        organizer_comments: config.organizer_comments,
        max_players: config.max_players,
        max_questions: config.max_questions,
        filtering: config.filtering,
        show_intermediate_results_at_end: config.show_intermediate_results_at_end,
        start_slide_enabled: config.start_slide_enabled,
        start_slide_text: config.start_slide_text,
        start_slide_image: config.start_slide_image,
        animation_preset: config.animation_preset,
        themes: config.themes,
        default_theme_id: config.default_theme_id,
        phone_game_mode: if config.phone_game_mode.as_ref() == "speed" { "speed".into() } else { "classic".into() },
        question_count: config.questions.len(),
        blocks: config.blocks,
        no_block_settings: config.no_block_settings,
        questions: config.questions,
        images,
    };

    // Validate the config is acceptable
    if let Err(reason) = config.validate() {
        return Err(CreateError::ValidationFailed(reason));
    }

    let uuid = Games::prepare(config);

    debug!("Created new prepared game {}", uuid);

    Ok((StatusCode::CREATED, Json(QuizCreated { uuid })).into_response())
}

impl IntoResponse for CreateError {
    fn into_response(self) -> Response {
        let message = self.to_string();
        log::error!("Ошибка создания викторины: {message}");
        (StatusCode::BAD_REQUEST, message).into_response()
    }
}
