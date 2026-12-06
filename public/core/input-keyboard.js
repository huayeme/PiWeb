export const PiInputKeyboard = (() => {
  function create(input) {
    const settingKey = "pi-detect-input-device";
    let detectDevice = localStorage.getItem(settingKey) !== 'false';
    let composing = false;
    const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
      || (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    const enterCreatesNewline = () => detectDevice && mobile;
    const refresh = () => input.setAttribute('enterkeyhint', enterCreatesNewline() ? 'enter' : 'send');
    const composingInput = event => composing || event.isComposing || event.keyCode === 229;
    function update(value) {
      detectDevice = value !== false;
      localStorage.setItem(settingKey, String(detectDevice));
      refresh();
    }
    const start = () => { composing = true; };
    const end = () => { composing = false; };
    const sync = event => {
      if (event.key === settingKey) { detectDevice = event.newValue !== 'false'; refresh(); }
    };
    input.addEventListener('compositionstart', start);
    input.addEventListener('compositionend', end);
    window.addEventListener('storage', sync);
    refresh();
    return {enterCreatesNewline, composingInput, update, destroy() {
      input.removeEventListener('compositionstart', start);
      input.removeEventListener('compositionend', end);
      window.removeEventListener('storage', sync);
    }};
  }
  return {create};
})();
