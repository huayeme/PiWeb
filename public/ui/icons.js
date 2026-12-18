// Custom rounded linear icon library (20×20 grid, 1.6px stroke, soft rounded geometry)
const svg = body =>
  `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = Object.freeze({
  // 1. Navigation & Layout
  sidebar: svg('<rect x="2.75" y="3.25" width="14.5" height="13.5" rx="3"/><line x1="7.25" y1="3.25" x2="7.25" y2="16.75"/>'),
  panelRight: svg('<rect x="2.75" y="3.25" width="14.5" height="13.5" rx="3"/><line x1="12.75" y1="3.25" x2="12.75" y2="16.75"/>'),
  menu: svg('<line x1="3.75" y1="5.75" x2="16.25" y2="5.75"/><line x1="3.75" y1="10" x2="16.25" y2="10"/><line x1="3.75" y1="14.25" x2="16.25" y2="14.25"/>'),
  moreHorizontal: svg('<circle cx="5" cy="10" r="1.2" fill="currentColor" stroke="none"/><circle cx="10" cy="10" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="10" r="1.2" fill="currentColor" stroke="none"/>'),
  moreVertical: svg('<circle cx="10" cy="5" r="1.2" fill="currentColor" stroke="none"/><circle cx="10" cy="10" r="1.2" fill="currentColor" stroke="none"/><circle cx="10" cy="15" r="1.2" fill="currentColor" stroke="none"/>'),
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
  send: svg('<path d="M5.65 10 3.75 4.85Q3.25 3.5 4.55 4.1L15.7 9.35Q17 10 15.7 10.65L4.55 15.9Q3.25 16.5 3.75 15.15Z"/><line x1="5.65" y1="10" x2="11" y2="10"/>'),
  stop: svg('<rect x="4.75" y="4.75" width="10.5" height="10.5" rx="2.75"/>'),
  sparkles: svg('<path d="M10 2.75Q10.35 9.65 17.25 10Q10.35 10.35 10 17.25Q9.65 10.35 2.75 10Q9.65 9.65 10 2.75Z"/>'),
  brain: svg('<path d="M10 4.25a2.75 2.75 0 0 0-5.15 1.3A2.75 2.75 0 0 0 3 8.2a2.65 2.65 0 0 0 .85 2.05A2.75 2.75 0 0 0 5 15.2a2.6 2.6 0 0 0 5-.95V4.25Z"/><path d="M10 4.25a2.75 2.75 0 0 1 5.15 1.3A2.75 2.75 0 0 1 17 8.2a2.65 2.65 0 0 1-.85 2.05A2.75 2.75 0 0 1 15 15.2a2.6 2.6 0 0 1-5-.95"/><path d="M6.75 8.25c.75 0 1.25.4 1.5.95M13.25 8.25c-.75 0-1.25.4-1.5.95"/>'),
  paperclip: svg('<path d="M16.1 9.1 9.65 15.55a3.75 3.75 0 0 1-5.3-5.3l6.6-6.6a2.35 2.35 0 0 1 3.32 3.32l-6.1 6.1a.95.95 0 0 1-1.34-1.34l5.35-5.35"/>'),
  image: svg('<rect x="2.75" y="3.5" width="14.5" height="13" rx="3"/><circle cx="7.25" cy="7.75" r="1.15" fill="currentColor" stroke="none"/><path d="M3.5 14.5c2.2-2.6 4.2-3.7 5.8-2.2 1.2 1.1 1.9 1.1 3.1-.3 1.1-1.3 2.3-1.4 4.35 1.4"/>'),
  mic: svg('<rect x="7.25" y="2.75" width="5.5" height="8.25" rx="2.75"/><path d="M4.5 9.75a5.5 5.5 0 0 0 11 0"/><line x1="10" y1="15.25" x2="10" y2="17.25"/><line x1="7.5" y1="17.25" x2="12.5" y2="17.25"/>'),
  globe: svg('<circle cx="10" cy="10" r="7"/><ellipse cx="10" cy="10" rx="3.1" ry="7"/><line x1="3" y1="10" x2="17" y2="10"/>'),
  history: svg('<path d="M3.75 10a6.25 6.25 0 1 0 1.35-3.85L3.65 7.5"/><polyline points="3.5 4.35 3.5 7.5 6.65 7.5"/><polyline points="10 6.75 10 10.25 12.35 11.6"/>'),
  pin: svg('<path d="M11.75 3.5 16.5 8.25l-1.35 1.35a1.25 1.25 0 0 1-1.35.28l-2.3 2.3.35 1.85a.75.75 0 0 1-1.27.67L5.3 9.42a.75.75 0 0 1 .67-1.27l1.85.35 2.3-2.3a1.25 1.25 0 0 1 .28-1.35Z"/><line x1="7.75" y1="12.25" x2="3.75" y2="16.25"/>'),
  bookmark: svg('<path d="M5 5.25A2.25 2.25 0 0 1 7.25 3h5.5A2.25 2.25 0 0 1 15 5.25V16.5a.65.65 0 0 1-1.06.5L10 14.1 6.06 17A.65.65 0 0 1 5 16.5Z"/>'),
  share: svg('<circle cx="14.75" cy="4.75" r="1.85"/><circle cx="5.25" cy="10" r="1.85"/><circle cx="14.75" cy="15.25" r="1.85"/><line x1="6.95" y1="9.05" x2="13.05" y2="5.7"/><line x1="6.95" y1="10.95" x2="13.05" y2="14.3"/>'),

  // 3. Actions & Editing
  plus: svg('<line x1="10" y1="4.5" x2="10" y2="15.5"/><line x1="4.5" y1="10" x2="15.5" y2="10"/>'),
  minus: svg('<line x1="4.5" y1="10" x2="15.5" y2="10"/>'),
  close: svg('<line x1="5.25" y1="5.25" x2="14.75" y2="14.75"/><line x1="14.75" y1="5.25" x2="5.25" y2="14.75"/>'),
  check: svg('<polyline points="4.5 10.25 8.25 14 15.5 6.25"/>'),
  checkCircle: svg('<circle cx="10" cy="10" r="7"/><polyline points="7 10.25 9.1 12.35 13.25 7.9"/>'),
  search: svg('<circle cx="9" cy="9" r="5.5"/><line x1="13" y1="13" x2="16.75" y2="16.75"/>'),
  filter: svg('<path d="M3.75 4.25h12.5a.9.9 0 0 1 .7 1.46l-4.55 5.64a1.5 1.5 0 0 0-.33.94v3.46a.9.9 0 0 1-1.36.78l-2.06-1.23a1.25 1.25 0 0 1-.61-1.07v-1.94a1.5 1.5 0 0 0-.33-.94L3.05 5.71a.9.9 0 0 1 .7-1.46Z"/>'),
  copy: svg('<rect x="7.25" y="7.25" width="9.5" height="9.5" rx="2.35"/><path d="M12.75 7.25V5.5a2.25 2.25 0 0 0-2.25-2.25H5.5A2.25 2.25 0 0 0 3.25 5.5v5a2.25 2.25 0 0 0 2.25 2.25h1.75"/>'),
  edit: svg('<path d="M13.15 3.65a2.1 2.1 0 0 1 2.97 2.97L8 14.75a2 2 0 0 1-.9.52l-3.25.88.88-3.25a2 2 0 0 1 .52-.9Z"/>'),
  trash: svg('<line x1="3.5" y1="5.5" x2="16.5" y2="5.5"/><path d="M7.5 5.5V4.25A1.25 1.25 0 0 1 8.75 3h2.5a1.25 1.25 0 0 1 1.25 1.25V5.5"/><path d="M5 5.5l.75 9.35A2.35 2.35 0 0 0 8.1 17h3.8a2.35 2.35 0 0 0 2.35-2.15L15 5.5"/><line x1="8.5" y1="9.25" x2="8.65" y2="13.25"/><line x1="11.5" y1="9.25" x2="11.35" y2="13.25"/>'),
  refresh: svg('<path d="M16.25 10a6.25 6.25 0 1 1-1.35-3.85l1.45 1.35"/><polyline points="16.5 4.35 16.5 7.5 13.35 7.5"/>'),
  download: svg('<path d="M3.5 13.5v1a2.25 2.25 0 0 0 2.25 2.25h8.5a2.25 2.25 0 0 0 2.25-2.25v-1"/><line x1="10" y1="3.5" x2="10" y2="12.5"/><polyline points="6.5 9.25 10 12.75 13.5 9.25"/>'),
  upload: svg('<path d="M3.5 13.5v1a2.25 2.25 0 0 0 2.25 2.25h8.5a2.25 2.25 0 0 0 2.25-2.25v-1"/><line x1="10" y1="12.75" x2="10" y2="3.75"/><polyline points="6.5 7 10 3.5 13.5 7"/>'),
  expand: svg('<polyline points="12.5 3.5 16.5 3.5 16.5 7.5"/><line x1="12" y1="8" x2="16.25" y2="3.75"/><polyline points="7.5 16.5 3.5 16.5 3.5 12.5"/><line x1="8" y1="12" x2="3.75" y2="16.25"/>'),
  minimize: svg('<polyline points="16 8 12.25 8 12.25 4.25"/><line x1="16.75" y1="3.5" x2="12.5" y2="7.75"/><polyline points="4 12 7.75 12 7.75 15.75"/><line x1="3.25" y1="16.5" x2="7.5" y2="12.25"/>'),
  undo: svg('<path d="M4.25 7.5h7.25a4.25 4.25 0 1 1 0 8.5H8"/><polyline points="7.25 4.5 4.25 7.5 7.25 10.5"/>'),

  // 4. Files & Agent Tools
  folder: svg('<path d="M3 6.25A2.25 2.25 0 0 1 5.25 4h2.55a2 2 0 0 1 1.48.66l.84.93a1.5 1.5 0 0 0 1.11.49h3.52A2.25 2.25 0 0 1 17 8.33V14a2.25 2.25 0 0 1-2.25 2.25h-9.5A2.25 2.25 0 0 1 3 14Z"/>'),
  folderOpen: svg('<path d="M3.25 14V6.25A2.25 2.25 0 0 1 5.5 4h2.35a2 2 0 0 1 1.46.64l.76.84a1.5 1.5 0 0 0 1.1.48h3.08A2.25 2.25 0 0 1 16.5 8.21V9.25"/><path d="M3.25 14.5l1.05-4.1A1.6 1.6 0 0 1 5.85 9.25h10.2a1.35 1.35 0 0 1 1.3 1.72l-1.05 4a2 2 0 0 1-1.94 1.53H4.85a1.6 1.6 0 0 1-1.6-2Z"/>'),
  file: svg('<path d="M6 3h5.15a2 2 0 0 1 1.41.59l2.85 2.85A2 2 0 0 1 16 7.85v6.9A2.25 2.25 0 0 1 13.75 17H6a2.25 2.25 0 0 1-2.25-2.25V5.25A2.25 2.25 0 0 1 6 3Z"/><path d="M11.75 3.25V6.2a1.3 1.3 0 0 0 1.3 1.3h2.7"/>'),
  fileText: svg('<path d="M6 3h5.15a2 2 0 0 1 1.41.59l2.85 2.85A2 2 0 0 1 16 7.85v6.9A2.25 2.25 0 0 1 13.75 17H6a2.25 2.25 0 0 1-2.25-2.25V5.25A2.25 2.25 0 0 1 6 3Z"/><path d="M11.75 3.25V6.2a1.3 1.3 0 0 0 1.3 1.3h2.7"/><line x1="7" y1="10.8" x2="13" y2="10.8"/><line x1="7" y1="13.6" x2="11" y2="13.6"/>'),
  fileCode: svg('<path d="M6 3h5.15a2 2 0 0 1 1.41.59l2.85 2.85A2 2 0 0 1 16 7.85v6.9A2.25 2.25 0 0 1 13.75 17H6a2.25 2.25 0 0 1-2.25-2.25V5.25A2.25 2.25 0 0 1 6 3Z"/><path d="M11.75 3.25V6.2a1.3 1.3 0 0 0 1.3 1.3h2.7"/><polyline points="8.4 10.6 6.85 12.1 8.4 13.6"/><polyline points="11.6 10.6 13.15 12.1 11.6 13.6"/>'),
  code: svg('<polyline points="6 6.75 2.75 10 6 13.25"/><polyline points="14 6.75 17.25 10 14 13.25"/><line x1="11.35" y1="5.25" x2="8.65" y2="14.75"/>'),
  terminal: svg('<rect x="2.75" y="3.5" width="14.5" height="13" rx="3"/><polyline points="6 8 8.5 10 6 12"/><line x1="10.5" y1="12" x2="13.75" y2="12"/>'),
  command: svg('<path d="M7.75 7.75H5.75a2 2 0 1 1 2-2v8.5a2 2 0 1 1-2-2h8.5a2 2 0 1 1-2 2v-8.5a2 2 0 1 1 2 2h-8.5Z"/>'),
  keyboard: svg('<rect x="2.75" y="4.75" width="14.5" height="10.5" rx="2.75"/><line x1="6" y1="8.25" x2="6.5" y2="8.25"/><line x1="9.75" y1="8.25" x2="10.25" y2="8.25"/><line x1="13.5" y1="8.25" x2="14" y2="8.25"/><line x1="6.75" y1="11.85" x2="13.25" y2="11.85"/>'),
  wrench: svg('<path d="M12.8 3.6a3.9 3.9 0 0 0-4.4 5.45l-4.5 4.5a1.85 1.85 0 1 0 2.6 2.6l4.5-4.5a3.9 3.9 0 0 0 5.45-4.4l-2.3 2.3-2.5-.65-.65-2.5 2.3-2.3Z"/>'),
  plug: svg('<line x1="8" y1="3.5" x2="8" y2="6.75"/><line x1="12" y1="3.5" x2="12" y2="6.75"/><path d="M5.75 6.75h8.5v2.5a4.25 4.25 0 0 1-8.5 0v-2.5Z"/><line x1="10" y1="13.5" x2="10" y2="16.75"/>'),
  database: svg('<ellipse cx="10" cy="5" rx="6" ry="2.1"/><path d="M4 5v10c0 1.16 2.69 2.1 6 2.1s6-.94 6-2.1V5"/><path d="M4 10c0 1.16 2.69 2.1 6 2.1s6-.94 6-2.1"/>'),

  // 5. Models, Theme & System
  settings: svg('<path d="M8.16 3.7Q8.27 3.06 9.45 3.06L10.55 3.06Q11.73 3.06 11.84 3.7L11.93 4.31Q12.04 4.95 12.49 5.21L12.91 5.45Q13.36 5.71 13.97 5.48L14.53 5.26Q15.14 5.03 15.73 6.05L16.28 7.01Q16.87 8.03 16.37 8.44L15.9 8.83Q15.4 9.24 15.4 9.76L15.4 10.24Q15.4 10.76 15.9 11.17L16.37 11.56Q16.87 11.97 16.28 12.99L15.73 13.95Q15.14 14.97 14.53 14.74L13.97 14.52Q13.36 14.29 12.91 14.55L12.49 14.79Q12.04 15.05 11.93 15.69L11.84 16.3Q11.73 16.94 10.55 16.94L9.45 16.94Q8.27 16.94 8.16 16.3L8.07 15.69Q7.96 15.05 7.51 14.79L7.09 14.55Q6.64 14.29 6.03 14.52L5.47 14.74Q4.86 14.97 4.27 13.95L3.72 12.99Q3.13 11.97 3.63 11.56L4.1 11.17Q4.6 10.76 4.6 10.24L4.6 9.76Q4.6 9.24 4.1 8.83L3.63 8.44Q3.13 8.03 3.72 7.01L4.27 6.05Q4.86 5.03 5.47 5.26L6.03 5.48Q6.64 5.71 7.09 5.45L7.51 5.21Q7.96 4.95 8.07 4.31Z"/><circle cx="10" cy="10" r="2.45"/>'),
  sliders: svg('<line x1="3.25" y1="6.5" x2="5.25" y2="6.5"/><circle cx="7.25" cy="6.5" r="2"/><line x1="9.25" y1="6.5" x2="16.75" y2="6.5"/><line x1="3.25" y1="13.5" x2="10.75" y2="13.5"/><circle cx="12.75" cy="13.5" r="2"/><line x1="14.75" y1="13.5" x2="16.75" y2="13.5"/>'),
  palette: svg('<path d="M10 2.75a7.25 7.25 0 1 0 0 14.5h.75a1.85 1.85 0 0 0 1.35-3.12 1.55 1.55 0 0 1 1.12-2.63h1.53A2.5 2.5 0 0 0 17.25 9 6.75 6.75 0 0 0 10 2.75Z"/><circle cx="7.1" cy="8.7" r=".85" fill="currentColor" stroke="none"/><circle cx="10.1" cy="6.6" r=".85" fill="currentColor" stroke="none"/><circle cx="13.2" cy="8.4" r=".85" fill="currentColor" stroke="none"/>'),
  cpu: svg('<rect x="5.25" y="5.25" width="9.5" height="9.5" rx="2.4"/><rect x="8.25" y="8.25" width="3.5" height="3.5" rx=".85"/><path d="M8 2.75V5.25M12 2.75V5.25M8 14.75v2.5M12 14.75v2.5M2.75 8h2.5M2.75 12h2.5M14.75 8h2.5M14.75 12h2.5"/>'),
  bolt: svg('<path d="M11.35 2.85 4.4 10.6a.65.65 0 0 0 .5 1.07h4.55l-.8 5.48a.5.5 0 0 0 .88.38l6.07-7.73a.65.65 0 0 0-.5-1.05H10.55l.8-5.48a.5.5 0 0 0-.88-.42Z"/>'),
  sun: svg('<circle cx="10" cy="10" r="3.4"/><path d="M10 2.5v1.35m0 12.3v1.35M4.7 4.7l.95.95m8.7 8.7.95.95M2.5 10h1.35m12.3 0h1.35M4.7 15.3l.95-.95m8.7-8.7.95-.95"/>'),
  moon: svg('<path d="M15.85 12.15A6.5 6.5 0 0 1 7.85 4.15a6.5 6.5 0 1 0 8 8Z"/>'),
  monitor: svg('<rect x="2.75" y="3.5" width="14.5" height="9.75" rx="2.75"/><line x1="10" y1="13.25" x2="10" y2="16.25"/><line x1="7" y1="16.25" x2="13" y2="16.25"/>'),
  contrast: svg('<circle cx="10" cy="10" r="6.75"/><path d="M10 3.25a6.75 6.75 0 0 0 0 13.5Z" fill="currentColor" stroke="none"/>'),
  bell: svg('<path d="M6 8.5a4 4 0 0 1 8 0c0 2.65.75 3.9 1.6 4.75H4.4c.85-.85 1.6-2.1 1.6-4.75Z"/><path d="M8.5 15.85a1.7 1.7 0 0 0 3 0"/>'),
  help: svg('<circle cx="10" cy="10" r="7"/><path d="M8.1 7.9a2 2 0 0 1 3.75.95c0 1.15-1.85 1.55-1.85 2.6"/><circle cx="10" cy="13.7" r=".85" fill="currentColor" stroke="none"/>'),
  info: svg('<circle cx="10" cy="10" r="7"/><line x1="10" y1="9.5" x2="10" y2="13.25"/><circle cx="10" cy="6.65" r=".85" fill="currentColor" stroke="none"/>'),
  alert: svg('<path d="M8.6 3.9a1.62 1.62 0 0 1 2.8 0l5.45 9.45a1.62 1.62 0 0 1-1.4 2.42H4.55a1.62 1.62 0 0 1-1.4-2.42Z"/><line x1="10" y1="7.75" x2="10" y2="10.9"/><circle cx="10" cy="13.45" r=".85" fill="currentColor" stroke="none"/>'),
  clock: svg('<circle cx="10" cy="10" r="7"/><polyline points="10 6.25 10 10.25 12.75 11.75"/>'),

  // 6. Account, Security & Connectivity
  user: svg('<circle cx="10" cy="6.75" r="3.1"/><path d="M4.25 16.5c.6-2.7 2.8-4.25 5.75-4.25s5.15 1.55 5.75 4.25"/>'),
  users: svg('<circle cx="7.5" cy="7" r="2.65"/><path d="M2.75 16.25c.5-2.3 2.25-3.65 4.75-3.65s4.25 1.35 4.75 3.65"/><path d="M13.35 4.85a2.35 2.35 0 0 1 0 4.55"/><path d="M14.75 12.75c1.5.45 2.45 1.55 2.75 3.5"/>'),
  shield: svg('<path d="M10 2.75c2.2 1.25 4.25 1.85 5.65 2.15a1.25 1.25 0 0 1 1.1 1.24v3.46c0 3.7-2.45 6.45-6.2 7.58a1.9 1.9 0 0 1-1.1 0C5.7 16.05 3.25 13.3 3.25 9.6V6.14a1.25 1.25 0 0 1 1.1-1.24c1.4-.3 3.45-.9 5.65-2.15Z"/>'),
  shieldCheck: svg('<path d="M10 2.75c2.2 1.25 4.25 1.85 5.65 2.15a1.25 1.25 0 0 1 1.1 1.24v3.46c0 3.7-2.45 6.45-6.2 7.58a1.9 1.9 0 0 1-1.1 0C5.7 16.05 3.25 13.3 3.25 9.6V6.14a1.25 1.25 0 0 1 1.1-1.24c1.4-.3 3.45-.9 5.65-2.15Z"/><polyline points="7.5 10.1 9.3 11.9 12.75 8.25"/>'),
  lock: svg('<rect x="4.25" y="9" width="11.5" height="7.75" rx="2.5"/><path d="M7.25 9V6.5a2.75 2.75 0 0 1 5.5 0V9"/>'),
  unlock: svg('<rect x="4.25" y="9" width="11.5" height="7.75" rx="2.5"/><path d="M7.25 9V6.25a2.75 2.75 0 0 1 5.25-1.1"/>'),
  key: svg('<circle cx="6.75" cy="10" r="3"/><path d="M9.75 10H17M14.25 10v2.65M16.75 10v1.85"/>'),
  eye: svg('<path d="M2.5 10c1.9-3.5 4.45-5.25 7.5-5.25s5.6 1.75 7.5 5.25c-1.9 3.5-4.45 5.25-7.5 5.25S4.4 13.5 2.5 10Z"/><circle cx="10" cy="10" r="2.25"/>'),
  eyeOff: svg('<line x1="3.25" y1="3.25" x2="16.75" y2="16.75"/><path d="M8.75 4.9A8.5 8.5 0 0 1 10 4.75c3.05 0 5.6 1.75 7.5 5.25a11.2 11.2 0 0 1-2.55 3.25"/><path d="M12.5 14.85A7.6 7.6 0 0 1 10 15.25c-3.05 0-5.6-1.75-7.5-5.25a11.2 11.2 0 0 1 2.95-3.45"/>'),
  link: svg('<path d="M8.5 12.75H6.5a2.75 2.75 0 0 1 0-5.5h2M11.5 7.25h2a2.75 2.75 0 0 1 0 5.5h-2M7.25 10h5.5"/>'),
  logout: svg('<path d="M9 3.5H6A2.5 2.5 0 0 0 3.5 6v8A2.5 2.5 0 0 0 6 16.5h3"/><path d="M12.75 6.75 16.25 10l-3.5 3.25"/><line x1="16" y1="10" x2="8.25" y2="10"/>'),
  server: svg('<rect x="3" y="3.75" width="14" height="4.75" rx="2"/><rect x="3" y="11.5" width="14" height="4.75" rx="2"/><circle cx="6.25" cy="6.12" r=".8" fill="currentColor" stroke="none"/><circle cx="6.25" cy="13.88" r=".8" fill="currentColor" stroke="none"/>'),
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
