// The string table is a browser classic script that publishes itself on globalThis.
// Importing it here gives server modules `t` without depending on load order.
import '../shared/i18n.js';

export const t = globalThis.PiI18n.t;
