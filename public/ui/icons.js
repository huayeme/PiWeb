// Unified rounded linear icon library
// Grid: 20×20 | Optical box: 14×14 (square), 14.5×12.5 (wide), 12.5×14.5 (tall), Ø14 (circle)
// Stroke: 1.55px uniform, round cap & join, zero solid fills except optical dots
const svg = body =>
  `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = Object.freeze({
  // 1. Navigation & Layout
  sidebar: svg('<rect x="2.75" y="3.5" width="14.5" height="13" rx="3"/><line x1="7.5" y1="3.5" x2="7.5" y2="16.5"/>'),
  panelRight: svg('<rect x="2.75" y="3.5" width="14.5" height="13" rx="3"/><line x1="12.5" y1="3.5" x2="12.5" y2="16.5"/>'),
  menu: svg('<line x1="3.5" y1="5.5" x2="16.5" y2="5.5"/><line x1="3.5" y1="10" x2="16.5" y2="10"/><line x1="3.5" y1="14.5" x2="16.5" y2="14.5"/>'),
  moreHorizontal: svg('<circle cx="4.75" cy="10" r="1.2" fill="currentColor" stroke="none"/><circle cx="10" cy="10" r="1.2" fill="currentColor" stroke="none"/><circle cx="15.25" cy="10" r="1.2" fill="currentColor" stroke="none"/>'),
  moreVertical: svg('<circle cx="10" cy="4.75" r="1.2" fill="currentColor" stroke="none"/><circle cx="10" cy="10" r="1.2" fill="currentColor" stroke="none"/><circle cx="10" cy="15.25" r="1.2" fill="currentColor" stroke="none"/>'),
  chevronUp: svg('<polyline points="5 12.25 10 7.25 15 12.25"/>'),
  chevronDown: svg('<polyline points="5 7.75 10 12.75 15 7.75"/>'),
  chevronLeft: svg('<polyline points="12.25 5 7.25 10 12.25 15"/>'),
  chevronRight: svg('<polyline points="7.75 5 12.75 10 7.75 15"/>'),
  arrowUp: svg('<line x1="10" y1="16" x2="10" y2="4"/><polyline points="5.25 8.75 10 4 14.75 8.75"/>'),
  arrowDown: svg('<line x1="10" y1="4" x2="10" y2="16"/><polyline points="5.25 11.25 10 16 14.75 11.25"/>'),
  arrowLeft: svg('<line x1="16" y1="10" x2="4" y2="10"/><polyline points="8.75 5.25 4 10 8.75 14.75"/>'),
  arrowRight: svg('<line x1="4" y1="10" x2="16" y2="10"/><polyline points="11.25 5.25 16 10 11.25 14.75"/>'),
  externalLink: svg('<path d="M10.5 3.25H6A2.75 2.75 0 0 0 3.25 6v8A2.75 2.75 0 0 0 6 16.75h8A2.75 2.75 0 0 0 16.75 14V9.5"/><polyline points="12.25 3.25 16.75 3.25 16.75 7.75"/><line x1="9.5" y1="10.5" x2="16.5" y2="3.5"/>'),

  // 2. Chat & Composer
  newChat: svg('<path d="M10.25 3.25H6A2.75 2.75 0 0 0 3.25 6v8A2.75 2.75 0 0 0 6 16.75h8A2.75 2.75 0 0 0 16.75 14V9.75"/><path d="M14.3 3.1a1.7 1.7 0 0 1 2.4 2.4l-6.1 6.1a1.6 1.6 0 0 1-.7.4l-2.3.6.6-2.3a1.6 1.6 0 0 1 .4-.7Z"/>'),
  chat: svg('<path d="M5.75 3.5h8.5a3 3 0 0 1 3 3v5.75a3 3 0 0 1-3 3H8.5l-3.45 2.15a.65.65 0 0 1-1-.55V14.8a3 3 0 0 1-1.3-2.55V6.5a3 3 0 0 1 3-3Z"/>'),
  quote: svg('<path d="M8.5 9.5c0 3.5-1.75 6-4.75 7.25l-1-2.25c1.5-.9 2.5-2.1 2.75-3.75h-.75a2 2 0 0 1-2-2v-3.5a2 2 0 0 1 2-2h1.75a2 2 0 0 1 2 2ZM17.25 9.5c0 3.5-1.75 6-4.75 7.25l-1-2.25c1.5-.9 2.5-2.1 2.75-3.75h-.75a2 2 0 0 1-2-2v-3.5a2 2 0 0 1 2-2h1.75a2 2 0 0 1 2 2Z"/>'),
  fork: svg('<circle cx="5" cy="5" r="2"/><circle cx="15" cy="5" r="2"/><circle cx="10" cy="15" r="2"/><path d="M5 7v1a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2V7M10 10v3"/>'),
  send: svg('<path d="M16.65 3.35 12.1 16.3a.7.7 0 0 1-1.3.04L8.85 11.15 3.66 9.2a.7.7 0 0 1 .04-1.3Z"/><line x1="16.4" y1="3.6" x2="8.85" y2="11.15"/>'),
  stop: svg('<rect x="3.5" y="3.5" width="13" height="13" rx="3.25"/>'),
  sparkles: svg('<path d="M10 2.75Q10.4 9.6 17.25 10Q10.4 10.4 10 17.25Q9.6 10.4 2.75 10Q9.6 9.6 10 2.75Z"/>'),
  brain: svg('<path d="M10 4.5a2.65 2.65 0 0 0-5 1.15A2.9 2.9 0 0 0 2.75 8.5c0 1.05.55 1.95 1.38 2.48a2.85 2.85 0 0 0 1.12 4.35A2.75 2.75 0 0 0 10 14.8V4.5Z"/><path d="M10 4.5a2.65 2.65 0 0 1 5 1.15A2.9 2.9 0 0 1 17.25 8.5c0 1.05-.55 1.95-1.38 2.48a2.85 2.85 0 0 1-1.12 4.35A2.75 2.75 0 0 1 10 14.8"/>'),
  paperclip: svg('<path d="M16.25 9.25 9.8 15.7a3.85 3.85 0 0 1-5.45-5.45l6.6-6.6a2.5 2.5 0 0 1 3.54 3.54l-6.25 6.25a1.15 1.15 0 0 1-1.63-1.63l5.15-5.15"/>'),
  image: svg('<rect x="2.75" y="3.5" width="14.5" height="13" rx="3"/><circle cx="7.25" cy="7.75" r="1.15" fill="currentColor" stroke="none"/><path d="M3.5 14.5c2.2-2.5 4.1-3.5 5.75-2.1 1.25 1.05 1.95 1.05 3.1-.35 1.1-1.3 2.25-1.35 4.4 1.35"/>'),
  mic: svg('<rect x="7" y="2.75" width="6" height="8.25" rx="3"/><path d="M4.25 9.75a5.75 5.75 0 0 0 11.5 0"/><line x1="10" y1="15.5" x2="10" y2="17.25"/><line x1="7.25" y1="17.25" x2="12.75" y2="17.25"/>'),
  globe: svg('<circle cx="10" cy="10" r="7"/><ellipse cx="10" cy="10" rx="3.2" ry="7"/><line x1="3" y1="10" x2="17" y2="10"/>'),
  history: svg('<path d="M3.25 10a6.75 6.75 0 1 0 1.45-4.15L3.25 7.35"/><polyline points="3.1 4.1 3.1 7.35 6.35 7.35"/><polyline points="10 6.5 10 10.25 12.6 11.75"/>'),
  pin: svg('<path d="M11.85 3.15 16.85 8.15l-1.4 1.4a1.3 1.3 0 0 1-1.4.28l-2.4 2.4.35 1.95a.75.75 0 0 1-1.27.67L5.15 9.27A.75.75 0 0 1 5.82 8l1.95.35 2.4-2.4a1.3 1.3 0 0 1 .28-1.4Z"/><line x1="7.75" y1="12.25" x2="3.25" y2="16.75"/>'),
  bookmark: svg('<path d="M4.75 5.5A2.75 2.75 0 0 1 7.5 2.75h5A2.75 2.75 0 0 1 15.25 5.5v11.1a.65.65 0 0 1-1.06.5L10 14.1 5.81 17.1a.65.65 0 0 1-1.06-.5Z"/>'),
  star: svg('<path d="M10 2.75l2.28 4.61 5.09.74-3.68 3.59.87 5.06L10 14.36l-4.56 2.39.87-5.06L2.63 8.1l5.09-.74Z"/>'),
  archive: svg('<rect x="2.75" y="3.5" width="14.5" height="3.75" rx="1"/><path d="M4 7.25v7.5a1.75 1.75 0 0 0 1.75 1.75h8.5A1.75 1.75 0 0 0 16 14.75v-7.5M8.25 10.5h3.5"/>'),
  share: svg('<circle cx="15" cy="4.75" r="2"/><circle cx="5" cy="10" r="2"/><circle cx="15" cy="15.25" r="2"/><line x1="6.85" y1="9" x2="13.15" y2="5.75"/><line x1="6.85" y1="11" x2="13.15" y2="14.25"/>'),

  // 3. Actions & Editing
  plus: svg('<line x1="10" y1="3.75" x2="10" y2="16.25"/><line x1="3.75" y1="10" x2="16.25" y2="10"/>'),
  minus: svg('<line x1="3.75" y1="10" x2="16.25" y2="10"/>'),
  close: svg('<line x1="4.75" y1="4.75" x2="15.25" y2="15.25"/><line x1="15.25" y1="4.75" x2="4.75" y2="15.25"/>'),
  check: svg('<polyline points="3.75 10.5 8 14.75 16.25 5.75"/>'),
  checkCircle: svg('<circle cx="10" cy="10" r="7"/><polyline points="6.85 10.25 9.1 12.5 13.4 7.75"/>'),
  search: svg('<circle cx="8.85" cy="8.85" r="5.6"/><line x1="13" y1="13" x2="17" y2="17"/>'),
  filter: svg('<path d="M3.25 4h13.5a.9.9 0 0 1 .7 1.47l-4.8 5.9a1.6 1.6 0 0 0-.35 1v3.7a.9.9 0 0 1-1.36.78l-2.3-1.35a1.3 1.3 0 0 1-.64-1.12v-2.01a1.6 1.6 0 0 0-.35-1L2.55 5.47A.9.9 0 0 1 3.25 4Z"/>'),
  copy: svg('<rect x="7" y="7" width="10" height="10" rx="2.5"/><path d="M13 7V5.5A2.5 2.5 0 0 0 10.5 3h-5A2.5 2.5 0 0 0 3 5.5v5A2.5 2.5 0 0 0 5.5 13H7"/>'),
  edit: svg('<path d="M13.3 3.4a2.2 2.2 0 0 1 3.1 3.1l-8.4 8.4a2.1 2.1 0 0 1-.95.55l-3.4.9.9-3.4a2.1 2.1 0 0 1 .55-.95Z"/>'),
  trash: svg('<line x1="3.25" y1="5.5" x2="16.75" y2="5.5"/><path d="M7.25 5.5V4.25A1.5 1.5 0 0 1 8.75 2.75h2.5a1.5 1.5 0 0 1 1.5 1.5V5.5"/><path d="M4.75 5.5l.8 9.4A2.5 2.5 0 0 0 8.05 17.25h3.9a2.5 2.5 0 0 0 2.5-2.35l.8-9.4"/><line x1="8.35" y1="9.25" x2="8.5" y2="13.5"/><line x1="11.65" y1="9.25" x2="11.5" y2="13.5"/>'),
  refresh: svg('<path d="M16.75 10a6.75 6.75 0 1 1-1.45-4.15l1.45 1.5"/><polyline points="16.9 4.1 16.9 7.35 13.65 7.35"/>'),
  download: svg('<path d="M3.25 13.5v1a2.5 2.5 0 0 0 2.5 2.5h8.5a2.5 2.5 0 0 0 2.5-2.5v-1"/><line x1="10" y1="3.25" x2="10" y2="12.75"/><polyline points="6.25 9.25 10 13 13.75 9.25"/>'),
  upload: svg('<path d="M3.25 13.5v1a2.5 2.5 0 0 0 2.5 2.5h8.5a2.5 2.5 0 0 0 2.5-2.5v-1"/><line x1="10" y1="13" x2="10" y2="3.5"/><polyline points="6.25 7 10 3.25 13.75 7"/>'),
  expand: svg('<polyline points="12.25 3.25 16.75 3.25 16.75 7.75"/><line x1="11.75" y1="8.25" x2="16.5" y2="3.5"/><polyline points="7.75 16.75 3.25 16.75 3.25 12.25"/><line x1="8.25" y1="11.75" x2="3.5" y2="16.5"/>'),
  minimize: svg('<polyline points="16.25 8 12.25 8 12.25 4"/><line x1="17" y1="3.25" x2="12.5" y2="7.75"/><polyline points="3.75 12 7.75 12 7.75 16"/><line x1="3" y1="16.75" x2="7.5" y2="12.25"/>'),
  undo: svg('<path d="M3.75 7.25h7.75a4.5 4.5 0 1 1 0 9H7.75"/><polyline points="7.25 3.75 3.75 7.25 7.25 10.75"/>'),

  // 4. Files & Agent Tools
  folder: svg('<path d="M2.75 6.5A2.75 2.75 0 0 1 5.5 3.75h2.4a2 2 0 0 1 1.5.68l.85.97a1.5 1.5 0 0 0 1.12.5h3.13a2.75 2.75 0 0 1 2.75 2.75v5.1a2.75 2.75 0 0 1-2.75 2.75h-9a2.75 2.75 0 0 1-2.75-2.75Z"/>'),
  folderOpen: svg('<path d="M2.75 13.75V6.5A2.75 2.75 0 0 1 5.5 3.75h2.25a2 2 0 0 1 1.48.66l.78.89a1.5 1.5 0 0 0 1.12.5h2.87a2.5 2.5 0 0 1 2.5 2.5V9"/><path d="M2.85 14.5l1-4.1A1.75 1.75 0 0 1 5.55 9h10.2a1.45 1.45 0 0 1 1.4 1.82l-1 4a2.25 2.25 0 0 1-2.18 1.68H4.6a1.75 1.75 0 0 1-1.75-2Z"/>'),
  file: svg('<path d="M6.25 2.75h4.9a2 2 0 0 1 1.41.59l3.1 3.1a2 2 0 0 1 .59 1.41v6.65a2.75 2.75 0 0 1-2.75 2.75h-7a2.75 2.75 0 0 1-2.75-2.75v-9a2.75 2.75 0 0 1 2.75-2.75Z"/><path d="M11.75 3v3a1.5 1.5 0 0 0 1.5 1.5h2.75"/>'),
  fileText: svg('<path d="M6.25 2.75h4.9a2 2 0 0 1 1.41.59l3.1 3.1a2 2 0 0 1 .59 1.41v6.65a2.75 2.75 0 0 1-2.75 2.75h-7a2.75 2.75 0 0 1-2.75-2.75v-9a2.75 2.75 0 0 1 2.75-2.75Z"/><path d="M11.75 3v3a1.5 1.5 0 0 0 1.5 1.5h2.75"/><line x1="7" y1="11" x2="13" y2="11"/><line x1="7" y1="14" x2="11" y2="14"/>'),
  fileCode: svg('<path d="M6.25 2.75h4.9a2 2 0 0 1 1.41.59l3.1 3.1a2 2 0 0 1 .59 1.41v6.65a2.75 2.75 0 0 1-2.75 2.75h-7a2.75 2.75 0 0 1-2.75-2.75v-9a2.75 2.75 0 0 1 2.75-2.75Z"/><path d="M11.75 3v3a1.5 1.5 0 0 0 1.5 1.5h2.75"/><polyline points="8.5 10.75 7 12.25 8.5 13.75"/><polyline points="11.5 10.75 13 12.25 11.5 13.75"/>'),
  code: svg('<polyline points="6 6.25 2.5 10 6 13.75"/><polyline points="14 6.25 17.5 10 14 13.75"/><line x1="11.5" y1="4.75" x2="8.5" y2="15.25"/>'),
  terminal: svg('<rect x="2.75" y="3.5" width="14.5" height="13" rx="3"/><polyline points="6 8 8.5 10 6 12"/><line x1="10.5" y1="12" x2="13.75" y2="12"/>'),
  command: svg('<path d="M7.5 7.5H5.5a2.1 2.1 0 1 1 2.1-2.1v9.2a2.1 2.1 0 1 1-2.1-2.1h9a2.1 2.1 0 1 1-2.1 2.1V5.4a2.1 2.1 0 1 1 2.1 2.1h-9Z"/>'),
  keyboard: svg('<rect x="2.75" y="4" width="14.5" height="12" rx="3"/><circle cx="6.25" cy="8.25" r=".75" fill="currentColor" stroke="none"/><circle cx="10" cy="8.25" r=".75" fill="currentColor" stroke="none"/><circle cx="13.75" cy="8.25" r=".75" fill="currentColor" stroke="none"/><line x1="6.5" y1="12.25" x2="13.5" y2="12.25"/>'),
  wrench: svg('<path d="M13 3.4a4.1 4.1 0 0 0-4.6 5.7l-4.65 4.65a1.9 1.9 0 1 0 2.7 2.7l4.65-4.65a4.1 4.1 0 0 0 5.7-4.6l-2.4 2.4-2.6-.7-.7-2.6 2.4-2.4Z"/>'),
  plug: svg('<line x1="7.75" y1="3" x2="7.75" y2="6.75"/><line x1="12.25" y1="3" x2="12.25" y2="6.75"/><path d="M5.25 6.75h9.5v2.5a4.75 4.75 0 0 1-9.5 0v-2.5Z"/><line x1="10" y1="14" x2="10" y2="17.25"/>'),
  database: svg('<ellipse cx="10" cy="5" rx="6.25" ry="2.25"/><path d="M3.75 5v10c0 1.24 2.8 2.25 6.25 2.25s6.25-1.01 6.25-2.25V5"/><path d="M3.75 10c0 1.24 2.8 2.25 6.25 2.25s6.25-1.01 6.25-2.25"/>'),

  // 5. Models, Theme & System
  settings: svg('<path d="M8.16 3.7Q8.27 3.06 9.45 3.06L10.55 3.06Q11.73 3.06 11.84 3.7L11.93 4.31Q12.04 4.95 12.49 5.21L12.91 5.45Q13.36 5.71 13.97 5.48L14.53 5.26Q15.14 5.03 15.73 6.05L16.28 7.01Q16.87 8.03 16.37 8.44L15.9 8.83Q15.4 9.24 15.4 9.76L15.4 10.24Q15.4 10.76 15.9 11.17L16.37 11.56Q16.87 11.97 16.28 12.99L15.73 13.95Q15.14 14.97 14.53 14.74L13.97 14.52Q13.36 14.29 12.91 14.55L12.49 14.79Q12.04 15.05 11.93 15.69L11.84 16.3Q11.73 16.94 10.55 16.94L9.45 16.94Q8.27 16.94 8.16 16.3L8.07 15.69Q7.96 15.05 7.51 14.79L7.09 14.55Q6.64 14.29 6.03 14.52L5.47 14.74Q4.86 14.97 4.27 13.95L3.72 12.99Q3.13 11.97 3.63 11.56L4.1 11.17Q4.6 10.76 4.6 10.24L4.6 9.76Q4.6 9.24 4.1 8.83L3.63 8.44Q3.13 8.03 3.72 7.01L4.27 6.05Q4.86 5.03 5.47 5.26L6.03 5.48Q6.64 5.71 7.09 5.45L7.51 5.21Q7.96 4.95 8.07 4.31Z"/><circle cx="10" cy="10" r="2.5"/>'),
  sliders: svg('<line x1="3" y1="6.5" x2="5.25" y2="6.5"/><circle cx="7.25" cy="6.5" r="2"/><line x1="9.25" y1="6.5" x2="17" y2="6.5"/><line x1="3" y1="13.5" x2="10.75" y2="13.5"/><circle cx="12.75" cy="13.5" r="2"/><line x1="14.75" y1="13.5" x2="17" y2="13.5"/>'),
  palette: svg('<path d="M10 2.75a7.25 7.25 0 1 0 0 14.5h.75a1.85 1.85 0 0 0 1.35-3.12 1.55 1.55 0 0 1 1.12-2.63h1.53A2.5 2.5 0 0 0 17.25 9 6.75 6.75 0 0 0 10 2.75Z"/><circle cx="7.1" cy="8.7" r=".9" fill="currentColor" stroke="none"/><circle cx="10.1" cy="6.6" r=".9" fill="currentColor" stroke="none"/><circle cx="13.2" cy="8.4" r=".9" fill="currentColor" stroke="none"/>'),
  cpu: svg('<rect x="4.75" y="4.75" width="10.5" height="10.5" rx="2.75"/><rect x="8.15" y="8.15" width="3.7" height="3.7" rx="1"/><path d="M7.75 2.75v2M12.25 2.75v2M7.75 15.25v2M12.25 15.25v2M2.75 7.75h2M2.75 12.25h2M15.25 7.75h2M15.25 12.25h2"/>'),
  bolt: svg('<path d="M11.35 2.75 4.25 10.6a.65.65 0 0 0 .5 1.07h4.65l-.75 5.58a.5.5 0 0 0 .88.38l6.22-7.83a.65.65 0 0 0-.5-1.05H10.6l.75-5.58a.5.5 0 0 0-.88-.42Z"/>'),
  sun: svg('<circle cx="10" cy="10" r="3.65"/><path d="M10 2.5v1.35m0 12.3v1.35M4.7 4.7l.95.95m8.7 8.7.95.95M2.5 10h1.35m12.3 0h1.35M4.7 15.3l.95-.95m8.7-8.7.95-.95"/>'),
  moon: svg('<path d="M16.2 12.25A6.75 6.75 0 0 1 7.75 3.8a6.75 6.75 0 1 0 8.45 8.45Z"/>'),
  monitor: svg('<rect x="2.75" y="3.25" width="14.5" height="10.25" rx="3"/><line x1="10" y1="13.5" x2="10" y2="16.75"/><line x1="6.75" y1="16.75" x2="13.25" y2="16.75"/>'),
  contrast: svg('<circle cx="10" cy="10" r="7"/><path d="M10 6.15a3.85 3.85 0 0 1 0 7.7Z"/>'),
  bell: svg('<path d="M5.75 8.5a4.25 4.25 0 0 1 8.5 0c0 2.75.75 4 1.75 4.85H4c1-.85 1.75-2.1 1.75-4.85Z"/><path d="M8.35 16.1a1.8 1.8 0 0 0 3.3 0"/>'),
  help: svg('<circle cx="10" cy="10" r="7"/><path d="M8.1 7.9a2 2 0 0 1 3.75.95c0 1.15-1.85 1.55-1.85 2.6"/><circle cx="10" cy="13.75" r=".9" fill="currentColor" stroke="none"/>'),
  info: svg('<circle cx="10" cy="10" r="7"/><line x1="10" y1="9.5" x2="10" y2="13.35"/><circle cx="10" cy="6.6" r=".9" fill="currentColor" stroke="none"/>'),
  alert: svg('<path d="M8.5 3.8a1.7 1.7 0 0 1 3 0l5.55 9.6a1.7 1.7 0 0 1-1.48 2.55H4.43a1.7 1.7 0 0 1-1.48-2.55Z"/><line x1="10" y1="7.75" x2="10" y2="11"/><circle cx="10" cy="13.55" r=".9" fill="currentColor" stroke="none"/>'),
  clock: svg('<circle cx="10" cy="10" r="7"/><polyline points="10 6.25 10 10.25 12.75 11.75"/>'),

  // 6. Account, Security & Connectivity
  user: svg('<circle cx="10" cy="6.75" r="3.25"/><path d="M3.75 16.75c.65-2.85 3-4.5 6.25-4.5s5.6 1.65 6.25 4.5"/>'),
  users: svg('<circle cx="7.5" cy="6.75" r="2.75"/><path d="M2.75 16.5c.55-2.45 2.3-3.85 4.75-3.85s4.2 1.4 4.75 3.85"/><path d="M13.35 4.65a2.45 2.45 0 0 1 0 4.75"/><path d="M14.6 12.8c1.55.5 2.5 1.65 2.8 3.7"/>'),
  shield: svg('<path d="M10 2.75c2.2 1.25 4.25 1.85 5.65 2.15a1.25 1.25 0 0 1 1.1 1.24v3.46c0 3.7-2.45 6.45-6.2 7.58a1.9 1.9 0 0 1-1.1 0C5.7 16.05 3.25 13.3 3.25 9.6V6.14a1.25 1.25 0 0 1 1.1-1.24c1.4-.3 3.45-.9 5.65-2.15Z"/>'),
  shieldCheck: svg('<path d="M10 2.75c2.2 1.25 4.25 1.85 5.65 2.15a1.25 1.25 0 0 1 1.1 1.24v3.46c0 3.7-2.45 6.45-6.2 7.58a1.9 1.9 0 0 1-1.1 0C5.7 16.05 3.25 13.3 3.25 9.6V6.14a1.25 1.25 0 0 1 1.1-1.24c1.4-.3 3.45-.9 5.65-2.15Z"/><polyline points="7.4 10.15 9.25 12 12.85 8.15"/>'),
  lock: svg('<rect x="3.75" y="8.75" width="12.5" height="8.25" rx="2.75"/><path d="M6.75 8.75V6.25a3.25 3.25 0 0 1 6.5 0v2.5"/>'),
  unlock: svg('<rect x="3.75" y="8.75" width="12.5" height="8.25" rx="2.75"/><path d="M6.75 8.75V6a3.25 3.25 0 0 1 6.1-1.5"/>'),
  key: svg('<circle cx="13.25" cy="6.75" r="3.25"/><path d="M10.95 9.05 3.75 16.25M5.5 14.5l2 2M8 12l1.6 1.6"/>'),
  eye: svg('<path d="M2.5 10c1.9-3.75 4.45-5.6 7.5-5.6s5.6 1.85 7.5 5.6c-1.9 3.75-4.45 5.6-7.5 5.6S4.4 13.75 2.5 10Z"/><circle cx="10" cy="10" r="2.35"/>'),
  eyeOff: svg('<line x1="3.25" y1="3.25" x2="16.75" y2="16.75"/><path d="M8.75 4.55A8.5 8.5 0 0 1 10 4.4c3.05 0 5.6 1.85 7.5 5.6a11.5 11.5 0 0 1-2.5 3.4"/><path d="M12.5 15.2A7.6 7.6 0 0 1 10 15.6c-3.05 0-5.6-1.85-7.5-5.6a11.5 11.5 0 0 1 3-3.6"/>'),
  link: svg('<path d="M9.47 6.5 11.52 4.45a2.85 2.85 0 1 1 4.03 4.03L13.5 10.53"/><path d="M10.53 13.5 8.48 15.55a2.85 2.85 0 1 1-4.03-4.03L6.5 9.47"/><line x1="8.23" y1="11.77" x2="11.77" y2="8.23"/>'),
  logout: svg('<path d="M9.25 3.25H6A2.75 2.75 0 0 0 3.25 6v8A2.75 2.75 0 0 0 6 16.75h3.25"/><polyline points="13 6.5 16.75 10 13 13.5"/><line x1="16.5" y1="10" x2="8.25" y2="10"/>'),
  server: svg('<rect x="2.75" y="3.5" width="14.5" height="5.25" rx="2.25"/><rect x="2.75" y="11.25" width="14.5" height="5.25" rx="2.25"/><circle cx="6.25" cy="6.12" r=".85" fill="currentColor" stroke="none"/><circle cx="6.25" cy="13.88" r=".85" fill="currentColor" stroke="none"/>'),
});

export const ICON_GROUPS = Object.freeze([
  {
    label: '导航与布局',
    icons: ['sidebar', 'panelRight', 'menu', 'moreHorizontal', 'moreVertical', 'chevronUp', 'chevronDown', 'chevronLeft', 'chevronRight', 'arrowUp', 'arrowDown', 'arrowLeft', 'arrowRight', 'externalLink'],
  },
  {
    label: '对话与输入',
    icons: ['newChat', 'chat', 'quote', 'fork', 'send', 'stop', 'sparkles', 'brain', 'paperclip', 'image', 'mic', 'globe', 'history', 'pin', 'bookmark', 'star', 'archive', 'share'],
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
