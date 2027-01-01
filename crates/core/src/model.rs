//! The shared filesystem model.
//!
//! A snapshot is a Merkle tree of immutable directory blocks. Each block is stored once under
//! the hash of its contents, so an unchanged folder costs nothing in later snapshots, comparing
//! snapshots can skip identical subtrees, and any folder can be opened with a single lookup.

use crate::{classify, platform::attr, Error, Result};
use serde::{Deserialize, Serialize};

pub type Hash = [u8; 16];

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CatStat {
    pub logical: u64,
    pub allocated: u64,
    pub files: u64,
}

impl CatStat {
    pub fn add(&mut self, o: &CatStat) {
        self.logical += o.logical;
        self.allocated += o.allocated;
        self.files += o.files;
    }
}

pub type Cats = [CatStat; classify::COUNT];

/// Recursive totals of a directory, stored with its entry in the parent block.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DirRef {
    /// `None` when the directory was not read; `attrs` on the entry says why.
    pub hash: Option<Hash>,
    pub files: u64,
    pub dirs: u64,
    /// Largest single file below this directory. Lets size queries skip whole subtrees.
    pub max_file: u64,
    /// Newest file modification time below this directory.
    pub newest: i64,
    /// Locations below that could not be read.
    pub unread: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    pub name: String,
    pub dir: Option<DirRef>,
    pub logical: u64,
    pub allocated: u64,
    pub modified: i64,
    pub created: i64,
    pub attrs: u32,
    pub file_id: u64,
    /// Category of a file, or the category holding most bytes of a directory.
    pub cat: u8,
}

impl Entry {
    pub fn size(&self, m: Metric) -> u64 {
        match m {
            Metric::Allocated => self.allocated,
            Metric::Logical => self.logical,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct DirBlock {
    /// Sorted by name (byte order), which makes the hash independent of listing order.
    pub entries: Vec<Entry>,
    pub cats: Cats,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Metric {
    #[default]
    Allocated,
    Logical,
}

impl DirBlock {
    pub fn encode(&self) -> (Hash, Vec<u8>) {
        let raw = postcard::to_stdvec(self).expect("plain data always serialises");
        let mut hash = [0; 16];
        hash.copy_from_slice(&blake3::hash(&raw).as_bytes()[..16]);
        (hash, lz4_flex::compress_prepend_size(&raw))
    }

    pub fn decode(hash: &Hash, data: &[u8]) -> Result<Self> {
        let raw = lz4_flex::decompress_size_prepended(data).map_err(|e| Error::Corrupt(e.to_string()))?;
        if blake3::hash(&raw).as_bytes()[..16] != hash[..] {
            return Err(Error::Corrupt("a stored folder does not match its checksum".into()));
        }
        postcard::from_bytes(&raw).map_err(|e| Error::Corrupt(e.to_string()))
    }

    pub fn get(&self, name: &str) -> Option<&Entry> {
        self.entries.binary_search_by(|e| e.name.as_str().cmp(name)).ok().map(|i| &self.entries[i])
    }
}

/// Whether an entry counts as a file. Links and excluded places are only named.
pub fn counted(e: &Entry) -> bool {
    e.dir.is_none() && e.attrs & (attr::LINK | attr::EXCLUDED) == 0
}

/// Totals of a folder from its entries: the reference (still without hash and unread places),
/// file sizes and space on disk.
pub fn summarize(entries: &[Entry]) -> (DirRef, u64, u64) {
    let mut d = DirRef { hash: None, files: 0, dirs: 0, max_file: 0, newest: 0, unread: 0 };
    let (mut logical, mut allocated) = (0, 0);
    for e in entries {
        logical += e.logical;
        allocated += e.allocated;
        if let Some(c) = &e.dir {
            d.files += c.files;
            d.dirs += c.dirs + 1;
            d.max_file = d.max_file.max(c.max_file);
            d.newest = d.newest.max(c.newest);
        } else if counted(e) {
            d.files += 1;
            d.max_file = d.max_file.max(e.logical).max(e.allocated);
            d.newest = d.newest.max(e.modified);
        }
    }
    (d, logical, allocated)
}

pub fn dominant(cats: &Cats) -> u8 {
    let mut best = classify::Category::Other as usize;
    for (i, c) in cats.iter().enumerate() {
        if c.allocated.max(c.logical) > cats[best].allocated.max(cats[best].logical) {
            best = i;
        }
    }
    best as u8
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn blocks_round_trip_and_detect_damage() {
        let e = Entry {
            name: "x".into(),
            dir: None,
            logical: 5,
            allocated: 4096,
            modified: 1,
            created: 2,
            attrs: 0,
            file_id: 9,
            cat: 1,
        };
        let b = DirBlock { entries: vec![e], cats: Default::default() };
        let (h, data) = b.encode();
        assert_eq!(DirBlock::decode(&h, &data).unwrap(), b);
        assert_eq!(b.encode().0, h, "encoding is deterministic");
        let mut wrong = h;
        wrong[0] ^= 1;
        assert!(matches!(DirBlock::decode(&wrong, &data), Err(Error::Corrupt(_))));
    }
}
