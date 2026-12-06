use axum::{
    body::Body,
    http::{HeaderValue, Request, header::CONTENT_TYPE},
    response::{IntoResponse, Response},
};
use embeddy::Embedded;
use std::{
    convert::Infallible,
    future::{Ready, ready},
    task::{Context, Poll},
};
use tower::Service;

/// Embedded assets for serving the frontend of the application
#[derive(Embedded, Clone)]
#[folder = "public"]
pub struct Assets;

/// Fallback service implementation for using the assets from within
/// the embedded data
impl<T> Service<Request<T>> for Assets {
    type Response = Response;
    type Error = Infallible;
    type Future = Ready<Result<Self::Response, Self::Error>>;

    fn poll_ready(&mut self, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }

    fn call(&mut self, req: Request<T>) -> Self::Future {
        let path = req.uri().path();
        // Browser requests percent-encode spaces and other URL characters.
        // The embedded asset names contain the real filename (for example
        // `Colorful-Flowers(chosic.com).mp3`), so decode the URL path before looking it up.
        let path = percent_decode_path(path);
        let path = path.strip_prefix('/').unwrap_or(&path);

        let (file, content_type) = Assets::get(path)
            .map(|file| (file, get_content_type(path)))
            // Fallback to the index.html file for all unknown pages
            .unwrap_or_else(|| (Assets::get("index.html").unwrap_or_default(), "text/html"));

        let mut res = Body::from(file).into_response();
        res.headers_mut()
            .insert(CONTENT_TYPE, HeaderValue::from_static(content_type));

        ready(Ok(res))
    }
}

/// Obtains the content type to use for the provided path by
/// matching its extension against expected types
///
/// # Arguments
/// * path - The path to get the content type for
fn get_content_type(path: &str) -> &'static str {
    std::path::Path::new(path)
        .extension()
        .and_then(|ext| {
            if ext == "js" {
                Some("application/javascript")
            } else if ext == "css" {
                Some("text/css")
            } else if ext == "html" {
                Some("text/html")
            } else if ext == "mp3" {
                Some("audio/mpeg")
            } else if ext == "wav" {
                Some("audio/wav")
            } else if ext == "ogg" {
                Some("audio/ogg")
            } else if ext == "m4a" {
                Some("audio/mp4")
            } else if ext == "mp4" {
                Some("video/mp4")
            } else if ext == "webm" {
                Some("video/webm")
            } else if ext == "png" {
                Some("image/png")
            } else if ext == "jpg" || ext == "jpeg" {
                Some("image/jpeg")
            } else if ext == "svg" {
                Some("image/svg+xml")
            } else if ext == "ico" {
                Some("image/x-icon")
            } else {
                None
            }
        })
        .unwrap_or("text/plain")
}

/// Decode the percent-encoded URL path used by browsers before looking up
/// embedded assets. This deliberately avoids adding another dependency just
/// for static asset serving. Invalid sequences are left untouched.
fn percent_decode_path(path: &str) -> String {
    let bytes = path.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;

    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = hex_value(bytes[i + 1]);
            let lo = hex_value(bytes[i + 2]);
            if let (Some(hi), Some(lo)) = (hi, lo) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }

    String::from_utf8_lossy(&out).into_owned()
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}
