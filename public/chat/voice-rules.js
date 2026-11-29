
(() => {
 const maxSeconds=120,statusTimeoutMs=10000,sampleRate=16000,channels=1,bitsPerSample=16,wavHeaderBytes=44;
 const bytesPerSample=bitsPerSample/8,bytesPerSecond=sampleRate*channels*bytesPerSample;
 // Browser errors are technical English; show a phrasing the user can act on.
 // Resolved per call so this shared script never depends on i18n being loaded first.
 const errorText=error=>{const name=error?.name||'',errors={
  NotAllowedError:'voice.notAllowed',
  NotFoundError:'voice.noMicrophone',
  DevicesNotFoundError:'voice.noMicrophone',
  NotReadableError:'voice.inUse',
  SecurityError:'voice.needSecureContext',
  TimeoutError:'voice.timeoutRetry',
 };return errors[name]?PiI18n.t(errors[name]):error?.message||PiI18n.t('voice.notStarted');};
 globalThis.PiVoiceRules=Object.freeze({maxSeconds,statusTimeoutMs,recordingMs:maxSeconds*1000,decodeAllowanceSeconds:1,sampleRate,channels,bitsPerSample,bytesPerSample,bytesPerSecond,wavHeaderBytes,minWavBytes:wavHeaderBytes+bytesPerSample,maxWavBytes:wavHeaderBytes+maxSeconds*bytesPerSecond,errorText});
})();
