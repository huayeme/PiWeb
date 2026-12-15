// Shared main target for navigation and search rows. Put independent actions in a sibling tail.
export function listRow({title, detail = null, icon = '', className = ''}) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `ui-nav-row ui-list-main ${className}`.trimEnd();
  if (icon) {
    const leading = document.createElement('span');
    leading.className = 'ui-list-leading';
    leading.setAttribute('aria-hidden', 'true');
    leading.innerHTML = icon;
    button.append(leading);
  }
  const copy = document.createElement('span');
  copy.className = 'ui-list-copy';
  const heading = document.createElement('span');
  heading.className = 'ui-list-title';
  const label = document.createElement('span');
  label.className = 'ui-list-label';
  label.textContent = title;
  heading.append(label);
  copy.append(heading);
  if (detail) {
    detail.classList.add('ui-list-detail');
    copy.append(detail);
  }
  button.append(copy);
  return {button, heading, label};
}
