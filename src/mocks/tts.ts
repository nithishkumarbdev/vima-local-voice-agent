/** Lightweight speech adapter used by the CLI to estimate playback time. */
export interface AudioOutput {
  readonly kind: "mock-audio";
  readonly spokenText: string;
  readonly approximateDurationMs: number;
}

export function synthesize(text: string): AudioOutput {
  const wordsPerMinute = 150;
  const wordCount = text.split(/\s+/).filter(Boolean).length;
  const approximateDurationMs = Math.max(300, Math.round((wordCount / wordsPerMinute) * 60_000));
  return { kind: "mock-audio", spokenText: text, approximateDurationMs };
}
