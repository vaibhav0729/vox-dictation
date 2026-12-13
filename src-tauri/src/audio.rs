
use std::{
    sync::{mpsc::sync_channel, Mutex},
    time::{Duration, Instant},
};

use cpal::{
    traits::{DeviceTrait, HostTrait, StreamTrait},
    FromSample, SampleFormat, SizedSample, Stream,
};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
pub struct AudioState {
    stream: Mutex<Option<Stream>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AudioLevelEvent {
    rms: f32,
    peak: f32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceInfo {
    device_name: String,
    sample_rate: u32,
    channels: u16,
    sample_format: String,
}

fn build_level_stream<T>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    app: AppHandle,
) -> Result<Stream, String>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    // Keep event delivery off CPAL's real-time audio callback.
    let (level_tx, level_rx) = sync_channel::<AudioLevelEvent>(1);

    let event_app = app.clone();

    std::thread::Builder::new()
        .name("vox-audio-events".to_string())
        .spawn(move || {
            while let Ok(level) = level_rx.recv() {
                let _ = event_app.emit("audio-level", level);
            }
        })
        .map_err(|error| format!("Could not start audio event worker: {error}"))?;

    let error_app = app;
    let mut last_event_at = Instant::now();

    let stream = device
        .build_input_stream::<T, _, _>(
            config,
            move |samples: &[T], _info: &cpal::InputCallbackInfo| {
                if samples.is_empty() {
                    return;
                }

                let mut sum_squares = 0.0_f64;
                let mut peak = 0.0_f32;

                for sample in samples.iter().copied() {
                    let value: f32 = sample.to_sample::<f32>();

                    sum_squares += f64::from(value * value);
                    peak = peak.max(value.abs());
                }

                let rms =
                    (sum_squares / samples.len() as f64).sqrt() as f32;

                // Limit UI events to approximately 20 updates per second.
                if last_event_at.elapsed() >= Duration::from_millis(50) {
                    let _ = level_tx.try_send(AudioLevelEvent { rms, peak });
                    last_event_at = Instant::now();
                }
            },
            move |error| {
                let _ = error_app.emit("microphone-error", error.to_string());
            },
            None,
        )
        .map_err(|error| format!("Could not build microphone stream: {error}"))?;

    Ok(stream)
}

#[tauri::command]
pub fn start_microphone(
    state: State<'_, AudioState>,
    app: AppHandle,
) -> Result<AudioDeviceInfo, String> {
    let mut active_stream = state
        .stream
        .lock()
        .map_err(|_| "Audio state lock is unavailable".to_string())?;

    if active_stream.is_some() {
        return Err("Microphone is already running".to_string());
    }

    let host = cpal::default_host();

    let device = host
        .default_input_device()
        .ok_or_else(|| "No default microphone was found".to_string())?;

  let device_name = device.to_string();
    let supported_config = device
        .default_input_config()
        .map_err(|error| format!("Could not read microphone configuration: {error}"))?;

    let sample_format = supported_config.sample_format();
    let sample_rate = supported_config.sample_rate();
    let channels = supported_config.channels();
    let stream_config = supported_config.config();

    let stream = match sample_format {
        SampleFormat::F32 => {
            build_level_stream::<f32>(&device, stream_config, app)?
        }
        SampleFormat::F64 => {
            build_level_stream::<f64>(&device, stream_config, app)?
        }
        SampleFormat::I8 => {
            build_level_stream::<i8>(&device, stream_config, app)?
        }
        SampleFormat::I16 => {
            build_level_stream::<i16>(&device, stream_config, app)?
        }
        SampleFormat::I32 => {
            build_level_stream::<i32>(&device, stream_config, app)?
        }
        SampleFormat::U8 => {
            build_level_stream::<u8>(&device, stream_config, app)?
        }
        SampleFormat::U16 => {
            build_level_stream::<u16>(&device, stream_config, app)?
        }
        SampleFormat::U32 => {
            build_level_stream::<u32>(&device, stream_config, app)?
        }
        _ => {
            return Err(format!(
                "Microphone sample format is not supported yet: {sample_format}"
            ));
        }
    };

    stream
        .play()
        .map_err(|error| format!("Could not start microphone: {error}"))?;

    *active_stream = Some(stream);

    Ok(AudioDeviceInfo {
        device_name,
        sample_rate,
        channels,
        sample_format: sample_format.to_string(),
    })
}

#[tauri::command]
pub fn stop_microphone(state: State<'_, AudioState>) -> Result<(), String> {
    let mut active_stream = state
        .stream
        .lock()
        .map_err(|_| "Audio state lock is unavailable".to_string())?;

    // Dropping the stream stops capture and releases the microphone.
    active_stream.take();

    Ok(())
}
