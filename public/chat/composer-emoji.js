const emojis = '😀 😄 😁 😆 😅 🤣 😊 🙂 😉 😍 🤔 🤨 😐 😴 😮 😢 😭 😤 😡 🥳 😎 🤯 🙏 👍 👎 👌 ✌️ 🤝 💪 👀 🧠 🔥 ✨ 🎉 ❤️ 💔 ✅ ❌ ⚠️ ❓ 💡 📌 🚀 🐛 📎 🖼️ 📝 ⏰'.split(' ');

export function createComposerEmoji({input, trigger, menu, panels, available, dismissMenus}) {
  function close(restoreFocus = false) {
    if (menu.hidden) return false;
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    panels.forget(menu);
    if (restoreFocus) trigger.focus({preventScroll:true});
    return true;
  }

  const buttons = emojis.map(emoji => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = emoji;
    button.onclick = () => {
      close();
      if (!available()) return;
      input.setRangeText(emoji, input.selectionStart, input.selectionEnd, 'end');
      input.dispatchEvent(new Event('input', {bubbles:true}));
      input.focus();
    };
    return button;
  });
  menu.append(...buttons);
  trigger.onclick = event => {
    if (close() || !available()) return;
    dismissMenus();
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    panels.place(menu, trigger.closest('.composer'), {above:true});
    if (event.detail === 0) buttons[0].focus({preventScroll:true});
  };
  document.addEventListener('pointerdown', event => {
    if (!trigger.contains(event.target) && !menu.contains(event.target)) close();
  });
  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
  });
  return {close};
}
