//! The typed boundary between user interface and engine.
//!
//! Requests are a closed enum: anything that does not parse is rejected before it reaches the
//! engine. File operations refer to a snapshot and a path *inside* it, never to a raw path.

use crate::{
    classify::Category,
    cleanup, duplicates,
    model::Metric,
    query::{FileFilter, SortKey},
    scanner,
    settings::Settings,
};
use serde::{Deserialize, Serialize};

pub type Segments = Vec<String>;

#[derive(Debug, Deserialize, Serialize, strum::IntoStaticStr)]
#[serde(tag = "cmd", content = "args", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Request {
    Bootstrap,
    Volumes,
    SetSettings {
        settings: Box<Settings>,
    },
    CheckPath {
        path: String,
    },

    ScanStart {
        paths: Vec<String>,
    },
    ScanPause {
        paused: bool,
    },
    ScanCancel,
    ScanState,

    Snapshots,
    SnapshotDelete {
        id: i64,
    },
    SnapshotExport {
        id: i64,
        target: String,
    },
    Issues {
        id: i64,
        kind: Option<String>,
    },

    Children {
        snapshot: i64,
        path: Segments,
        #[serde(default)]
        sort: SortKey,
        #[serde(default)]
        desc: bool,
        #[serde(default)]
        metric: Metric,
        #[serde(default)]
        filter: String,
        /// Shows sizes as if only files of these categories existed.
        #[serde(default)]
        cats: Vec<Category>,
        #[serde(default)]
        offset: usize,
        limit: usize,
    },
    Tree {
        snapshot: i64,
        path: Segments,
        depth: usize,
        max_nodes: usize,
        metric: Metric,
        #[serde(default)]
        cats: Vec<Category>,
    },
    /// Which of these places the scan contains. Used when the view moves to another scan.
    Exists {
        snapshot: i64,
        paths: Vec<Segments>,
    },
    Inspect {
        snapshot: i64,
        path: Segments,
    },
    Files {
        snapshot: i64,
        path: Segments,
        filter: FileFilter,
        #[serde(default)]
        sort: SortKey,
        #[serde(default)]
        desc: bool,
        #[serde(default)]
        metric: Metric,
        limit: usize,
        /// Queries with the same channel replace each other; an outdated one stops early.
        #[serde(default)]
        channel: String,
        /// Answer at once from the index; the reply says whether it is complete.
        #[serde(default)]
        quick: bool,
    },

    Open {
        snapshot: i64,
        path: Segments,
    },
    Reveal {
        snapshot: i64,
        path: Segments,
    },
    /// Shows several files in the file manager, one window per folder.
    RevealAll {
        snapshot: i64,
        paths: Vec<Segments>,
    },
    Exclude {
        snapshot: i64,
        path: Segments,
    },

    DuplicatesStart {
        snapshot: i64,
        path: Segments,
        options: duplicates::Options,
    },
    DuplicatesCancel,
    DuplicatesPause {
        paused: bool,
    },
    DuplicatesState,
    Duplicates {
        snapshot: i64,
    },

    Insights {
        snapshot: i64,
    },
    Analytics {
        snapshot: i64,
    },
    /// `other` is the scan `b` belongs to, if it is not the same one.
    CompareFolders {
        snapshot: i64,
        a: Segments,
        b: Segments,
        #[serde(default)]
        other: Option<i64>,
    },
    CompareLevel {
        snapshot: i64,
        a: Segments,
        b: Segments,
        #[serde(default)]
        other: Option<i64>,
        path: Segments,
    },
    Ages {
        snapshot: i64,
        path: Segments,
        cats: Vec<Category>,
    },
    AgeFiles {
        snapshot: i64,
        path: Segments,
        cats: Vec<Category>,
        span: crate::ages::Span,
        metric: Metric,
        limit: usize,
    },
    /// Looks inside a file. Media is fetched separately with the token in the answer.
    Preview {
        snapshot: i64,
        path: Segments,
    },
    /// Finds the scans that contain an absolute path, newest first.
    Locate {
        path: String,
    },
    Report {
        snapshot: i64,
        target: String,
    },
    Performance,
    Diff {
        before: i64,
        after: i64,
    },
    DiffLevel {
        before: i64,
        after: i64,
        path: Segments,
    },

    Planner {
        snapshot: i64,
    },
    QueueAdd {
        snapshot: i64,
        paths: Vec<Segments>,
        source: String,
    },
    QueueRemove {
        snapshot: i64,
        paths: Vec<Segments>,
    },
    /// Accepts the current state of a file or folder after the user reviewed a change.
    QueueReview {
        snapshot: i64,
        path: Segments,
    },
    Queue {
        snapshot: i64,
    },
    /// Totals of a selection as scanned, counting nothing twice.
    Measure {
        snapshot: i64,
        paths: Vec<Segments>,
    },
    CleanupPrepare {
        snapshot: i64,
        paths: Vec<Segments>,
    },
    /// Stops the checks of an unfinished `CleanupPrepare`.
    CleanupCancel,
    CleanupExecute {
        token: String,
        acknowledge_caution: bool,
    },
    CleanupHistory,
    CleanupItems {
        op: i64,
    },

    Monitors,
    MonitorAdd {
        path: String,
    },
    MonitorRemove {
        path: String,
    },

    Activity,
    Storage,
    EraseHistory,
}

