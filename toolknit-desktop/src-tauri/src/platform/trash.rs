use objc2::rc::{autoreleasepool, Retained};
use objc2_app_kit::NSWorkspace;
use objc2_foundation::{NSFileManager, NSSearchPathDirectory, NSSearchPathDomainMask, NSURL};
use std::{
    ffi::CString,
    os::unix::ffi::OsStrExt,
    path::{Path, PathBuf},
    ptr::NonNull,
};

pub(crate) struct RecycleBinBatch(Retained<NSFileManager>);

impl RecycleBinBatch {
    pub(crate) fn new() -> Result<Self, String> {
        Ok(autoreleasepool(|_| Self(NSFileManager::new())))
    }

    pub(crate) fn move_batch(
        &self,
        paths: &[PathBuf],
        validate: &dyn Fn(&Path) -> Result<(), String>,
    ) -> Vec<Result<(), String>> {
        paths
            .iter()
            .map(|path| {
                autoreleasepool(|_| {
                    if !path.is_absolute() {
                        return Err("An absolute local path is required".into());
                    }
                    let bytes = CString::new(path.as_os_str().as_bytes())
                        .map_err(|_| "Invalid file path")?;
                    // SAFETY: The C string remains live and has no interior NUL.
                    let url = unsafe {
                        NSURL::fileURLWithFileSystemRepresentation_isDirectory_relativeToURL(
                            NonNull::from(&bytes.as_bytes_with_nul()[0]).cast(),
                            false,
                            None,
                        )
                    };
                    validate(path)?;
                    self.0
                        .trashItemAtURL_resultingItemURL_error(&url, None)
                        .map_err(|error| {
                            format!(
                                "Could not move file to Trash: {}",
                                error.localizedDescription()
                            )
                        })?;
                    match std::fs::symlink_metadata(path) {
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
                        _ => Err("The original path still exists after the Trash operation".into()),
                    }
                })
            })
            .collect()
    }
}

pub(crate) fn open() -> Result<(), String> {
    autoreleasepool(|_| {
        let url = NSFileManager::defaultManager()
            .URLForDirectory_inDomain_appropriateForURL_create_error(
                NSSearchPathDirectory::TrashDirectory,
                NSSearchPathDomainMask::UserDomainMask,
                None,
                false,
            )
            .map_err(|error| format!("Cannot locate Trash: {}", error.localizedDescription()))?;
        NSWorkspace::sharedWorkspace()
            .openURL(&url)
            .then_some(())
            .ok_or_else(|| "Could not open Trash in Finder".into())
    })
}
