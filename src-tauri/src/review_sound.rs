use serde::Deserialize;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReviewSound {
    Tap,
    Double,
    Chime,
}

impl ReviewSound {
    #[cfg(any(target_os = "macos", windows))]
    fn wav(self) -> &'static [u8] {
        match self {
            Self::Tap => include_bytes!("../sounds/review-tap.wav"),
            Self::Double => include_bytes!("../sounds/review-double.wav"),
            Self::Chime => include_bytes!("../sounds/review-chime.wav"),
        }
    }

    #[cfg(target_os = "macos")]
    pub async fn play(self, app: &tauri::AppHandle) -> Result<(), String> {
        use objc2::{rc::Retained, AnyThread};
        use objc2_app_kit::NSSound;
        use objc2_foundation::NSData;
        use std::cell::RefCell;

        // Keep the sound alive for asynchronous playback. A new sound replaces it.
        thread_local! {
            static PLAYING: RefCell<Option<Retained<NSSound>>> = const { RefCell::new(None) };
        }

        let (sender, receiver) = tokio::sync::oneshot::channel();
        app.run_on_main_thread(move || {
            let data = NSData::with_bytes(self.wav());
            let started = NSSound::initWithData(NSSound::alloc(), &data).is_some_and(|sound| {
                PLAYING.with(|playing| {
                    if let Some(previous) = playing.take() {
                        previous.stop();
                    }
                    if !sound.play() {
                        return false;
                    }
                    playing.replace(Some(sound));
                    true
                })
            });
            let _ = sender.send(started);
        })
        .map_err(|error| format!("提示音播放失败：{error}"))?;

        if receiver.await.unwrap_or(false) {
            Ok(())
        } else {
            Err("提示音播放失败".into())
        }
    }

    #[cfg(windows)]
    pub async fn play(self, _app: &tauri::AppHandle) -> Result<(), String> {
        use windows_sys::Win32::Media::Audio::{PlaySoundW, SND_ASYNC, SND_MEMORY, SND_NODEFAULT};

        // SND_MEMORY expects WAV bytes. The embedded buffer lives for the process lifetime.
        let started = unsafe {
            PlaySoundW(
                self.wav().as_ptr().cast(),
                std::ptr::null_mut(),
                SND_ASYNC | SND_MEMORY | SND_NODEFAULT,
            )
        };
        if started != 0 {
            Ok(())
        } else {
            Err("提示音播放失败".into())
        }
    }

    #[cfg(not(any(target_os = "macos", windows)))]
    pub async fn play(self, _app: &tauri::AppHandle) -> Result<(), String> {
        Err("当前系统不支持审阅提示音".into())
    }
}
