use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, Read, Write};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloneMode {
    #[cfg_attr(not(any(target_os = "macos", target_os = "linux")), allow(dead_code))]
    Reflinked,
    Copied,
}

#[allow(dead_code)]
pub fn clone_or_copy(src: &Path, dst: &Path) -> io::Result<CloneMode> {
    clone_or_copy_with_observer(src, dst, |_| {})
}

/// Clones `src` to fresh path `dst` using OS-native copy-on-write reflink when available,
/// falling back to a streaming copy. When fallback copying occurs, `on_copied_chunk` receives
/// every byte written so callers can hash in a single pass.
pub fn clone_or_copy_with_observer<F>(
    src: &Path,
    dst: &Path,
    mut on_copied_chunk: F,
) -> io::Result<CloneMode>
where
    F: FnMut(&[u8]),
{
    #[cfg(target_os = "macos")]
    {
        if try_macos_clonefile(src, dst)? {
            return Ok(CloneMode::Reflinked);
        }
        copy_regular_file_with_observer(src, dst, &mut on_copied_chunk)?;
        Ok(CloneMode::Copied)
    }

    #[cfg(target_os = "linux")]
    {
        clone_or_copy_linux(src, dst, &mut on_copied_chunk)
    }

    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        copy_regular_file_with_observer(src, dst, &mut on_copied_chunk)?;
        Ok(CloneMode::Copied)
    }
}

#[cfg(target_os = "macos")]
fn try_macos_clonefile(src: &Path, dst: &Path) -> io::Result<bool> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    // Available since macOS 10.12 (our deployment target is 13.4).
    const CLONE_NOFOLLOW: u32 = 0x0001;
    extern "C" {
        fn clonefile(src: *const libc::c_char, dst: *const libc::c_char, flags: u32)
            -> libc::c_int;
    }

    let src_c = CString::new(src.as_os_str().as_bytes()).map_err(|_| {
        io::Error::new(
            io::ErrorKind::InvalidInput,
            "source path contains interior NUL",
        )
    })?;
    let dst_c = CString::new(dst.as_os_str().as_bytes()).map_err(|_| {
        io::Error::new(
            io::ErrorKind::InvalidInput,
            "destination path contains interior NUL",
        )
    })?;

    // SAFETY: `src_c` and `dst_c` are valid NUL-terminated C strings alive for the call duration.
    let rc = unsafe { clonefile(src_c.as_ptr(), dst_c.as_ptr(), CLONE_NOFOLLOW) };
    if rc == 0 {
        return Ok(true);
    }

    let err = io::Error::last_os_error();
    match err.raw_os_error() {
        Some(libc::EXDEV | libc::ENOTSUP | libc::ENOSYS | libc::EINVAL) => Ok(false),
        _ => Err(err),
    }
}

#[cfg(target_os = "linux")]
fn clone_or_copy_linux<F>(src: &Path, dst: &Path, on_copied_chunk: &mut F) -> io::Result<CloneMode>
where
    F: FnMut(&[u8]),
{
    use std::os::fd::AsRawFd;

    const FICLONE: libc::Ioctl = 0x4004_9409 as libc::Ioctl;

    let mut src_file = File::open(src)?;
    let src_meta = src_file.metadata()?;
    let mut dst_file = OpenOptions::new().write(true).create_new(true).open(dst)?;

    // SAFETY: Both file descriptors are open, owned by `dst_file` and `src_file`, and `FICLONE`
    // takes a single `c_int` source file descriptor argument.
    let rc = unsafe { libc::ioctl(dst_file.as_raw_fd(), FICLONE, src_file.as_raw_fd()) };
    if rc == 0 {
        if let Err(err) = apply_copied_file_metadata(&dst_file, &src_meta) {
            drop(dst_file);
            let _ = fs::remove_file(dst);
            return Err(err);
        }
        return Ok(CloneMode::Reflinked);
    }

    let err = io::Error::last_os_error();
    let should_fallback = matches!(
        err.raw_os_error(),
        Some(
            libc::EXDEV
                | libc::EOPNOTSUPP
                | libc::EINVAL
                | libc::ENOSYS
                | libc::EBADF
                | libc::ETXTBSY
                | libc::EPERM
        )
    );
    if !should_fallback {
        drop(dst_file);
        let _ = fs::remove_file(dst);
        return Err(err);
    }

    let copy_result = stream_file_contents(&mut src_file, &mut dst_file, on_copied_chunk)
        .and_then(|()| apply_copied_file_metadata(&dst_file, &src_meta));
    if let Err(copy_err) = copy_result {
        drop(dst_file);
        let _ = fs::remove_file(dst);
        return Err(copy_err);
    }
    Ok(CloneMode::Copied)
}

