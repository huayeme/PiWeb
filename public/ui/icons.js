// Custom rounded linear icon library (20×20 grid, 1.6px stroke, soft rounded geometry)
const svg = body =>
  `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = Object.freeze({
  // 1. Navigation & Layout
  sidebar: svg('<rect x="2.75" y="3.25" width="14.5" height="13.5" rx="3"/><line x1="7.25" y1="3.25" x2="7.25" y2="16.75"/>'),
  panelRight: svg('<rect x="2.75" y="3.25" width="14.5" height="13.5" rx="3"/><line x1="12.75" y1="3.25" x2="12.75" y2="16.75"/>'),
  menu: svg('<line x1="3.75" y1="5.75" x2="16.25" y2="5.75"/><line x1="3.75" y1="10" x2="16.25" y2="10"/><line x1="3.75" y1="14.25" x2="16.25" y2="14.25"/>'),
  moreHorizontal: svg('<circle cx="5.25" cy="10" r="1.05" fill="currentColor" stroke="none"/><circle cx="10" cy="10" r="1.05" fill="currentColor" stroke="none"/><circle cx="14.75" cy="10" r="1.05" fill="currentColor" stroke="none"/>'),
  moreVertical: svg('<circle cx="10" cy="5.25" r="1.05" fill="currentColor" stroke="none"/><circle cx="10" cy="10" r="1.05" fill="currentColor" stroke="none"/><circle cx="10" cy="14.75" r="1.05" fill="currentColor" stroke="none"/>'),
  chevronUp: svg('<polyline points="5.75 12 10 7.75 14.25 12"/>'),
  chevronDown: svg('<polyline points="5.75 8 10 12.25 14.25 8"/>'),
  chevronLeft: svg('<polyline points="12 5.75 7.75 10 12 14.25"/>'),
  chevronRight: svg('<polyline points="8 5.75 12.25 10 8 14.25"/>'),
  arrowUp: svg('<line x1="10" y1="15.5" x2="10" y2="4.5"/><polyline points="5.75 8.75 10 4.5 14.25 8.75"/>'),
  arrowDown: svg('<line x1="10" y1="4.5" x2="10" y2="15.5"/><polyline points="5.75 11.25 10 15.5 14.25 11.25"/>'),
  arrowLeft: svg('<line x1="15.5" y1="10" x2="4.5" y2="10"/><polyline points="8.75 5.75 4.5 10 8.75 14.25"/>'),
  arrowRight: svg('<line x1="4.5" y1="10" x2="15.5" y2="10"/><polyline points="11.25 5.75 15.5 10 11.25 14.25"/>'),
  externalLink: svg('<path d="M10.5 3.5H6A2.5 2.5 0 0 0 3.5 6v8A2.5 2.5 0 0 0 6 16.5h8a2.5 2.5 0 0 0 2.5-2.5V9.5"/><polyline points="12.5 3.5 16.5 3.5 16.5 7.5"/><line x1="9.75" y1="10.25" x2="16.25" y2="3.75"/>'),

  // 2. Chat & Composer
  newChat: svg('<path d="M10.5 3.25H6A2.75 2.75 0 0 0 3.25 6v8A2.75 2.75 0 0 0 6 16.75h8A2.75 2.75 0 0 0 16.75 14V9.5"/><path d="M14.35 3.15a1.65 1.65 0 0 1 2.33 2.33l-6.1 6.1a1.5 1.5 0 0 1-.68.38l-2.3.55.55-2.3a1.5 1.5 0 0 1 .38-.68Z"/>'),
  chat: svg('<path d="M5.5 3.75h9A2.75 2.75 0 0 1 17.25 6.5v5.75A2.75 2.75 0 0 1 14.5 15H8.5l-3.35 2.25a.65.65 0 0 1-1-.54V14.7A2.75 2.75 0 0 1 2.75 12.25V6.5A2.75 2.75 0 0 1 5.5 3.75Z"/>'),
  send: svg('<path d="M5.8 10 3.95 5.15Q3.45 3.85 4.7 4.42L15.5 9.42Q16.75 10 15.5 10.58L4.7 15.58Q3.45 16.15 3.95 14.85Z"/><line x1="5.8" y1="10" x2="11.25" y2="10"/>'),
  stop: svg('<rect x="4.75" y="4.75" width="10.5" height="10.5" rx="2.75"/>'),
  sparkles: svg('<path d="M10 2.75Q10.35 9.65 17.25 10Q10.35 10.35 10 17.25Q9.65 10.35 2.75 10Q9.65 9.65 10 2.75Z"/>'),
  brain: svg('<path d="M10 4.75a2.75 2.75 0 0 0-5.1 1.4 2.65 2.65 0 0 0-1.65 2.45c0 .95.5 1.8 1.25 2.25a2.65 2.65 0 0 0 .45 3.8 2.75 2.75 0 0 0 5.05-.9V4.75Z"/><path d="M10 4.75a2.75 2.75 0 0 1 5.1 1.4 2.65 2.65 0 0 1 1.65 2.45c0 .95-.5 1.8-1.25 2.25a2.65 2.65 0 0 1-.45 3.8 2.75 2.75 0 0 1-5.05-.9"/>'),
  paperclip: svg('<path d="M15.4 8.35 9.15 14.6a3.1 3.1 0 0 1-4.38-4.38l6.6-6.6a2 2 0 1 1 2.83 2.83l-6.4 6.4a.95.95 0 0 1-1.34-1.34l5.55-5.55"/>'),
  image: svg('<rect x="2.75" y="3.5" width="14.5" height="13" rx="3"/><circle cx="7.25" cy="7.75" r="1.15" fill="currentColor" stroke="none"/><path d="M3.5 14.75l3.6-3.6a1.4 1.4 0 0 1 1.98 0l2.17 2.17 1.6-1.6a1.4 1.4 0 0 1 1.98 0l2.17 2.18"/>'),
  mic: svg('<rect x="7.25" y="2.75" width="5.5" height="8.5" rx="2.75"/><path d="M4.75 9.75a5.25 5.25 0 0 0 10.5 0"/><line x1="10" y1="15" x2="10" y2="17.25"/><line x1="7.5" y1="17.25" x2="12.5" y2="17.25"/>'),
  globe: svg('<circle cx="10" cy="10" r="7"/><ellipse cx="10" cy="10" rx="3.1" ry="7"/><line x1="3.35" y1="7.75" x2="16.65" y2="7.75"/><line x1="3.35" y1="12.25" x2="16.65" y2="12.25"/>'),
  history: svg('<path d="M3.75 10a6.25 6.25 0 1 0 1.58-4.15L3.75 7.5"/><polyline points="3.75 3.75 3.75 7.5 7.5 7.5"/><polyline points="10 6.75 10 10.25 12.5 11.75"/>'),
  pin: svg('<path d="M7.5 3.5h5a.75.75 0 0 1 .55 1.25l-.8.85v3.15l1.85 1.85a.75.75 0 0 1-.53 1.28H6.43a.75.75 0 0 1-.53-1.28l1.85-1.85V5.6l-.8-.85A.75.75 0 0 1 7.5 3.5Z"/><line x1="10" y1="12" x2="10" y2="17"/>'),
  bookmark: svg('<path d="M5.5 5.25A2.25 2.25 0 0 1 7.75 3h4.5a2.25 2.25 0 0 1 2.25 2.25V16.6a.65.65 0 0 1-1.06.5L10 14.35 6.56 17.1a.65.65 0 0 1-1.06-.5Z"/>'),
  share: svg('<circle cx="14.5" cy="5.25" r="2"/><circle cx="5.5" cy="10" r="2"/><circle cx="14.5" cy="14.75" r="2"/><line x1="7.3" y1="9.05" x2="12.7" y2="6.2"/><line x1="7.3" y1="10.95" x2="12.7" y2="13.8"/>'),

  // 3. Actions & Editing
  plus: svg('<line x1="10" y1="4.5" x2="10" y2="15.5"/><line x1="4.5" y1="10" x2="15.5" y2="10"/>'),
  minus: svg('<line x1="4.5" y1="10" x2="15.5" y2="10"/>'),
  close: svg('<line x1="5.25" y1="5.25" x2="14.75" y2="14.75"/><line x1="14.75" y1="5.25" x2="5.25" y2="14.75"/>'),
  check: svg('<polyline points="4.5 10.25 8.25 14 15.5 6.25"/>'),
  checkCircle: svg('<circle cx="10" cy="10" r="7"/><polyline points="7 10.25 9.1 12.35 13.25 7.9"/>'),
  search: svg('<circle cx="9" cy="9" r="5.5"/><line x1="13" y1="13" x2="16.75" y2="16.75"/>'),
  filter: svg('<path d="M3.75 4.25h12.5a.9.9 0 0 1 .7 1.46l-4.55 5.64a1.5 1.5 0 0 0-.33.94v3.46a.9.9 0 0 1-1.36.78l-2.06-1.23a1.25 1.25 0 0 1-.61-1.07v-1.94a1.5 1.5 0 0 0-.33-.94L3.05 5.71a.9.9 0 0 1 .7-1.46Z"/>'),
  copy: svg('<rect x="7" y="7" width="9.5" height="9.5" rx="2.25"/><path d="M13 7V5.5A2.25 2.25 0 0 0 10.75 3.25H5.5A2.25 2.25 0 0 0 3.25 5.5v5.25A2.25 2.25 0 0 0 5.5 13H7"/>'),
  edit: svg('<path d="M13.5 3.65a1.85 1.85 0 0 1 2.62 2.62l-8.1 8.1a2 2 0 0 1-.88.5l-3.14.88.88-3.14a2 2 0 0 1 .5-.88Z"/><line x1="11.8" y1="5.35" x2="14.4" y2="7.95"/>'),
  trash: svg('<line x1="3.5" y1="5.5" x2="16.5" y2="5.5"/><path d="M7.5 5.5V4.25A1.25 1.25 0 0 1 8.75 3h2.5a1.25 1.25 0 0 1 1.25 1.25V5.5"/><path d="M5.25 5.5l.7 9.4A2.25 2.25 0 0 0 8.2 17h3.6a2.25 2.25 0 0 0 2.25-2.1l.7-9.4"/><line x1="8.35" y1="9" x2="8.5" y2="13.5"/><line x1="11.65" y1="9" x2="11.5" y2="13.5"/>'),
  refresh: svg('<path d="M16.25 10a6.25 6.25 0 1 1-1.58-4.15L16.25 7.5"/><polyline points="16.25 3.75 16.25 7.5 12.5 7.5"/>'),
  download: svg('<path d="M3.5 13.5v1a2.25 2.25 0 0 0 2.25 2.25h8.5a2.25 2.25 0 0 0 2.25-2.25v-1"/><line x1="10" y1="3.5" x2="10" y2="12.5"/><polyline points="6.5 9.25 10 12.75 13.5 9.25"/>'),
  upload: svg('<path d="M3.5 13.5v1a2.25 2.25 0 0 0 2.25 2.25h8.5a2.25 2.25 0 0 0 2.25-2.25v-1"/><line x1="10" y1="12.75" x2="10" y2="3.75"/><polyline points="6.5 7 10 3.5 13.5 7"/>'),
  expand: svg('<polyline points="12.5 3.5 16.5 3.5 16.5 7.5"/><line x1="11.75" y1="8.25" x2="16.25" y2="3.75"/><polyline points="7.5 16.5 3.5 16.5 3.5 12.5"/><line x1="8.25" y1="11.75" x2="3.75" y2="16.25"/>'),
  minimize: svg('<polyline points="15.5 8.5 11.5 8.5 11.5 4.5"/><line x1="16.25" y1="3.75" x2="11.75" y2="8.25"/><polyline points="4.5 11.5 8.5 11.5 8.5 15.5"/><line x1="3.75" y1="16.25" x2="8.25" y2="11.75"/>'),
  undo: svg('<path d="M4.25 7.5h7.25a4.25 4.25 0 1 1 0 8.5H8"/><polyline points="7.25 4.5 4.25 7.5 7.25 10.5"/>'),

  // 4. Files & Agent Tools
  folder: svg('<path d="M3 6.25A2.25 2.25 0 0 1 5.25 4h2.55a2 2 0 0 1 1.48.66l.84.93a1.5 1.5 0 0 0 1.11.49h3.52A2.25 2.25 0 0 1 17 8.33V14a2.25 2.25 0 0 1-2.25 2.25h-9.5A2.25 2.25 0 0 1 3 14Z"/>'),
  folderOpen: svg('<path d="M3 6.25A2.25 2.25 0 0 1 5.25 4h2.4a2 2 0 0 1 1.46.64l.78.84a1.5 1.5 0 0 0 1.1.48h3.26A2.25 2.25 0 0 1 16.5 8.21V9"/><path d="M3 14.25l1.2-4.3A1.75 1.75 0 0 1 5.88 8.7h10.27a1.5 1.5 0 0 1 1.45 1.88l-1.15 4.2A2 2 0 0 1 14.52 16.25H4.95A2 2 0 0 1 3 14.25Z"/>'),
  file: svg('<path d="M5.75 3h5.4a2 2 0 0 1 1.41.59l2.85 2.85A2 2 0 0 1 16 7.85v6.9A2.25 2.25 0 0 1 13.75 17h-8A2.25 2.25 0 0 1 3.5 14.75V5.25A2.25 2.25 0 0 1 5.75 3Z"/><path d="M11.5 3.25V6.5a1.5 1.5 0 0 0 1.5 1.5h3"/>'),
  fileText: svg('<path d="M5.75 3h5.4a2 2 0 0 1 1.41.59l2.85 2.85A2 2 0 0 1 16 7.85v6.9A2.25 2.25 0 0 1 13.75 17h-8A2.25 2.25 0 0 1 3.5 14.75V5.25A2.25 2.25 0 0 1 5.75 3Z"/><path d="M11.5 3.25V6.5a1.5 1.5 0 0 0 1.5 1.5h3"/><line x1="7" y1="10.75" x2="13" y2="10.75"/><line x1="7" y1="13.5" x2="11" y2="13.5"/>'),
  fileCode: svg('<path d="M5.75 3h5.4a2 2 0 0 1 1.41.59l2.85 2.85A2 2 0 0 1 16 7.85v6.9A2.25 2.25 0 0 1 13.75 17h-8A2.25 2.25 0 0 1 3.5 14.75V5.25A2.25 2.25 0 0 1 5.75 3Z"/><path d="M11.5 3.25V6.5a1.5 1.5 0 0 0 1.5 1.5h3"/><polyline points="8.25 10.5 6.75 12 8.25 13.5"/><polyline points="11.75 10.5 13.25 12 11.75 13.5"/>'),
  code: svg('<polyline points="6.5 6.75 3.25 10 6.5 13.25"/><polyline points="13.5 6.75 16.75 10 13.5 13.25"/><line x1="11.25" y1="5.25" x2="8.75" y2="14.75"/>'),
  terminal: svg('<rect x="2.75" y="3.5" width="14.5" height="13" rx="3"/><polyline points="6 8 8.5 10 6 12"/><line x1="10.5" y1="12" x2="13.75" y2="12"/>'),
  command: svg('<path d="M7.25 7.25H5.5a2 2 0 1 1 2-2v9.5a2 2 0 1 1-2-2h9a2 2 0 1 1-2 2v-9.5a2 2 0 1 1 2 2h-9Z"/>'),
  keyboard: svg('<rect x="2.75" y="4.75" width="14.5" height="10.5" rx="2.75"/><circle cx="6.25" cy="8.25" r=".7" fill="currentColor" stroke="none"/><circle cx="8.75" cy="8.25" r=".7" fill="currentColor" stroke="none"/><circle cx="11.25" cy="8.25" r=".7" fill="currentColor" stroke="none"/><circle cx="13.75" cy="8.25" r=".7" fill="currentColor" stroke="none"/><line x1="6.75" y1="11.75" x2="13.25" y2="11.75"/>'),
  wrench: svg('<path d="M13.5 3.25a3.75 3.75 0 0 0-4.55 5.35l-4.9 4.9a1.75 1.75 0 1 0 2.47 2.47l4.9-4.9a3.75 3.75 0 0 0 5.35-4.55l-2.05 2.05a1.1 1.1 0 0 1-1.56 0l-.73-.73a1.1 1.1 0 0 1 0-1.56l2.05-2.05Z"/>'),
  plug: svg('<path d="M8.5 3.5v3.25M11.5 3.5v3.25M6.25 6.75h7.5v2.75a3.75 3.75 0 0 1-7.5 0V6.75Z"/><line x1="10" y1="13.25" x2="10" y2="16.75"/>'),
  database: svg('<ellipse cx="10" cy="5.25" rx="5.75" ry="2.25"/><path d="M4.25 5.25v9.5c0 1.24 2.57 2.25 5.75 2.25s5.75-1.01 5.75-2.25v-9.5"/><path d="M4.25 10c0 1.24 2.57 2.25 5.75 2.25s5.75-1.01 5.75-2.25"/>'),

  // 5. Models, Theme & System
  settings: svg('<path d="M8.16 3.7Q8.27 3.06 9.45 3.06L10.55 3.06Q11.73 3.06 11.84 3.7L11.93 4.31Q12.04 4.95 12.49 5.21L12.91 5.45Q13.36 5.71 13.97 5.48L14.53 5.26Q15.14 5.03 15.73 6.05L16.28 7.01Q16.87 8.03 16.37 8.44L15.9 8.83Q15.4 9.24 15.4 9.76L15.4 10.24Q15.4 10.76 15.9 11.17L16.37 11.56Q16.87 11.97 16.28 12.99L15.73 13.95Q15.14 14.97 14.53 14.74L13.97 14.52Q13.36 14.29 12.91 14.55L12.49 14.79Q12.04 15.05 11.93 15.69L11.84 16.3Q11.73 16.94 10.55 16.94L9.45 16.94Q8.27 16.94 8.16 16.3L8.07 15.69Q7.96 15.05 7.51 14.79L7.09 14.55Q6.64 14.29 6.03 14.52L5.47 14.74Q4.86 14.97 4.27 13.95L3.72 12.99Q3.13 11.97 3.63 11.56L4.1 11.17Q4.6 10.76 4.6 10.24L4.6 9.76Q4.6 9.24 4.1 8.83L3.63 8.44Q3.13 8.03 3.72 7.01L4.27 6.05Q4.86 5.03 5.47 5.26L6.03 5.48Q6.64 5.71 7.09 5.45L7.51 5.21Q7.96 4.95 8.07 4.31Z"/><circle cx="10" cy="10" r="2.35"/>'),
  sliders: svg('<line x1="3.25" y1="5.5" x2="5.75" y2="5.5"/><circle cx="7.5" cy="5.5" r="1.75"/><line x1="9.25" y1="5.5" x2="16.75" y2="5.5"/><line x1="3.25" y1="10" x2="11.25" y2="10"/><circle cx="13" cy="10" r="1.75"/><line x1="14.75" y1="10" x2="16.75" y2="10"/><line x1="3.25" y1="14.5" x2="6.75" y2="14.5"/><circle cx="8.5" cy="14.5" r="1.75"/><line x1="10.25" y1="14.5" x2="16.75" y2="14.5"/>'),
  palette: svg('<path d="M10 2.75a7.25 7.25 0 1 0 0 14.5h.75a1.85 1.85 0 0 0 1.35-3.12 1.55 1.55 0 0 1 1.12-2.63h1.53A2.5 2.5 0 0 0 17.25 9 6.75 6.75 0 0 0 10 2.75Z"/><circle cx="7.1" cy="8.7" r=".85" fill="currentColor" stroke="none"/><circle cx="10.1" cy="6.6" r=".85" fill="currentColor" stroke="none"/><circle cx="13.2" cy="8.4" r=".85" fill="currentColor" stroke="none"/>'),
  cpu: svg('<rect x="5" y="5" width="10" height="10" rx="2.5"/><rect x="8" y="8" width="4" height="4" rx="1"/><path d="M8 2.75V5M12 2.75V5M8 15v2.25M12 15v2.25M2.75 8H5M2.75 12H5M15 8h2.25M15 12h2.25"/>'),
  bolt: svg('<path d="M11.15 2.9 4.75 10.6a.65.65 0 0 0 .5 1.07h4.25l-.65 5.43a.5.5 0 0 0 .88.38l6.4-7.7a.65.65 0 0 0-.5-1.07H11.4l.65-5.43a.5.5 0 0 0-.9-.38Z"/>'),
  sun: svg('<circle cx="10" cy="10" r="3.25"/><path d="M10 2.5v1.4m0 12.2v1.4M4.7 4.7l1 1m8.6 8.6 1 1M2.5 10h1.4m12.2 0h1.4M4.7 15.3l1-1m8.6-8.6 1-1"/>'),
  moon: svg('<path d="M15.85 12.15A6.5 6.5 0 0 1 7.85 4.15a6.5 6.5 0 1 0 8 8Z"/>'),
  monitor: svg('<rect x="2.75" y="3.5" width="14.5" height="9.75" rx="2.75"/><line x1="10" y1="13.25" x2="10" y2="16.25"/><line x1="7" y1="16.25" x2="13" y2="16.25"/>'),
  contrast: svg('<path d="M10 6.5a3.5 3.5 0 0 0 0 7Z" fill="currentColor" stroke="none"/><circle cx="10" cy="10" r="3.5"/><path d="M10 2.75v1.35m0 11.8v1.35M4.85 4.85l.95.95m8.4 8.4.95.95M2.75 10h1.35m11.8 0h1.35M4.85 15.15l.95-.95m8.4-8.4.95-.95"/>'),
  bell: svg('<path d="M15.25 12.75H4.75c.95-1.15 1.25-2.3 1.25-4.25a4 4 0 0 1 8 0c0 1.95.3 3.1 1.25 4.25Z"/><path d="M8.35 15.5a1.8 1.8 0 0 0 3.3 0"/>'),
  help: svg('<circle cx="10" cy="10" r="7"/><path d="M8.1 7.9a2 2 0 0 1 3.75.95c0 1.15-1.85 1.55-1.85 2.6"/><circle cx="10" cy="13.7" r=".85" fill="currentColor" stroke="none"/>'),
  info: svg('<circle cx="10" cy="10" r="7"/><line x1="10" y1="9.5" x2="10" y2="13.25"/><circle cx="10" cy="6.65" r=".85" fill="currentColor" stroke="none"/>'),
  alert: svg('<path d="M8.6 3.9a1.62 1.62 0 0 1 2.8 0l5.45 9.45a1.62 1.62 0 0 1-1.4 2.42H4.55a1.62 1.62 0 0 1-1.4-2.42Z"/><line x1="10" y1="7.75" x2="10" y2="10.9"/><circle cx="10" cy="13.45" r=".85" fill="currentColor" stroke="none"/>'),
  clock: svg('<circle cx="10" cy="10" r="7"/><polyline points="10 6.25 10 10.25 12.75 11.75"/>'),

  // 6. Account, Security & Connectivity
  user: svg('<circle cx="10" cy="6.75" r="3.1"/><path d="M4.25 16.5c.6-2.7 2.8-4.25 5.75-4.25s5.15 1.55 5.75 4.25"/>'),
  users: svg('<circle cx="7.75" cy="7" r="2.75"/><path d="M2.75 16.25c.5-2.35 2.35-3.75 5-3.75s4.5 1.4 5 3.75"/><path d="M13.25 4.6a2.5 2.5 0 0 1 0 4.8"/><path d="M14.5 12.75c1.75.45 2.9 1.65 3.25 3.5"/>'),
  shield: svg('<path d="M10 2.75c2.2 1.25 4.25 1.85 5.65 2.15a1.25 1.25 0 0 1 1.1 1.24v3.46c0 3.7-2.45 6.45-6.2 7.58a1.9 1.9 0 0 1-1.1 0C5.7 16.05 3.25 13.3 3.25 9.6V6.14a1.25 1.25 0 0 1 1.1-1.24c1.4-.3 3.45-.9 5.65-2.15Z"/>'),
  shieldCheck: svg('<path d="M10 2.75c2.2 1.25 4.25 1.85 5.65 2.15a1.25 1.25 0 0 1 1.1 1.24v3.46c0 3.7-2.45 6.45-6.2 7.58a1.9 1.9 0 0 1-1.1 0C5.7 16.05 3.25 13.3 3.25 9.6V6.14a1.25 1.25 0 0 1 1.1-1.24c1.4-.3 3.45-.9 5.65-2.15Z"/><polyline points="7.5 10.1 9.3 11.9 12.75 8.25"/>'),
  lock: svg('<rect x="4.25" y="8.75" width="11.5" height="8" rx="2.5"/><path d="M7 8.75V6.5a3 3 0 0 1 6 0v2.25"/>'),
  unlock: svg('<rect x="4.25" y="8.75" width="11.5" height="8" rx="2.5"/><path d="M7 8.75V6.5a3 3 0 0 1 5.75-1.2"/>'),
  key: svg('<circle cx="7.25" cy="10" r="3.25"/><path d="M10.5 10h6.25M14.5 10v2.5M16.75 10v1.75"/>'),
  eye: svg('<path d="M2.5 10c1.9-3.5 4.45-5.25 7.5-5.25s5.6 1.75 7.5 5.25c-1.9 3.5-4.45 5.25-7.5 5.25S4.4 13.5 2.5 10Z"/><circle cx="10" cy="10" r="2.25"/>'),
  eyeOff: svg('<line x1="3.25" y1="3.25" x2="16.75" y2="16.75"/><path d="M8.5 4.95A8.2 8.2 0 0 1 10 4.75c3.05 0 5.6 1.75 7.5 5.25a11.5 11.5 0 0 1-2.45 3.15"/><path d="M12.3 14.85A7.6 7.6 0 0 1 10 15.25c-3.05 0-5.6-1.75-7.5-5.25a11.5 11.5 0 0 1 3.15-3.65"/><path d="M8.4 8.4a2.25 2.25 0 0 0 3.2 3.2"/>'),
  link: svg('<path d="M8.5 13.5H6.75a3.5 3.5 0 0 1 0-7H8.5M11.5 6.5h1.75a3.5 3.5 0 0 1 0 7H11.5M7.25 10h5.5"/>'),
  logout: svg('<path d="M9 3.5H6A2.5 2.5 0 0 0 3.5 6v8A2.5 2.5 0 0 0 6 16.5h3"/><path d="M12.75 6.75 16.25 10l-3.5 3.25"/><line x1="16" y1="10" x2="8.25" y2="10"/>'),
  server: svg('<rect x="3" y="3.5" width="14" height="5.25" rx="2"/><rect x="3" y="11.25" width="14" height="5.25" rx="2"/><circle cx="6.25" cy="6.12" r=".75" fill="currentColor" stroke="none"/><circle cx="6.25" cy="13.88" r=".75" fill="currentColor" stroke="none"/>'),
});

export const ICON_GROUPS = Object.freeze([
  {
    label: '导航与布局',
    icons: ['sidebar', 'panelRight', 'menu', 'moreHorizontal', 'moreVertical', 'chevronUp', 'chevronDown', 'chevronLeft', 'chevronRight', 'arrowUp', 'arrowDown', 'arrowLeft', 'arrowRight', 'externalLink'],
  },
  {
    label: '对话与输入',
    icons: ['newChat', 'chat', 'send', 'stop', 'sparkles', 'brain', 'paperclip', 'image', 'mic', 'globe', 'history', 'pin', 'bookmark', 'share'],
  },
  {
    label: '编辑与操作',
    icons: ['plus', 'minus', 'close', 'check', 'checkCircle', 'search', 'filter', 'copy', 'edit', 'trash', 'refresh', 'download', 'upload', 'expand', 'minimize', 'undo'],
  },
  {
    label: '文件与开发工具',
    icons: ['folder', 'folderOpen', 'file', 'fileText', 'fileCode', 'code', 'terminal', 'command', 'keyboard', 'wrench', 'plug', 'database'],
  },
  {
    label: '模型、外观与系统',
    icons: ['settings', 'sliders', 'palette', 'cpu', 'bolt', 'sun', 'moon', 'monitor', 'contrast', 'bell', 'help', 'info', 'alert', 'clock'],
  },
  {
    label: '账户、安全与连接',
    icons: ['user', 'users', 'shield', 'shieldCheck', 'lock', 'unlock', 'key', 'eye', 'eyeOff', 'link', 'logout', 'server'],
  },
]);
