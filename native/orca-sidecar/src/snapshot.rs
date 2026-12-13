use crate::blake3_hash::{self, Blake3Hasher};
use crate::filter::strip_prefix_clean;
use crate::reflink::{self, CloneMode};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::fs::{self, Metadata, OpenOptions};
use std::io::{self, Write};
use std::num::NonZeroUsize;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Condvar, Mutex};
use std::thread;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

const SCHEMA_VERSION: u32 = 2;
const HASH_ALGORITHM: &str = "blake3";
const MAX_SYMLINK_HOPS: usize = 40;
const DEFAULT_CACHE_DIRS: &[&str] = &[".cache", "node_modules", "target", "dist", "build"];
const INLINE_WORK_THRESHOLD: usize = 16;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EntryKind {
    File,
    Directory,
    Link,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BaselineEntry {
    pub kind: EntryKind,
    pub mode: u32,
    pub size: u64,
    pub mtime_ns: i128,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IgnoreRulesConfig {
    #[serde(default = "default_true")]
    pub default_ignores: bool,
    #[serde(default)]
    pub patterns: Vec<String>,
}

impl Default for IgnoreRulesConfig {
    fn default() -> Self {
        Self {
            default_ignores: true,
            patterns: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BaselineFile {
    pub schema_version: u32,
    pub hash_algorithm: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ignore_rules: Option<IgnoreRulesConfig>,
    pub entries: BTreeMap<String, BaselineEntry>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotCreateSummary {
    pub ok: bool,
    pub files: usize,
    pub reflinked: usize,
    pub copied: usize,
    pub directories: usize,
    pub links: usize,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChangeKind {
    Added,
    Modified,
    Deleted,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotChange {
    pub path: String,
    pub kind: ChangeKind,
    pub source_changed: bool,
    pub conflict: bool,
    pub copy_revision: String,
    pub source_revision: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub apply_revision: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not", default)]
    pub type_changed: bool,
}

#[derive(Debug)]
struct CreateArgs {
    source: PathBuf,
    dest: PathBuf,
    baseline: PathBuf,
    ignore_file: Option<PathBuf>,
    no_default_ignores: bool,
}

#[derive(Debug)]
struct DiffArgs {
    source: PathBuf,
    copy: PathBuf,
    baseline: PathBuf,
    ignore_file: Option<PathBuf>,
    no_default_ignores: bool,
}

pub fn run_snapshot_command(args: &[String]) -> Result<(), String> {
    let Some(action) = args.first().map(String::as_str) else {
        return Err("missing snapshot action (expected 'create' or 'diff')".into());
    };
    match action {
        "create" => {
            let parsed = parse_create_args(&args[1..])?;
            let summary = create_snapshot(&parsed)?;
            let json = serde_json::to_string(&summary)
                .map_err(|err| format!("failed to serialize summary: {err}"))?;
            println!("{json}");
            Ok(())
        }
        "diff" => {
            let parsed = parse_diff_args(&args[1..])?;
            let changes = diff_snapshot(&parsed)?;
            let json = serde_json::to_string(&changes)
                .map_err(|err| format!("failed to serialize diff output: {err}"))?;
            println!("{json}");
            Ok(())
        }
        other => Err(format!(
            "unknown snapshot action '{other}' (expected 'create' or 'diff')"
        )),
    }
}

fn next_flag_value<'a>(
    flag: &str,
    inline: Option<&'a str>,
    iter: &mut std::slice::Iter<'a, String>,
) -> Result<&'a str, String> {
    if let Some(val) = inline {
        if val.is_empty() {
            return Err(format!("missing value for {flag}"));
        }
        return Ok(val);
    }
    iter.next()
        .map(String::as_str)
        .filter(|val| !val.is_empty())
        .ok_or_else(|| format!("missing value for {flag}"))
}

fn split_flag(arg: &str) -> (&str, Option<&str>) {
    match arg.split_once('=') {
        Some((k, v)) => (k, Some(v)),
        None => (arg, None),
    }
}

fn parse_create_args(args: &[String]) -> Result<CreateArgs, String> {
    let mut source: Option<PathBuf> = None;
    let mut dest: Option<PathBuf> = None;
    let mut baseline: Option<PathBuf> = None;
    let mut ignore_file: Option<PathBuf> = None;
    let mut no_default_ignores = false;

    let mut iter = args.iter();
    while let Some(raw) = iter.next() {
        let (flag, inline) = split_flag(raw);
        match flag {
            "--source" => {
                source = Some(PathBuf::from(next_flag_value(flag, inline, &mut iter)?));
            }
            "--dest" => {
                dest = Some(PathBuf::from(next_flag_value(flag, inline, &mut iter)?));
            }
            "--baseline" => {
                baseline = Some(PathBuf::from(next_flag_value(flag, inline, &mut iter)?));
            }
            "--ignore-file" => {
                ignore_file = Some(PathBuf::from(next_flag_value(flag, inline, &mut iter)?));
            }
            "--no-default-ignores" => {
                if inline.is_some() {
                    return Err("--no-default-ignores does not take a value".into());
                }
                no_default_ignores = true;
            }
            other => return Err(format!("unknown flag for snapshot create: {other}")),
        }
    }

    Ok(CreateArgs {
        source: source.ok_or("missing required --source <dir>")?,
        dest: dest.ok_or("missing required --dest <dir>")?,
        baseline: baseline.ok_or("missing required --baseline <file>")?,
        ignore_file,
        no_default_ignores,
    })
}

fn parse_diff_args(args: &[String]) -> Result<DiffArgs, String> {
    let mut source: Option<PathBuf> = None;
    let mut copy: Option<PathBuf> = None;
    let mut baseline: Option<PathBuf> = None;
    let mut ignore_file: Option<PathBuf> = None;
    let mut no_default_ignores = false;

    let mut iter = args.iter();
    while let Some(raw) = iter.next() {
        let (flag, inline) = split_flag(raw);
        match flag {
            "--source" => {
                source = Some(PathBuf::from(next_flag_value(flag, inline, &mut iter)?));
            }
            "--copy" => {
                copy = Some(PathBuf::from(next_flag_value(flag, inline, &mut iter)?));
            }
            "--baseline" => {
                baseline = Some(PathBuf::from(next_flag_value(flag, inline, &mut iter)?));
            }
            "--ignore-file" => {
                ignore_file = Some(PathBuf::from(next_flag_value(flag, inline, &mut iter)?));
            }
            "--no-default-ignores" => {
                if inline.is_some() {
                    return Err("--no-default-ignores does not take a value".into());
                }
                no_default_ignores = true;
            }
            other => return Err(format!("unknown flag for snapshot diff: {other}")),
        }
    }

    Ok(DiffArgs {
        source: source.ok_or("missing required --source <dir>")?,
        copy: copy.ok_or("missing required --copy <dir>")?,
        baseline: baseline.ok_or("missing required --baseline <file>")?,
        ignore_file,
        no_default_ignores,
    })
}

struct IgnoreRule {
    negated: bool,
    dir_only: bool,
    regex: Regex,
}

struct SnapshotIgnoreFilter {
    default_ignores: bool,
    rules: Vec<IgnoreRule>,
}

impl SnapshotIgnoreFilter {
    fn from_config(config: &IgnoreRulesConfig) -> Result<Self, String> {
        let mut rules = Vec::with_capacity(config.patterns.len());
        for raw_line in &config.patterns {
            if let Some(rule) = compile_ignore_line(raw_line)? {
                rules.push(rule);
            }
        }
        Ok(Self {
            default_ignores: config.default_ignores,
            rules,
        })
    }

    fn is_ignored(&self, rel_path: &str, entry_name: &str, is_dir: bool) -> bool {
        if entry_name.eq_ignore_ascii_case(".git") {
            return true;
        }
        let mut ignored =
            self.default_ignores && is_dir && DEFAULT_CACHE_DIRS.contains(&entry_name);
        for rule in &self.rules {
            if rule.dir_only && !is_dir {
                continue;
            }
            if rule.regex.is_match(rel_path) {
                ignored = !rule.negated;
            }
        }
        ignored
    }
}

fn parse_ignore_file_lines(path: &Path) -> Result<Vec<String>, String> {
    let contents = fs::read_to_string(path)
        .map_err(|err| format!("failed to read ignore file '{}': {err}", path.display()))?;
    let mut patterns = Vec::new();
    for line in contents.lines() {
        let trimmed = trim_ignore_line(line);
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        patterns.push(trimmed.to_string());
    }
    Ok(patterns)
}

fn trim_ignore_line(line: &str) -> &str {
    let line = line.trim_start_matches([' ', '\t']);
    let bytes = line.as_bytes();
    let mut end = bytes.len();
    while end > 0 && matches!(bytes[end - 1], b' ' | b'\t' | b'\r') {
        if end >= 2 && bytes[end - 2] == b'\\' {
            break;
        }
        end -= 1;
    }
    &line[..end]
}

fn compile_ignore_line(raw: &str) -> Result<Option<IgnoreRule>, String> {
    let trimmed = trim_ignore_line(raw);
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return Ok(None);
    }

    let (negated, rest) = if let Some(stripped) = trimmed.strip_prefix('!') {
        (true, stripped)
    } else if let Some(stripped) = trimmed.strip_prefix("\\!") {
        (false, stripped)
    } else if let Some(stripped) = trimmed.strip_prefix("\\#") {
        (false, stripped)
    } else {
        (false, trimmed)
    };

    let normalized = rest.replace('\\', "/");
    let (dir_only, rest) = match normalized.strip_suffix('/') {
        Some(stripped) => (true, stripped),
        None => (false, normalized.as_str()),
    };
    let (anchored, pattern) = match rest.strip_prefix('/') {
        Some(stripped) => (true, stripped),
        None => (false, rest),
    };
    if pattern.is_empty() {
        return Ok(None);
    }

    let has_slash = pattern.contains('/');
    let body = glob_to_regex_body(pattern);
    let source = if anchored || has_slash {
        format!("^{body}$")
    } else {
        format!("^(?:.*/)?{body}$")
    };
    let regex =
        Regex::new(&source).map_err(|err| format!("invalid ignore pattern '{raw}': {err}"))?;

    Ok(Some(IgnoreRule {
        negated,
        dir_only,
        regex,
    }))
}

fn glob_to_regex_body(pattern: &str) -> String {
    let chars: Vec<char> = pattern.chars().collect();
    let mut out = String::with_capacity(pattern.len() * 2);
    let mut i = 0usize;
    while i < chars.len() {
        match chars[i] {
            '*' => {
                if i + 1 < chars.len() && chars[i + 1] == '*' {
                    i += 2;
                    if i < chars.len() && chars[i] == '/' {
                        i += 1;
                        out.push_str("(?:.*/)?");
                    } else {
                        out.push_str(".*");
                    }
                } else {
                    i += 1;
                    out.push_str("[^/]*");
                }
            }
            '?' => {
                i += 1;
                out.push_str("[^/]");
            }
            '[' => {
                let start = i;
                i += 1;
                let mut cls = String::from("[");
                if i < chars.len() && (chars[i] == '!' || chars[i] == '^') {
                    cls.push('^');
                    i += 1;
                }
                let mut has_member = false;
                let mut closed = false;
                while i < chars.len() {
                    if chars[i] == ']' && has_member {
                        cls.push(']');
                        i += 1;
                        closed = true;
                        break;
                    }
                    if chars[i] == ']' {
                        cls.push_str("\\]");
                    } else {
                        cls.push(chars[i]);
                    }
                    has_member = true;
                    i += 1;
                }
                if closed {
                    out.push_str(&cls);
                } else {
                    out.push_str("\\[");
                    i = start + 1;
                }
            }
            c => {
                if matches!(
                    c,
                    '.' | '+' | '^' | '$' | '(' | ')' | '|' | '\\' | '{' | '}' | ']'
                ) {
                    out.push('\\');
                }
                out.push(c);
                i += 1;
            }
        }
    }
    out
}

fn strip_windows_verbatim(path: PathBuf) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        let text = path.to_string_lossy();
        if let Some(unc) = text.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{unc}"));
        }
        if let Some(stripped) = text.strip_prefix(r"\\?\") {
            let bytes = stripped.as_bytes();
            if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
                return PathBuf::from(stripped);
            }
        }
    }
    path
}

fn normalize_lexical(path: &Path) -> Result<PathBuf, String> {
    let absolute = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|err| format!("failed to resolve current directory: {err}"))?
            .join(path)
    };
    let mut normalized = PathBuf::new();
    let mut normal_depth = 0usize;
    for comp in absolute.components() {
        match comp {
            Component::Prefix(prefix) => normalized.push(prefix.as_os_str()),
            Component::RootDir => normalized.push(comp.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                if normal_depth > 0 {
                    normalized.pop();
                    normal_depth -= 1;
                }
            }
            Component::Normal(seg) => {
                normalized.push(seg);
                normal_depth += 1;
            }
        }
    }
    Ok(strip_windows_verbatim(normalized))
}

