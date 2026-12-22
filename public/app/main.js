// 浏览器切换“桌面版网站”时会重新加载页面。挂载后不因旋转或软键盘重建会话。
const root = document.documentElement;
const ua = navigator.userAgent;
// iOS 桌面站点可能仍沿用窄视口；手机横屏也可能超过普通侧栏断点。
const desktopSafari = navigator.maxTouchPoints > 1 && /Macintosh/.test(ua);
if (desktopSafari) document.querySelector('meta[name=viewport]').content = 'width=980';
const compact = matchMedia('(max-width: 53.75em)');
const phone = !desktopSafari && (compact.matches ||
  (matchMedia('(width < 61.25em)').matches && /Mobi|iPhone/i.test(ua)));
root.toggleAttribute('data-mobile', phone);
root.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
if (phone) {
  const sheet = document.getElementById('mobileStyles');
  await new Promise((resolve, reject) => {
    sheet.onload = resolve;
    sheet.onerror = reject;
    sheet.disabled = false;
  });
}
const layout = phone ? await import('./mobile/mobile.js') : await import('./desktop/desktop.js');
const { mountApp } = await import('./app.js');
mountApp(document.getElementById('app'), layout, compact);
