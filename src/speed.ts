import type { TranscriptData } from './types.ts';

// The realtime read is the latest main-conversation response's output tokens over the wall
// time between Claude Code logging the request and logging the response — both timestamps
// from the transcript itself. cost.total_api_duration_ms looked like the natural source,
// but its delta per response also carries background Haiku calls, retries, and subagent
// time that no baseline folding separates out, so it badly underreads the speed.
export function getOutputSpeed(transcript: TranscriptData): number | null {
  const response = transcript.lastResponse;
  if (!response || !(response.outputTokens > 0)) return null;
  const seconds = (response.finishedAt.getTime() - response.requestAt.getTime()) / 1000;
  // A non-positive window means the request/response pairing went wrong; past ten
  // minutes a reading is stale rather than realtime. Either way, show nothing.
  if (!(seconds > 0) || seconds > 600) return null;
  return response.outputTokens / seconds;
}