fn nearest_existing_realpath(path: &Path) -> Result<PathBuf, String> {
    let abs = normalize_lexical(path)?;
    if let Ok(canonical) = fs::canonicalize(&abs) {
        return Ok(strip_windows_verbatim(canonical));
    }

    let mut tail: Vec<std::ffi::OsString> = Vec::new();
    let mut cursor = abs.as_path();
    while let Some(parent) = cursor.parent() {
        if let Some(name) = cursor.file_name() {
            tail.push(name.to_os_string());
        }
        if let Ok(canonical_parent) = fs::canonicalize(parent) {
            let mut result = strip_windows_verbatim(canonical_parent);
            for part in tail.into_iter().rev() {
                result.push(part);
            }
            return Ok(result);
        }
        if parent == cursor {
            break;
        }
        cursor = parent;
    }
    Ok(abs)
}

fn paths_contain_each_other(a: &Path, b: &Path) -> bool {
    strip_prefix_clean(a, b).is_some() || strip_prefix_clean(b, a).is_some()
}

fn validate_symlink_within_root(
    canonical_root: &Path,
    link_path: &Path,
    rel_key: &str,
) -> Result<String, String> {
    let first_target = fs::read_link(link_path)
        .map_err(|err| format!("failed to read symlink '{rel_key}': {err}"))?;
    let target_str = first_target
        .to_str()
        .ok_or_else(|| format!("symlink target is not valid UTF-8: {rel_key}"))?
        .to_string();

    let mut current = link_path.to_path_buf();
    for _ in 0..MAX_SYMLINK_HOPS {
        let raw_target = fs::read_link(&current)
            .map_err(|err| format!("failed to read symlink '{rel_key}': {err}"))?;
        if raw_target.is_absolute() {
            return Err(format!(
                "Link cannot be isolated in a task folder (absolute target): {rel_key}"
            ));
        }
        let Some(parent) = current.parent() else {
            return Err(format!(
                "Link cannot be isolated in a task folder: {rel_key}"
            ));
        };
        let lexical = normalize_lexical(&parent.join(&raw_target))?;
        if strip_prefix_clean(&lexical, canonical_root).is_none() {
            return Err(format!(
                "Link cannot be isolated in a task folder (escapes source root): {rel_key}"
            ));
        }

        match fs::symlink_metadata(&lexical) {
            Ok(meta) if meta.file_type().is_symlink() => {
                current = lexical;
            }
            Ok(_) => {
                let resolved = fs::canonicalize(link_path).map_err(|err| {
                    format!("Link cannot be isolated in a task folder ({err}): {rel_key}")
                })?;
                let resolved = strip_windows_verbatim(resolved);
                if strip_prefix_clean(&resolved, canonical_root).is_none() {
                    return Err(format!(
                        "Link cannot be isolated in a task folder (resolved outside source root): {rel_key}"
                    ));
                }
                return Ok(target_str);
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                let nearest = nearest_existing_realpath(&lexical)?;
                if strip_prefix_clean(&nearest, canonical_root).is_none() {
                    return Err(format!(
                        "Link cannot be isolated in a task folder (dangling target escapes source root): {rel_key}"
                    ));
                }
                return Ok(target_str);
            }
            Err(err) => {
                return Err(format!(
                    "Link cannot be isolated in a task folder ({err}): {rel_key}"
                ));
            }
        }
    }

    Err(format!(
        "Link cannot be isolated in a task folder (symlink loop): {rel_key}"
    ))
}

