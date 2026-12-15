use std::{
    fs::OpenOptions,
    io::{BufWriter, Write},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
        mpsc::sync_channel,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use cpal::{
    ErrorKind, FromSample, SampleFormat, SizedSample, Stream,
    traits::{DeviceTrait, HostTrait, StreamTrait},
};
use rtrb::{Consumer, Producer, RingBuffer};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::audio_processing::{MonoPcmProcessor, TARGET_SAMPLE_RATE};
use crate::transcription::AudioChunkSender;

const RING_BUFFER_SECONDS: usize = 2;
const MAX_CAPTURE_SECONDS: usize = 300;
const EMPTY_QUEUE_SLEEP_MS: u64 = 1;
const MAX_FLUSH_ATTEMPTS: usize = 16;
const TRANSCRIPTION_BATCH_MILLISECONDS: usize = 200;

#[derive(Default)]
pub struct AudioState {
    active: Mutex<Option<CaptureSession>>,
    completed: Mutex<Option<CompletedAudio>>,
}

struct CaptureSession {
    stream: Stream,
    worker: JoinHandle<Result<CapturedPcm, String>>,
    input_sample_rate: u32,
    input_channels: u16,
    dropped_frames: Arc<AtomicU64>,
}

struct CapturedPcm {
    samples: Vec<i16>,
    input_frame_count: usize,
    truncated: bool,
    transcription_error: Option<String>,
}

struct CompletedAudio {
    // Retained in native memory for WAV export and transcription transport.
    pcm16: Vec<i16>,
    summary: AudioCaptureSummary,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceInfo {
    device_name: String,
    sample_rate: u32,
    channels: u16,
    sample_format: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioCaptureSummary {
    input_sample_rate: u32,
    output_sample_rate: u32,
    input_channels: u16,
    output_channels: u16,
    input_frame_count: usize,
    output_sample_count: usize,
    pcm_bytes: usize,
    duration_ms: u64,
    dropped_frames: u64,
    truncated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    transcription_error: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AudioLevelEvent {
    rms: f32,
    peak: f32,
}

/// Restrict PCM storage to five minutes, plus bounded resampler padding.
fn append_bounded(destination: &mut Vec<i16>, source: &[i16], max_samples: usize) {
    let remaining = max_samples.saturating_sub(destination.len());
    let count = source.len().min(remaining);

    destination.extend_from_slice(&source[..count]);
}

/// Converts the number of captured input frames to the corresponding 24 kHz
/// output sample count using the same rounding rule as the completed capture.
fn expected_output_samples(input_frames: usize, input_rate: usize) -> usize {
    if input_rate == 0 {
        return 0;
    }

    ((input_frames as u64)
        .saturating_mul(TARGET_SAMPLE_RATE as u64)
        .saturating_add(input_rate as u64 / 2)
        / input_rate as u64) as usize
}

/// Accumulates resampled output into 200 ms messages. It removes the resampler's
/// startup delay and never forwards more than the output duration represented
/// by the input frames consumed so far.
fn queue_transcription_samples(
    sender: &mut Option<AudioChunkSender>,
    streaming_error: &mut Option<String>,
    batch: &mut Vec<i16>,
    source: &[i16],
    delay_remaining: &mut usize,
    expected_total_samples: usize,
    queued_samples: &mut usize,
    batch_samples: usize,
) {
    if sender.is_none() || streaming_error.is_some() || source.is_empty() {
        return;
    }

    let skipped = source.len().min(*delay_remaining);
    *delay_remaining -= skipped;

    let valid_samples = &source[skipped..];
    let remaining = expected_total_samples.saturating_sub(*queued_samples);
    let count = valid_samples.len().min(remaining);

    batch.extend_from_slice(&valid_samples[..count]);
    *queued_samples = (*queued_samples).saturating_add(count);

    while batch_samples > 0 && batch.len() >= batch_samples {
        let chunk: Vec<i16> = batch.drain(..batch_samples).collect();
        let result = match sender.as_ref() {
            Some(sender) => sender.try_send_pcm16(chunk),
            None => return,
        };

        if let Err(error) = result {
            *streaming_error = Some(error);
            *sender = None;
            batch.clear();
            return;
        }
    }
}

fn flush_transcription_batch(
    sender: &mut Option<AudioChunkSender>,
    streaming_error: &mut Option<String>,
    batch: &mut Vec<i16>,
) {
    if batch.is_empty() || streaming_error.is_some() {
        return;
    }

    let chunk = std::mem::take(batch);
    let result = match sender.as_ref() {
        Some(sender) => sender.try_send_pcm16(chunk),
        None => return,
    };

    if let Err(error) = result {
        *streaming_error = Some(error);
        *sender = None;
        batch.clear();
    }
}

/// Runs continuous resampling and PCM conversion on a dedicated worker.
/// Network forwarding happens here, never inside the CPAL real-time callback.
fn spawn_processing_worker(
    mut consumer: Consumer<f32>,
    mut processor: MonoPcmProcessor,
    mut transcription_sender: Option<AudioChunkSender>,
) -> Result<JoinHandle<Result<CapturedPcm, String>>, String> {
    thread::Builder::new()
        .name("vox-audio-processor".to_string())
        .spawn(move || {
            let input_rate = processor.input_sample_rate() as usize;
            let input_chunk_frames = processor.input_frames_next();
            let output_delay = processor.output_delay();
            let output_capacity = processor.output_frames_max();
            let transcription_batch_samples = (TARGET_SAMPLE_RATE as usize)
                .saturating_mul(TRANSCRIPTION_BATCH_MILLISECONDS)
                / 1000;

            let max_input_frames = input_rate.saturating_mul(MAX_CAPTURE_SECONDS);

            let max_output_samples = (TARGET_SAMPLE_RATE as usize)
                .saturating_mul(MAX_CAPTURE_SECONDS)
                .saturating_add(output_delay)
                .saturating_add(output_capacity.saturating_mul(MAX_FLUSH_ATTEMPTS + 2));

            // Allocate buffers on the worker, not the audio callback.
            let mut input_chunk = vec![0.0_f32; input_chunk_frames];
            let mut output_chunk = Vec::with_capacity(output_capacity);
            let mut pcm16 = Vec::with_capacity(output_capacity.saturating_mul(4));
            let mut transcription_batch = Vec::with_capacity(transcription_batch_samples);
            let mut transcription_delay_remaining = output_delay;
            let mut transcription_samples_queued = 0_usize;
            let mut transcription_error = None;

            let mut filled_frames = 0;
            let mut input_frame_count = 0;
            let mut truncated = false;

            loop {
                match consumer.pop() {
                    Ok(sample) => {
                        if input_frame_count >= max_input_frames {
                            truncated = true;
                            continue;
                        }

                        input_chunk[filled_frames] = sample;
                        filled_frames += 1;
                        input_frame_count += 1;

                        if filled_frames == input_chunk_frames {
                            processor.process_chunk_into(&input_chunk, &mut output_chunk)?;

                            append_bounded(&mut pcm16, &output_chunk, max_output_samples);
                            queue_transcription_samples(
                                &mut transcription_sender,
                                &mut transcription_error,
                                &mut transcription_batch,
                                &output_chunk,
                                &mut transcription_delay_remaining,
                                expected_output_samples(input_frame_count, input_rate),
                                &mut transcription_samples_queued,
                                transcription_batch_samples,
                            );

                            input_chunk.fill(0.0);
                            filled_frames = 0;
                        }
                    }

                    Err(_) => {
                        // The stream owns the producer. Once the stream
                        // is dropped, drain remaining samples and exit.
                        if consumer.is_abandoned() {
                            break;
                        }

                        thread::sleep(Duration::from_millis(EMPTY_QUEUE_SLEEP_MS));
                    }
                }
            }

            if input_frame_count == 0 {
                return Err("No microphone samples were captured".to_string());
            }

            // Process the final incomplete chunk without treating stale
            // samples from the previous chunk as valid audio.
            if filled_frames > 0 {
                processor.process_partial_chunk_into(
                    &input_chunk,
                    filled_frames,
                    &mut output_chunk,
                )?;

                append_bounded(&mut pcm16, &output_chunk, max_output_samples);
                queue_transcription_samples(
                    &mut transcription_sender,
                    &mut transcription_error,
                    &mut transcription_batch,
                    &output_chunk,
                    &mut transcription_delay_remaining,
                    expected_output_samples(input_frame_count, input_rate),
                    &mut transcription_samples_queued,
                    transcription_batch_samples,
                );
            }

            // Calculate the exact expected output duration using integer math.
            let expected_samples = expected_output_samples(input_frame_count, input_rate);

            // The resampler introduces an initial delay. Feed bounded
            // silence chunks to release its remaining delayed output.
            let required_samples = output_delay.saturating_add(expected_samples);
            let silence = vec![0.0_f32; input_chunk_frames];
            let mut flush_attempts = 0;

            while pcm16.len() < required_samples && flush_attempts < MAX_FLUSH_ATTEMPTS {
                processor.flush_into(&silence, &mut output_chunk)?;
                append_bounded(&mut pcm16, &output_chunk, max_output_samples);
                queue_transcription_samples(
                    &mut transcription_sender,
                    &mut transcription_error,
                    &mut transcription_batch,
                    &output_chunk,
                    &mut transcription_delay_remaining,
                    expected_samples,
                    &mut transcription_samples_queued,
                    transcription_batch_samples,
                );
                flush_attempts += 1;
            }

            if pcm16.len() < required_samples {
                return Err(format!(
                    "Resampler produced insufficient output: \
                     expected at least {required_samples}, got {}",
                    pcm16.len()
                ));
            }

            // Remove the filter's startup delay and padding. The streaming
            // path applies the same startup-delay removal incrementally.
            pcm16.drain(..output_delay);
            pcm16.truncate(expected_samples);
            flush_transcription_batch(
                &mut transcription_sender,
                &mut transcription_error,
                &mut transcription_batch,
            );

            Ok(CapturedPcm {
                samples: pcm16,
                input_frame_count,
                truncated,
                transcription_error,
            })
        })
        .map_err(|error| format!("Could not start audio processing worker: {error}"))
}

/// Builds a native input stream.
///
/// The callback only converts and downmixes samples, pushes them into
/// the bounded queue, and calculates the lightweight input meter.
fn build_input_stream<T>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    app: AppHandle,
    mut producer: Producer<f32>,
    dropped_frames: Arc<AtomicU64>,
) -> Result<Stream, String>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    let channels = usize::from(config.channels);

    if channels == 0 {
        return Err("Microphone reported zero channels".to_string());
    }

    let (level_tx, level_rx) = sync_channel::<AudioLevelEvent>(1);

    let event_app = app.clone();

    // Keep UI event delivery off the real-time audio callback.
    thread::Builder::new()
        .name("vox-audio-events".to_string())
        .spawn(move || {
            while let Ok(level) = level_rx.recv() {
                let _ = event_app.emit("audio-level", level);
            }
        })
        .map_err(|error| format!("Could not start audio event worker: {error}"))?;

    let error_app = app;
    let mut last_event_at = Instant::now();

    device
        .build_input_stream::<T, _, _>(
            config,
            move |samples: &[T], _info: &cpal::InputCallbackInfo| {
                let mut sum_squares = 0.0_f64;
                let mut peak = 0.0_f32;
                let mut frame_count = 0_usize;

                // Convert interleaved input into mono frames.
                for frame in samples.chunks_exact(channels) {
                    let mut frame_sum = 0.0_f32;

                    for sample in frame.iter().copied() {
                        let value: f32 = sample.to_sample::<f32>();

                        let value = if value.is_finite() {
                            value.clamp(-1.0, 1.0)
                        } else {
                            0.0
                        };

                        frame_sum += value;
                    }

                    let mono = frame_sum / channels as f32;

                    // Never wait for the processing worker here.
                    if producer.push(mono).is_err() {
                        dropped_frames.fetch_add(1, Ordering::Relaxed);
                    }

                    sum_squares += f64::from(mono * mono);
                    peak = peak.max(mono.abs());
                    frame_count += 1;
                }

                // Approximately 20 UI meter events per second.
                if frame_count > 0 && last_event_at.elapsed() >= Duration::from_millis(50) {
                    let rms = (sum_squares / frame_count as f64).sqrt() as f32;

                    let _ = level_tx.try_send(AudioLevelEvent { rms, peak });

                    last_event_at = Instant::now();
                }
            },
            move |error| {
                let message = error.to_string();

                match error.kind() {
                    ErrorKind::Xrun => {
                        let _ = error_app.emit("audio-xrun", message);
                    }
                    ErrorKind::RealtimeDenied => {
                        let _ = error_app.emit("audio-realtime-warning", message);
                    }
                    _ => {
                        let _ = error_app.emit("microphone-error", message);
                    }
                }
            },
            None,
        )
        .map_err(|error| format!("Could not build microphone stream: {error}"))
}

#[tauri::command]
pub fn start_microphone(
    state: State<'_, AudioState>,
    transcription_state: State<'_, crate::transcription::TranscriptionState>,
    app: AppHandle,
) -> Result<AudioDeviceInfo, String> {
    let mut active = state
        .active
        .lock()
        .map_err(|_| "Audio state lock is unavailable".to_string())?;

    if active.is_some() {
        return Err("Microphone is already running".to_string());
    }

    // A new capture invalidates the previous completed recording.
    *state
        .completed
        .lock()
        .map_err(|_| "Completed audio state is unavailable".to_string())? = None;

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

    // Attach to the active Realtime session when one has already been started.
    // A missing session keeps local microphone testing available.
    let transcription_sender = transcription_state.audio_sender()?;

    // Initialize the processor before starting capture.
    let processor = MonoPcmProcessor::new(sample_rate)?;

    // Two seconds of mono samples in the bounded SPSC queue.
    let ring_capacity = (sample_rate as usize)
        .saturating_mul(RING_BUFFER_SECONDS)
        .max(4096);

    let (producer, consumer) = RingBuffer::<f32>::new(ring_capacity);

    let dropped_frames = Arc::new(AtomicU64::new(0));

    // Build the stream paused. CPAL 0.18 requires play() explicitly.
    let stream = match sample_format {
        SampleFormat::F32 => build_input_stream::<f32>(
            &device,
            stream_config,
            app,
            producer,
            Arc::clone(&dropped_frames),
        )?,
        SampleFormat::F64 => build_input_stream::<f64>(
            &device,
            stream_config,
            app,
            producer,
            Arc::clone(&dropped_frames),
        )?,
        SampleFormat::I8 => build_input_stream::<i8>(
            &device,
            stream_config,
            app,
            producer,
            Arc::clone(&dropped_frames),
        )?,
        SampleFormat::I16 => build_input_stream::<i16>(
            &device,
            stream_config,
            app,
            producer,
            Arc::clone(&dropped_frames),
        )?,
        SampleFormat::I32 => build_input_stream::<i32>(
            &device,
            stream_config,
            app,
            producer,
            Arc::clone(&dropped_frames),
        )?,
        SampleFormat::U8 => build_input_stream::<u8>(
            &device,
            stream_config,
            app,
            producer,
            Arc::clone(&dropped_frames),
        )?,
        SampleFormat::U16 => build_input_stream::<u16>(
            &device,
            stream_config,
            app,
            producer,
            Arc::clone(&dropped_frames),
        )?,
        SampleFormat::U32 => build_input_stream::<u32>(
            &device,
            stream_config,
            app,
            producer,
            Arc::clone(&dropped_frames),
        )?,
        _ => {
            return Err(format!(
                "Unsupported microphone sample format: {sample_format}"
            ));
        }
    };

    // Start the consumer before starting the microphone.
    let worker = match spawn_processing_worker(consumer, processor, transcription_sender) {
        Ok(worker) => worker,
        Err(error) => {
            drop(stream);
            return Err(error);
        }
    };

    if let Err(error) = stream.play() {
        drop(stream);
        let _ = worker.join();

        return Err(format!("Could not start microphone: {error}"));
    }

    *active = Some(CaptureSession {
        stream,
        worker,
        input_sample_rate: sample_rate,
        input_channels: channels,
        dropped_frames,
    });

    Ok(AudioDeviceInfo {
        device_name,
        sample_rate,
        channels,
        sample_format: sample_format.to_string(),
    })
}

#[tauri::command]
pub fn stop_microphone(state: State<'_, AudioState>) -> Result<AudioCaptureSummary, String> {
    let mut active = state
        .active
        .lock()
        .map_err(|_| "Audio state lock is unavailable".to_string())?;

    let session = active
        .take()
        .ok_or_else(|| "Microphone is not running".to_string())?;

    let CaptureSession {
        stream,
        worker,
        input_sample_rate,
        input_channels,
        dropped_frames,
    } = session;

    // Dropping the stream drops the producer and closes the audio callback.
    // The worker drains the remaining queue before returning.
    drop(stream);

    let captured = worker
        .join()
        .map_err(|_| "Audio processing worker terminated unexpectedly".to_string())??;

    let dropped_frames = dropped_frames.load(Ordering::Relaxed);

    let output_sample_count = captured.samples.len();
    let pcm_bytes = output_sample_count.saturating_mul(2);

    let duration_ms = (output_sample_count as u64).saturating_mul(1000) / TARGET_SAMPLE_RATE as u64;
    let summary = AudioCaptureSummary {
        input_sample_rate,
        output_sample_rate: TARGET_SAMPLE_RATE,
        input_channels,
        output_channels: 1,
        input_frame_count: captured.input_frame_count,
        output_sample_count,
        pcm_bytes,
        duration_ms,
        dropped_frames,
        truncated: captured.truncated,
        transcription_error: captured.transcription_error,
    };

    *state
        .completed
        .lock()
        .map_err(|_| "Completed audio state is unavailable".to_string())? = Some(CompletedAudio {
        pcm16: captured.samples,
        summary: summary.clone(),
    });

    Ok(summary)
}

#[tauri::command]
pub fn get_last_capture_summary(
    state: State<'_, AudioState>,
) -> Result<Option<AudioCaptureSummary>, String> {
    let completed = state
        .completed
        .lock()
        .map_err(|_| "Completed audio state is unavailable".to_string())?;

    Ok(completed.as_ref().map(|audio| audio.summary.clone()))
}

#[tauri::command]
pub fn discard_last_capture(state: State<'_, AudioState>) -> Result<(), String> {
    let mut completed = state
        .completed
        .lock()
        .map_err(|_| "Completed audio state is unavailable".to_string())?;
    *completed = None;
    Ok(())
}

/// Writes a canonical PCM16 WAV header for mono 24 kHz audio.
fn write_pcm16_wav_header(writer: &mut impl Write, data_size: u32) -> std::io::Result<()> {
    let riff_size = data_size + 36;
    let sample_rate = TARGET_SAMPLE_RATE;
    let channels = 1_u16;
    let bits_per_sample = 16_u16;
    let block_align = channels * (bits_per_sample / 8);
    let byte_rate = sample_rate * u32::from(block_align);

    writer.write_all(b"RIFF")?;
    writer.write_all(&riff_size.to_le_bytes())?;
    writer.write_all(b"WAVE")?;
    writer.write_all(b"fmt ")?;
    writer.write_all(&16_u32.to_le_bytes())?; // PCM fmt chunk size
    writer.write_all(&1_u16.to_le_bytes())?; // PCM format
    writer.write_all(&channels.to_le_bytes())?;
    writer.write_all(&sample_rate.to_le_bytes())?;
    writer.write_all(&byte_rate.to_le_bytes())?;
    writer.write_all(&block_align.to_le_bytes())?;
    writer.write_all(&bits_per_sample.to_le_bytes())?;
    writer.write_all(b"data")?;
    writer.write_all(&data_size.to_le_bytes())?;

    Ok(())
}

/// Exports the last completed in-memory PCM16 capture to a WAV file
/// in the user's temporary directory. No network transmission occurs.
#[tauri::command]
pub fn export_last_capture_wav(state: State<'_, AudioState>) -> Result<String, String> {
    let completed = state
        .completed
        .lock()
        .map_err(|_| "Completed audio state is unavailable".to_string())?;

    let audio = completed
        .as_ref()
        .ok_or_else(|| "There is no completed recording to export".to_string())?;

    if audio.pcm16.is_empty() {
        return Err("The completed recording contains no audio samples".to_string());
    }

    let data_size = audio
        .pcm16
        .len()
        .checked_mul(std::mem::size_of::<i16>())
        .and_then(|size| u32::try_from(size).ok())
        .ok_or_else(|| "Recording is too large for a standard WAV file".to_string())?;

    // RIFF size includes the 36-byte header before the data payload.
    data_size
        .checked_add(36)
        .ok_or_else(|| "Recording is too large for a standard WAV file".to_string())?;

    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("System clock error: {error}"))?
        .as_nanos();

    let path = std::env::temp_dir().join(format!(
        "vox-capture-{}-{timestamp}.wav",
        std::process::id()
    ));

    let file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|error| format!("Could not create WAV file: {error}"))?;

    let mut writer = BufWriter::new(file);

    write_pcm16_wav_header(&mut writer, data_size)
        .map_err(|error| format!("Could not write WAV header: {error}"))?;

    // Convert in bounded blocks instead of allocating a second full-sized
    // copy of the recording.
    let mut byte_buffer = Vec::with_capacity(64 * 1024);

    for sample_chunk in audio.pcm16.chunks(32 * 1024) {
        byte_buffer.clear();

        for sample in sample_chunk {
            byte_buffer.extend_from_slice(&sample.to_le_bytes());
        }

        writer
            .write_all(&byte_buffer)
            .map_err(|error| format!("Could not write WAV audio data: {error}"))?;
    }

    writer
        .flush()
        .map_err(|error| format!("Could not finish WAV file: {error}"))?;

    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod wav_tests {
    use super::*;

    #[test]
    fn writes_standard_mono_24khz_pcm16_wav_header() {
        let mut bytes = Vec::new();
        write_pcm16_wav_header(&mut bytes, 4).unwrap();

        assert_eq!(bytes.len(), 44);
        assert_eq!(&bytes[0..4], b"RIFF");
        assert_eq!(u32::from_le_bytes(bytes[4..8].try_into().unwrap()), 40);
        assert_eq!(&bytes[8..12], b"WAVE");
        assert_eq!(&bytes[12..16], b"fmt ");
        assert_eq!(u32::from_le_bytes(bytes[16..20].try_into().unwrap()), 16);
        assert_eq!(u16::from_le_bytes(bytes[20..22].try_into().unwrap()), 1);
        assert_eq!(u16::from_le_bytes(bytes[22..24].try_into().unwrap()), 1);
        assert_eq!(
            u32::from_le_bytes(bytes[24..28].try_into().unwrap()),
            24_000
        );
        assert_eq!(
            u32::from_le_bytes(bytes[28..32].try_into().unwrap()),
            48_000
        );
        assert_eq!(u16::from_le_bytes(bytes[32..34].try_into().unwrap()), 2);
        assert_eq!(u16::from_le_bytes(bytes[34..36].try_into().unwrap()), 16);
        assert_eq!(&bytes[36..40], b"data");
        assert_eq!(u32::from_le_bytes(bytes[40..44].try_into().unwrap()), 4);
    }
}

#[cfg(test)]
mod transcription_audio_tests {
    use super::*;

    #[test]
    fn output_sample_count_matches_target_rate_for_common_inputs() {
        assert_eq!(expected_output_samples(48_000, 48_000), 24_000);
        assert_eq!(expected_output_samples(44_100, 44_100), 24_000);
        assert_eq!(expected_output_samples(22_050, 44_100), 12_000);
    }

    #[test]
    fn output_sample_count_handles_zero_input_rate_safely() {
        assert_eq!(expected_output_samples(1_000, 0), 0);
    }
}