#[cfg(not(target_os = "linux"))]
fn copy_regular_file_with_observer<F>(
    src: &Path,
    dst: &Path,
    on_copied_chunk: &mut F,
) -> io::Result<()>
where
    F: FnMut(&[u8]),
{
    let mut src_file = File::open(src)?;
    let src_meta = src_file.metadata()?;
    let mut dst_file = OpenOptions::new().write(true).create_new(true).open(dst)?;

    let copy_result = stream_file_contents(&mut src_file, &mut dst_file, on_copied_chunk)
        .and_then(|()| apply_copied_file_metadata(&dst_file, &src_meta));
    if let Err(err) = copy_result {
        // Drop handle before unlinking so Windows does not reject deletion of an open file.
        drop(dst_file);
        let _ = fs::remove_file(dst);
        return Err(err);
    }
    Ok(())
}

fn stream_file_contents<F>(
    src_file: &mut File,
    dst_file: &mut File,
    on_copied_chunk: &mut F,
) -> io::Result<()>
where
    F: FnMut(&[u8]),
{
    let mut buf = [0u8; 64 * 1024];
    loop {
        let read = src_file.read(&mut buf)?;
        if read == 0 {
            break;
        }
        let chunk = &buf[..read];
        dst_file.write_all(chunk)?;
        on_copied_chunk(chunk);
    }
    Ok(())
}

fn apply_copied_file_metadata(dst_file: &File, src_meta: &Metadata) -> io::Result<()> {
    // Preserve mtime before applying read-only permissions so Windows/Unix do not reject futimens.
    if let Ok(mtime) = src_meta.modified() {
        let _ = dst_file.set_modified(mtime);
    }
    dst_file.set_permissions(src_meta.permissions())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(label: &str) -> std::path::PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "orca-reflink-{label}-{}-{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn clone_or_copy_preserves_content_and_rejects_existing_dest() {
        let dir = temp_dir("basic");
        let src = dir.join("src.bin");
        let dst = dir.join("dst.bin");
        let payload: Vec<u8> = (0..131_072).map(|i| (i % 251) as u8).collect();
        fs::write(&src, &payload).unwrap();

        let mode = clone_or_copy(&src, &dst).unwrap();
        assert_eq!(fs::read(&dst).unwrap(), payload);
        #[cfg(target_os = "macos")]
        assert_eq!(mode, CloneMode::Reflinked);
        #[cfg(not(target_os = "macos"))]
        let _ = mode;

        let dup_err = clone_or_copy(&src, &dst).unwrap_err();
        assert_eq!(dup_err.kind(), io::ErrorKind::AlreadyExists);

        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(not(target_os = "linux"))]
    #[test]
    fn fallback_copy_streams_observer_and_preserves_readonly_mode() {
        let dir = temp_dir("fallback");
        let src = dir.join("readonly.txt");
        let dst = dir.join("readonly-copy.txt");
        fs::write(&src, b"immutable payload").unwrap();
        let mut perms = fs::metadata(&src).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&src, perms).unwrap();

        let mut observed = Vec::new();
        copy_regular_file_with_observer(&src, &dst, &mut |chunk| {
            observed.extend_from_slice(chunk);
        })
        .unwrap();

        assert_eq!(observed, b"immutable payload");
        assert_eq!(fs::read(&dst).unwrap(), b"immutable payload");
        assert!(fs::metadata(&dst).unwrap().permissions().readonly());

        // Make writable again before cleanup on Windows.
        for p in [&src, &dst] {
            let mut wp = fs::metadata(p).unwrap().permissions();
            #[allow(clippy::permissions_set_readonly_false)]
            wp.set_readonly(false);
            let _ = fs::set_permissions(p, wp);
        }
        let _ = fs::remove_dir_all(&dir);
    }
}