fn metadata_mode(meta: &Metadata) -> u32 {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o777
    }
    #[cfg(not(unix))]
    {
        if meta.is_dir() {
            0o755
        } else if meta.permissions().readonly() {
            0o444
        } else {
            0o644
        }
    }
}

fn metadata_mtime_ns(meta: &Metadata) -> i128 {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        i128::from(meta.mtime()) * 1_000_000_000 + i128::from(meta.mtime_nsec())
    }
    #[cfg(not(unix))]
    {
        match meta.modified() {
            Ok(time) => match time.duration_since(UNIX_EPOCH) {
                Ok(dur) => dur.as_nanos() as i128,
                Err(err) => -(err.duration().as_nanos() as i128),
            },
            Err(_) => 0,
        }
    }
}

fn worker_count(work_items: usize) -> usize {
    if work_items <= INLINE_WORK_THRESHOLD {
        return 1;
    }
    let cpus = thread::available_parallelism()
        .map(NonZeroUsize::get)
        .unwrap_or(4);
    cpus.clamp(1, 16).min(work_items)
}

#[derive(Debug)]
struct WalkDirEntry {
    rel_path: String,
    mode: u32,
    mtime_ns: i128,
}

#[derive(Debug)]
struct WalkLinkEntry {
    rel_path: String,
    src_path: PathBuf,
    target: String,
    mode: u32,
    mtime_ns: i128,
}

#[derive(Debug)]
struct WalkFileEntry {
    rel_path: String,
    src_path: PathBuf,
    mode: u32,
    size: u64,
    mtime_ns: i128,
}

struct WalkResult {
    dirs: Vec<WalkDirEntry>,
    links: Vec<WalkLinkEntry>,
    files: Vec<WalkFileEntry>,
}

struct WalkQueue {
    pending: VecDeque<(PathBuf, String)>,
    active: usize,
    aborted: bool,
    error: Option<String>,
}

