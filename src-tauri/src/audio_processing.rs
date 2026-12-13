use audioadapter_buffers::direct::InterleavedSlice;
use rubato::{Fft, FixedSync, Indexing, Resampler};

pub const TARGET_SAMPLE_RATE: u32 = 24_000;

const INPUT_CHUNK_FRAMES: usize = 1024;

/// Resamples mono floating-point input into mono PCM16 at 24 kHz.
///
/// Run this processor on a dedicated worker thread, never inside
/// CPAL's real-time audio callback.
pub struct MonoPcmProcessor {
    input_sample_rate: u32,
    resampler: Fft<f32>,
    output_buffer: Vec<f32>,
}

impl MonoPcmProcessor {
    pub fn new(input_sample_rate: u32) -> Result<Self, String> {
        if input_sample_rate == 0 {
            return Err("Input sample rate must be greater than zero".into());
        }

        let resampler = Fft::<f32>::new(
            input_sample_rate as usize,
            TARGET_SAMPLE_RATE as usize,
            INPUT_CHUNK_FRAMES,
            1,
            FixedSync::Input,
        )
        .map_err(|error| format!("Could not initialize audio resampler: {error:?}"))?;

        let output_buffer = vec![0.0; resampler.output_frames_max()];

        Ok(Self {
            input_sample_rate,
            resampler,
            output_buffer,
        })
    }

    pub fn input_sample_rate(&self) -> u32 {
        self.input_sample_rate
    }

    pub fn input_frames_next(&self) -> usize {
        self.resampler.input_frames_next()
    }

    pub fn output_frames_next(&self) -> usize {
        self.resampler.output_frames_next()
    }

    pub fn output_frames_max(&self) -> usize {
        self.output_buffer.len()
    }

    pub fn output_delay(&self) -> usize {
        self.resampler.output_delay()
    }

    /// Processes one complete input chunk.
    pub fn process_chunk(&mut self, mono_input: &[f32]) -> Result<Vec<i16>, String> {
        let mut output = Vec::with_capacity(self.output_frames_max());

        self.process_chunk_into(mono_input, &mut output)?;

        Ok(output)
    }

    /// Processes one complete input chunk into a reusable output vector.
    pub fn process_chunk_into(
        &mut self,
        mono_input: &[f32],
        pcm_output: &mut Vec<i16>,
    ) -> Result<usize, String> {
        self.process_with_indexing(mono_input, None, pcm_output)
    }

    /// Processes a final partial input chunk.
    ///
    /// `valid_input_frames` specifies how many frames in `mono_input`
    /// contain actual audio. The remaining frames are treated as silence.
    ///
    /// `mono_input` must still have input_frames_next() samples.
    pub fn process_partial_chunk_into(
        &mut self,
        mono_input: &[f32],
        valid_input_frames: usize,
        pcm_output: &mut Vec<i16>,
    ) -> Result<usize, String> {
        let required_frames = self.input_frames_next();

        if valid_input_frames == 0 || valid_input_frames > required_frames {
            return Err(format!(
                "Invalid partial chunk length: {valid_input_frames}; expected 1..={required_frames}"
            ));
        }

        let indexing = Indexing::new().partial_len(valid_input_frames);

        self.process_with_indexing(mono_input, Some(&indexing), pcm_output)
    }

    /// Flushes resampler state by processing a full chunk of silence.
    ///
    /// This is used at the end of a recording to allow delayed audio
    /// samples to leave the resampler.
    pub fn flush_into(
        &mut self,
        silence_input: &[f32],
        pcm_output: &mut Vec<i16>,
    ) -> Result<usize, String> {
        let required_frames = self.input_frames_next();

        if silence_input.len() != required_frames {
            return Err(format!(
                "Invalid flush buffer: expected {required_frames} frames, received {}",
                silence_input.len()
            ));
        }

        let indexing = Indexing::new().partial_len(0);

        self.process_with_indexing(silence_input, Some(&indexing), pcm_output)
    }

