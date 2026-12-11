import { t } from '../../shared/i18n.js';
import { PiToast } from './toast.js';

export const PiUI = (() => {
// Official Phosphor Icons (regular weight, 256x256 optical grid, MIT license).
const svg = (body, { cls = '' } = {}) =>
  `<svg${cls ? ` class="${cls}"` : ''} viewBox="0 0 256 256" fill="currentColor" aria-hidden="true">${body}</svg>`;
const ICON = {
  disclosure: svg('<path d="M181.66,133.66l-80,80a8,8,0,0,1-11.32-11.32L164.69,128,90.34,53.66a8,8,0,0,1,11.32-11.32l80,80A8,8,0,0,1,181.66,133.66Z"/>'),
  moreCircle: svg('<path d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,192a88,88,0,1,1,88-88A88.1,88.1,0,0,1,128,216Zm12-88a12,12,0,1,1-12-12A12,12,0,0,1,140,128Zm44,0a12,12,0,1,1-12-12A12,12,0,0,1,184,128Zm-88,0a12,12,0,1,1-12-12A12,12,0,0,1,96,128Z"/>'),
  more: svg('<path d="M140,128a12,12,0,1,1-12-12A12,12,0,0,1,140,128Zm56-12a12,12,0,1,0,12,12A12,12,0,0,0,196,116ZM60,116a12,12,0,1,0,12,12A12,12,0,0,0,60,116Z"/>'),
  moreVertical: svg('<path d="M140,128a12,12,0,1,1-12-12A12,12,0,0,1,140,128ZM128,72a12,12,0,1,0-12-12A12,12,0,0,0,128,72Zm0,112a12,12,0,1,0,12,12A12,12,0,0,0,128,184Z"/>'),
  delete: svg('<path d="M216,48H176V40a24,24,0,0,0-24-24H104A24,24,0,0,0,80,40v8H40a8,8,0,0,0,0,16h8V208a16,16,0,0,0,16,16H192a16,16,0,0,0,16-16V64h8a8,8,0,0,0,0-16ZM96,40a8,8,0,0,1,8-8h48a8,8,0,0,1,8,8v8H96Zm96,168H64V64H192ZM112,104v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Zm48,0v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Z"/>'),
  folder: svg('<path d="M216,72H131.31L104,44.69A15.86,15.86,0,0,0,92.69,40H40A16,16,0,0,0,24,56V200.62A15.4,15.4,0,0,0,39.38,216H216.89A15.13,15.13,0,0,0,232,200.89V88A16,16,0,0,0,216,72ZM40,56H92.69l16,16H40ZM216,200H40V88H216Z"/>'),
  file: svg('<path d="M213.66,82.34l-56-56A8,8,0,0,0,152,24H56A16,16,0,0,0,40,40V216a16,16,0,0,0,16,16H200a16,16,0,0,0,16-16V88A8,8,0,0,0,213.66,82.34ZM160,51.31,188.69,80H160ZM200,216H56V40h88V88a8,8,0,0,0,8,8h48V216Zm-32-80a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,136Zm0,32a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,168Z"/>'),
  grid: svg('<path d="M104,40H56A16,16,0,0,0,40,56v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V56A16,16,0,0,0,104,40Zm0,64H56V56h48v48Zm96-64H152a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V56A16,16,0,0,0,200,40Zm0,64H152V56h48v48Zm-96,32H56a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V152A16,16,0,0,0,104,136Zm0,64H56V152h48v48Zm96-64H152a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V152A16,16,0,0,0,200,136Zm0,64H152V152h48v48Z"/>'),
  search: svg('<path d="M229.66,218.34l-50.07-50.06a88.11,88.11,0,1,0-11.31,11.31l50.06,50.07a8,8,0,0,0,11.32-11.32ZM40,112a72,72,0,1,1,72,72A72.08,72.08,0,0,1,40,112Z"/>'),
  chevronLeft: svg('<path d="M165.66,202.34a8,8,0,0,1-11.32,11.32l-80-80a8,8,0,0,1,0-11.32l80-80a8,8,0,0,1,11.32,11.32L91.31,128Z"/>'),
  chevronRight: svg('<path d="M181.66,133.66l-80,80a8,8,0,0,1-11.32-11.32L164.69,128,90.34,53.66a8,8,0,0,1,11.32-11.32l80,80A8,8,0,0,1,181.66,133.66Z"/>'),
  chevronDown: svg('<path d="M213.66,101.66l-80,80a8,8,0,0,1-11.32,0l-80-80A8,8,0,0,1,53.66,90.34L128,164.69l74.34-74.35a8,8,0,0,1,11.32,11.32Z"/>'),
  download: svg('<path d="M224,144v64a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V144a8,8,0,0,1,16,0v56H208V144a8,8,0,0,1,16,0Zm-101.66,5.66a8,8,0,0,0,11.32,0l40-40a8,8,0,0,0-11.32-11.32L136,124.69V32a8,8,0,0,0-16,0v92.69L93.66,98.34a8,8,0,0,0-11.32,11.32Z"/>'),
  compact: svg('<path d="M224,128a8,8,0,0,1-8,8H40a8,8,0,0,1,0-16H216A8,8,0,0,1,224,128ZM122.34,101.66a8,8,0,0,0,11.32,0l32-32a8,8,0,0,0-11.32-11.32L136,76.69V16a8,8,0,0,0-16,0V76.69L101.66,58.34A8,8,0,0,0,90.34,69.66Zm11.32,52.68a8,8,0,0,0-11.32,0l-32,32a8,8,0,0,0,11.32,11.32L120,179.31V240a8,8,0,0,0,16,0V179.31l18.34,18.35a8,8,0,0,0,11.32-11.32Z"/>'),
  upload: svg('<path d="M224,144v64a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V144a8,8,0,0,1,16,0v56H208V144a8,8,0,0,1,16,0ZM93.66,77.66,120,51.31V144a8,8,0,0,0,16,0V51.31l26.34,26.35a8,8,0,0,0,11.32-11.32l-40-40a8,8,0,0,0-11.32,0l-40,40A8,8,0,0,0,93.66,77.66Z"/>'),
  check: svg('<path d="M229.66,77.66l-128,128a8,8,0,0,1-11.32,0l-56-56a8,8,0,0,1,11.32-11.32L96,188.69,218.34,66.34a8,8,0,0,1,11.32,11.32Z"/>'),
  info: svg('<path d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,192a88,88,0,1,1,88-88A88.1,88.1,0,0,1,128,216Zm16-40a8,8,0,0,1-8,8,16,16,0,0,1-16-16V128a8,8,0,0,1,0-16,16,16,0,0,1,16,16v40A8,8,0,0,1,144,176ZM112,84a12,12,0,1,1,12,12A12,12,0,0,1,112,84Z"/>'),
  alert: svg('<path d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,192a88,88,0,1,1,88-88A88.1,88.1,0,0,1,128,216Zm-8-80V80a8,8,0,0,1,16,0v56a8,8,0,0,1-16,0Zm20,36a12,12,0,1,1-12-12A12,12,0,0,1,140,172Z"/>'),
  shieldCheck: svg('<path d="M208,40H48A16,16,0,0,0,32,56v56c0,52.72,25.52,84.67,46.93,102.19,23.06,18.86,46,25.26,47,25.53a8,8,0,0,0,4.2,0c1-.27,23.91-6.67,47-25.53C198.48,196.67,224,164.72,224,112V56A16,16,0,0,0,208,40Zm0,72c0,37.07-13.66,67.16-40.6,89.42A129.3,129.3,0,0,1,128,223.62a128.25,128.25,0,0,1-38.92-21.81C61.82,179.51,48,149.3,48,112l0-56,160,0ZM82.34,141.66a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35a8,8,0,0,1,11.32,11.32l-56,56a8,8,0,0,1-11.32,0Z"/>'),
  package: svg('<path d="M223.68,66.15,135.68,18a15.88,15.88,0,0,0-15.36,0l-88,48.17a16,16,0,0,0-8.32,14v95.64a16,16,0,0,0,8.32,14l88,48.17a15.88,15.88,0,0,0,15.36,0l88-48.17a16,16,0,0,0,8.32-14V80.18A16,16,0,0,0,223.68,66.15ZM128,32l80.34,44-29.77,16.3-80.35-44ZM128,120,47.66,76l33.9-18.56,80.34,44ZM40,90l80,43.78v85.79L40,175.82Zm176,85.78h0l-80,43.79V133.82l32-17.51V152a8,8,0,0,0,16,0V107.55L216,90v85.77Z"/>'),
  eye: svg('<path d="M247.31,124.76c-.35-.79-8.82-19.58-27.65-38.41C194.57,61.26,162.88,48,128,48S61.43,61.26,36.34,86.35C17.51,105.18,9,124,8.69,124.76a8,8,0,0,0,0,6.5c.35.79,8.82,19.57,27.65,38.4C61.43,194.74,93.12,208,128,208s66.57-13.26,91.66-38.34c18.83-18.83,27.3-37.61,27.65-38.4A8,8,0,0,0,247.31,124.76ZM128,192c-30.78,0-57.67-11.19-79.93-33.25A133.47,133.47,0,0,1,25,128,133.33,133.33,0,0,1,48.07,97.25C70.33,75.19,97.22,64,128,64s57.67,11.19,79.93,33.25A133.46,133.46,0,0,1,231.05,128C223.84,141.46,192.43,192,128,192Zm0-112a48,48,0,1,0,48,48A48.05,48.05,0,0,0,128,80Zm0,80a32,32,0,1,1,32-32A32,32,0,0,1,128,160Z"/>'),
  eyeOff: svg('<path d="M53.92,34.62A8,8,0,1,0,42.08,45.38L61.32,66.55C25,88.84,9.38,123.2,8.69,124.76a8,8,0,0,0,0,6.5c.35.79,8.82,19.57,27.65,38.4C61.43,194.74,93.12,208,128,208a127.11,127.11,0,0,0,52.07-10.83l22,24.21a8,8,0,1,0,11.84-10.76Zm47.33,75.84,41.67,45.85a32,32,0,0,1-41.67-45.85ZM128,192c-30.78,0-57.67-11.19-79.93-33.25A133.16,133.16,0,0,1,25,128c4.69-8.79,19.66-33.39,47.35-49.38l18,19.75a48,48,0,0,0,63.66,70l14.73,16.2A112,112,0,0,1,128,192Zm6-95.43a8,8,0,0,1,3-15.72,48.16,48.16,0,0,1,38.77,42.64,8,8,0,0,1-7.22,8.71,6.39,6.39,0,0,1-.75,0,8,8,0,0,1-8-7.26A32.09,32.09,0,0,0,134,96.57Zm113.28,34.69c-.42.94-10.55,23.37-33.36,43.8a8,8,0,1,1-10.67-11.92A132.77,132.77,0,0,0,231.05,128a133.15,133.15,0,0,0-23.12-30.77C185.67,75.19,158.78,64,128,64a118.37,118.37,0,0,0-19.36,1.57A8,8,0,1,1,106,49.79,134,134,0,0,1,128,48c34.88,0,66.57,13.26,91.66,38.35,18.83,18.83,27.3,37.62,27.65,38.41A8,8,0,0,1,247.31,131.26Z"/>'),
  groupManage: svg('<path d="M117.25,157.92a60,60,0,1,0-66.5,0A95.83,95.83,0,0,0,3.53,195.63a8,8,0,1,0,13.4,8.74,80,80,0,0,1,134.14,0,8,8,0,0,0,13.4-8.74A95.83,95.83,0,0,0,117.25,157.92ZM40,108a44,44,0,1,1,44,44A44.05,44.05,0,0,1,40,108Zm210.14,98.7a8,8,0,0,1-11.07-2.33A79.83,79.83,0,0,0,172,168a8,8,0,0,1,0-16,44,44,0,1,0-16.34-84.87,8,8,0,1,1-5.94-14.85,60,60,0,0,1,55.53,105.64,95.83,95.83,0,0,1,47.22,37.71A8,8,0,0,1,250.14,206.7Z"/>'),
  history: svg('<path d="M136,80v43.47l36.12,21.67a8,8,0,0,1-8.24,13.72l-40-24A8,8,0,0,1,120,128V80a8,8,0,0,1,16,0Zm-8-48A95.44,95.44,0,0,0,60.08,60.15C52.81,67.51,46.35,74.59,40,82V64a8,8,0,0,0-16,0v40a8,8,0,0,0,8,8H72a8,8,0,0,0,0-16H49c7.15-8.42,14.27-16.35,22.39-24.57a80,80,0,1,1,1.66,114.75,8,8,0,1,0-11,11.64A96,96,0,1,0,128,32Z"/>'),
  archive: svg('<path d="M224,48H32A16,16,0,0,0,16,64V88a16,16,0,0,0,16,16v88a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V104a16,16,0,0,0,16-16V64A16,16,0,0,0,224,48ZM208,192H48V104H208ZM224,88H32V64H224V88ZM96,136a8,8,0,0,1,8-8h48a8,8,0,0,1,0,16H104A8,8,0,0,1,96,136Z"/>'),
  restore: svg('<path d="M208,32H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V48A16,16,0,0,0,208,32Zm0,16V152h-28.7A15.86,15.86,0,0,0,168,156.69L148.69,176H107.31L88,156.69A15.86,15.86,0,0,0,76.69,152H48V48Zm0,160H48V168H76.69L96,187.31A15.86,15.86,0,0,0,107.31,192h41.38A15.86,15.86,0,0,0,160,187.31L179.31,168H208v40ZM90.34,109.66a8,8,0,0,1,0-11.32l32-32a8,8,0,0,1,11.32,0l32,32a8,8,0,0,1-11.32,11.32L136,91.31V152a8,8,0,0,1-16,0V91.31l-18.34,18.35A8,8,0,0,1,90.34,109.66Z"/>'),
  rename: svg('<path d="M229.66,58.34l-32-32a8,8,0,0,0-11.32,0l-96,96A8,8,0,0,0,88,128v32a8,8,0,0,0,8,8h32a8,8,0,0,0,5.66-2.34l96-96A8,8,0,0,0,229.66,58.34ZM124.69,152H104V131.31l64-64L188.69,88ZM200,76.69,179.31,56,192,43.31,212.69,64ZM224,128v80a16,16,0,0,1-16,16H48a16,16,0,0,1-16-16V48A16,16,0,0,1,48,32h80a8,8,0,0,1,0,16H48V208H208V128a8,8,0,0,1,16,0Z"/>'),
  star: svg('<path d="M239.18,97.26A16.38,16.38,0,0,0,224.92,86l-59-4.76L143.14,26.15a16.36,16.36,0,0,0-30.27,0L90.11,81.23,31.08,86a16.46,16.46,0,0,0-9.37,28.86l45,38.83L53,211.75a16.38,16.38,0,0,0,24.5,17.82L128,198.49l50.53,31.08A16.4,16.4,0,0,0,203,211.75l-13.76-58.07,45-38.83A16.43,16.43,0,0,0,239.18,97.26Zm-15.34,5.47-48.7,42a8,8,0,0,0-2.56,7.91l14.88,62.8a.37.37,0,0,1-.17.48c-.18.14-.23.11-.38,0l-54.72-33.65a8,8,0,0,0-8.38,0L69.09,215.94c-.15.09-.19.12-.38,0a.37.37,0,0,1-.17-.48l14.88-62.8a8,8,0,0,0-2.56-7.91l-48.7-42c-.12-.1-.23-.19-.13-.5s.18-.27.33-.29l63.92-5.16A8,8,0,0,0,103,91.86l24.62-59.61c.08-.17.11-.25.35-.25s.27.08.35.25L153,91.86a8,8,0,0,0,6.75,4.92l63.92,5.16c.15,0,.24,0,.33.29S224,102.63,223.84,102.73Z"/>'),
  swap: svg('<path d="M213.66,181.66l-32,32a8,8,0,0,1-11.32-11.32L188.69,184H48a8,8,0,0,1,0-16H188.69l-18.35-18.34a8,8,0,0,1,11.32-11.32l32,32A8,8,0,0,1,213.66,181.66Zm-139.32-64a8,8,0,0,0,11.32-11.32L67.31,88H208a8,8,0,0,0,0-16H67.31L85.66,53.66A8,8,0,0,0,74.34,42.34l-32,32a8,8,0,0,0,0,11.32Z"/>'),
  workspaceSwitch: svg('<path d="M213.66,181.66l-32,32a8,8,0,0,1-11.32-11.32L188.69,184H48a8,8,0,0,1,0-16H188.69l-18.35-18.34a8,8,0,0,1,11.32-11.32l32,32A8,8,0,0,1,213.66,181.66Zm-139.32-64a8,8,0,0,0,11.32-11.32L67.31,88H208a8,8,0,0,0,0-16H67.31L85.66,53.66A8,8,0,0,0,74.34,42.34l-32,32a8,8,0,0,0,0,11.32Z"/>'),
  workspaceSettings: svg('<path d="M128,80a48,48,0,1,0,48,48A48.05,48.05,0,0,0,128,80Zm0,80a32,32,0,1,1,32-32A32,32,0,0,1,128,160Zm109.94-52.79a8,8,0,0,0-3.89-5.4l-29.83-17-.12-33.62a8,8,0,0,0-2.83-6.08,111.91,111.91,0,0,0-36.72-20.67,8,8,0,0,0-6.46.59L128,41.85,97.88,25a8,8,0,0,0-6.47-.6A112.1,112.1,0,0,0,54.73,45.15a8,8,0,0,0-2.83,6.07l-.15,33.65-29.83,17a8,8,0,0,0-3.89,5.4,106.47,106.47,0,0,0,0,41.56,8,8,0,0,0,3.89,5.4l29.83,17,.12,33.62a8,8,0,0,0,2.83,6.08,111.91,111.91,0,0,0,36.72,20.67,8,8,0,0,0,6.46-.59L128,214.15,158.12,231a7.91,7.91,0,0,0,3.9,1,8.09,8.09,0,0,0,2.57-.42,112.1,112.1,0,0,0,36.68-20.73,8,8,0,0,0,2.83-6.07l.15-33.65,29.83-17a8,8,0,0,0,3.89-5.4A106.47,106.47,0,0,0,237.94,107.21Zm-15,34.91-28.57,16.25a8,8,0,0,0-3,3c-.58,1-1.19,2.06-1.81,3.06a7.94,7.94,0,0,0-1.22,4.21l-.15,32.25a95.89,95.89,0,0,1-25.37,14.3L134,199.13a8,8,0,0,0-3.91-1h-.19c-1.21,0-2.43,0-3.64,0a8.08,8.08,0,0,0-4.1,1l-28.84,16.1A96,96,0,0,1,67.88,201l-.11-32.2a8,8,0,0,0-1.22-4.22c-.62-1-1.23-2-1.8-3.06a8.09,8.09,0,0,0-3-3.06l-28.6-16.29a90.49,90.49,0,0,1,0-28.26L61.67,97.63a8,8,0,0,0,3-3c.58-1,1.19-2.06,1.81-3.06a7.94,7.94,0,0,0,1.22-4.21l.15-32.25a95.89,95.89,0,0,1,25.37-14.3L122,56.87a8,8,0,0,0,4.1,1c1.21,0,2.43,0,3.64,0a8.08,8.08,0,0,0,4.1-1l28.84-16.1A96,96,0,0,1,188.12,55l.11,32.2a8,8,0,0,0,1.22,4.22c.62,1,1.23,2,1.8,3.06a8.09,8.09,0,0,0,3,3.06l28.6,16.29A90.49,90.49,0,0,1,222.9,142.12Z"/>'),
  bubble: svg('<path d="M128,24A104,104,0,0,0,36.18,176.88L24.83,210.93a16,16,0,0,0,20.24,20.24l34.05-11.35A104,104,0,1,0,128,24Zm0,192a87.87,87.87,0,0,1-44.06-11.81,8,8,0,0,0-6.54-.67L40,216,52.47,178.6a8,8,0,0,0-.66-6.54A88,88,0,1,1,128,216Z"/>'),
  bare: svg('<path d="M32,64a8,8,0,0,1,8-8H216a8,8,0,0,1,0,16H40A8,8,0,0,1,32,64Zm8,48H168a8,8,0,0,0,0-16H40a8,8,0,0,0,0,16Zm176,24H40a8,8,0,0,0,0,16H216a8,8,0,0,0,0-16Zm-48,40H40a8,8,0,0,0,0,16H168a8,8,0,0,0,0-16Z"/>'),
  sidebar: svg('<path d="M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40ZM40,56H80V200H40ZM216,200H96V56H216V200Z"/>'),
  split: svg('<path d="M104,32H64A16,16,0,0,0,48,48V208a16,16,0,0,0,16,16h40a16,16,0,0,0,16-16V48A16,16,0,0,0,104,32Zm0,176H64V48h40ZM192,32H152a16,16,0,0,0-16,16V208a16,16,0,0,0,16,16h40a16,16,0,0,0,16-16V48A16,16,0,0,0,192,32Zm0,176H152V48h40Z"/>'),
  terminal: svg('<path d="M128,128a8,8,0,0,1-3,6.25l-40,32a8,8,0,1,1-10-12.5L107.19,128,75,102.25a8,8,0,1,1,10-12.5l40,32A8,8,0,0,1,128,128Zm48,24H136a8,8,0,0,0,0,16h40a8,8,0,0,0,0-16Zm56-96V200a16,16,0,0,1-16,16H40a16,16,0,0,1-16-16V56A16,16,0,0,1,40,40H216A16,16,0,0,1,232,56ZM216,200V56H40V200H216Z"/>'),
  connection: svg('<path d="M165.66,90.34a8,8,0,0,1,0,11.32l-64,64a8,8,0,0,1-11.32-11.32l64-64A8,8,0,0,1,165.66,90.34ZM215.6,40.4a56,56,0,0,0-79.2,0L106.34,70.45a8,8,0,0,0,11.32,11.32l30.06-30a40,40,0,0,1,56.57,56.56l-30.07,30.06a8,8,0,0,0,11.31,11.32L215.6,119.6a56,56,0,0,0,0-79.2ZM138.34,174.22l-30.06,30.06a40,40,0,1,1-56.56-56.57l30.05-30.05a8,8,0,0,0-11.32-11.32L40.4,136.4a56,56,0,0,0,79.2,79.2l30.06-30.07a8,8,0,0,0-11.32-11.31Z"/>'),
  settings: svg('<path d="M40,88H73a32,32,0,0,0,62,0h81a8,8,0,0,0,0-16H135a32,32,0,0,0-62,0H40a8,8,0,0,0,0,16Zm64-24A16,16,0,1,1,88,80,16,16,0,0,1,104,64ZM216,168H199a32,32,0,0,0-62,0H40a8,8,0,0,0,0,16h97a32,32,0,0,0,62,0h17a8,8,0,0,0,0-16Zm-48,24a16,16,0,1,1,16-16A16,16,0,0,1,168,192Z"/>'),
  logout: svg('<path d="M120,216a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V40a8,8,0,0,1,8-8h64a8,8,0,0,1,0,16H56V208h56A8,8,0,0,1,120,216Zm109.66-93.66-40-40a8,8,0,0,0-11.32,11.32L204.69,120H112a8,8,0,0,0,0,16h92.69l-26.35,26.34a8,8,0,0,0,11.32,11.32l40-40A8,8,0,0,0,229.66,122.34Z"/>'),
  copy: svg('<path d="M216,32H88a8,8,0,0,0-8,8V80H40a8,8,0,0,0-8,8V216a8,8,0,0,0,8,8H168a8,8,0,0,0,8-8V176h40a8,8,0,0,0,8-8V40A8,8,0,0,0,216,32ZM160,208H48V96H160Zm48-48H176V88a8,8,0,0,0-8-8H96V48H208Z"/>'),
  quote: svg('<path d="M100,56H40A16,16,0,0,0,24,72v64a16,16,0,0,0,16,16h60v8a32,32,0,0,1-32,32,8,8,0,0,0,0,16,48.05,48.05,0,0,0,48-48V72A16,16,0,0,0,100,56Zm0,80H40V72h60ZM216,56H156a16,16,0,0,0-16,16v64a16,16,0,0,0,16,16h60v8a32,32,0,0,1-32,32,8,8,0,0,0,0,16,48.05,48.05,0,0,0,48-48V72A16,16,0,0,0,216,56Zm0,80H156V72h60Z"/>'),
  retry: svg('<path d="M240,56v48a8,8,0,0,1-8,8H184a8,8,0,0,1,0-16H211.4L184.81,71.64l-.25-.24a80,80,0,1,0-1.67,114.78,8,8,0,0,1,11,11.63A95.44,95.44,0,0,1,128,224h-1.32A96,96,0,1,1,195.75,60L224,85.8V56a8,8,0,1,1,16,0Z"/>'),
  fork: svg('<path d="M224,64a32,32,0,1,0-40,31v17a8,8,0,0,1-8,8H80a8,8,0,0,1-8-8V95a32,32,0,1,0-16,0v17a24,24,0,0,0,24,24h40v25a32,32,0,1,0,16,0V136h40a24,24,0,0,0,24-24V95A32.06,32.06,0,0,0,224,64ZM48,64A16,16,0,1,1,64,80,16,16,0,0,1,48,64Zm96,128a16,16,0,1,1-16-16A16,16,0,0,1,144,192ZM192,80a16,16,0,1,1,16-16A16,16,0,0,1,192,80Z"/>'),
  tree: svg('<path d="M160,112h48a16,16,0,0,0,16-16V48a16,16,0,0,0-16-16H160a16,16,0,0,0-16,16V64H128a24,24,0,0,0-24,24v32H72v-8A16,16,0,0,0,56,96H24A16,16,0,0,0,8,112v32a16,16,0,0,0,16,16H56a16,16,0,0,0,16-16v-8h32v32a24,24,0,0,0,24,24h16v16a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V160a16,16,0,0,0-16-16H160a16,16,0,0,0-16,16v16H128a8,8,0,0,1-8-8V88a8,8,0,0,1,8-8h16V96A16,16,0,0,0,160,112ZM56,144H24V112H56v32Zm104,16h48v48H160Zm0-112h48V96H160Z"/>'),
  close: svg('<path d="M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66A8,8,0,0,1,61.66,50.34L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z"/>'),
  plus: svg('<path d="M224,128a8,8,0,0,1-8,8H136v80a8,8,0,0,1-16,0V136H40a8,8,0,0,1,0-16h80V40a8,8,0,0,1,16,0v80h80A8,8,0,0,1,224,128Z"/>'),
  minus: svg('<path d="M224,128a8,8,0,0,1-8,8H40a8,8,0,0,1,0-16H216A8,8,0,0,1,224,128Z"/>'),
  pi: svg('<path d="M232,172a36,36,0,0,1-72,0V72H96V200a8,8,0,0,1-16,0V72H72a40,40,0,0,0-40,40,8,8,0,0,1-16,0A56.06,56.06,0,0,1,72,56H224a8,8,0,0,1,0,16H176V172a20,20,0,0,0,40,0,8,8,0,0,1,16,0Z"/>'),
  systemTheme: svg('<path d="M208,40H48A24,24,0,0,0,24,64V176a24,24,0,0,0,24,24H208a24,24,0,0,0,24-24V64A24,24,0,0,0,208,40Zm8,136a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V64a8,8,0,0,1,8-8H208a8,8,0,0,1,8,8Zm-48,48a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,224Z"/>'),
  image: svg('<path d="M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40Zm0,16V158.75l-26.07-26.06a16,16,0,0,0-22.63,0l-20,20-44-44a16,16,0,0,0-22.62,0L40,149.37V56ZM40,172l52-52,80,80H40Zm176,28H194.63l-36-36,20-20L216,181.38V200ZM144,100a12,12,0,1,1,12,12A12,12,0,0,1,144,100Z"/>'),
  paperclip: svg('<path d="M209.66,122.34a8,8,0,0,1,0,11.32l-82.05,82a56,56,0,0,1-79.2-79.21L147.67,35.73a40,40,0,1,1,56.61,56.55L105,193A24,24,0,1,1,71,159L154.3,74.38A8,8,0,1,1,165.7,85.6L82.39,170.31a8,8,0,1,0,11.27,11.36L192.93,81A24,24,0,1,0,159,47L59.76,147.68a40,40,0,1,0,56.53,56.62l82.06-82A8,8,0,0,1,209.66,122.34Z"/>'),
  emoji: svg('<path d="M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,192a88,88,0,1,1,88-88A88.1,88.1,0,0,1,128,216ZM80,108a12,12,0,1,1,12,12A12,12,0,0,1,80,108Zm96,0a12,12,0,1,1-12-12A12,12,0,0,1,176,108Zm-1.07,48c-10.29,17.79-27.4,28-46.93,28s-36.63-10.2-46.92-28a8,8,0,1,1,13.84-8c7.47,12.91,19.21,20,33.08,20s25.61-7.1,33.07-20a8,8,0,0,1,13.86,8Z"/>'),
  mic: svg('<path d="M128,176a48.05,48.05,0,0,0,48-48V64a48,48,0,0,0-96,0v64A48.05,48.05,0,0,0,128,176ZM96,64a32,32,0,0,1,64,0v64a32,32,0,0,1-64,0Zm40,143.6V240a8,8,0,0,1-16,0V207.6A80.11,80.11,0,0,1,48,128a8,8,0,0,1,16,0,64,64,0,0,0,128,0,8,8,0,0,1,16,0A80.11,80.11,0,0,1,136,207.6Z"/>'),
  caret: svg('<path d="M213.66,101.66l-80,80a8,8,0,0,1-11.32,0l-80-80A8,8,0,0,1,53.66,90.34L128,164.69l74.34-74.35a8,8,0,0,1,11.32,11.32Z"/>'),
  user: svg('<path d="M230.92,212c-15.23-26.33-38.7-45.21-66.09-54.16a72,72,0,1,0-73.66,0C63.78,166.78,40.31,185.66,25.08,212a8,8,0,1,0,13.85,8c18.84-32.56,52.14-52,89.07-52s70.23,19.44,89.07,52a8,8,0,1,0,13.85-8ZM72,96a56,56,0,1,1,56,56A56.06,56.06,0,0,1,72,96Z"/>'),
  ai: svg('<path d="M197.58,129.06,146,110l-19-51.62a15.92,15.92,0,0,0-29.88,0L78,110l-51.62,19a15.92,15.92,0,0,0,0,29.88L78,178l19,51.62a15.92,15.92,0,0,0,29.88,0L146,178l51.62-19a15.92,15.92,0,0,0,0-29.88ZM137,164.22a8,8,0,0,0-4.74,4.74L112,223.85,91.78,169A8,8,0,0,0,87,164.22L32.15,144,87,123.78A8,8,0,0,0,91.78,119L112,64.15,132.22,119a8,8,0,0,0,4.74,4.74L191.85,144ZM144,40a8,8,0,0,1,8-8h16V16a8,8,0,0,1,16,0V32h16a8,8,0,0,1,0,16H184V64a8,8,0,0,1-16,0V48H152A8,8,0,0,1,144,40ZM248,88a8,8,0,0,1-8,8h-8v8a8,8,0,0,1-16,0V96h-8a8,8,0,0,1,0-16h8V72a8,8,0,0,1,16,0v8h8A8,8,0,0,1,248,88Z"/>'),
  tool: svg('<path d="M226.76,69a8,8,0,0,0-12.84-2.88l-40.3,37.19-17.23-3.7-3.7-17.23,37.19-40.3A8,8,0,0,0,187,29.24,72,72,0,0,0,88,96,72.34,72.34,0,0,0,94,124.94L33.79,177c-.15.12-.29.26-.43.39a32,32,0,0,0,45.26,45.26c.13-.13.27-.28.39-.42L131.06,162A72,72,0,0,0,232,96,71.56,71.56,0,0,0,226.76,69ZM160,152a56.14,56.14,0,0,1-27.07-7,8,8,0,0,0-9.92,1.77L67.11,211.51a16,16,0,0,1-22.62-22.62L109.18,133a8,8,0,0,0,1.77-9.93,56,56,0,0,1,58.36-82.31l-31.2,33.81a8,8,0,0,0-1.94,7.1L141.83,108a8,8,0,0,0,6.14,6.14l26.35,5.66a8,8,0,0,0,7.1-1.94l33.81-31.2A56.06,56.06,0,0,1,160,152Z"/>'),
  done: svg('<path d="M229.66,77.66l-128,128a8,8,0,0,1-11.32,0l-56-56a8,8,0,0,1,11.32-11.32L96,188.69,218.34,66.34a8,8,0,0,1,11.32,11.32Z"/>'),
  tick: svg('<path d="M229.66,77.66l-128,128a8,8,0,0,1-11.32,0l-56-56a8,8,0,0,1,11.32-11.32L96,188.69,218.34,66.34a8,8,0,0,1,11.32,11.32Z"/>', { cls: 'tick' }),
};
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const attribute = value => esc(value).replace(/"/g, '&quot;');
const shortPath = (p) => String(p || "").replace(/^(?:\/(?:home|Users)\/[^/]+|[A-Za-z]:[\\/]+Users[\\/][^\\/]+)/i, "~");

// Overlays share background isolation and focus restoration without native dialogs.
const FOCUSABLE='a[href],button,input,select,textarea,summary,[tabindex]';
const tabbableItems = root => [...root.querySelectorAll(FOCUSABLE)].filter(el =>
  el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') &&
  el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
function trapFocus(root,event){
  const items=tabbableItems(root),active=document.activeElement;
  const direction=event.shiftKey?Node.DOCUMENT_POSITION_FOLLOWING:Node.DOCUMENT_POSITION_PRECEDING;
  // A programmatically focused heading or dialog can also be a tab boundary.
  if(root.contains(active) && items.some(el=>el.compareDocumentPosition(active)&direction))return;
  event.preventDefault();
  (event.shiftKey?items.at(-1):items[0])?.focus();
}
const overlays = [], isolated = new Set(); // Only undo inert attributes owned here.
function syncOverlayBackground(){
  const top=overlays.at(-1)?.back;
  for(const node of isolated){
    if(!top || node===top || node.parentElement!==document.body){node.inert=false;isolated.delete(node);}
  }
  if(top)for(const node of document.body.children){
    if(node!==top&&!node.inert){node.inert=true;isolated.add(node);}
  }
  document.body.classList.toggle('sheet-open',!!top);
}
let overlayObserver;
function restoreFocus(target, allowTemporaryTabIndex=false){
  if(!target?.isConnected || target.closest('[inert]') || !target.getClientRects().length) return false;
  const temporary=allowTemporaryTabIndex&&target.tabIndex<0&&!target.hasAttribute('tabindex');
  if(temporary)target.tabIndex=-1;
  target.focus({preventScroll:true});
  const focused=document.activeElement===target;
  if(temporary){
    const cleanup=()=>{if(target.getAttribute('tabindex')==='-1')target.removeAttribute('tabindex');};
    if(focused)target.addEventListener('blur',cleanup,{once:true});else cleanup();
  }
  return focused;
}
function activateOverlay(back, focus, fallback){
  const active=document.activeElement;
  const previous=active===document.body?null:active;
  const scope=previous?.closest('[role="dialog"],main');
  closeSelect();
  document.body.append(back);
  back.hidden=false;
  const entry={back,focus};
  overlays.push(entry);
  overlayObserver ??= new MutationObserver(syncOverlayBackground);
  overlayObserver.observe(document.body,{childList:true});
  syncOverlayBackground();
  restoreFocus(focus);
  return (remove=false)=>{
    const index=overlays.indexOf(entry);
    if(index<0)return false;
    const wasTop=index===overlays.length-1;
    overlays.splice(index,1);
    if(remove)back.remove();else back.hidden=true;
    syncOverlayBackground();
    if(!overlays.length)overlayObserver.disconnect();
    if(wasTop&&!restoreFocus(previous)){
      const top=overlays.at(-1);
      const candidates=top?[scope?.querySelector('.sheet-title,h1,h2'),top.focus]
        :[fallback?.(),scope?.querySelector('h1,h2'),scope,document.querySelector('main'),document.querySelector('header'),document.body];
      candidates.some(target=>restoreFocus(target,true));
    }
    return true;
  };
}
function showOverlay(back,{focus=null,onEscape=null,dismissOnBackdrop=false}={}){
  const deactivate=activateOverlay(back,focus||back.querySelector('[autofocus]')||back);
  const close=()=>deactivate(true);
  const escape=()=>(onEscape||close)();
  back.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();escape();}
    else if(event.key==='Tab')trapFocus(back,event);
  });
  if(dismissOnBackdrop)back.addEventListener('mousedown',event=>{if(event.target===back)escape();});
  return {close};
}

function decision({title, tip='', okText=t('ui.ok'), danger=false, value, notice=false, cancelText=t('ui.cancel')}) {
  return new Promise(resolve=>{
    const dialog=element('div','modal-back'+(danger?' danger-confirm':''));
    dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-label',title);dialog.tabIndex=-1;
    const content=tip||value!==undefined?`<div class="modal-content"><p class="tip">${tip}</p></div>`:'';
    dialog.innerHTML=`<form class="modal"><h3>${esc(title)}</h3>${content}</form>`;
    const cancelButton=components.button(cancelText);
    const okButton=components.button(okText,{kind:'primary',type:'submit'});
    const acts=element('div','modal-acts ui-toolbar ui-actions-end');
    acts.append(cancelButton,okButton);
    dialog.querySelector('form').append(acts);
    if(notice)cancelButton.hidden=true;
    let input;
    if(value!==undefined){input=document.createElement('input');input.className='txt';input.value=String(value);input.setAttribute('aria-label',title);dialog.querySelector('.modal-content').append(input);}
    let lifecycle=null,settled=false;
    const finish=result=>{if(settled)return;settled=true;lifecycle.close();resolve(result);};
    dialog.querySelector('form').onsubmit=event=>{event.preventDefault();finish(input?input.value:true);};
    cancelButton.onclick=()=>finish(input?null:false);
    lifecycle=showOverlay(dialog,{focus:input||(danger?cancelButton:okButton),onEscape:()=>finish(input?null:false),dismissOnBackdrop:true});
    input?.select();
  });
}
function askConfirm(title,tip,okText,options={}){return decision({title,tip,okText,...options});}
function askPrompt(title,value=''){return decision({title,value});}
function confirmText(message,{title=t('ui.confirmTitle'),okText=t('ui.ok'),danger=false,cancelText}={}){return askConfirm(title,esc(message),okText,{danger,cancelText});}

function element(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}
function aiStatus(event) {
  if (event.type === 'tool_execution_start') return t('activity.executing');
  if (event.type === 'message_update') {
    const type = event.assistantMessageEvent?.type || '';
    if (type.startsWith('thinking_')) return t('activity.thinking');
    if (type.startsWith('text_')) return t('activity.output');
  }
  return null;
}
function viewImage(source) {
  const viewer = element('div', 'chat-image-viewer');
  viewer.setAttribute('role', 'dialog'); viewer.setAttribute('aria-modal', 'true');
  viewer.setAttribute('aria-label', t('ui.imageAlt')); viewer.tabIndex = -1;
  const image = document.createElement('img'); image.src = source; image.alt = t('ui.imageAlt');
  const close = document.createElement('button'); close.type = 'button';
  close.className = 'ghost'; close.setAttribute('aria-label', t('ui.closeImage')); close.innerHTML = ICON.close;
  let lifecycle = null;
  close.onclick = () => lifecycle.close();
  viewer.append(image, close);
  lifecycle = showOverlay(viewer, {focus:close, onEscape:() => lifecycle.close(), dismissOnBackdrop:true});
}

// Every short notice goes through the global queue; controls that show results inline must not use it.
function showNotice(text, options) {
  return PiToast.show(text, options);
}
let openSelect=null;
const selectParts=new WeakMap();
function closeSelect(){
  if(!openSelect)return;
  const {button,menu,modal,onModalClose}=openSelect;
  openSelect=null;
  modal?.removeEventListener('close',onModalClose);
  menu.remove();
  button.setAttribute('aria-expanded','false');
}
// Keyboard resize and pan can change the visible rectangle without resizing the layout viewport.
function visibleViewport(){
  const view=window.visualViewport, root=document.documentElement;
  return {left:view?.offsetLeft ?? 0,top:view?.offsetTop ?? 0,width:view?.width ?? root.clientWidth,height:view?.height ?? root.clientHeight};
}
function placeSelect(state, view){
  const {button,menu}=state;
  const rect=button.getBoundingClientRect(),gap=6,margin=8;
  const right=view.left+view.width,bottom=view.top+view.height;
  if(!button.isConnected || !menu.isConnected || !rect.width || !rect.height ||
    rect.bottom<=view.top || rect.top>=bottom || rect.right<=view.left || rect.left>=right){closeSelect();return false;}
  menu.style.maxWidth=`${Math.max(1,view.width-2*margin)}px`;
  menu.style.width=`${Math.max(rect.width,200)}px`;
  const above=rect.top-view.top-gap-margin,below=bottom-rect.bottom-gap-margin;
  const natural=menu.scrollHeight+menu.offsetHeight-menu.clientHeight;
  const upwards=natural>below && above>below;
  const height=Math.floor(Math.min(upwards?above:below,480,view.height*.6));
  if(height<1){closeSelect();return false;}
  menu.style.maxHeight=`${height}px`;
  menu.style.left=`${Math.max(view.left+margin,Math.min(rect.left,right-menu.offsetWidth-margin))}px`;
  menu.style.top=`${upwards?rect.top-gap-menu.offsetHeight:rect.bottom+gap}px`;
  state.rect=rect;
  return true;
}
function syncViewport(){
  const view=visibleViewport(),style=document.documentElement.style;
  for(const [name,value] of Object.entries(view))style.setProperty(`--view-${name}`,`${value}px`);
  if(openSelect)placeSelect(openSelect,view);
}
function syncGuidedField(field, input) {
  if (!field || !input || field.dataset.guidedBound) return;
  field.dataset.guidedBound = '1';
  const sync = () => { field.dataset.filled = input.value.length > 0 ? 'true' : 'false'; };
  input.addEventListener('input', sync);
  input.addEventListener('change', sync);
  input.form?.addEventListener('reset', () => queueMicrotask(sync));
  sync();
}
function initialize() {
  if (initialized) return;
  initialized = true;
  for (const button of document.querySelectorAll('[data-ui-icon]')) {
    button.innerHTML = ICON[button.dataset.uiIcon];
  }
  for (const field of document.querySelectorAll('.ui-guided-field')) {
    syncGuidedField(field, field.querySelector('input,textarea'));
  }
  document.addEventListener('pointerdown',event=>{if(openSelect&&!openSelect.menu.contains(event.target)&&!openSelect.button.contains(event.target))closeSelect();},true);
  document.addEventListener('keydown',event=>{if(openSelect&&event.key==='Escape'){event.preventDefault();event.stopPropagation();const button=openSelect.button;closeSelect();button.focus();}},true);
  document.addEventListener('click', event => {
    const image = event.target.closest?.('img.output-image');
    if (!image) return;
    event.preventDefault();
    viewImage(image.currentSrc || image.src);
  });
  window.addEventListener('resize',syncViewport);
  window.visualViewport?.addEventListener('resize',syncViewport);
  window.visualViewport?.addEventListener('scroll',syncViewport);
  syncViewport();
  document.addEventListener('scroll',event=>{if(!openSelect||openSelect.menu.contains(event.target))return;const rect=openSelect.button.getBoundingClientRect();if(Math.abs(rect.top-openSelect.rect.top)<1&&Math.abs(rect.left-openSelect.rect.left)<1)return;closeSelect();},true);
}
let initialized = false;
function enhanceSelect(select){
  if(select.dataset.enhanced)return;select.dataset.enhanced='1';
  const button=document.createElement('button');button.type='button';button.className='sel custom-sel';
  if(select.classList.contains('ui-toolbar-kit-select'))button.classList.add('ui-toolbar-kit-select');
  button.setAttribute('aria-haspopup','listbox');button.setAttribute('aria-expanded','false');button.setAttribute('aria-label',select.getAttribute('aria-label')||'');
  const label=element('span');button.append(label);
  const sync=()=>{const option=select.selectedOptions[0];label.textContent=option?option.textContent:'';button.disabled=select.disabled;button.hidden=select.hidden;};
  sync();
  const observer=new MutationObserver(sync);observer.observe(select,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','hidden']});
  selectParts.set(select,{button,sync});
  if(select.parentNode)select.after(button);select.classList.add('native-select');
  button.onclick=()=>{
    if(openSelect&&openSelect.button===button){closeSelect();return;}
    closeSelect();
    const menu=document.createElement('div');menu.className='menu dd';menu.setAttribute('role','listbox');menu.tabIndex=-1;
    const options=[...select.options];
    for(const option of options){
      const item=document.createElement('button');item.type='button';item.className='item';item.setAttribute('role','option');
      item.setAttribute('aria-checked',String(option.selected));item.disabled=option.disabled;
      item.innerHTML = `${ICON.tick}<span class="label"></span>`;
      item.querySelector('.label').textContent=option.textContent;
      item.onclick=()=>{select.value=option.value;select.dispatchEvent(new Event('change',{bubbles:true}));closeSelect();button.focus();sync();};
      menu.append(item);
    }
    const modal=button.closest('[role="dialog"]');
    (modal||document.body).append(menu);
    if(modal&&typeof menu.showPopover==='function'){
      // Keep focus within the dialog while escaping its clipping region.
      menu.setAttribute('popover','manual');
      menu.showPopover();
    }
    menu.onkeydown=event=>{const items=[...menu.querySelectorAll('.item:not(:disabled)')],index=items.indexOf(document.activeElement);if(event.key==='ArrowDown'){event.preventDefault();(items[index+1]||items[0])?.focus();}else if(event.key==='ArrowUp'){event.preventDefault();(items[index-1]||items.at(-1))?.focus();}};
    const state={button,menu,modal,onModalClose:closeSelect};
    openSelect=state;
    if(!placeSelect(state,visibleViewport()))return;
    modal?.addEventListener('close',state.onModalClose,{once:true});
    button.setAttribute('aria-expanded','true');
    requestAnimationFrame(()=>menu.classList.add('on'));
    (menu.querySelector('[aria-checked="true"]')||menu.firstElementChild)?.focus({preventScroll:true});
  };
  button.onkeydown=event=>{if(['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();button.click();}};
  return button;
}
function enhanceSelects(root=document){for(const select of root.querySelectorAll('select.sel:not([data-enhanced])'))enhanceSelect(select);}
function syncSelects(root=document){for(const select of root.querySelectorAll('select.sel[data-enhanced]'))selectParts.get(select)?.sync();}

function createSelectManager() {
  return ({label, options, value, onChange}) => {
    const select=element('select','sel');
    select.setAttribute('aria-label',label||t('ui.select'));
    options.forEach((option,index)=>{const node=element('option','',option.text);node.value=String(index);select.append(node);});
    select.value=String(options.findIndex(option=>Object.is(option.value,value)));
    select.onchange=()=>onChange?.(options[Number(select.value)]?.value);
    const button=enhanceSelect(select);
    if(select.selectedIndex<0)button.firstElementChild.textContent=String(value??t('ui.notSet'));
    return button;
  };
}

function canSegment(options) {
  return options.length > 0 && options.length <= 4 && options.every(option =>
    [...String(option.text).normalize('NFC')].reduce((length, character) =>
      length + (/\p{Mark}/u.test(character) ? 0 : character.codePointAt(0) <= 127 ? 1 : 2), 0) <= 12);
}

const components = Object.freeze({
  listToolbar({title='', count='', options=[], value, onChange, actions=[]}={}) {
    const root=element('div','ui-toolbar-kit'),head=element('div','ui-toolbar-kit-head');
    const heading=element('h2','',title),counter=element('span','ui-toolbar-kit-count',count);
    const actionBox=element('div','ui-toolbar-kit-actions');actionBox.append(...actions);
    head.append(heading,counter,actionBox);
    const controls=element('div','ui-toolbar-kit-controls');
    if(options.length){
      controls.append(canSegment(options)
        ? components.segmented({label:t('ui.viewOf',{title}),options,value,onChange})
        : createSelectManager()({label:t('ui.viewOf',{title}),options,value,onChange}));
    }
    root.append(head,controls);return {root,head,heading,counter,actions:actionBox,controls};
  },
  select({label='', options=[], value, onChange}={}) {
    const select=element('select','sel ui-toolbar-kit-select');select.setAttribute('aria-label',label||t('ui.select'));
    for(const item of options){const option=element('option','',item.text);option.value=item.value;select.append(option);}
    if(value!==undefined)select.value=value;
    select.onchange=()=>onChange?.(select.value);return select;
  },
  // One avatar: an optional image over a fallback of initials or a glyph. The caller
  // supplies the skin through className; the image/fallback lifecycle lives here.
  avatar({name='', src='', glyph=null, className=''}={}) {
    const root=element('span','ui-avatar'+(className?' '+className:''));
    root.setAttribute('aria-hidden','true');
    const image=element('img','ui-avatar-image');image.alt='';
    const fallback=element('span','ui-avatar-fallback');
    root.append(image,fallback);
    const initial=()=>[...String(name||'')][0]||'';
    image.onload=()=>{image.hidden=false;fallback.hidden=true;root.classList.add('avatar-ready');};
    image.onerror=()=>{image.hidden=true;fallback.hidden=false;root.classList.remove('avatar-ready');};
    function set(next={}){
      if('name' in next)name=next.name;
      if('glyph' in next)glyph=next.glyph;
      if(glyph!=null)fallback.innerHTML=glyph;else fallback.textContent=initial();
      image.alt=name;
      if(next.src){
        if(image.getAttribute('src')!==next.src)image.src=next.src;
        image.hidden=true;fallback.hidden=false;root.classList.remove('avatar-ready');
        if(image.complete&&image.naturalWidth>0){image.hidden=false;fallback.hidden=true;root.classList.add('avatar-ready');}
      }else{
        image.removeAttribute('src');image.hidden=true;fallback.hidden=false;root.classList.remove('avatar-ready');
      }
    }
    set({src});
    return {root,set};
  },
  // The one search box: glyph, clear button, and styling all live here, so every
  // caller renders the same control no matter its container.
  searchField({placeholder=t('ui.search'), label=placeholder, value='', onChange}={}) {
    const root=element('div','ui-search-field'),input=element('input');
    input.type='search';input.placeholder=placeholder;input.value=value;input.setAttribute('aria-label',label);
    const glyph=element('span','ui-search-glyph');glyph.innerHTML=ICON.search;glyph.setAttribute('aria-hidden','true');
    const clear=element('button','ui-icon ui-search-clear');clear.type='button';clear.hidden=!input.value;
    clear.title=t('ui.clearSearch');clear.setAttribute('aria-label',clear.title);clear.innerHTML=ICON.close;
    const clearValue=()=>{input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));};
    input.addEventListener('input',()=>{clear.hidden=!input.value;onChange?.(input.value);});
    clear.onclick=()=>{input.focus();clearValue();};
    root.append(glyph,input,clear);return {root,input,clearValue};
  },
  button(label, {kind='secondary', onClick, disabled=false, type='button', title=''}={}) {
    const button=element('button', 'ui-button'+(kind==='primary'?' ui-primary primary':kind==='danger'?' ui-danger danger':''), label);
    button.type=type; button.disabled=disabled;
    if(title)button.title=button.ariaLabel=title;
    if(onClick)button.addEventListener('click',onClick);
    return button;
  },
  input({label='', value='', multiline=false, placeholder=''}={}) {
    const input=element(multiline?'textarea':'input',multiline?'ta':'txt');
    if(!multiline)input.type='text';
    input.value=value; input.placeholder=placeholder;
    if(label)input.setAttribute('aria-label',label);
    return input;
  },
  guidedField(input, {id, hint, example, control=input}={}) {
    if(!hint&&!example)return control;
    const field=element('div','ui-guided-field'), guide=element('div','ui-field-guide');
    guide.id=id;
    if(hint)guide.append(element('div','ui-field-hint',hint));
    if(example){
      const sample=element('div','ui-field-example');
      sample.append(element('span','',t('ui.fieldExample')),element('code','',example));
      guide.append(sample);
    }
    input.setAttribute('aria-describedby',[id,input.getAttribute('aria-describedby')].filter(Boolean).join(' '));
    field.append(guide,control);
    syncGuidedField(field, input);
    return field;
  },
  passwordToggle(input) {
    if (input.dataset.pwToggle) return input.parentElement;
    input.dataset.pwToggle = '1';
    const wrap = element('span', 'input-wrap');
    const button = element('button', 'ui-icon pw-toggle');
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    button.innerHTML = `<span class="pw-eye">${ICON.eye}</span><span class="pw-eye-off">${ICON.eyeOff}</span>`;
    const show = value => {
      input.type = value ? 'text' : 'password';
      button.setAttribute('aria-pressed', String(value));
      button.setAttribute('aria-label', t(value ? 'site.hidePassword' : 'site.showPassword'));
    };
    if (input.parentNode) input.before(wrap);
    wrap.append(input, button);
    show(false);
    button.onclick = () => show(input.type === 'password');
    input.form?.addEventListener('reset', () => show(false));
    return wrap;
  },
  toggle({label, checked=false, onChange}={}) {
    const button=element('button','sw'); button.type='button';
    button.setAttribute('role','switch');button.setAttribute('aria-label',label||t('ui.switch'));
    button.setAttribute('aria-checked',String(checked));button.append(element('i'));
    Object.defineProperty(button,'checked',{get:()=>button.getAttribute('aria-checked')==='true',set:value=>button.setAttribute('aria-checked',String(Boolean(value)))});
    button.onclick=()=>{const value=button.getAttribute('aria-checked')!=='true';button.setAttribute('aria-checked',String(value));onChange?.(value);};
    return button;
  },
  canSegment,
  segmented({label, options=[], value, onChange, disabled=false, readOnly=false}={}) {
    const group=element('div','ui-segmented');
    group.setAttribute('role','radiogroup');group.setAttribute('aria-label',label||t('ui.options'));
    let current=value;
    const buttons=options.map(option=>{
      const button=element('button','',option.text);button.type='button';
      button.setAttribute('role','radio');button.disabled=disabled||!!option.disabled;
      if(option.reason)button.title=option.reason;
      button.onclick=()=>{
        if(button.disabled||readOnly||Object.is(current,option.value))return;
        group.value=option.value;onChange?.(option.value);
      };
      group.append(button);return button;
    });
    const paint=()=>{
      let entry=buttons.findIndex((button,index)=>!button.disabled&&Object.is(options[index].value,current));
      if(entry<0)entry=buttons.findIndex(button=>!button.disabled);
      buttons.forEach((button,index)=>{
        button.setAttribute('aria-checked',String(Object.is(options[index].value,current)));
        button.tabIndex=index===entry?0:-1;
      });
    };
    Object.defineProperty(group,'value',{get:()=>current,set:value=>{current=value;paint();}});
    group.setAttribute('aria-disabled',String(disabled));
    group.setAttribute('aria-readonly',String(readOnly));
    group.onkeydown=event=>{
      if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
      const enabled=buttons.filter(button=>!button.disabled);
      if(!enabled.length)return;
      event.preventDefault();
      const index=enabled.indexOf(document.activeElement);
      const next=event.key==='Home'?enabled[0]:event.key==='End'?enabled.at(-1):
        enabled[(index+(event.key==='ArrowLeft'||event.key==='ArrowUp'?-1:1)+enabled.length)%enabled.length];
      next.focus();next.click();
    };
    paint();return group;
  },
  stepper({label, value, min, max, step=1, fallback=0, onChange}={}) {
    const box=element('div','step'),input=element('input');input.type='number';input.inputMode='numeric';input.value=value??'';input.placeholder=t('ui.notSet');input.step=String(step);input.setAttribute('aria-label',label||t('ui.number'));
    if(min!==undefined)input.min=String(min);if(max!==undefined)input.max=String(max);
    const apply=value=>{if(value!==undefined){if(min!==undefined)value=Math.max(min,value);if(max!==undefined)value=Math.min(max,value);}input.value=value??'';onChange?.(value);};
    const make=(direction,icon,text)=>{const button=element('button');button.type='button';button.innerHTML=icon;button.setAttribute('aria-label',text+(label||t('ui.number')));button.onclick=()=>apply(Number(input.value||fallback)+direction*step);return button;};
    input.onchange=()=>{if(input.value===''||input.validity.badInput)apply(undefined);else if(Number.isFinite(input.valueAsNumber))apply(input.valueAsNumber);};
    box.append(make(-1,ICON.minus,t('ui.decrease')),input,make(1,ICON.plus,t('ui.increase')));return box;
  },
  chips({label, options=[], values=[], onChange}={}) {
    const group=element('div','chips'),selected=new Set(values);group.setAttribute('role','group');group.setAttribute('aria-label',label||t('ui.multi'));
    for(const option of options){const button=element('button','chip',option);button.type='button';const paint=()=>{button.classList.toggle('on',selected.has(option));button.setAttribute('aria-pressed',String(selected.has(option)));};paint();button.onclick=()=>{selected.has(option)?selected.delete(option):selected.add(option);paint();onChange?.([...selected]);};group.append(button);}
    return group;
  },
  section(title, {note=''}={}) {
    const section=element('section','set-sec'),head=element('div','set-sec-head');
    head.append(element('h3','st',title));if(note)head.append(element('span','sn',note));
    section.append(head);return section;
  },
  groupFields(root) {
    const sections=[...(root.matches?.('.set-sec')?[root]:[]),...root.querySelectorAll('.set-sec')];
    for(const section of sections){
      let group=null;
      for(const child of [...section.children]){
        if(!child.classList.contains('set-item')){group=null;continue;}
        if(!group){group=element('div','set-group');child.before(group);}
        group.append(child);
      }
    }
    return root;
  },
  group(...items) { const group=element('div','set-group');group.append(...items);return group; },
  toolbar(...items) { const row=element('div','set-acts ui-toolbar');row.append(...items);return row; },
  stack(...items) { const stack=element('div','ui-stack');stack.append(...items);return stack; },
  formGrid(...items) { const grid=element('div','ui-form-grid');grid.append(...items);return grid; },
  field(label, {control, description='', inline=false}={}) {
    const item=element('div','set-item'),head=element('div','set-head');
    const text=element('div','set-label',label),ctl=element('div','set-ctl');
    head.append(text);item.append(head);
    (inline?head:item).append(ctl);if(control)ctl.append(control);
    if(description)item.append(element('div','set-desc',description));
    return {item,head,label:text,control:ctl};
  },
  sheet({title, search=false, onClose, className=''}={}) {
    const back=element('div','sheet-back'),sheet=element('div','sheet ui-scope');
    if(className)sheet.classList.add(...className.split(/\s+/).filter(Boolean));
    sheet.setAttribute('role','dialog');sheet.setAttribute('aria-modal','true');sheet.setAttribute('aria-label',title||'');
    const head=element('div','sheet-head'),close=element('button','x ui-icon');close.type='button';
    close.title=t('ui.close');close.setAttribute('aria-label',t('ui.close'));close.innerHTML=ICON.close;
    head.append(element('h2','sheet-title',title),close);sheet.append(head);
    let searchInput=null;
    if(search){
      const row=element('div','sheet-search'),field=components.searchField({label:t('ui.searchSettings')});
      searchInput=field.input;searchInput.spellcheck=false;
      row.append(field.root);sheet.append(row);
    }
    const body=element('div','sheet-body'),foot=element('div','sheet-foot');sheet.append(body,foot);back.append(sheet);
    const dismiss=()=>onClose?.();close.onclick=dismiss;back.onclick=event=>{if(event.target===back)dismiss();};
    back.addEventListener('keydown',event=>{
      if(event.defaultPrevented)return;
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();dismiss();}
      else if(event.key==='Tab')trapFocus(sheet,event);
    });
    return {back,sheet,body,foot,search:searchInput,open:options=>activateOverlay(back,options.focus,options.fallback)};
  },
  settingsNavigator({dialog, head, body, pages, onSelect}) {
    const compact = matchMedia('(max-width:760px)');
    const layout = element('div', 'settings-layout');
    const sidebar = element('div', 'settings-sidebar');
    const nav = element('nav', 'settings-nav');
    nav.setAttribute('aria-label', t('settings.categories'));
    sidebar.append(nav);
    layout.append(sidebar, body);
    head.after(layout);
    dialog.classList.add('settings-navigator');

    const title = head.querySelector('.sheet-title');
    const detail = element('span', 'settings-detail-title');
    detail.tabIndex = -1;
    title.replaceChildren(element('span', 'settings-window-title', title.textContent), detail);
    const back = element('button', 'ui-icon settings-back');
    back.type = 'button';
    back.ariaLabel = back.title = t('common.back');
    back.innerHTML = ICON.chevronLeft;
    head.prepend(back);

    const buttons = new Map();
    let selected;
    function syncCurrentPage() {
      const current = !compact.matches || layout.classList.contains('settings-detail') ? selected : null;
      for (const [item, button] of buttons) {
        if (item === current) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
      }
    }
    function select(page, {showDetail = true, focus = false} = {}) {
      selected = page;
      detail.textContent = t(page.title);
      for (const item of buttons.keys()) item.content.hidden = item !== page;
      layout.classList.toggle('settings-detail', showDetail);
      syncCurrentPage();
      onSelect?.(page);
      body.scrollTop = 0;
      if (focus && compact.matches) (showDetail ? detail : buttons.get(page)).focus({preventScroll:true});
    }
    for (const page of pages) {
      const button = element('button', 'settings-nav-item ui-nav-row');
      button.type = 'button';
      const icon = element('span', 'settings-nav-icon');
      icon.innerHTML = ICON[page.icon];
      const arrow = element('span', 'settings-nav-arrow');
      arrow.innerHTML = ICON.chevronRight;
      button.append(icon, element('span', '', t(page.title)), arrow);
      button.onclick = () => select(page, {focus:true});
      buttons.set(page, button);
      nav.append(button);
    }
    back.onclick = () => {
      layout.classList.remove('settings-detail');
      syncCurrentPage();
      buttons.get(selected)?.focus({preventScroll:true});
    };
    dialog.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !compact.matches || !layout.classList.contains('settings-detail')) return;
      event.preventDefault();
      back.click();
    });
    function reset(options) {
      compact.addEventListener('change', syncCurrentPage);
      select(pages[0], options);
    }
    dialog.addEventListener('close', () => compact.removeEventListener('change', syncCurrentPage));
    reset({showDetail:false});
    return {
      reset,
      setDisabled: value => { for (const button of buttons.values()) button.disabled = value; },
    };
  },
  modal({title='', label='', className='', sheet=true, footer=false, onClose, dismissOnBackdrop=false}={}) {
    const back=element('div','sheet-back');back.hidden=true;
    const dialog=element('div',(sheet?'sheet ':'ui-dialog ')+'ui-scope'+(className?' '+className:''));
    dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-label',label||title);dialog.tabIndex=-1;
    back.append(dialog);
    const head=element('div','sheet-head'),heading=element('h2','sheet-title',title);
    heading.tabIndex=-1;
    const close=element('button','x ui-icon');close.type='button';close.title=t('ui.close');close.setAttribute('aria-label',t('ui.close'));close.innerHTML=ICON.close;
    head.append(heading,close);
    const body=element('div','sheet-body'),foot=element('div','sheet-foot');
    dialog.append(head,body);if(footer)dialog.append(foot);
    let deactivate=null;
    const requestClose=()=>{if(onClose)onClose();else dialog.close();};
    const closeDialog=()=>{
      if(!deactivate?.())return false;
      deactivate=null;
      dialog.dispatchEvent(new Event('close'));
      return true;
    };
    Object.defineProperty(dialog,'open',{get:()=>back.isConnected&&!back.hidden});
    dialog.close=closeDialog;
    close.onclick=requestClose;
    back.addEventListener('keydown',event=>{
      if(back.hidden)return;
      if(event.key==='Escape'){if(event.defaultPrevented)return;event.preventDefault();event.stopPropagation();requestClose();}
      else if(event.key==='Tab')trapFocus(dialog,event);
    });
    if(dismissOnBackdrop)back.addEventListener('mousedown',event=>{if(event.target===back&&!back.hidden)requestClose();});
    return {dialog,back,head,heading,body,foot,close,open(){if(!back.hidden)return;deactivate=activateOverlay(back,dialog.querySelector('[autofocus]')||heading);}};
  }
});
return {initialize,createSelectManager,components,enhanceSelect,enhanceSelects,syncSelects,icons:ICON,escape:esc,attribute,shortPath,aiStatus,viewImage,showNotice,confirm:askConfirm,confirmText,prompt:askPrompt,element,passwordToggle:components.passwordToggle};

})();