fn walk_tree_parallel(
    canonical_root: &Path,
    ignore: &SnapshotIgnoreFilter,
    validate_links: bool,
) -> Result<WalkResult, String> {
    let num_workers = thread::available_parallelism()
        .map(NonZeroUsize::get)
        .unwrap_or(4)
        .clamp(1, 8);

    let state = (
        Mutex::new(WalkQueue {
            pending: VecDeque::from([(canonical_root.to_path_buf(), String::new())]),
            active: 0,
            aborted: false,
            error: None,
        }),
        Condvar::new(),
    );

    let partials: Mutex<Vec<WalkResult>> = Mutex::new(Vec::with_capacity(num_workers));

    thread::scope(|scope| {
        for _ in 0..num_workers {
            scope.spawn(|| {
                let mut local_dirs = Vec::new();
                let mut local_links = Vec::new();
                let mut local_files = Vec::new();
                let (lock, cv) = &state;

                loop {
                    let task = {
                        let mut guard = match lock.lock() {
                            Ok(g) => g,
                            Err(_) => return,
                        };
                        loop {
                            if guard.aborted {
                                return;
                            }
                            if let Some(next) = guard.pending.pop_front() {
                                guard.active += 1;
                                break Some(next);
                            }
                            if guard.active == 0 {
                                cv.notify_all();
                                break None;
                            }
                            guard = match cv.wait(guard) {
                                Ok(g) => g,
                                Err(_) => return,
                            };
                        }
                    };

                    let Some((dir_path, rel_prefix)) = task else {
                        break;
                    };

                    let scan_res = scan_single_directory(
                        canonical_root,
                        &dir_path,
                        &rel_prefix,
                        ignore,
                        validate_links,
                        &mut local_dirs,
                        &mut local_links,
                        &mut local_files,
                    );

                    let Ok(mut guard) = lock.lock() else {
                        return;
                    };
                    guard.active -= 1;
                    match scan_res {
                        Ok(child_dirs) => {
                            if !child_dirs.is_empty() {
                                guard.pending.extend(child_dirs);
                                cv.notify_all();
                            } else if guard.active == 0 && guard.pending.is_empty() {
                                cv.notify_all();
                            }
                        }
                        Err(err) => {
                            guard.aborted = true;
                            if guard.error.is_none() {
                                guard.error = Some(err);
                            }
                            cv.notify_all();
                            return;
                        }
                    }
                }

                if let Ok(mut out) = partials.lock() {
                    out.push(WalkResult {
                        dirs: local_dirs,
                        links: local_links,
                        files: local_files,
                    });
                }
            });
        }
    });

    let queue = state
        .0
        .into_inner()
        .map_err(|_| "directory walk lock poisoned".to_string())?;
    if let Some(err) = queue.error {
        return Err(err);
    }

    let mut merged = WalkResult {
        dirs: Vec::new(),
        links: Vec::new(),
        files: Vec::new(),
    };
    let all = partials
        .into_inner()
        .map_err(|_| "directory walk output lock poisoned".to_string())?;
    for mut part in all {
        merged.dirs.append(&mut part.dirs);
        merged.links.append(&mut part.links);
        merged.files.append(&mut part.files);
    }
    Ok(merged)
}

#[allow(clippy::too_many_arguments)]
fn scan_single_directory(
    canonical_root: &Path,
    dir_path: &Path,
    rel_prefix: &str,
    ignore: &SnapshotIgnoreFilter,
    validate_links: bool,
    local_dirs: &mut Vec<WalkDirEntry>,
    local_links: &mut Vec<WalkLinkEntry>,
    local_files: &mut Vec<WalkFileEntry>,
) -> Result<Vec<(PathBuf, String)>, String> {
    let entries = fs::read_dir(dir_path)
        .map_err(|err| format!("failed to read directory '{}': {err}", dir_path.display()))?;
    let mut child_dirs = Vec::new();

    for entry_res in entries {
        let entry = entry_res
            .map_err(|err| format!("failed to iterate '{}': {err}", dir_path.display()))?;
        let file_name = entry.file_name();
        let name = file_name
            .to_str()
            .ok_or_else(|| format!("non-UTF-8 entry name in '{}'", dir_path.display()))?;

        // Fast skip for .git before calling file_type/metadata.
        if name.eq_ignore_ascii_case(".git") {
            continue;
        }

        let rel_path = if rel_prefix.is_empty() {
            name.to_string()
        } else {
            format!("{rel_prefix}/{name}")
        };

        let file_type = entry
            .file_type()
            .map_err(|err| format!("failed to inspect file type '{rel_path}': {err}"))?;
        let is_dir = file_type.is_dir();

        if ignore.is_ignored(&rel_path, name, is_dir) {
            continue;
        }

        let full_path = entry.path();
        let meta = entry
            .metadata()
            .map_err(|err| format!("failed to stat '{rel_path}': {err}"))?;
        let mode = metadata_mode(&meta);
        let mtime_ns = metadata_mtime_ns(&meta);

        if file_type.is_symlink() {
            let target = if validate_links {
                validate_symlink_within_root(canonical_root, &full_path, &rel_path)?
            } else {
                let raw = fs::read_link(&full_path)
                    .map_err(|err| format!("failed to read symlink '{rel_path}': {err}"))?;
                raw.to_str()
                    .ok_or_else(|| format!("symlink target is not valid UTF-8: {rel_path}"))?
                    .to_string()
            };
            local_links.push(WalkLinkEntry {
                rel_path,
                src_path: full_path,
                target,
                mode,
                mtime_ns,
            });
        } else if is_dir {
            local_dirs.push(WalkDirEntry {
                rel_path: rel_path.clone(),
                mode,
                mtime_ns,
            });
            child_dirs.push((full_path, rel_path));
        } else if file_type.is_file() {
            local_files.push(WalkFileEntry {
                rel_path,
                src_path: full_path,
                mode,
                size: meta.len(),
                mtime_ns,
            });
        } else {
            return Err(format!("Unsupported entry in task folder: {rel_path}"));
        }
    }

    Ok(child_dirs)
}

fn load_ignore_config(
    source_root: &Path,
    explicit_ignore_file: Option<&Path>,
    no_default_ignores: bool,
) -> Result<IgnoreRulesConfig, String> {
    let patterns = if let Some(path) = explicit_ignore_file {
        parse_ignore_file_lines(path)?
    } else {
        let candidate = source_root.join(".orcaignore");
        match fs::symlink_metadata(&candidate) {
            Ok(meta) if meta.file_type().is_file() => parse_ignore_file_lines(&candidate)?,
            _ => Vec::new(),
        }
    };
    Ok(IgnoreRulesConfig {
        default_ignores: !no_default_ignores,
        patterns,
    })
}

fn create_symlink_entry(src_link_path: &Path, target: &str, dst_path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        let _ = src_link_path;
        std::os::unix::fs::symlink(target, dst_path)
    }
    #[cfg(windows)]
    {
        let is_dir_target = fs::metadata(src_link_path).is_ok_and(|m| m.is_dir());
        if is_dir_target {
            std::os::windows::fs::symlink_dir(target, dst_path)
        } else {
            std::os::windows::fs::symlink_file(target, dst_path)
        }
    }
}

fn rel_to_native_path(root: &Path, rel_path: &str) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        root.join(rel_path.replace('/', "\\"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        root.join(rel_path)
    }
}

