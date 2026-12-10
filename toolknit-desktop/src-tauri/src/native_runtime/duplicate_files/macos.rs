use super::{canonical_scan_root, macos_cleanup_home_root};
use std::{ffi::CStr, path::{Path, PathBuf}, ptr};

pub(super) fn scan_roots() -> Result<Vec<PathBuf>, String> {
    let mut candidates = Vec::new();
    candidates.extend(macos_cleanup_home_root());
    candidates.extend(canonical_scan_root("/Users/Shared", false));
    candidates.extend(local_volume_roots());

    let mut roots = Vec::new();
    for candidate in candidates {
        if roots.iter().any(|root: &PathBuf| candidate.starts_with(root) || root.starts_with(&candidate)) {
            continue;
        }
        if std::fs::read_dir(&candidate).is_ok() {
            roots.push(candidate);
        }
    }
    if roots.is_empty() {
        return Err("No accessible folders were found".into());
    }
    Ok(roots)
}

fn local_volume_roots() -> Vec<PathBuf> {
    // MNT_NOWAIT uses cached mount information, so an unresponsive network volume
    // cannot hold up the enumeration before the local-volume filter runs.
    let count = unsafe { libc::getfsstat(ptr::null_mut(), 0, libc::MNT_NOWAIT) };
    if count <= 0 {
        return Vec::new();
    }
    let capacity = count as usize + 8;
    let Ok(bytes) = i32::try_from(capacity * std::mem::size_of::<libc::statfs>()) else {
        return Vec::new();
    };
    let mut mounts = Vec::<libc::statfs>::with_capacity(capacity);
    // SAFETY: The allocation holds the announced capacity of statfs records.
    // getfsstat initializes one record per returned mount up to that capacity.
    let count = unsafe { libc::getfsstat(mounts.as_mut_ptr(), bytes, libc::MNT_NOWAIT) };
    if count <= 0 {
        return Vec::new();
    }
    unsafe { mounts.set_len((count as usize).min(capacity)) };

    let volumes = Path::new("/Volumes");
    mounts.iter().filter_map(|mount| {
        let flags = mount.f_flags as i32;
        if flags & libc::MNT_LOCAL == 0 || flags & (libc::MNT_RDONLY | libc::MNT_DONTBROWSE) != 0 {
            return None;
        }
        // SAFETY: getfsstat provides NUL-terminated mount names in f_mntonname.
        let path = unsafe { CStr::from_ptr(mount.f_mntonname.as_ptr()) }.to_str().ok()?;
        if Path::new(path).parent() != Some(volumes) {
            return None;
        }
        canonical_scan_root(path, false).ok()
    }).collect()
}
