/** What the worker's `progress_stage` is called on screen. */
export const STAGE_LABELS: Record<string, string> = {
  downloading:        "Preparing video",
  analyzing_audio:    "Analyzing audio",
  tracking_ball:      "Tracking the ball",
  scoring_highlights: "Scoring highlights",
  refining_actions:   "Classifying actions",
  cutting_clips:      "Cutting clips",
  condensing:         "Building condensed video",
};
