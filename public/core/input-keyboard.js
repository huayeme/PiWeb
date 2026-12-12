export const PiInputKeyboard = (() => {
  function create(input) {
    let detectDevice = true;
    let composing = false;
    const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
      || (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    const enterCreatesNewline = () => detectDevice && mobile;
    const refresh = () => input.setAttribute('enterkeyhint', enterCreatesNewline() ? 'enter' : 'send');
    const composingInput = event => composing || event.isComposing || event.keyCode === 229;
    function update(value) {
      detectDevice = value !== false;
      refresh();
    }
    const start = () => { composing = true; };
    const end = () => { composing = false; };
    input.addEventListener('compositionstart', start);
    input.addEventListener('compositionend', end);
    refresh();
    return {enterCreatesNewline, composingInput, update, destroy() {
      input.removeEventListener('compositionstart', start);
      input.removeEventListener('compositionend', end);
    }};
  }
  return {create};
})();
