// Keep text input caret shortcuts with the input, not the list.
export function nextChoice(event, current, count, {textInput = false} = {}) {
  if (!count || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey ||
      event.metaKey || event.shiftKey) return null;
  if (event.key === 'ArrowDown') return (current + 1) % count;
  if (event.key === 'ArrowUp') return current < 0 ? count - 1 : (current + count - 1) % count;
  if (!textInput && event.key === 'Home') return 0;
  if (!textInput && event.key === 'End') return count - 1;
  return null;
}
