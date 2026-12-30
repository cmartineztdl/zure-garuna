// What the other packages may use. Everything else in core is free to change: add a name here only
// when a package needs it. Tests take their doubles from "@zure-garuna/core/testing".
export { type Config, ConfigSchema, configPath, loadConfig, writeDefaultConfig } from "./config";
export { detectContext, scopesFor } from "./context";
export {
  callServer,
  dashboardUrl,
  ensureServer,
  ensureToken,
  selfCommand,
  serverAlive,
  serverUrl,
  serverVersion,
  spawnDetached,
  stopServer,
  VERSION,
} from "./daemon";
export { LocalEmbedder, releaseModels } from "./embed";
export { Garuna } from "./engine";
export { logError } from "./log";
export { REJECT_REASON_TEXT, REJECT_REASONS, STATUSES, type Status } from "./note";
export { isDenied } from "./privacy";
export { contentStems } from "./retrieve";
export { failSession, finishSession, staleSessions, type TrackedSession, trackSession } from "./sessions";
export {
  computeStats,
  type DayUsage,
  type LLMTotals,
  type NoteUsage,
  noteHistory,
  type SessionUsage,
  type Stats,
  takeLearnedNotice,
  usageByNote,
} from "./stats";
export { Store, type StoredNote, type StoreEvent } from "./store";
export { dismissSuggestion, readSuggestions, SUGGESTION_KINDS, type Suggestion, tidyDue } from "./tidy";
export { readClaudeTranscript, type Turn, toolSummary } from "./transcript";
