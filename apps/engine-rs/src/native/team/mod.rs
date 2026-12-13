//! The team area: a person's look and getting started, a project's Stats, and importing and
//! exporting canvases and whole projects. Projects themselves, the people list and `/api/me` are `projects.rs` and `mod.rs`;
//! comments are `comments/`.

pub mod prefs;
pub mod project;
pub mod stats;
pub mod transfer;
pub mod zip;

use crate::native::Engine;
use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::routing::{get, post};
use std::sync::Arc;

pub fn routes(router: Router<Arc<Engine>>) -> Router<Arc<Engine>> {
    router
        .route("/api/me/look", get(prefs::look_read).put(prefs::look_save))
        .route("/api/me/onboarding", get(prefs::onboarding_read).put(prefs::onboarding_save))
        .route("/api/projects/{id}/stats", get(stats::stats))
        .route("/api/projects/{id}/review-notes", get(stats::reviews))
        .route("/api/projects/{id}/export.zip", get(project::export_zip))
        .route("/api/canvases/{id}/export.zip", get(transfer::export_zip))
        .route("/api/canvases/{id}/export.md", get(transfer::export_md))
        .route("/api/import", post(transfer::import_one).layer(DefaultBodyLimit::disable()))
        .route("/api/import/project", post(project::import_whole).layer(DefaultBodyLimit::disable()))
}
