export function createViewportLayout({ chatPane, chat, footer, input, isHidden }) {
  const floatingPanels = new Map();

  function placePanel(panel, anchor, { above = false, matchWidth = false, exactWidth = false, align = 'start' } = {}) {
    floatingPanels.set(panel, { anchor, above, matchWidth, exactWidth, align });
    const v = window.visualViewport;
    const left = (v?.offsetLeft || 0) + 8, top = (v?.offsetTop || 0) + 8;
    const width = Math.max(1, (v?.width || document.documentElement.clientWidth) - 16);
    const height = Math.max(1, (v?.height || document.documentElement.clientHeight) - 16);
    const a = anchor.getBoundingClientRect();
    Object.assign(panel.style, {
      position: 'fixed', right: 'auto', bottom: 'auto', minWidth: '0px',
      maxWidth: `${width}px`, maxHeight: `${Math.min(height, 340)}px`,
    });
    if (matchWidth) panel.style.width = `${Math.min(width, Math.max(280, a.width))}px`;
    else if (exactWidth) {
      panel.style.width = 'auto';
      const natural = panel.offsetWidth;
      panel.style.width = `${Math.min(width, Math.max(a.width, natural))}px`;
    }
    const w = panel.offsetWidth, h = panel.offsetHeight;
    const below = a.bottom + 6, upper = a.top - h - 6;
    const y = above ? (upper >= top ? upper : below) : (below + h <= top + height ? below : upper);
    const targetLeft = align === 'end' ? a.right - w : a.left;
    panel.style.left = `${Math.max(left, Math.min(targetLeft, left + width - w))}px`;
    panel.style.top = `${Math.max(top, Math.min(y, top + height - h))}px`;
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
    // Focusing the composer can pan the visual viewport as well as shrink it.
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
    forgetPanel: panel => floatingPanels.delete(panel),
    repositionPanels,
    resizeInput,
    refreshViewport,
  });
}