    fn process_with_indexing(
        &mut self,
        mono_input: &[f32],
        indexing: Option<&Indexing>,
        pcm_output: &mut Vec<i16>,
    ) -> Result<usize, String> {
        let required_input_frames = self.input_frames_next();

        if mono_input.len() != required_input_frames {
            return Err(format!(
                "Invalid input chunk: expected {required_input_frames} frames, received {}",
                mono_input.len()
            ));
        }

        let required_output_frames = self.output_frames_next();

        if pcm_output.capacity() < required_output_frames {
            return Err(format!(
                "Insufficient PCM output capacity: need {}, have {}",
                required_output_frames,
                pcm_output.capacity()
            ));
        }

        let input_adapter = InterleavedSlice::new(mono_input, 1, mono_input.len())
            .map_err(|error| format!("Invalid input audio buffer: {error:?}"))?;

        let output_capacity = self.output_buffer.len();

        let frames_written = {
            let mut output_adapter =
                InterleavedSlice::new_mut(&mut self.output_buffer, 1, output_capacity)
                    .map_err(|error| format!("Invalid output audio buffer: {error:?}"))?;

            let (_, frames_written) = self
                .resampler
                .process_into_buffer(&input_adapter, &mut output_adapter, indexing)
                .map_err(|error| format!("Audio resampling failed: {error:?}"))?;

            frames_written
        };

        pcm_output.clear();

        pcm_output.extend(
            self.output_buffer[..frames_written]
                .iter()
                .copied()
                .map(float_to_pcm16),
        );

        Ok(frames_written)
    }
}

fn float_to_pcm16(sample: f32) -> i16 {
    if !sample.is_finite() {
        return 0;
    }

    let sample = sample.clamp(-1.0, 1.0);

    if sample <= -1.0 {
        i16::MIN
    } else {
        (sample * i16::MAX as f32).round() as i16
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resamples_48khz_input_to_24khz_output() {
        let mut processor = MonoPcmProcessor::new(48_000).unwrap();

        let input_frames = processor.input_frames_next();
        let expected_output_frames = processor.output_frames_next();

        let silence = vec![0.0_f32; input_frames];

        let output = processor.process_chunk(&silence).unwrap();

        assert_eq!(output.len(), expected_output_frames);
        assert!(output.iter().all(|sample| *sample == 0));
    }

    #[test]
    fn rejects_incomplete_input_chunks() {
        let mut processor = MonoPcmProcessor::new(48_000).unwrap();

        let result = processor.process_chunk(&[0.0; 100]);

        assert!(result.is_err());
    }

    #[test]
    fn processes_a_partial_final_chunk() {
        let mut processor = MonoPcmProcessor::new(48_000).unwrap();

        let input_frames = processor.input_frames_next();
        let mut input = vec![0.0_f32; input_frames];

        for sample in input.iter_mut().take(350) {
            *sample = 0.25;
        }

        let mut output = Vec::with_capacity(processor.output_frames_max());

        let written = processor
            .process_partial_chunk_into(&input, 350, &mut output)
            .unwrap();

        assert_eq!(written, output.len());
        assert!(written > 0);
    }

    #[test]
    fn flushes_resampler_with_silence() {
        let mut processor = MonoPcmProcessor::new(48_000).unwrap();

        let input = vec![0.1_f32; processor.input_frames_next()];

        let mut output = Vec::with_capacity(processor.output_frames_max());

        processor.process_chunk_into(&input, &mut output).unwrap();

        let silence = vec![0.0_f32; processor.input_frames_next()];

        let written = processor.flush_into(&silence, &mut output).unwrap();

        assert_eq!(written, output.len());
    }

    #[test]
    fn rejects_incomplete_partial_chunks() {
        let mut processor = MonoPcmProcessor::new(48_000).unwrap();

        let mut output = Vec::with_capacity(processor.output_frames_max());

        let result = processor.process_partial_chunk_into(&[0.0; 100], 50, &mut output);

        assert!(result.is_err());
    }

    #[test]
    fn pcm_conversion_handles_boundaries() {
        assert_eq!(float_to_pcm16(-1.0), i16::MIN);
        assert_eq!(float_to_pcm16(1.0), i16::MAX);
        assert_eq!(float_to_pcm16(0.0), 0);
        assert_eq!(float_to_pcm16(f32::NAN), 0);
        assert_eq!(float_to_pcm16(f32::INFINITY), 0);
    }

    #[test]
    fn reuses_caller_owned_output_buffer() {
        let mut processor = MonoPcmProcessor::new(48_000).unwrap();

        let input = vec![0.0_f32; processor.input_frames_next()];

        let mut output = Vec::with_capacity(processor.output_frames_max());

        let original_capacity = output.capacity();

        processor.process_chunk_into(&input, &mut output).unwrap();

        assert_eq!(original_capacity, output.capacity());
    }
}
