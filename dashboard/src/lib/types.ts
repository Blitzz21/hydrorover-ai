// Shapes of the data the dashboard works with. Database rows use snake_case (as stored in Supabase);
// RoverState uses camelCase because it is the JSON the server keeps in rover_state.state.

export type Severity = "Info" | "Warning" | "Critical";
export type DetectionResult = "Healthy" | "VisibleSymptoms";
export type DiseaseCategory = "None" | "Tipburn" | "DownyMildew" | "BacterialLeafSpot" | "NutrientDeficiency" | "Unknown";
export type MissionStatus = "Queued" | "Running" | "Paused" | "Completed" | "Stopped" | "Aborted";
export type Side = "Left" | "Right" | "Both";
export type RoverStatus = "Online" | "Offline" | "Moving" | "Idle" | "Scanning";

export interface Profile {
  id: string;
  display_name: string;
  location_consent: "" | "Accepted" | "Declined";
  location_consent_at: string | null;
  created_at: string;
}

export interface GeoPoint { lat: number; lng: number }
/** One box from the symptom detector: label, confidence and top-left x/y + width/height as fractions of the photo. */
export interface DetectionBox { label: string; confidence: number; x: number; y: number; w: number; h: number }

/** A lettuce stop pinned on the rover's loop. side is relative to the driving direction. */
export interface PlanStop { n: number; lat: number; lng: number; side: Side; alongM: number }

export interface Farm {
  id: string;
  owner_id: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  country: string; region: string; province: string; city: string; barangay: string;
  loop: GeoPoint[];
  stops: PlanStop[];
  plan_done: boolean;
  map_updated_at: string | null;
  station_count: number;
  stops_per_row: number;
  station_spacing_cm: number;
  scan_sides: Side;
  scan_interval_seconds: number;
  obstacle_check: boolean;
  obstacle_stop_cm: number;
  obstacle_wait_seconds: number;
  max_speed: number;
  default_mode: "Autonomous" | "Manual";
  camera_stream_url: string;
  operator_name: string;
  alert_notifications: boolean;
  critical_only: boolean;
  rover_key_hint: string;
  rover_key_created_at: string | null;
  created_at: string;
}

/** Latest readings from the rover. Every reading is only meaningful while the rover is connected. */
export interface RoverState {
  status: RoverStatus;
  batteryPercent: number; hasBattery: boolean;
  latitude: number; longitude: number; hasGpsFix: boolean;
  speedMps: number; headingDeg: number;
  currentStation: string;
  stationsCompleted: number; stationsTotal: number; missionProgress: number;
  etaMinutes: number;
  emergencyStopActive: boolean;
  obstacleDetected: boolean; obstacleDistanceCm: number; hasObstacleReading: boolean;
  manualMode: boolean;
  navigationMessage: string;
  missionId: number | null; missionName: string; missionStartedAt: string | null; missionPaused: boolean;
  scannedCount: number; healthyCount: number; symptomCount: number;
  lineSensorMask: number; hasLineSensors: boolean;
  /** What the rover is doing at the current stop: Driving, Checking left, Checking right, Blocked. */
  scanPhase: string; phaseSecondsLeft: number; blockedSecondsLeft: number;
  /** "wifi", "cellular" (mobile data) or "" (unknown). backlog = readings saved offline, not yet uploaded. */
  link: string; signalPercent: number | null; backlog: number; lastBacklogAt: string | null;
  commandsQueued: number; commandsAcked: number;
}

/** RoverState plus what the dashboard works out from the stored row. */
export interface LiveRover extends RoverState {
  connected: boolean;
  lastSeenUtc: string | null;
  missionElapsedSeconds: number;
  hasActiveMission: boolean;
}

export interface RoverStateRow {
  farm_id: string;
  last_seen_at: string | null;
  state: Partial<RoverState>;
  updated_at: string;
}

export interface Detection {
  id: number;
  farm_id: string;
  mission_id: number | null;
  plant_id: string;
  station: string;
  side: "" | "left" | "right";
  result: DetectionResult;
  disease: DiseaseCategory;
  confidence: number;
  healthy_confidence: number;
  symptom_confidence: number;
  condition: string;
  condition_name: string;
  condition_group: string;
  needs_review: boolean;
  model_version: string;
  top: { condition: string; confidence: number }[] | null;
  /** Symptom detector boxes (RF-DETR), normalised 0..1; null when the detector did not run. */
  boxes: DetectionBox[] | null;
  image_path: string;
  image_url: string;
  notes: string;
  reviewed: boolean;
  captured_at: string;
  created_at: string;
}

export interface Alert {
  id: number;
  farm_id: string;
  title: string;
  message: string;
  severity: Severity;
  is_read: boolean;
  created_at: string;
}

export interface Mission {
  id: number;
  farm_id: string;
  name: string;
  started_at: string;
  completed_at: string | null;
  plants_scanned: number;
  healthy_count: number;
  diseased_count: number;
  status: MissionStatus;
  notes: string;
}

export interface RoverEvent {
  id: number;
  farm_id: string;
  at: string;
  title: string;
  message: string;
  severity: Severity;
}

export interface GpsReading { id: number; latitude: number; longitude: number; recorded_at: string }

/** Place names for a point, from the map's address lookup. Any part can be empty. */
export interface PlaceAddress { country?: string; region?: string; province?: string; city?: string; barangay?: string; display?: string }
/** Whether a farm pin is on a real place. ok, warn (exists but nothing mapped nearby), bad (water / no place), unknown (could not check). */
export interface PlaceCheck { status: "ok" | "warn" | "bad" | "unknown"; reason: string; address: PlaceAddress | null; nearby: number }

export const EMPTY_STATE: RoverState = {
  status: "Offline", batteryPercent: 0, hasBattery: false, latitude: 0, longitude: 0, hasGpsFix: false,
  speedMps: 0, headingDeg: 0, currentStation: "", stationsCompleted: 0, stationsTotal: 24, missionProgress: 0,
  etaMinutes: 0, emergencyStopActive: false, obstacleDetected: false, obstacleDistanceCm: 0, hasObstacleReading: false,
  manualMode: false, navigationMessage: "Waiting for the rover to connect",
  missionId: null, missionName: "", missionStartedAt: null, missionPaused: false,
  scannedCount: 0, healthyCount: 0, symptomCount: 0, lineSensorMask: 0, hasLineSensors: false,
  scanPhase: "", phaseSecondsLeft: 0, blockedSecondsLeft: 0,
  link: "", signalPercent: null, backlog: 0, lastBacklogAt: null, commandsQueued: 0, commandsAcked: 0,
};

export const MAX_LOOP_POINTS = 5;
export const MAX_STOPS = 1000;
