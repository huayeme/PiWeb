import { t } from '../../shared/i18n.js';

export const voiceJobId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export const PiVoiceRules = (() => {
 const maxSeconds=300,warningSeconds=30,statusTimeoutMs=10000,sampleRate=16000,channels=1,bitsPerSample=16,wavHeaderBytes=44;
 const bytesPerSample=bitsPerSample/8,bytesPerSecond=sampleRate*channels*bytesPerSample;
 // Browser errors are technical English; show a phrasing the user can act on.
 const errorText=(error, fallback)=>{const name=error?.name||'',errors={
  NotAllowedError:'voice.notAllowed',
  NotFoundError:'voice.noMicrophone',
  DevicesNotFoundError:'voice.noMicrophone',
  NotReadableError:'voice.inUse',
  SecurityError:'voice.needSecureContext',
  TimeoutError:'voice.timeoutRetry',
 };return errors[name]?t(errors[name]):t(fallback || 'voice.notStarted');};
 return Object.freeze({maxSeconds,warningSeconds,statusTimeoutMs,recordingMs:maxSeconds*1000,maxSamples:maxSeconds*sampleRate,sampleRate,channels,bitsPerSample,bytesPerSample,bytesPerSecond,wavHeaderBytes,minWavBytes:wavHeaderBytes+bytesPerSample,maxWavBytes:wavHeaderBytes+maxSeconds*bytesPerSecond,errorText});
})();
