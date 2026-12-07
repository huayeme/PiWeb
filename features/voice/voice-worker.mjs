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
let recognizer, detector;

process.on('message', wav => {
  try {
    recognizer ??= new sherpa.OfflineRecognizer({
      featConfig: { sampleRate:rules.sampleRate, featureDim:80 },
      modelConfig: { ...cpu, senseVoice: { model:path.join(directory, assets.models.int8.name), language:'auto', useInverseTextNormalization:1 }, tokens:path.join(directory, assets.tokens.name) },
    });
    detector ??= new sherpa.Vad({
      ...cpu, sampleRate:rules.sampleRate,
      sileroVad: { model:path.join(directory, assets.vad.name), threshold:.5, minSilenceDuration:.5, minSpeechDuration:.25, maxSpeechDuration:30, windowSize },
    }, 32);
    detector.reset();
    detector.clear();
    process.send({ percent:0 });
    const length = (wav.length - rules.wavHeaderBytes) / rules.bytesPerSample;
    const samples = new Float32Array(windowSize);
    const texts = [];
    const drain = () => {
      while (!detector.isEmpty()) {
        const segment = detector.front(false);
        const stream = recognizer.createStream();
        stream.acceptWaveform({ sampleRate:rules.sampleRate, samples:segment.samples });
        recognizer.decode(stream);
        texts.push(recognizer.getResult(stream).text.trim());
        detector.pop();
      }
    };
    let nextPercent = 5;
    for (let i = 0; i < length; i += windowSize) {
      const end = Math.min(length, i + windowSize);
      const part = samples.subarray(0, end - i);
      for (let j = i; j < end; j++) part[j - i] = wav.readInt16LE(rules.wavHeaderBytes + j * rules.bytesPerSample) / 32768;
      detector.acceptWaveform(part);
      drain();
      const percent = Math.min(95, Math.floor(end * 100 / length / 5) * 5);
      if (percent >= nextPercent) {
        process.send({ percent });
        nextPercent = percent + 5;
      }
    }
    detector.flush();
    drain();
    process.send({ text:texts.filter(Boolean).join(' ') });
  } catch (error) { process.send({ error:error.message }); }
});
