/**
 * Shared JSDoc data contracts for PiWeb backend and frontend modules.
 * Type-only module: zero runtime overhead, checked via jsconfig.json / checkJs.
 */

/**
 * @typedef {Object} ApiErrorPayload
 * @property {string} error - Localized human-readable error message.
 * @property {string} [code] - Optional machine-readable error code.
 * @property {string} [module] - Optional failing module name for 503 degradation.
 */

/**
 * @typedef {Object} ModuleHealthEntry
 * @property {string} module
 * @property {string} message
 * @property {string} at - ISO timestamp of first failure.
 * @property {number} [count] - Failure count when > 1.
 * @property {string} [lastAt] - ISO timestamp of latest failure.
 */

/**
 * @typedef {Object} TransientErrorEntry
 * @property {string} source
 * @property {string} message
 * @property {string} at
 */

/**
 * @typedef {Object} ModuleHealthStatus
 * @property {boolean} ok
 * @property {ModuleHealthEntry[]} modules
 * @property {TransientErrorEntry[]} [recentErrors]
 */

/**
 * @typedef {Object} RuntimeSessionsMetrics
 * @property {number} liveSessions
 * @property {number} maxLiveSessions
 * @property {number} busySessions
 * @property {number} panels
 * @property {number} sseClients
 */

/**
 * @typedef {Object} RuntimeBrowserMetrics
 * @property {number} tracked
 * @property {number} open
 * @property {number} busy
 * @property {number} maxOpen
 */

/**
 * @typedef {Object} RuntimeScheduleMetrics
 * @property {number} tasks
 * @property {number} pending
 * @property {boolean} running
 */

/**
 * @typedef {Object} RuntimeVoiceMetrics
 * @property {boolean} busy
 * @property {boolean} workerRunning
 * @property {boolean} ready
 * @property {boolean} preparing
 */

/**
 * @typedef {Object} RuntimeSnapshot
 * @property {number} uptimeSec
 * @property {{ rss: number, heapUsed: number, heapTotal: number }} memory
 * @property {RuntimeSessionsMetrics} sessions
 * @property {RuntimeVoiceMetrics | null} voice
 * @property {RuntimeBrowserMetrics} browser
 * @property {RuntimeScheduleMetrics | null} schedule
 * @property {{ count: number, bytes: number }} uploads
 * @property {ModuleHealthStatus} modules
 */

/**
 * @typedef {Object} SessionSummary
 * @property {string} id
 * @property {boolean} archived
 * @property {boolean} starred
 * @property {boolean} current
 * @property {boolean} running
 * @property {string} workspaceId
 * @property {string} title
 * @property {number} modified
 * @property {number} messageCount
 */

/**
 * @typedef {Object} SseEvent
 * @property {string} kind
 * @property {string} [sessionId]
 * @property {number} [sequence]
 * @property {boolean} [value]
 * @property {string} [message]
 * @property {string} [reason]
 * @property {string} [serverEpoch]
 */

export {};