fn make_tree_writable_best_effort(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = fs::symlink_metadata(path) {
            if meta.file_type().is_dir() {
                let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o700));
                if let Ok(entries) = fs::read_dir(path) {
                    for entry in entries.flatten() {
                        make_tree_writable_best_effort(&entry.path());
                    }
                }
            }
        }
    }
    #[cfg(not(unix))]
    {
        if let Ok(meta) = fs::symlink_metadata(path) {
            if !meta.file_type().is_symlink() {
                let mut perms = meta.permissions();
                if perms.readonly() {
                    #[allow(clippy::permissions_set_readonly_false)]
                    perms.set_readonly(false);
                    let _ = fs::set_permissions(path, perms);
                }
                if meta.file_type().is_dir() {
                    if let Ok(entries) = fs::read_dir(path) {
                        for entry in entries.flatten() {
                            make_tree_writable_best_effort(&entry.path());
                        }
                    }
                }
            }
        }
    }
}

fn remove_dir_all_best_effort(path: &Path) {
    if fs::remove_dir_all(path).is_err() {
        make_tree_writable_best_effort(path);
        let _ = fs::remove_dir_all(path);
    }
}

fn cleanup_dest(dest: &Path, created_dest: bool) {
    if created_dest {
        remove_dir_all_best_effort(dest);
        return;
    }
    if let Ok(entries) = fs::read_dir(dest) {
        for entry in entries.flatten() {
            let p = entry.path();
            if let Ok(meta) = fs::symlink_metadata(&p) {
                if meta.file_type().is_dir() {
                    remove_dir_all_best_effort(&p);
                } else {
                    let _ = fs::remove_file(&p);
                }
            }
        }
    }
}

fn write_baseline_atomic(baseline_path: &Path, baseline: &BaselineFile) -> Result<(), String> {
    let parent = baseline_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent).map_err(|err| {
        format!(
            "failed to create baseline parent directory '{}': {err}",
            parent.display()
        )
    })?;

    let payload = serde_json::to_vec(baseline)
        .map_err(|err| format!("failed to serialize baseline JSON: {err}"))?;
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp_path = parent.join(format!(".orca-baseline-{}-{nanos}.tmp", std::process::id()));

    let write_res = (|| -> io::Result<()> {
        let mut opts = OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts.open(&tmp_path)?;
        file.write_all(&payload)?;
        file.flush()?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!(
            "failed to write temporary baseline '{}': {err}",
            tmp_path.display()
        ));
    }

    #[cfg(target_os = "windows")]
    if baseline_path.exists() {
        let _ = fs::remove_file(baseline_path);
    }

    if let Err(err) = fs::rename(&tmp_path, baseline_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!(
            "failed to publish baseline '{}': {err}",
            baseline_path.display()
        ));
    }

    Ok(())
}

fn create_snapshot(args: &CreateArgs) -> Result<SnapshotCreateSummary, String> {
    let started = Instant::now();

    let canonical_source = fs::canonicalize(&args.source)
        .map(strip_windows_verbatim)
        .map_err(|err| {
            format!(
                "source directory '{}' does not exist or cannot be resolved: {err}",
                args.source.display()
            )
        })?;
    if !fs::metadata(&canonical_source)
        .map_err(|err| format!("failed to stat source '{}': {err}", args.source.display()))?
        .is_dir()
    {
        return Err(format!(
            "source path '{}' is not a directory",
            args.source.display()
        ));
    }

    let canonical_dest = nearest_existing_realpath(&args.dest)?;
    if paths_contain_each_other(&canonical_source, &canonical_dest) {
        return Err("Task copy and project folder must not contain each other.".into());
    }

    let canonical_baseline = nearest_existing_realpath(&args.baseline)?;
    if strip_prefix_clean(&canonical_baseline, &canonical_source).is_some()
        || strip_prefix_clean(&canonical_baseline, &canonical_dest).is_some()
    {
        return Err(
            "Baseline file must not reside inside the source or destination directory.".into(),
        );
    }

    let created_dest = match fs::symlink_metadata(&args.dest) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.file_type().is_dir() {
                return Err(format!(
                    "destination path '{}' already exists and is not a directory",
                    args.dest.display()
                ));
            }
            let mut entries = fs::read_dir(&args.dest).map_err(|err| {
                format!(
                    "failed to inspect destination '{}': {err}",
                    args.dest.display()
                )
            })?;
            if entries.next().is_some() {
                return Err(format!(
                    "destination directory '{}' already exists and is not empty",
                    args.dest.display()
                ));
            }
            false
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => true,
        Err(err) => {
            return Err(format!(
                "failed to inspect destination '{}': {err}",
                args.dest.display()
            ));
        }
    };

    let ignore_config = load_ignore_config(
        &canonical_source,
        args.ignore_file.as_deref(),
        args.no_default_ignores,
    )?;
    let ignore_filter = SnapshotIgnoreFilter::from_config(&ignore_config)?;

    // Validate the full source tree (including escaping symlinks & unsupported entries) before writing.
    let mut walk = walk_tree_parallel(&canonical_source, &ignore_filter, true)?;
    walk.dirs.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));

    if created_dest {
        fs::create_dir_all(&args.dest).map_err(|err| {
            format!(
                "failed to create destination directory '{}': {err}",
                args.dest.display()
            )
        })?;
    }

    let publish_res = (|| -> Result<SnapshotCreateSummary, String> {
        let mut baseline_entries: BTreeMap<String, BaselineEntry> = BTreeMap::new();

        for dir in &walk.dirs {
            let dst_dir = rel_to_native_path(&args.dest, &dir.rel_path);
            fs::create_dir(&dst_dir).map_err(|err| {
                format!("failed to create directory '{}': {err}", dst_dir.display())
            })?;
            baseline_entries.insert(
                dir.rel_path.clone(),
                BaselineEntry {
                    kind: EntryKind::Directory,
                    mode: dir.mode,
                    size: 0,
                    mtime_ns: dir.mtime_ns,
                    hash: None,
                    target: None,
                },
            );
        }

        for link in &walk.links {
            let dst_link = rel_to_native_path(&args.dest, &link.rel_path);
            create_symlink_entry(&link.src_path, &link.target, &dst_link).map_err(|err| {
                format!("failed to create symlink '{}': {err}", dst_link.display())
            })?;
            let link_meta = fs::symlink_metadata(&dst_link).ok();
            let link_mtime_ns = link_meta
                .as_ref()
                .map(metadata_mtime_ns)
                .unwrap_or(link.mtime_ns);
            let link_mode = link_meta.as_ref().map(metadata_mode).unwrap_or(link.mode);
            baseline_entries.insert(
                link.rel_path.clone(),
                BaselineEntry {
                    kind: EntryKind::Link,
                    mode: link_mode,
                    size: link.target.len() as u64,
                    mtime_ns: link_mtime_ns,
                    hash: None,
                    target: Some(link.target.clone()),
                },
            );
        }

        let batch = clone_and_hash_files_parallel(&args.dest, &walk.files)?;
        for (rel_path, entry) in batch.entries {
            baseline_entries.insert(rel_path, entry);
        }

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            // Apply source directory modes bottom-up so read-only dirs still accepted their children.
            for dir in walk.dirs.iter().rev() {
                if dir.mode != 0o755 {
                    let dst_dir = rel_to_native_path(&args.dest, &dir.rel_path);
                    let _ = fs::set_permissions(&dst_dir, fs::Permissions::from_mode(dir.mode));
                }
            }
        }

        let baseline = BaselineFile {
            schema_version: SCHEMA_VERSION,
            hash_algorithm: HASH_ALGORITHM.to_string(),
            ignore_rules: Some(ignore_config),
            entries: baseline_entries,
        };
        write_baseline_atomic(&args.baseline, &baseline)?;

        Ok(SnapshotCreateSummary {
            ok: true,
            files: walk.files.len(),
            reflinked: batch.reflinked,
            copied: batch.copied,
            directories: walk.dirs.len(),
            links: walk.links.len(),
            duration_ms: started.elapsed().as_millis() as u64,
        })
    })();

    if publish_res.is_err() {
        cleanup_dest(&args.dest, created_dest);
    }
    publish_res
}

