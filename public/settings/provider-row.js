function navigationRow(ui, {name, detail, onClick, searchable, aliases}) {
  const el = ui.element;
  const item = el('button', 'dlg-provider ui-nav-row');
  if (searchable) {
    item.dataset.settingLabel = name;
    if (detail) item.dataset.settingDescription = detail;
    if (aliases) item.dataset.settingAliases = aliases;
  }
  item.type = 'button';
  const copy = el('span', 'dlg-provider-copy');
  copy.append(el('span', 'dlg-provider-name', name));
  if (detail) copy.append(el('span', 'dlg-provider-meta', detail));
  const arrow = el('span', 'dlg-provider-arrow');
  arrow.setAttribute('aria-hidden', 'true');
  arrow.innerHTML = ui.icons.chevronRight;
  item.append(copy, arrow);
  item.onclick = () => onClick(item);
  return item;
}

export function providerRow(ui, options) {
  return navigationRow(ui, options);
}

export function settingsNavigationRow(ui, options) {
  return navigationRow(ui, {...options, searchable:true});
}
