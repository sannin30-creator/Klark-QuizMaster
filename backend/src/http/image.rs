use crate::{game::manager::Games, types::GameToken};
use axum::{
    body::Body,
    extract::Path,
    http::{HeaderMap, HeaderValue, StatusCode, header::{ACCEPT_RANGES, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, RANGE}},
    response::{IntoResponse, Response},
};
use thiserror::Error;
use uuid::Uuid;

#[derive(Debug, Error)]
pub enum ImageError {
    #[error("The target game could not be found")]
    UnknownGame,
    #[error("The target image could not be found")]
    UnknownImage,
    #[error("Image mime type was invalid")]
    InvalidImageMime,
}

/// # GET /api/quiz/{token}/{uuid}
///
/// Endpoint for getting the contents of an image from
/// a quiz
pub async fn quiz_image(
    Path((token, uuid)): Path<(GameToken, Uuid)>,
) -> Result<Response, ImageError> {
    let game = Games::get_game(&token).ok_or(ImageError::UnknownGame)?;

    let image = {
        game.read()
            .get_image(uuid)
            .ok_or(ImageError::UnknownImage)?
    };

    let mut res = Body::from(image.data).into_response();
    let content_type =
        HeaderValue::from_str(&image.mime).map_err(|_| ImageError::InvalidImageMime)?;
    res.headers_mut().insert(CONTENT_TYPE, content_type);

    Ok(res)
}

pub async fn quiz_media(
    headers: HeaderMap,
    Path((token, uuid)): Path<(GameToken, Uuid)>,
) -> Result<Response, ImageError> {
    let game = Games::get_game(&token).ok_or(ImageError::UnknownGame)?;
    let media = {
        game.read()
            .get_image(uuid)
            .ok_or(ImageError::UnknownImage)?
    };

    let total = media.data.len();
    let content_type = HeaderValue::from_str(&media.mime).map_err(|_| ImageError::InvalidImageMime)?;

    // HTML5 video/audio players frequently request byte ranges. Without a 206 response
    // Chromium-based browsers can leave an MP4 sitting at 0:00 even though the file exists.
    if let Some(range_header) = headers.get(RANGE).and_then(|value| value.to_str().ok()) {
        if let Some(spec) = range_header.strip_prefix("bytes=").and_then(|v| v.split(',').next()) {
            let mut parts = spec.trim().splitn(2, '-');
            let start_text = parts.next().unwrap_or("");
            let end_text = parts.next().unwrap_or("");

            let parsed = if start_text.is_empty() {
                // Suffix request, e.g. bytes=-500
                end_text.parse::<usize>().ok().and_then(|suffix| {
                    if suffix == 0 || total == 0 { None } else {
                        let start = total.saturating_sub(suffix);
                        Some((start, total - 1))
                    }
                })
            } else {
                start_text.parse::<usize>().ok().and_then(|start| {
                    if start >= total { None } else {
                        let end = if end_text.is_empty() {
                            total - 1
                        } else {
                            end_text.parse::<usize>().ok()?.min(total - 1)
                        };
                        if end < start { None } else { Some((start, end)) }
                    }
                })
            };

            if let Some((start, end)) = parsed {
                let chunk = media.data.slice(start..end + 1);
                let mut res = Response::new(Body::from(chunk));
                *res.status_mut() = StatusCode::PARTIAL_CONTENT;
                res.headers_mut().insert(CONTENT_TYPE, content_type);
                res.headers_mut().insert(ACCEPT_RANGES, HeaderValue::from_static("bytes"));
                if let Ok(value) = HeaderValue::from_str(&format!("bytes {}-{}/{}", start, end, total)) {
                    res.headers_mut().insert(CONTENT_RANGE, value);
                }
                if let Ok(value) = HeaderValue::from_str(&(end - start + 1).to_string()) {
                    res.headers_mut().insert(CONTENT_LENGTH, value);
                }
                return Ok(res);
            }
        }
    }

    let mut res = Response::new(Body::from(media.data));
    res.headers_mut().insert(CONTENT_TYPE, content_type);
    res.headers_mut().insert(ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    if let Ok(value) = HeaderValue::from_str(&total.to_string()) {
        res.headers_mut().insert(CONTENT_LENGTH, value);
    }
    Ok(res)
}

impl IntoResponse for ImageError {
    fn into_response(self) -> Response {
        let status_code = match self {
            Self::UnknownGame | Self::UnknownImage => StatusCode::BAD_REQUEST,
            Self::InvalidImageMime => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (status_code, self.to_string()).into_response()
    }
}
