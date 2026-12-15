export function visibleViewport() {
  const view = window.visualViewport;
  const root = document.documentElement;
  return {left:view?.offsetLeft ?? 0, top:view?.offsetTop ?? 0,
    width:view?.width ?? root.clientWidth, height:view?.height ?? root.clientHeight};
}

export function placeAnchoredPanel(panel, anchor, {above = false, matchWidth = false, exactWidth = false,
  minimumWidth = 280, align = 'start', maxHeight = 'var(--floating-panel-max-height, 340px)', view = visibleViewport()} = {}) {
  const margin = 8, gap = 6;
  const left = view.left + margin, top = view.top + margin;
  const right = view.left + view.width - margin, bottom = view.top + view.height - margin;
  const width = Math.max(1, right - left);
  const rect = anchor.getBoundingClientRect();
  if (!panel.isConnected || !anchor.isConnected || !rect.width || !rect.height ||
      rect.right <= view.left || rect.left >= view.left + view.width ||
      rect.bottom <= view.top || rect.top >= view.top + view.height) return null;
  const clampHeight = available => `min(${Math.max(1, Math.floor(available))}px, ${maxHeight})`;
  Object.assign(panel.style, {position:'fixed', right:'auto', bottom:'auto', minWidth:'0px',
    maxWidth:`${width}px`, maxHeight:clampHeight(bottom - top)});
  if (matchWidth) panel.style.width = `${Math.min(width, Math.max(minimumWidth, rect.width))}px`;
  else if (exactWidth) {
    panel.style.width = 'auto';
    panel.style.width = `${Math.min(width, Math.max(rect.width, panel.offsetWidth))}px`;
  }
  const upper = rect.top - gap - top, lower = bottom - rect.bottom - gap;
  const prefer = above ? upper : lower, alternate = above ? lower : upper;
  const fitsPreferred = panel.offsetHeight <= prefer || prefer >= alternate;
  const upwards = fitsPreferred ? above : !above;
  const available = upwards ? upper : lower;
  if (available < 1) return null;
  panel.style.maxHeight = clampHeight(available);
  const x = align === 'end' ? rect.right - panel.offsetWidth : rect.left;
  panel.style.left = `${Math.max(left, Math.min(x, right - panel.offsetWidth))}px`;
  panel.style.top = `${upwards ? rect.top - gap - panel.offsetHeight : rect.bottom + gap}px`;
  return rect;
}

export function createViewportLayout({ chatPane, chat, footer, input, isHidden }) {
  const floatingPanels = new Map();

  function placePanel(panel, anchor, options = {}) {
    floatingPanels.set(panel, {...options, anchor});
    const rect = placeAnchoredPanel(panel, anchor, options);
    panel.toggleAttribute('data-anchor-hidden', !rect);
  }

  function repositionPanels() {
    if (!floatingPanels.size) return;
    for (const [panel, options] of floatingPanels) {
      if (!panel.isConnected || !options.anchor.isConnected || getComputedStyle(panel).display === 'none') {
        floatingPanels.delete(panel);
      } else {
        placePanel(panel, options.anchor, options);
      }
    }
  }

  let repositionFrame = 0;
  function scheduleRepositionPanels() {
    if (!floatingPanels.size || repositionFrame) return;
    repositionFrame = requestAnimationFrame(() => {
      repositionFrame = 0;
      repositionPanels();
    });
  }

  function resizeInput() {
    if (isHidden()) return;
    const paneHeight = chatPane.clientHeight;
    if (!paneHeight) return;
    input.style.height = 'auto';
    const overhead = footer.offsetHeight - input.offsetHeight;
    const chatStyle = getComputedStyle(chat);
    const reserve = Math.max(48, parseFloat(chatStyle.paddingTop) + parseFloat(chatStyle.paddingBottom) + 24);
    const limit = Math.max(24, Math.min(200, paneHeight - overhead - reserve));
    document.documentElement.style.setProperty('--input-max-height', `${limit}px`);
    input.style.height = `${Math.min(input.scrollHeight, limit)}px`;
  }

  function refreshViewport() {
    const v = window.visualViewport;
    const root = document.documentElement;
    const fit = v && Math.abs(v.scale - 1) < .01;
    root.style.setProperty('--app-top', fit ? `${v.offsetTop}px` : '0px');
    root.style.setProperty('--app-height', fit ? `${v.height}px` : '100dvh');
    resizeInput();
    repositionPanels();
  }

  addEventListener('resize', refreshViewport);
  addEventListener('workbenchresize', () => { resizeInput(); repositionPanels(); });
  window.visualViewport?.addEventListener('resize', refreshViewport);
  window.visualViewport?.addEventListener('scroll', refreshViewport);
  addEventListener('scroll', scheduleRepositionPanels, true);

  return Object.freeze({
    placePanel,
    forgetPanel: panel => { panel.removeAttribute('data-anchor-hidden'); return floatingPanels.delete(panel); },
    repositionPanels,
    resizeInput,
    refreshViewport,
  });
}