fn clone_and_hash_single_file(
    dest_root: &Path,
    file: &WalkFileEntry,
) -> Result<(String, BaselineEntry, CloneMode), String> {
    let dst_path = rel_to_native_path(dest_root, &file.rel_path);
    let mut streamed_hasher = Blake3Hasher::new();
    let mode = reflink::clone_or_copy_with_observer(&file.src_path, &dst_path, |chunk| {
        streamed_hasher.update(chunk);
    })
    .map_err(|err| format!("failed to copy '{}': {err}", file.rel_path))?;

    let hash_hex = match mode {
        CloneMode::Reflinked => blake3_hash::hash_file_hex(&dst_path)
            .map_err(|err| format!("failed to hash cloned file '{}': {err}", file.rel_path))?,
        CloneMode::Copied => streamed_hasher.finalize_hex(),
    };

    let dst_meta = fs::symlink_metadata(&dst_path)
        .map_err(|err| format!("failed to stat copied file '{}': {err}", file.rel_path))?;
    let entry = BaselineEntry {
        kind: EntryKind::File,
        mode: metadata_mode(&dst_meta),
        size: dst_meta.len(),
        mtime_ns: metadata_mtime_ns(&dst_meta),
        hash: Some(hash_hex),
        target: None,
    };
    Ok((file.rel_path.clone(), entry, mode))
}

struct ClonedFilesBatch {
    entries: Vec<(String, BaselineEntry)>,
    reflinked: usize,
    copied: usize,
}