impl Request {
    pub fn name(&self) -> &'static str {
        self.into()
    }
    /// Pure functions of stored data, worth remembering until that data changes.
    pub fn cacheable(&self) -> bool {
        matches!(
            self,
            Request::Insights { .. }
                | Request::Analytics { .. }
                | Request::Ages { .. }
                | Request::Planner { .. }
                | Request::Diff { .. }
                | Request::DiffLevel { .. }
                | Request::CompareFolders { .. }
                | Request::Duplicates { .. }
        )
    }
    /// Changes only the review list, which no cached answer but the planner's depends on.
    pub fn review_only(&self) -> bool {
        matches!(self, Request::QueueAdd { .. } | Request::QueueRemove { .. } | Request::QueueReview { .. })
    }
    /// Reads that leave every cached answer valid.
    pub fn read_only(&self) -> bool {
        self.cacheable()
            || matches!(
                self,
                Request::Bootstrap
                    | Request::Volumes
                    | Request::CheckPath { .. }
                    | Request::ScanState
                    | Request::ScanPause { .. }
                    | Request::Snapshots
                    | Request::SnapshotExport { .. }
                    | Request::Issues { .. }
                    | Request::Children { .. }
                    | Request::Tree { .. }
                    | Request::Inspect { .. }
                    | Request::Files { .. }
                    | Request::Open { .. }
                    | Request::Reveal { .. }
                    | Request::DuplicatesState
                    | Request::DuplicatesPause { .. }
                    | Request::Queue { .. }
                    | Request::Measure { .. }
                    | Request::CleanupPrepare { .. }
                    | Request::CleanupCancel
                    | Request::CleanupHistory
                    | Request::CleanupItems { .. }
                    | Request::Monitors
                    | Request::Activity
                    | Request::Storage
                    | Request::Report { .. }
                    | Request::Performance
                    | Request::Exists { .. }
                    | Request::RevealAll { .. }
                    | Request::CompareLevel { .. }
                    | Request::AgeFiles { .. }
                    | Request::Preview { .. }
                    | Request::Locate { .. }
            )
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", content = "data", rename_all = "camelCase")]
pub enum Event {
    Scan(ScanState),
    ScanFinished(ScanFinished),
    Duplicates(DupState),
    DuplicatesFinished(DupFinished),
    #[serde(rename_all = "camelCase")]
    Cleanup {
        done: u64,
        total: u64,
    },
    CleanupFinished(cleanup::Report),
    /// A drive was connected or disconnected.
    Volumes(Vec<Drive>),
    /// Something listed in the UI changed; the string names what.
    Changed(&'static str),
}

/// A connected drive and whether deleted files can be restored on it.
#[derive(Debug, Clone, Serialize)]
pub struct Drive {
    #[serde(flatten)]
    pub volume: crate::platform::Volume,
    pub bin: crate::platform::Bin,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanState {
    pub active: bool,
    pub paused: bool,
    pub root: String,
    pub queue: Vec<String>,
    pub progress: scanner::Progress,
    /// Items found by the previous scan of the same location: the basis of an estimate.
    pub expected_items: Option<u64>,
    /// OS-reported used bytes when a whole volume is scanned: another basis for an estimate.
    pub volume_used: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanFinished {
    pub snapshot: Option<i64>,
    pub root: String,
    pub status: String,
    pub message: String,
    pub remaining: usize,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DupState {
    pub active: bool,
    pub paused: bool,
    pub snapshot: i64,
    pub progress: Option<duplicates::Progress>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DupFinished {
    pub snapshot: i64,
    pub status: String,
    pub message: String,
}
