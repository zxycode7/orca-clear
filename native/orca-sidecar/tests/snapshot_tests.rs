use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

fn unique_temp_dir(label: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "orca-snapshot-it-{label}-{}-{nanos}",
        std::process::id()
    ));
    fs::create_dir_all(&dir).expect("create temp dir");
    dir
}

fn run_sidecar(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_orca-sidecar"))
        .args(args)
        .output()
        .expect("spawn orca-sidecar")
}

fn run_sidecar_json(args: &[&str]) -> Value {
    let out = run_sidecar(args);
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(
        out.status.success(),
        "orca-sidecar {:?} failed (code {:?})\nstdout: {stdout}\nstderr: {stderr}",
        args,
        out.status.code()
    );
    serde_json::from_str(stdout.trim()).unwrap_or_else(|err| {
        panic!("invalid JSON on stdout: {err}\nstdout: {stdout}\nstderr: {stderr}")
    })
}

#[test]
fn snapshot_create_and_incremental_diff_2500_files_benchmark() {
    let root = unique_temp_dir("bench-2500");
    let source = root.join("source");
    let dest = root.join("copy");
    let baseline = root.join("baseline.json");
    fs::create_dir_all(&source).unwrap();

    // Create 2,500 tracked files across 50 subdirectories.
    let dir_count = 50usize;
    let files_per_dir = 50usize;
    let total_files = dir_count * files_per_dir;
    for d in 0..dir_count {
        let sub = source.join(format!("pkg-{d:02}"));
        fs::create_dir_all(&sub).unwrap();
        for f in 0..files_per_dir {
            let content = format!("module pkg-{d:02} file-{f:02} payload={}", d * 1000 + f);
            fs::write(sub.join(format!("file-{f:02}.ts")), content).unwrap();
        }
    }

    // Add large default-ignored directories that must be pruned without copying or hashing.
    fs::create_dir_all(source.join(".git/objects")).unwrap();
    fs::write(source.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
    fs::create_dir_all(source.join("node_modules/heavy-pkg")).unwrap();
    for i in 0..100 {
        fs::write(
            source.join(format!("node_modules/heavy-pkg/dep-{i}.js")),
            "module.exports = {};",
        )
        .unwrap();
    }

    let create_wall = Instant::now();
    let create_json = run_sidecar_json(&[
        "snapshot",
        "create",
        "--source",
        source.to_str().unwrap(),
        "--dest",
        dest.to_str().unwrap(),
        "--baseline",
        baseline.to_str().unwrap(),
    ]);
    let create_ms = create_wall.elapsed().as_millis();

    assert_eq!(create_json["ok"], true);
    assert_eq!(create_json["files"], total_files);
    assert_eq!(create_json["directories"], dir_count);
    #[cfg(target_os = "macos")]
    assert_eq!(
        create_json["reflinked"], total_files,
        "expected APFS clonefile reflink for all files on macOS"
    );

    // Verify v2 BLAKE3 baseline structure and excluded trees.
    let baseline_doc: Value =
        serde_json::from_slice(&fs::read(&baseline).expect("read baseline")).unwrap();
    assert_eq!(baseline_doc["schemaVersion"], 2);
    assert_eq!(baseline_doc["hashAlgorithm"], "blake3");
    let entries = baseline_doc["entries"].as_object().unwrap();
    assert_eq!(entries.len(), total_files + dir_count);
    assert!(!entries.contains_key(".git"));
    assert!(!entries.contains_key("node_modules"));
    assert!(!dest.join(".git").exists());
    assert!(!dest.join("node_modules").exists());

    let sample_entry = &entries["pkg-00/file-00.ts"];
    assert_eq!(sample_entry["kind"], "file");
    assert_eq!(sample_entry["hash"].as_str().unwrap().len(), 64);

    // Clean diff with zero modifications must be empty and fast.
    let clean_diff_wall = Instant::now();
    let clean_diff = run_sidecar_json(&[
        "snapshot",
        "diff",
        "--source",
        source.to_str().unwrap(),
        "--copy",
        dest.to_str().unwrap(),
        "--baseline",
        baseline.to_str().unwrap(),
    ]);
    let clean_diff_ms = clean_diff_wall.elapsed().as_millis();
    assert_eq!(clean_diff.as_array().unwrap().len(), 0);

    // Mutate 5 files, add 3 files, delete 2 files in copy; concurrently edit 1 file in source.
    for i in 0..5 {
        fs::write(
            dest.join(format!("pkg-01/file-{i:02}.ts")),
            format!("copy updated {i} with extra length"),
        )
        .unwrap();
    }
    for i in 0..3 {
        fs::write(
            dest.join(format!("pkg-02/added-{i}.ts")),
            format!("export const added = {i};"),
        )
        .unwrap();
    }
    fs::remove_file(dest.join("pkg-03/file-00.ts")).unwrap();
    fs::remove_file(dest.join("pkg-03/file-01.ts")).unwrap();
    fs::write(
        source.join("pkg-01/file-02.ts"),
        "external user edit causing a real conflict",
    )
    .unwrap();

    let inc_diff_wall = Instant::now();
    let diff_json = run_sidecar_json(&[
        "snapshot",
        "diff",
        "--source",
        source.to_str().unwrap(),
        "--copy",
        dest.to_str().unwrap(),
        "--baseline",
        baseline.to_str().unwrap(),
    ]);
    let inc_diff_ms = inc_diff_wall.elapsed().as_millis();

    eprintln!(
        "[benchmark 2500 files] create={}ms (internal={}ms, reflinked={}), clean_diff={}ms, inc_diff={}ms",
        create_ms, create_json["durationMs"], create_json["reflinked"], clean_diff_ms, inc_diff_ms
    );

    let changes = diff_json.as_array().unwrap();
    assert_eq!(
        changes.len(),
        10,
        "expected 5 modified + 3 added + 2 deleted"
    );
    let by_path: HashMap<&str, &Value> = changes
        .iter()
        .map(|c| (c["path"].as_str().unwrap(), c))
        .collect();

    assert_eq!(by_path["pkg-01/file-00.ts"]["kind"], "modified");
    assert_eq!(by_path["pkg-01/file-00.ts"]["conflict"], false);
    assert_eq!(by_path["pkg-01/file-00.ts"]["sourceChanged"], false);
    assert!(by_path["pkg-01/file-00.ts"]["applyRevision"].is_string());

    assert_eq!(by_path["pkg-01/file-02.ts"]["kind"], "modified");
    assert_eq!(by_path["pkg-01/file-02.ts"]["conflict"], true);
    assert_eq!(by_path["pkg-01/file-02.ts"]["sourceChanged"], true);
    assert!(by_path["pkg-01/file-02.ts"].get("applyRevision").is_none());

    assert_eq!(by_path["pkg-02/added-0.ts"]["kind"], "added");
    assert_eq!(by_path["pkg-02/added-0.ts"]["conflict"], false);
    assert_eq!(by_path["pkg-03/file-00.ts"]["kind"], "deleted");
    assert_eq!(by_path["pkg-03/file-00.ts"]["conflict"], false);

    let _ = fs::remove_dir_all(&root);
}

#[cfg(unix)]
#[test]
fn refuses_escaping_and_absolute_symlinks_and_cleans_up_partial_dest() {
    use std::os::unix::fs::symlink;

    let root = unique_temp_dir("symlink-escape");
    let outside = root.join("outside.txt");
    fs::write(&outside, "secret outside content").unwrap();

    // 1. Absolute symlink (e.g. /etc/hosts)
    let src_abs = root.join("src-abs");
    let dst_abs = root.join("dst-abs");
    let base_abs = root.join("base-abs.json");
    fs::create_dir_all(&src_abs).unwrap();
    fs::write(src_abs.join("ok.txt"), "ok").unwrap();
    symlink("/etc/hosts", src_abs.join("hosts-link")).unwrap();

    let out = run_sidecar(&[
        "snapshot",
        "create",
        "--source",
        src_abs.to_str().unwrap(),
        "--dest",
        dst_abs.to_str().unwrap(),
        "--baseline",
        base_abs.to_str().unwrap(),
    ]);
    assert!(!out.status.success(), "absolute symlink must be refused");
    assert!(!dst_abs.exists(), "partial dest must not remain");
    assert!(!base_abs.exists(), "baseline must not be written on error");

    // 2. Relative symlink escaping source root (../../outside.txt)
    let src_rel = root.join("src-rel");
    let dst_rel = root.join("dst-rel");
    let base_rel = root.join("base-rel.json");
    fs::create_dir_all(src_rel.join("nested")).unwrap();
    fs::write(src_rel.join("nested/a.txt"), "a").unwrap();
    symlink("../../outside.txt", src_rel.join("nested/escape")).unwrap();

    let out = run_sidecar(&[
        "snapshot",
        "create",
        "--source",
        src_rel.to_str().unwrap(),
        "--dest",
        dst_rel.to_str().unwrap(),
        "--baseline",
        base_rel.to_str().unwrap(),
    ]);
    assert!(
        !out.status.success(),
        "escaping relative symlink must be refused"
    );
    assert!(!dst_rel.exists(), "partial dest must not remain");
    assert!(!base_rel.exists(), "baseline must not be written on error");

    // 3. Chained symlink escaping through an in-root link
    let src_chain = root.join("src-chain");
    let dst_chain = root.join("dst-chain");
    let base_chain = root.join("base-chain.json");
    fs::create_dir_all(src_chain.join("a")).unwrap();
    fs::create_dir_all(src_chain.join("b")).unwrap();
    symlink("../b/hop2", src_chain.join("a/hop1")).unwrap();
    symlink("../../outside.txt", src_chain.join("b/hop2")).unwrap();

    let out = run_sidecar(&[
        "snapshot",
        "create",
        "--source",
        src_chain.to_str().unwrap(),
        "--dest",
        dst_chain.to_str().unwrap(),
        "--baseline",
        base_chain.to_str().unwrap(),
    ]);
    assert!(
        !out.status.success(),
        "chained escaping symlink must be refused"
    );
    assert!(!dst_chain.exists());

    // 3b. Circular symlink loop must be refused cleanly without hanging
    let src_loop = root.join("src-loop");
    let dst_loop = root.join("dst-loop");
    let base_loop = root.join("base-loop.json");
    fs::create_dir_all(&src_loop).unwrap();
    symlink("loop-b", src_loop.join("loop-a")).unwrap();
    symlink("loop-a", src_loop.join("loop-b")).unwrap();

    let out = run_sidecar(&[
        "snapshot",
        "create",
        "--source",
        src_loop.to_str().unwrap(),
        "--dest",
        dst_loop.to_str().unwrap(),
        "--baseline",
        base_loop.to_str().unwrap(),
    ]);
    assert!(
        !out.status.success(),
        "circular symlink loop must be refused"
    );
    assert!(!dst_loop.exists());

    // 4. Valid in-root relative symlink is preserved verbatim; editing symlink target shows up
    // in diff without applyRevision
    let src_good = root.join("src-good");
    let dst_good = root.join("dst-good");
    let base_good = root.join("base-good.json");
    fs::create_dir_all(src_good.join("sub")).unwrap();
    fs::write(src_good.join("README.md"), "hello").unwrap();
    fs::write(src_good.join("ALT.md"), "alt").unwrap();
    symlink("../README.md", src_good.join("sub/readme-link")).unwrap();

    let summary = run_sidecar_json(&[
        "snapshot",
        "create",
        "--source",
        src_good.to_str().unwrap(),
        "--dest",
        dst_good.to_str().unwrap(),
        "--baseline",
        base_good.to_str().unwrap(),
    ]);
    assert_eq!(summary["ok"], true);
    assert_eq!(summary["links"], 1);
    assert_eq!(
        fs::read_link(dst_good.join("sub/readme-link")).unwrap(),
        PathBuf::from("../README.md")
    );

    fs::remove_file(dst_good.join("sub/readme-link")).unwrap();
    symlink("../ALT.md", dst_good.join("sub/readme-link")).unwrap();
    let link_diff = run_sidecar_json(&[
        "snapshot",
        "diff",
        "--source",
        src_good.to_str().unwrap(),
        "--copy",
        dst_good.to_str().unwrap(),
        "--baseline",
        base_good.to_str().unwrap(),
    ]);
    let link_changes = link_diff.as_array().unwrap();
    assert_eq!(link_changes.len(), 1);
    assert_eq!(link_changes[0]["path"], "sub/readme-link");
    assert_eq!(link_changes[0]["kind"], "modified");
    assert_eq!(link_changes[0]["conflict"], false);
    assert!(link_changes[0].get("applyRevision").is_none());

    // 5. Partial cleanup when baseline publishing fails after files were cloned
    let src_fail = root.join("src-fail");
    let dst_fail = root.join("dst-fail");
    let bad_baseline_dir = root.join("baseline-is-a-dir");
    fs::create_dir_all(&src_fail).unwrap();
    fs::create_dir_all(&bad_baseline_dir).unwrap();
    fs::write(src_fail.join("data.txt"), "payload").unwrap();

    let out = run_sidecar(&[
        "snapshot",
        "create",
        "--source",
        src_fail.to_str().unwrap(),
        "--dest",
        dst_fail.to_str().unwrap(),
        "--baseline",
        bad_baseline_dir.to_str().unwrap(),
    ]);
    assert!(!out.status.success());
    assert!(
        !dst_fail.exists(),
        "mid-publish failure must clean up partial dest directory"
    );

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn refuses_source_and_dest_containment() {
    let root = unique_temp_dir("containment");
    let source = root.join("project");
    fs::create_dir_all(source.join("sub")).unwrap();
    fs::write(source.join("file.txt"), "hello").unwrap();
    let baseline = root.join("baseline.json");

    // 1. dest == source
    let out = run_sidecar(&[
        "snapshot",
        "create",
        "--source",
        source.to_str().unwrap(),
        "--dest",
        source.to_str().unwrap(),
        "--baseline",
        baseline.to_str().unwrap(),
    ]);
    assert!(!out.status.success());

    // 2. dest inside source
    let inside = source.join("copy-inside");
    let out = run_sidecar(&[
        "snapshot",
        "create",
        "--source",
        source.to_str().unwrap(),
        "--dest",
        inside.to_str().unwrap(),
        "--baseline",
        baseline.to_str().unwrap(),
    ]);
    assert!(!out.status.success());
    assert!(!inside.exists());

    // 3. dest inside source via lexical .. traversal
    let tricky = source.join("sub/../nested-inside");
    let out = run_sidecar(&[
        "snapshot",
        "create",
        "--source",
        source.to_str().unwrap(),
        "--dest",
        tricky.to_str().unwrap(),
        "--baseline",
        baseline.to_str().unwrap(),
    ]);
    assert!(!out.status.success());
    assert!(!source.join("nested-inside").exists());

    // 4. source inside dest (dest is ancestor of source)
    let out = run_sidecar(&[
        "snapshot",
        "create",
        "--source",
        source.to_str().unwrap(),
        "--dest",
        root.to_str().unwrap(),
        "--baseline",
        baseline.to_str().unwrap(),
    ]);
    assert!(!out.status.success());

    // 5. Sibling sharing string prefix (/project vs /project-copy) MUST succeed
    let sibling = root.join("project-copy");
    let summary = run_sidecar_json(&[
        "snapshot",
        "create",
        "--source",
        source.to_str().unwrap(),
        "--dest",
        sibling.to_str().unwrap(),
        "--baseline",
        baseline.to_str().unwrap(),
    ]);
    assert_eq!(summary["ok"], true);
    assert!(sibling.join("file.txt").exists());

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn orcaignore_and_explicit_ignore_file_filtering() {
    let root = unique_temp_dir("ignore");
    let source = root.join("src");
    let dest = root.join("dst");
    let baseline = root.join("baseline.json");

    fs::create_dir_all(source.join(".git")).unwrap();
    fs::create_dir_all(source.join(".cache")).unwrap();
    fs::create_dir_all(source.join("node_modules/pkg")).unwrap();
    fs::create_dir_all(source.join("target/debug")).unwrap();
    fs::create_dir_all(source.join("dist")).unwrap();
    fs::create_dir_all(source.join("build")).unwrap();
    fs::create_dir_all(source.join("logs")).unwrap();
    fs::create_dir_all(source.join("generated/tmp")).unwrap();

    fs::write(source.join(".git/HEAD"), "ref: refs/heads/main").unwrap();
    fs::write(source.join(".cache/c.bin"), "x").unwrap();
    fs::write(source.join("node_modules/pkg/index.js"), "x").unwrap();
    fs::write(source.join("target/debug/bin"), "x").unwrap();
    fs::write(source.join("dist/bundle.js"), "console.log('keep dist')").unwrap();
    fs::write(source.join("build/out.o"), "x").unwrap();
    fs::write(source.join("logs/debug.log"), "noise").unwrap();
    fs::write(source.join("logs/important.log"), "keep").unwrap();
    fs::write(source.join("generated/tmp/artifact.txt"), "skip").unwrap();
    fs::write(source.join("app.ts"), "export const v = 1;").unwrap();

    // Override default `dist` ignore via negation, attempt to un-ignore `.git` (must stay excluded),
    // ignore `*.log` except `important.log`, and ignore `generated/`.
    fs::write(
        source.join(".orcaignore"),
        "# comment\n!.git\n!dist\n*.log\n!important.log\ngenerated/\n",
    )
    .unwrap();

    let summary = run_sidecar_json(&[
        "snapshot",
        "create",
        "--source",
        source.to_str().unwrap(),
        "--dest",
        dest.to_str().unwrap(),
        "--baseline",
        baseline.to_str().unwrap(),
    ]);
    assert_eq!(summary["ok"], true);

    assert!(!dest.join(".git").exists(), ".git must always be excluded");
    assert!(!dest.join(".cache").exists());
    assert!(!dest.join("node_modules").exists());
    assert!(!dest.join("target").exists());
    assert!(!dest.join("build").exists());
    assert!(!dest.join("logs/debug.log").exists());
    assert!(!dest.join("generated").exists());

    assert!(
        dest.join("dist/bundle.js").exists(),
        "!dist must override default ignore"
    );
    assert!(dest.join("logs/important.log").exists());
    assert!(dest.join("app.ts").exists());

    // Creating new ignored files in `copy` must not pollute `snapshot diff`.
    fs::write(dest.join("logs/new-noise.log"), "ignored noise").unwrap();
    fs::create_dir_all(dest.join("node_modules/installed")).unwrap();
    fs::write(dest.join("node_modules/installed/a.js"), "ignored").unwrap();

    let diff = run_sidecar_json(&[
        "snapshot",
        "diff",
        "--source",
        source.to_str().unwrap(),
        "--copy",
        dest.to_str().unwrap(),
        "--baseline",
        baseline.to_str().unwrap(),
    ]);
    assert_eq!(diff.as_array().unwrap().len(), 0);

    // Explicit --ignore-file overrides auto .orcaignore discovery and persists into baseline.
    let custom_ignore = root.join("custom.ignore");
    fs::write(&custom_ignore, "*.ts\n").unwrap();
    let dest2 = root.join("dst2");
    let baseline2 = root.join("baseline2.json");
    let summary2 = run_sidecar_json(&[
        "snapshot",
        "create",
        "--source",
        source.to_str().unwrap(),
        "--dest",
        dest2.to_str().unwrap(),
        "--baseline",
        baseline2.to_str().unwrap(),
        "--ignore-file",
        custom_ignore.to_str().unwrap(),
    ]);
    assert_eq!(summary2["ok"], true);
    assert!(!dest2.join("app.ts").exists());
    assert!(!dest2.join("dist").exists());
    assert!(dest2.join("logs/debug.log").exists());

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn detects_external_source_conflicts_and_tree_type_changes() {
    let root = unique_temp_dir("conflicts");
    let source = root.join("source");
    let copy = root.join("copy");
    let baseline = root.join("baseline.json");

    fs::create_dir_all(source.join("dir-to-delete")).unwrap();
    fs::create_dir_all(source.join("ancestor-dir")).unwrap();
    fs::write(source.join("both-diverge.txt"), "v1").unwrap();
    fs::write(source.join("both-same.txt"), "v1").unwrap();
    fs::write(source.join("copy-delete-src-edit.txt"), "v1").unwrap();
    fs::write(source.join("copy-edit-src-delete.txt"), "v1").unwrap();
    fs::write(source.join("type-change.txt"), "was a file").unwrap();
    fs::write(source.join("dir-to-delete/inner.txt"), "v1").unwrap();
    fs::write(source.join("ancestor-dir/keep.txt"), "v1").unwrap();
    fs::write(source.join("unrelated-src-only.txt"), "v1").unwrap();

    run_sidecar_json(&[
        "snapshot",
        "create",
        "--source",
        source.to_str().unwrap(),
        "--dest",
        copy.to_str().unwrap(),
        "--baseline",
        baseline.to_str().unwrap(),
    ]);

    // 1. Both diverge -> conflict: true, sourceChanged: true
    fs::write(copy.join("both-diverge.txt"), "copy-v2-longer").unwrap();
    fs::write(source.join("both-diverge.txt"), "source-v3-different").unwrap();

    // 2. Both converge to identical content -> conflict: false, sourceChanged: true
    fs::write(copy.join("both-same.txt"), "identical-v2").unwrap();
    fs::write(source.join("both-same.txt"), "identical-v2").unwrap();

    // 3. Copy deletes while source edits -> conflict: true
    fs::remove_file(copy.join("copy-delete-src-edit.txt")).unwrap();
    fs::write(source.join("copy-delete-src-edit.txt"), "source edited it").unwrap();

    // 4. Copy edits while source deletes -> conflict: true
    fs::write(copy.join("copy-edit-src-delete.txt"), "copy edited it").unwrap();
    fs::remove_file(source.join("copy-edit-src-delete.txt")).unwrap();

    // 5. Type change (file -> directory in copy) -> modified + typeChanged, no applyRevision
    fs::remove_file(copy.join("type-change.txt")).unwrap();
    fs::create_dir_all(copy.join("type-change.txt")).unwrap();

    // 6. Copy deletes directory while source adds a child inside it -> conflict on deleted dir
    fs::remove_dir_all(copy.join("dir-to-delete")).unwrap();
    fs::write(
        source.join("dir-to-delete/brand-new.txt"),
        "created externally",
    )
    .unwrap();

    // 7. Source replaces ancestor directory with a file while copy adds a file inside it -> conflict
    fs::write(copy.join("ancestor-dir/new-in-copy.txt"), "added in copy").unwrap();
    fs::remove_dir_all(source.join("ancestor-dir")).unwrap();
    fs::write(source.join("ancestor-dir"), "now a file in source").unwrap();

    // 8. Unrelated source-only edit must NOT appear as a copy change
    fs::write(
        source.join("unrelated-src-only.txt"),
        "user edited elsewhere",
    )
    .unwrap();

    // 9. Touching a file (mtime changes, identical content) must NOT produce a false positive
    fs::write(copy.join("unrelated-src-only.txt"), "v1").unwrap();

    #[cfg(unix)]
    {
        // 10. Executable bit change without content change must be detected as modified
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(
            copy.join("ancestor-dir/keep.txt"),
            fs::Permissions::from_mode(0o755),
        )
        .unwrap();
    }

    let diff = run_sidecar_json(&[
        "snapshot",
        "diff",
        "--source",
        source.to_str().unwrap(),
        "--copy",
        copy.to_str().unwrap(),
        "--baseline",
        baseline.to_str().unwrap(),
    ]);
    let changes = diff.as_array().unwrap();
    let by_path: HashMap<&str, &Value> = changes
        .iter()
        .map(|c| (c["path"].as_str().unwrap(), c))
        .collect();

    assert!(!by_path.contains_key("unrelated-src-only.txt"));
    #[cfg(unix)]
    {
        let chmod_change = by_path["ancestor-dir/keep.txt"];
        assert_eq!(chmod_change["kind"], "modified");
        assert_eq!(chmod_change["conflict"], true); // ancestor-dir was replaced by file in source
    }

    // 1. Divergent edit
    let diverge = by_path["both-diverge.txt"];
    assert_eq!(diverge["kind"], "modified");
    assert_eq!(diverge["sourceChanged"], true);
    assert_eq!(diverge["conflict"], true);
    assert_ne!(diverge["copyRevision"], diverge["sourceRevision"]);
    assert!(diverge.get("applyRevision").is_none());

    // 2. Convergent edit
    let same = by_path["both-same.txt"];
    assert_eq!(same["kind"], "modified");
    assert_eq!(same["sourceChanged"], true);
    assert_eq!(same["conflict"], false);
    assert_eq!(same["copyRevision"], same["sourceRevision"]);
    assert_eq!(same["applyRevision"], same["copyRevision"]);

    // 3. Copy delete vs source edit
    let del_vs_edit = by_path["copy-delete-src-edit.txt"];
    assert_eq!(del_vs_edit["kind"], "deleted");
    assert_eq!(del_vs_edit["sourceChanged"], true);
    assert_eq!(del_vs_edit["conflict"], true);
    assert!(del_vs_edit.get("applyRevision").is_none());

    // 4. Copy edit vs source delete
    let edit_vs_del = by_path["copy-edit-src-delete.txt"];
    assert_eq!(edit_vs_del["kind"], "modified");
    assert_eq!(edit_vs_del["sourceChanged"], true);
    assert_eq!(edit_vs_del["conflict"], true);

    // 5. Type change
    let tc = by_path["type-change.txt"];
    assert_eq!(tc["kind"], "modified");
    assert_eq!(tc["typeChanged"], true);
    assert_eq!(tc["conflict"], false);
    assert!(tc.get("applyRevision").is_none());

    // 6. Directory deletion vs source child addition
    let del_dir = by_path["dir-to-delete"];
    assert_eq!(del_dir["kind"], "deleted");
    assert_eq!(del_dir["sourceChanged"], true);
    assert_eq!(del_dir["conflict"], true);

    // 7. Ancestor directory replaced by file in source
    let anc = by_path["ancestor-dir/new-in-copy.txt"];
    assert_eq!(anc["kind"], "added");
    assert_eq!(anc["sourceChanged"], true);
    assert_eq!(anc["conflict"], true);
    assert!(anc.get("applyRevision").is_none());

    // Verify all revisions are 64-char hex digests.
    for change in changes {
        let copy_rev = change["copyRevision"].as_str().unwrap();
        let src_rev = change["sourceRevision"].as_str().unwrap();
        assert_eq!(copy_rev.len(), 64);
        assert_eq!(src_rev.len(), 64);
        assert!(copy_rev.bytes().all(|b| b.is_ascii_hexdigit()));
        assert!(src_rev.bytes().all(|b| b.is_ascii_hexdigit()));
    }

    let _ = fs::remove_dir_all(Path::new(&root));
}