fn clone_and_hash_files_parallel(
    dest_root: &Path,
    files: &[WalkFileEntry],
) -> Result<ClonedFilesBatch, String> {
    if files.is_empty() {
        return Ok(ClonedFilesBatch {
            entries: Vec::new(),
            reflinked: 0,
            copied: 0,
        });
    }

    let workers = worker_count(files.len());
    if workers == 1 {
        let mut results = Vec::with_capacity(files.len());
        let mut reflinked = 0usize;
        let mut copied = 0usize;
        for file in files {
            let (rel, entry, mode) = clone_and_hash_single_file(dest_root, file)?;
            match mode {
                CloneMode::Reflinked => reflinked += 1,
                CloneMode::Copied => copied += 1,
            }
            results.push((rel, entry));
        }
        return Ok(ClonedFilesBatch {
            entries: results,
            reflinked,
            copied,
        });
    }

    let chunk_size = (files.len() / (workers * 8)).clamp(1, 32);
    let next_idx = AtomicUsize::new(0);
    let aborted = AtomicBool::new(false);
    let reflinked_total = AtomicUsize::new(0);
    let copied_total = AtomicUsize::new(0);
    let first_error: Mutex<Option<String>> = Mutex::new(None);
    let collected: Mutex<Vec<Vec<(String, BaselineEntry)>>> =
        Mutex::new(Vec::with_capacity(workers));

    thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                let mut local = Vec::new();
                let mut local_reflinked = 0usize;
                let mut local_copied = 0usize;
                loop {
                    if aborted.load(Ordering::Acquire) {
                        break;
                    }
                    let start = next_idx.fetch_add(chunk_size, Ordering::Relaxed);
                    if start >= files.len() {
                        break;
                    }
                    let end = (start + chunk_size).min(files.len());
                    for file in &files[start..end] {
                        if aborted.load(Ordering::Acquire) {
                            break;
                        }
                        match clone_and_hash_single_file(dest_root, file) {
                            Ok((rel, entry, mode)) => {
                                match mode {
                                    CloneMode::Reflinked => local_reflinked += 1,
                                    CloneMode::Copied => local_copied += 1,
                                }
                                local.push((rel, entry));
                            }
                            Err(err) => {
                                aborted.store(true, Ordering::Release);
                                if let Ok(mut slot) = first_error.lock() {
                                    if slot.is_none() {
                                        *slot = Some(err);
                                    }
                                }
                                return;
                            }
                        }
                    }
                }
                reflinked_total.fetch_add(local_reflinked, Ordering::Relaxed);
                copied_total.fetch_add(local_copied, Ordering::Relaxed);
                if let Ok(mut out) = collected.lock() {
                    out.push(local);
                }
            });
        }
    });

    if let Some(err) = first_error
        .into_inner()
        .map_err(|_| "clone worker error lock poisoned".to_string())?
    {
        return Err(err);
    }

    let chunks = collected
        .into_inner()
        .map_err(|_| "clone worker output lock poisoned".to_string())?;
    let mut results = Vec::with_capacity(files.len());
    for mut part in chunks {
        results.append(&mut part);
    }
    Ok(ClonedFilesBatch {
        entries: results,
        reflinked: reflinked_total.load(Ordering::Relaxed),
        copied: copied_total.load(Ordering::Relaxed),
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum EntrySig {
    Directory,
    Link(String),
    File { exec_bits: u32, hash: String },
}

impl EntrySig {
    fn kind(&self) -> EntryKind {
        match self {
            Self::Directory => EntryKind::Directory,
            Self::Link(_) => EntryKind::Link,
            Self::File { .. } => EntryKind::File,
        }
    }

    fn as_canonical_string(&self) -> String {
        match self {
            Self::Directory => "directory".to_string(),
            Self::Link(target) => format!("link:{target}"),
            Self::File { exec_bits, hash } => format!("file:{exec_bits}:{hash}"),
        }
    }
}

fn baseline_entry_sig(entry: &BaselineEntry) -> Result<EntrySig, String> {
    match entry.kind {
        EntryKind::Directory => Ok(EntrySig::Directory),
        EntryKind::Link => Ok(EntrySig::Link(entry.target.clone().unwrap_or_default())),
        EntryKind::File => {
            let hash = entry
                .hash
                .clone()
                .ok_or_else(|| "baseline file entry missing hash".to_string())?;
            Ok(EntrySig::File {
                exec_bits: entry.mode & 0o111,
                hash,
            })
        }
    }
}

fn entry_revision(path: &str, sig: Option<&EntrySig>) -> String {
    let sig_text = sig.map(EntrySig::as_canonical_string);
    let payload = serde_json::to_string(&(path, sig_text)).unwrap_or_default();
    blake3_hash::hash_bytes_hex(payload.as_bytes())
}

struct HashJob {
    rel_path: String,
    full_path: PathBuf,
    exec_bits: u32,
}

fn scan_tree_signatures(
    canonical_root: &Path,
    ignore: &SnapshotIgnoreFilter,
    baseline_entries: &BTreeMap<String, BaselineEntry>,
) -> Result<HashMap<String, EntrySig>, String> {
    let walk = walk_tree_parallel(canonical_root, ignore, false)?;
    let mut signatures =
        HashMap::with_capacity(walk.dirs.len() + walk.links.len() + walk.files.len());

    for dir in walk.dirs {
        signatures.insert(dir.rel_path, EntrySig::Directory);
    }
    for link in walk.links {
        signatures.insert(link.rel_path, EntrySig::Link(link.target));
    }

    let mut needs_hash: Vec<HashJob> = Vec::new();
    for file in walk.files {
        let exec_bits = file.mode & 0o111;
        if let Some(base) = baseline_entries.get(&file.rel_path) {
            if base.kind == EntryKind::File
                && base.size == file.size
                && base.mtime_ns == file.mtime_ns
            {
                if let Some(hash) = &base.hash {
                    signatures.insert(
                        file.rel_path,
                        EntrySig::File {
                            exec_bits,
                            hash: hash.clone(),
                        },
                    );
                    continue;
                }
            }
        }
        needs_hash.push(HashJob {
            rel_path: file.rel_path,
            full_path: file.src_path,
            exec_bits,
        });
    }

    let hashed = hash_jobs_parallel(&needs_hash)?;
    for (rel_path, sig) in hashed {
        signatures.insert(rel_path, sig);
    }

    Ok(signatures)
}

fn hash_jobs_parallel(jobs: &[HashJob]) -> Result<Vec<(String, EntrySig)>, String> {
    if jobs.is_empty() {
        return Ok(Vec::new());
    }

    let workers = worker_count(jobs.len());
    if workers == 1 {
        let mut out = Vec::with_capacity(jobs.len());
        for job in jobs {
            let hash = blake3_hash::hash_file_hex(&job.full_path)
                .map_err(|err| format!("failed to hash '{}': {err}", job.rel_path))?;
            out.push((
                job.rel_path.clone(),
                EntrySig::File {
                    exec_bits: job.exec_bits,
                    hash,
                },
            ));
        }
        return Ok(out);
    }

    let chunk_size = (jobs.len() / (workers * 8)).clamp(1, 32);
    let next_idx = AtomicUsize::new(0);
    let aborted = AtomicBool::new(false);
    let first_error: Mutex<Option<String>> = Mutex::new(None);
    let collected: Mutex<Vec<Vec<(String, EntrySig)>>> = Mutex::new(Vec::with_capacity(workers));

    thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                let mut local = Vec::new();
                loop {
                    if aborted.load(Ordering::Acquire) {
                        break;
                    }
                    let start = next_idx.fetch_add(chunk_size, Ordering::Relaxed);
                    if start >= jobs.len() {
                        break;
                    }
                    let end = (start + chunk_size).min(jobs.len());
                    for job in &jobs[start..end] {
                        if aborted.load(Ordering::Acquire) {
                            break;
                        }
                        match blake3_hash::hash_file_hex(&job.full_path) {
                            Ok(hash) => {
                                local.push((
                                    job.rel_path.clone(),
                                    EntrySig::File {
                                        exec_bits: job.exec_bits,
                                        hash,
                                    },
                                ));
                            }
                            Err(err) => {
                                aborted.store(true, Ordering::Release);
                                if let Ok(mut slot) = first_error.lock() {
                                    if slot.is_none() {
                                        *slot = Some(format!(
                                            "failed to hash '{}': {err}",
                                            job.rel_path
                                        ));
                                    }
                                }
                                return;
                            }
                        }
                    }
                }
                if let Ok(mut out) = collected.lock() {
                    out.push(local);
                }
            });
        }
    });

    if let Some(err) = first_error
        .into_inner()
        .map_err(|_| "hash worker error lock poisoned".to_string())?
    {
        return Err(err);
    }

    let chunks = collected
        .into_inner()
        .map_err(|_| "hash worker output lock poisoned".to_string())?;
    let mut out = Vec::with_capacity(jobs.len());
    for mut part in chunks {
        out.append(&mut part);
    }
    Ok(out)
}

fn posix_parent(path: &str) -> Option<&str> {
    path.rfind('/').map(|idx| &path[..idx])
}

