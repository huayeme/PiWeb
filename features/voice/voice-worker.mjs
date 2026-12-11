import fs from 'node:fs';
import { availableParallelism } from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PiVoiceRules as rules } from '../../public/chat/voice-rules.js';

const assets = JSON.parse(fs.readFileSync(new URL('voice-assets.json', import.meta.url), 'utf8'));
const sherpa = createRequire(import.meta.url)('sherpa-onnx-node');
const directory = process.argv[2];
const cpu = { numThreads: Math.min(2, availableParallelism()), provider:'cpu', debug:0 };
const windowSize = 512;
const maxChunkSamples = 30 * rules.sampleRate;
const minSignalPeak = 0.001;
let recognizer, detector;

function decodeChunk(samples) {
  const stream = recognizer.createStream();
  stream.acceptWaveform({ sampleRate:rules.sampleRate, samples });
  recognizer.decode(stream);
  return recognizer.getResult(stream).text.trim();
}

process.on('message', wav => {
  try {
    recognizer ??= new sherpa.OfflineRecognizer({
      featConfig: { sampleRate:rules.sampleRate, featureDim:80 },
      modelConfig: { ...cpu, senseVoice: { model:path.join(directory, assets.models.int8.name), language:'auto', useInverseTextNormalization:1 }, tokens:path.join(directory, assets.tokens.name) },
    });
    detector ??= new sherpa.Vad({
      ...cpu, sampleRate:rules.sampleRate,
      sileroVad: { model:path.join(directory, assets.vad.name), threshold:.3, minSilenceDuration:.5, minSpeechDuration:.15, maxSpeechDuration:30, windowSize },
    }, 32);
    detector.reset();
    detector.clear();
    process.send({ percent:0 });
    const length = (wav.length - rules.wavHeaderBytes) / rules.bytesPerSample;
    const pcm = new Float32Array(length);
    let peak = 0, energy = 0;
    for (let i = 0; i < length; i++) {
      const sample = wav.readInt16LE(rules.wavHeaderBytes + i * rules.bytesPerSample) / 32768;
      pcm[i] = sample;
      const abs = Math.abs(sample);
      if (abs > peak) peak = abs;
      energy += sample * sample;
    }
    const rms = length ? Math.sqrt(energy / length) : 0;

    // Boost quiet microphone recordings before VAD/ASR without amplifying pure silence.
    if (peak > minSignalPeak && peak < 0.25) {
      const gain = Math.min(10, 0.5 / peak);
      for (let i = 0; i < length; i++) pcm[i] = Math.max(-1, Math.min(1, pcm[i] * gain));
    }

    const texts = [];
    let vadSegments = 0;
    const drain = () => {
      while (!detector.isEmpty()) {
        const segment = detector.front(false);
        vadSegments++;
        const text = decodeChunk(segment.samples);
        if (text) texts.push(text);
        detector.pop();
      }
    };
    let nextPercent = 5;
    for (let i = 0; i < length; i += windowSize) {
      const end = Math.min(length, i + windowSize);
      detector.acceptWaveform(pcm.slice(i, end));
      drain();
      const percent = Math.min(90, Math.floor(end * 100 / length / 5) * 5);
      if (percent >= nextPercent) {
        process.send({ percent });
        nextPercent = percent + 5;
      }
    }
    detector.flush();
    drain();

    // Fall back to direct SenseVoice decoding when VAD yields no text despite audible signal.
    if (!texts.length && peak > minSignalPeak) {
      process.send({ percent:95 });
      for (let i = 0; i < length; i += maxChunkSamples) {
        const text = decodeChunk(pcm.slice(i, Math.min(length, i + maxChunkSamples)));
        if (text) texts.push(text);
      }
    }

    const result = texts.join(' ');
    if (!result) {
      console.error(`empty transcript (duration=${(length / rules.sampleRate).toFixed(2)}s, peak=${peak.toFixed(4)}, rms=${rms.toFixed(4)}, vadSegments=${vadSegments})`);
    }
    process.send({ text:result });
  } catch (error) { process.send({ error:error.message }); }
});
