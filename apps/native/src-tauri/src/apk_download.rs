use futures_util::{Stream, StreamExt};
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tokio::io::{AsyncWriteExt, BufWriter};

use super::{has_zip_magic, MAX_APK_SIZE_BYTES};

struct PartialFile(PathBuf);

impl Drop for PartialFile {
    fn drop(&mut self) {
        // Also runs when the download future is cancelled while waiting for bytes.
        let _ = std::fs::remove_file(&self.0);
    }
}

fn progress_due(last: &mut Instant, now: Instant) -> bool {
    if now.duration_since(*last) < Duration::from_millis(150) {
        return false;
    }
    *last = now;
    true
}

pub(super) async fn save<B, E>(
    mut stream: impl Stream<Item = Result<B, E>> + Unpin,
    part: PathBuf,
    destination: PathBuf,
    total: Option<u64>,
    expected: Option<String>,
    mut progress: impl FnMut(u64),
) -> Result<u64, String>
where
    B: AsRef<[u8]>,
    E: std::fmt::Display,
{
    let partial = PartialFile(part);
    let file = tokio::fs::File::create(&partial.0)
        .await
        .map_err(|e| e.to_string())?;
    let mut writer = BufWriter::with_capacity(256 * 1024, file);
    let mut hasher = Sha256::new();
    let mut magic = Vec::with_capacity(4);
    let mut downloaded = 0u64;
    let mut last = Instant::now();
    progress(0);

    while let Some(result) = stream.next().await {
        let bytes = result.map_err(|e| format!("Error downloading chunk: {e}"))?;
        let chunk = bytes.as_ref();
        downloaded = downloaded.saturating_add(chunk.len() as u64);
        if downloaded > MAX_APK_SIZE_BYTES {
            return Err(format!(
                "APK exceeded maximum allowed size ({MAX_APK_SIZE_BYTES} bytes)"
            ));
        }
        magic.extend_from_slice(&chunk[..(4 - magic.len()).min(chunk.len())]);
        hasher.update(chunk);
        writer.write_all(chunk).await.map_err(|e| e.to_string())?;
        if progress_due(&mut last, Instant::now()) {
            progress(downloaded);
        }
    }

    writer.flush().await.map_err(|e| e.to_string())?;
    drop(writer);
    if total.is_some_and(|size| size != downloaded) || !has_zip_magic(&magic) {
        return Err("Downloaded file is incomplete or invalid".to_string());
    }
    if expected.is_some_and(|digest| hex::encode(hasher.finalize()) != digest) {
        return Err("APK SHA-256 verification failed".to_string());
    }
    tokio::fs::rename(&partial.0, destination)
        .await
        .map_err(|e| format!("Failed to finalize APK file: {e}"))?;
    Ok(downloaded)
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::stream;

    #[test]
    fn throttles_one_thousand_chunks_in_one_second() {
        let start = Instant::now();
        let mut last = start;
        let count = (1..=1000)
            .filter(|ms| progress_due(&mut last, start + Duration::from_millis(*ms)))
            .count();
        assert_eq!(count, 6);
    }

    #[test]
    fn finalizes_only_complete_files_and_cleans_up_on_error_and_cancellation() {
        tauri::async_runtime::block_on(async {
            let dest =
                std::env::temp_dir().join(format!("insight-test-{}.apk", std::process::id()));
            let part = dest.with_extension("apk.part");
            let chunks: Vec<Result<&[u8], &str>> = vec![Ok(b"PK"), Ok(b"\x03\x04data")];
            let mut events = Vec::new();
            let digest = hex::encode(Sha256::digest(b"PK\x03\x04data"));
            let count = save(
                stream::iter(chunks.clone()),
                part.clone(),
                dest.clone(),
                Some(8),
                Some(digest),
                |n| events.push(n),
            )
            .await
            .unwrap();
            assert_eq!(count, 8);
            assert_eq!(events[0], 0);
            for input in [chunks, vec![Ok(&b"PK"[..]), Err("stalled")]] {
                assert!(save(
                    stream::iter(input),
                    part.clone(),
                    dest.clone(),
                    Some(9),
                    None,
                    |_| {}
                )
                .await
                .is_err());
                assert!(!part.exists());
            }
            {
                let mut pending = Box::pin(save(
                    stream::pending::<Result<Vec<u8>, String>>(),
                    part.clone(),
                    dest.clone(),
                    None,
                    None,
                    |_| {},
                ));
                // Drive the future until it is waiting on the network.
                while !part.exists() {
                    assert!(futures_util::poll!(&mut pending).is_pending());
                    tokio::task::yield_now().await;
                }
            }
            assert!(!part.exists());
            assert_eq!(std::fs::read(&dest).unwrap(), b"PK\x03\x04data");
            std::fs::remove_file(dest).unwrap();
        });
    }
}
