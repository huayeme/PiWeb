import fs from 'node:fs';
import '../../core/i18n.mjs';
import '../../public/chat/voice-rules.js';
const rules=globalThis.PiVoiceRules;
const assets=JSON.parse(fs.readFileSync(new URL("voice-assets.json",import.meta.url),'utf8'));
import { createRequire } from 'node:module';
import path from 'node:path';
const sherpa = createRequire(import.meta.url)('sherpa-onnx-node');
const directory = process.argv[2];
process.once('message', encoded => {
  try {
    const recognizer = new sherpa.OfflineRecognizer({ featConfig: { sampleRate: rules.sampleRate, featureDim: 80 }, modelConfig: { senseVoice: { model: path.join(directory, assets.models["int8"].name), language: "auto", useInverseTextNormalization: 1 }, tokens: path.join(directory, assets.tokens.name), numThreads: 2, provider: "cpu", debug: 0 } });
    const detector = new sherpa.Vad({ sileroVad: { model: path.join(directory, assets.vad.name), threshold:.5, minSilenceDuration:.5, minSpeechDuration:.25, maxSpeechDuration:30, windowSize:512 }, sampleRate: rules.sampleRate, numThreads: 2, provider: "cpu", debug: 0 }, 32);
    const wav = Buffer.from(encoded, 'base64');
    const samples = Float32Array.from({ length: (wav.length - rules.wavHeaderBytes) / rules.bytesPerSample }, (_, i) => wav.readInt16LE(rules.wavHeaderBytes + i * rules.bytesPerSample) / 32768);
    const texts = [];
    const drain = () => { while (!detector.isEmpty()) { const segment = detector.front(false); const stream = recognizer.createStream(); stream.acceptWaveform({ sampleRate: rules.sampleRate, samples: segment.samples }); recognizer.decode(stream); texts.push(recognizer.getResult(stream).text.trim()); detector.pop(); } };
    for (let i = 0; i < samples.length; i += 512) { detector.acceptWaveform(samples.subarray(i, i + 512)); drain(); }
    detector.flush(); drain();
    process.send({ text: texts.filter(Boolean).join(' ') });
  } catch (e) { process.send({ error: e.message }); }
});
