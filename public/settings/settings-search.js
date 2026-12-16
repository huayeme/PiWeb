import { restoreFocus } from '../core/overlay.js';

const searchable = ':is(.set-sec,.set-item,[data-setting-label]):not([data-setting-readonly])';
const control = 'input:not([type=hidden]),textarea,select,.custom-sel,button,[href],[tabindex="0"]';
const sectionHeading = ':scope > .set-sec-head > .st';
const nodeText = element => element?.textContent?.trim() || '';

export function settingsTargets(page, {includeHidden = false} = {}) {
  const records = [];
  for (const node of page.querySelectorAll(searchable)) {
    const section = node.matches('.set-sec');
    const hidden = node.closest('[hidden]:not(.settings-page)');
    if (!includeHidden && hidden && page.contains(hidden) && !node.hasAttribute('data-setting-searchable')) continue;
    const title = node.dataset.settingLabel || nodeText(node.querySelector(section ? sectionHeading : ':scope > .set-head .set-label'));
    if (!title) continue;
    const parentSection = node.parentElement.closest('.set-sec');
    const group = parentSection?.dataset.settingLabel || nodeText(parentSection?.querySelector(sectionHeading));
    const description = [...node.querySelectorAll(section
      ? ':scope > .set-note'
      : ':scope > .set-desc')].filter(item => !item.hasAttribute('role')).map(nodeText).join(' ');
    const options = [...node.querySelectorAll('select option,[role=radiogroup] :is(label,button)')].map(nodeText).join(' ');
    const labels = section ? '' : [...node.querySelectorAll('[aria-label],button')].map(control =>
      control.getAttribute('aria-label') || nodeText(control)).join(' ');
    const {settingKey:key, settingExample:example, settingDescription:extraDescription, settingAliases} = node.dataset;
    const id = key || JSON.stringify([group, title, section]);
    records.push({id, node, title, group, key, aliases:[description, extraDescription, example, options, labels, settingAliases].filter(Boolean).join(' '), section});
  }
  return records;
}

export function focusSettingsTarget(page, id, heading) {
  const start = document.activeElement;
  let timer;
  const observer = new MutationObserver(() => { if (focus()) stop(); });

  function stop() {
    observer.disconnect();
    clearTimeout(timer);
  }

  function focus(force = false) {
    if (!page.isConnected || page.hidden || page.parentElement.hidden ||
        (document.activeElement !== start && document.activeElement !== heading && document.activeElement !== document.body)) return true;
    const record = settingsTargets(page).find(item => item.id === id);
    const node = record?.node;
    if (!node?.getClientRects().length) return force;
    const candidates = (node.matches(control) ? [node] : [...node.querySelectorAll(control)]).filter(item =>
      !item.matches(':disabled,[aria-disabled="true"]') && item.getClientRects().length && getComputedStyle(item).visibility !== 'hidden');
    const target = record.section ? node.querySelector(sectionHeading)
      : candidates.find(item => item.matches('.step input[type="number"]')) ?? candidates[0];
    if (!target && !force) return false;
    if (restoreFocus(target ?? node, true)) node.scrollIntoView({block:'center', inline:'nearest'});
    return true;
  }

  if (focus()) return;
  observer.observe(page, {subtree:true, childList:true, attributes:true, attributeFilter:['hidden','disabled','aria-disabled']});
  timer = setTimeout(() => { focus(true); stop(); }, 2000);
}
