//! DiskVerse storage analysis engine.
//!
//! The crate has no user-interface dependencies. A host (the Tauri shell, the test bridge or a
//! test) creates an [`Engine`](engine::Engine), sends typed [`Request`](api::Request)s and
//! receives [`Event`](api::Event)s.

// Query functions mirror the request fields one to one; short tuples stay local to one module.
#![allow(clippy::too_many_arguments, clippy::type_complexity)]

pub mod ages;
pub mod analytics;
pub mod api;
pub mod classify;
pub mod cleanup;
pub mod dates;
pub mod db;
pub mod duplicates;
pub mod engine;
pub mod error;
pub mod export;
pub mod folder;
pub mod index;
pub mod insights;
pub mod managed;
pub mod metrics;
pub mod model;
pub mod monitor;
pub mod planner;
pub mod preview;
pub mod query;
pub mod report;
pub mod safety;
pub mod scanner;
pub mod settings;
pub mod timemachine;
pub mod util;
pub mod view;

pub use diskverse_platform as platform;
pub use engine::Engine;
pub use error::{Error, Result};