fn diff_snapshot(args: &DiffArgs) -> Result<Vec<SnapshotChange>, String> {
    let raw_baseline = fs::read(&args.baseline).map_err(|err| {
        format!(
            "failed to read baseline '{}': {err}",
            args.baseline.display()
        )
    })?;
    let baseline: BaselineFile = serde_json::from_slice(&raw_baseline).map_err(|err| {
        format!(
            "failed to parse baseline '{}': {err}",
            args.baseline.display()
        )
    })?;
    if baseline.schema_version != SCHEMA_VERSION {
        return Err(format!(
            "unsupported baseline schemaVersion {} (expected {SCHEMA_VERSION})",
            baseline.schema_version
        ));
    }
    if baseline.hash_algorithm != HASH_ALGORITHM {
        return Err(format!(
            "unsupported baseline hashAlgorithm '{}' (expected '{HASH_ALGORITHM}')",
            baseline.hash_algorithm
        ));
    }

    let copy_lstat = fs::symlink_metadata(&args.copy).map_err(|err| {
        format!(
            "copy directory '{}' does not exist or cannot be inspected: {err}",
            args.copy.display()
        )
    })?;
    if copy_lstat.file_type().is_symlink() || !copy_lstat.file_type().is_dir() {
        return Err(format!(
            "copy path '{}' must be a real directory (not a symlink)",
            args.copy.display()
        ));
    }
    let canonical_copy = fs::canonicalize(&args.copy)
        .map(strip_windows_verbatim)
        .map_err(|err| {
            format!(
                "failed to canonicalize copy '{}': {err}",
                args.copy.display()
            )
        })?;

    let canonical_source = fs::canonicalize(&args.source)
        .map(strip_windows_verbatim)
        .map_err(|err| {
            format!(
                "source directory '{}' does not exist or cannot be resolved: {err}",
                args.source.display()
            )
        })?;
    if !fs::metadata(&canonical_source)
        .map_err(|err| format!("failed to stat source '{}': {err}", args.source.display()))?
        .is_dir()
    {
        return Err(format!(
            "source path '{}' is not a directory",
            args.source.display()
        ));
    }

    let ignore_config = if args.ignore_file.is_some() || args.no_default_ignores {
        load_ignore_config(
            &canonical_source,
            args.ignore_file.as_deref(),
            args.no_default_ignores,
        )?
    } else if let Some(saved) = &baseline.ignore_rules {
        saved.clone()
    } else {
        load_ignore_config(&canonical_source, None, false)?
    };
    let ignore_filter = SnapshotIgnoreFilter::from_config(&ignore_config)?;

    let mut base_sigs: HashMap<String, EntrySig> = HashMap::with_capacity(baseline.entries.len());
    for (rel, entry) in &baseline.entries {
        base_sigs.insert(rel.clone(), baseline_entry_sig(entry)?);
    }

    let (copy_sigs, source_sigs) = thread::scope(|scope| {
        let copy_handle = scope
            .spawn(|| scan_tree_signatures(&canonical_copy, &ignore_filter, &baseline.entries));
        let source_res = scan_tree_signatures(&canonical_source, &ignore_filter, &baseline.entries);
        let copy_res = copy_handle
            .join()
            .map_err(|_| "copy tree scan worker panicked".to_string())?;
        Ok::<_, String>((copy_res?, source_res?))
    })?;

    // Track every ancestor directory under which `source` diverged from `baseline`.
    let mut source_changed_under: HashSet<String> = HashSet::new();
    let mut source_and_base_keys: HashSet<&str> =
        HashSet::with_capacity(base_sigs.len() + source_sigs.len());
    for key in base_sigs.keys() {
        source_and_base_keys.insert(key.as_str());
    }
    for key in source_sigs.keys() {
        source_and_base_keys.insert(key.as_str());
    }
    for key in source_and_base_keys {
        if base_sigs.get(key) == source_sigs.get(key) {
            continue;
        }
        let mut cursor = posix_parent(key);
        while let Some(dir) = cursor {
            if !source_changed_under.insert(dir.to_string()) {
                break;
            }
            cursor = posix_parent(dir);
        }
    }

    let mut all_copy_keys: BTreeSet<&str> = BTreeSet::new();
    for key in base_sigs.keys() {
        all_copy_keys.insert(key.as_str());
    }
    for key in copy_sigs.keys() {
        all_copy_keys.insert(key.as_str());
    }

    let mut changes: Vec<SnapshotChange> = Vec::new();
    for path in all_copy_keys {
        let before = base_sigs.get(path);
        let after = copy_sigs.get(path);
        if before == after {
            continue;
        }

        let current = source_sigs.get(path);
        let direct_source_changed = current != before;
        let descendant_conflict = !matches!(after, Some(EntrySig::Directory))
            && matches!(current, Some(EntrySig::Directory))
            && source_changed_under.contains(path);

        let mut ancestor_conflict = false;
        let mut cursor = posix_parent(path);
        while let Some(dir) = cursor {
            let source_parent = source_sigs.get(dir);
            if !matches!(source_parent, Some(EntrySig::Directory))
                && source_parent != base_sigs.get(dir)
            {
                ancestor_conflict = true;
                break;
            }
            cursor = posix_parent(dir);
        }

        let source_changed = direct_source_changed || descendant_conflict || ancestor_conflict;
        let conflict =
            (direct_source_changed && current != after) || descendant_conflict || ancestor_conflict;

        let kind = match (before, after) {
            (None, Some(_)) => ChangeKind::Added,
            (Some(_), None) => ChangeKind::Deleted,
            _ => ChangeKind::Modified,
        };
        let type_changed = match (before, after) {
            (Some(b), Some(a)) => b.kind() != a.kind(),
            _ => false,
        };

        let copy_revision = entry_revision(path, after);
        let source_revision = entry_revision(path, current);
        let apply_revision = if !conflict
            && !type_changed
            && !matches!(before, Some(EntrySig::Link(_)))
            && !matches!(after, Some(EntrySig::Link(_)))
        {
            Some(copy_revision.clone())
        } else {
            None
        };

        changes.push(SnapshotChange {
            path: path.to_string(),
            kind,
            source_changed,
            conflict,
            copy_revision,
            source_revision,
            apply_revision,
            type_changed,
        });
    }

    Ok(changes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignore_filter_always_excludes_git_and_honors_negation_over_defaults() {
        let cfg = IgnoreRulesConfig {
            default_ignores: true,
            patterns: vec![
                "!.git".into(),
                "!dist".into(),
                "*.log".into(),
                "!important.log".into(),
                "assets/raw/".into(),
            ],
        };
        let filter = SnapshotIgnoreFilter::from_config(&cfg).unwrap();

        // .git cannot be re-included by negation.
        assert!(filter.is_ignored(".git", ".git", true));
        assert!(filter.is_ignored("sub/.GIT", ".GIT", true));

        // Default cache dirs excluded, except dist which was negated.
        assert!(filter.is_ignored("node_modules", "node_modules", true));
        assert!(filter.is_ignored("pkg/target", "target", true));
        assert!(!filter.is_ignored("dist", "dist", true));
        assert!(!filter.is_ignored("dist/bundle.js", "bundle.js", false));

        // Glob + negation rules.
        assert!(filter.is_ignored("logs/app.log", "app.log", false));
        assert!(!filter.is_ignored("logs/important.log", "important.log", false));

        // Directory-only rule.
        assert!(filter.is_ignored("assets/raw", "raw", true));
        assert!(!filter.is_ignored("assets/raw", "raw", false));
    }

    #[test]
    fn normalize_lexical_resolves_dot_and_parent_segments() {
        let base = normalize_lexical(&std::env::temp_dir()).unwrap();
        let input = base.join("a").join("b").join("..").join("c").join(".").join("d");
        let p = normalize_lexical(&input).unwrap();
        assert_eq!(p, base.join("a").join("c").join("d"));
    }
}
