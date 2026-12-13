/**
 * @typedef {Object} ApiErrorPayload
 * @property {string} error
 * @property {string} [code]
 * @property {string} [module]
 */

/**
 * @typedef {Object} ModuleHealthEntry
 * @property {string} module
 * @property {string} message
 * @property {string} at
 * @property {number} [count]
 * @property {string} [lastAt]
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
 * @property {Record<string, unknown>} [extensions]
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
