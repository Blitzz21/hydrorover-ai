/** Dashboard buttons the server carries out for the signed-in user's farm (see lib/rover.ts runAction). */
export type Direction = "Forward" | "Backward" | "Left" | "Right" | "Stop";
export type Action =
  | { action: "start" } | { action: "pause" } | { action: "resume" } | { action: "stop" }
  | { action: "estop" } | { action: "estop-reset" } | { action: "manual"; enabled: boolean }
  | { action: "move"; direction: Direction }
  | { action: "watch" };
