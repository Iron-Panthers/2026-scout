// What a partial match rescout can redo. The manager picks some; the rescout's submission
// takes those from the new scouting and keeps everything else from the original. Stored in
// match_rescouts.rescout_fields by id, so keep ids stable.
export const MATCH_RESCOUT_FIELDS = [
  { id: "autoShots", label: "Auto fuel" },
  { id: "teleopShots", label: "Teleop fuel" },
  // No longer offered; kept so rescouts already assigned with it still merge and read right
  { id: "shotPositions", label: "Shooting positions", retired: true },
  { id: "robotProblems", label: "Robot problems" },
  { id: "defense", label: "Defense" },
  { id: "comments", label: "Comments" },
] as const;

/** The fields a manager can pick for a new rescout. */
export const PICKABLE_MATCH_RESCOUT_FIELDS = MATCH_RESCOUT_FIELDS.filter((field) => !("retired" in field));

export type MatchRescoutField = (typeof MATCH_RESCOUT_FIELDS)[number]["id"];

/** "Auto fuel, Defense": a rescout's fields as the scout reads them. */
export function matchRescoutFieldLabels(fields: readonly string[]): string {
  return MATCH_RESCOUT_FIELDS.filter((field) => fields.includes(field.id)).map((field) => field.label).join(", ");
}
