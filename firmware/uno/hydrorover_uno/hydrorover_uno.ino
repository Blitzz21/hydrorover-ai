// HydroRover: Arduino Uno R3 firmware. Motors, line following, stop markers, obstacle stops and the link watchdog.
//
// It speaks the same USB serial protocol as the ESP32 build (docs/serial-protocol.md), so the Pi's rover API
// (services/rover-api) drives it unchanged. Written for the Uno's 2 KB of RAM: no String, no STL, no JSON library,
// and nothing in the loop blocks (echoes are timed by pin-change interrupts, serial output is sent as space frees up).
//
// Safety: motors are off (EN low) unless a mission is moving and every check passes. Lost heartbeat, a stalled loop,
// an obstacle, a lost line or motor power dropping (E-stop) all stop them. The E-stop stays latched until the Uno
// restarts. The hardware E-stop switch cuts motor power without any software.

#include <Arduino.h>
#include <EEPROM.h>
#include <avr/wdt.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include "config.h"
#include "types.h"

// ---- Pins (docs/HARDWARE-ASSESSMENT.md §10.1) ---------------------------------------------------------------------
const uint8_t PIN_ENA = 5, PIN_IN1 = 7, PIN_IN2 = 8;       // left motor
const uint8_t PIN_ENB = 6, PIN_IN3 = 4, PIN_IN4 = 12;      // right motor
const uint8_t LINE_PINS[] = {A2, A3, A4};                  // 3-channel IR array: left (mask bit 2), centre, right (bit 0)
const uint8_t LINE_N = sizeof(LINE_PINS);
const uint8_t LINE_ALL = (1 << LINE_N) - 1;                 // every channel on tape = a stop marker
const uint8_t TRIG[3] = {9, 11, A0};                       // front, left, right
const uint8_t ECHO[3] = {10, 13, A1};
const uint8_t PIN_BATTERY = A5;

// ---- States and answer codes (names match the protocol) ----------------------------------------------------------

void printState(Print& p, State s) {
  switch (s) {
    case IDLE: p.print(F("IDLE")); break;               case CALIBRATING: p.print(F("CALIBRATING")); break;
    case LINE_FOLLOWING: p.print(F("LINE_FOLLOWING")); break;
    case STATION_REACHED: p.print(F("STATION_REACHED")); break;
    case WAITING_FOR_SCAN: p.print(F("WAITING_FOR_SCAN")); break;
    case PAUSED: p.print(F("PAUSED")); break;           case OBSTACLE_STOP: p.print(F("OBSTACLE_STOP")); break;
    case LINE_LOST: p.print(F("LINE_LOST")); break;     case MISSION_COMPLETE: p.print(F("MISSION_COMPLETE")); break;
    case EMERGENCY_STOP: p.print(F("EMERGENCY_STOP")); break;
    default: p.print(F("FAULT"));
  }
}
void printCode(Print& p, Code c) {
  switch (c) {
    case OK: p.print(F("OK")); break;                         case ESTOP_LATCHED: p.print(F("ESTOP_LATCHED")); break;
    case BAD_SPEED: p.print(F("BAD_SPEED")); break;           case NOT_READY: p.print(F("NOT_READY")); break;
    case BAD_STATE: p.print(F("BAD_STATE")); break;           case WRONG_MISSION: p.print(F("WRONG_MISSION")); break;
    case WRONG_STATION: p.print(F("WRONG_STATION")); break;   case WRONG_BOOT: p.print(F("WRONG_BOOT")); break;
    case COMMAND_ID_COLLISION: p.print(F("COMMAND_ID_COLLISION")); break;
    case EXPIRED_OR_BAD_DEADLINE: p.print(F("EXPIRED_OR_BAD_DEADLINE")); break;
    case STALE_SEQUENCE: p.print(F("STALE_SEQUENCE")); break;
    default: p.print(F("BAD_STATE_OR_COMMAND"));
  }
}

// ---- Ultrasonic: one sensor at a time, echo timed by pin-change interrupts ----------------------------------------
volatile uint8_t usActive = 255;
volatile bool usRising = false, usDone = false;
volatile uint32_t usRise = 0, usWidth = 0;

void echoEdge() {
  uint8_t a = usActive;
  if (a > 2) return;
  if (digitalRead(ECHO[a])) { usRise = micros(); usRising = true; }
  else if (usRising) { usWidth = micros() - usRise; usRising = false; usDone = true; }
}
ISR(PCINT0_vect) { echoEdge(); }   // D10 (PCINT2), D13 (PCINT5)
ISR(PCINT1_vect) { echoEdge(); }   // A1 (PCINT9)

Ranger rangers[3];
uint32_t usNext = 0;

uint16_t median3(const Ranger& r) {
  if (r.n == 1) return r.cm[0];
  if (r.n == 2) return (r.cm[0] + r.cm[1]) / 2;
  uint16_t a = r.cm[0], b = r.cm[1], c = r.cm[2];
  return max(min(a, b), min(max(a, b), c));
}
void ultrasonicService(uint32_t now) {
  if ((int32_t)(now - usNext) < 0) return;
  usNext = now + 35;                                   // ≥30 ms apart: each sensor updates about 9 times a second
  noInterrupts(); uint8_t a = usActive; bool done = usDone; uint32_t w = usWidth; interrupts();
  if (a <= 2 && done && w >= 116 && w <= 23200) {      // 2..400 cm; a timeout is "no reading", never "clear"
    Ranger& r = rangers[a];
    r.cm[r.next] = (uint16_t)(w / 58); r.next = (r.next + 1) % 3; if (r.n < 3) r.n++;
    r.lastValid = now;
  }
  uint8_t next = (a > 2) ? 0 : (a + 1) % 3;
  noInterrupts(); usActive = next; usDone = false; usRising = false; interrupts();
  digitalWrite(TRIG[next], HIGH); delayMicroseconds(10); digitalWrite(TRIG[next], LOW);
}
// Distance in cm, or -1 when the sensor has no recent valid reading.
int rangeCm(uint8_t i, uint32_t now) {
  const Ranger& r = rangers[i];
  if (r.n == 0 || now - r.lastValid > FRONT_STALE_MS) return -1;
  return median3(r);
}

// ---- Sensors -----------------------------------------------------------------------------------------------------
Sensors S;
uint8_t estopCount = 0;

void readSensors(uint32_t now) {
  uint8_t m = 0;
  for (uint8_t i = 0; i < LINE_N; i++) if ((digitalRead(LINE_PINS[i]) == HIGH) == (LINE_BLACK_IS_HIGH == 1)) m |= 1 << (LINE_N - 1 - i);
  S.mask = m;
#if USE_BATTERY_SENSE
  S.batteryV = analogRead(PIN_BATTERY) * (5.0f / 1023.0f) * BATTERY_DIVIDER;
  estopCount = S.batteryV < ESTOP_BELOW_V ? min(estopCount + 1, 3) : 0;
  S.estop = estopCount >= 2;                           // two readings in a row (20 ms) so one noisy sample can't latch
#else
  S.batteryV = NAN; S.estop = false;
#endif
  S.front = rangeCm(0, now); S.left = rangeCm(1, now); S.right = rangeCm(2, now);
}
// Line position: -1 (line far left) .. +1 (far right). False when no channel or every channel sees tape (a marker).
bool linePosition(uint8_t mask, float& error) {
  uint8_t mass = 0; int8_t weighted = 0;
  const int8_t mid = (LINE_N - 1) / 2;
  for (uint8_t i = 0; i < LINE_N; i++) if (mask & (1 << (LINE_N - 1 - i))) { mass++; weighted += (int8_t)i - mid; }
  if (mass == 0 || mass == LINE_N) return false;
  error = (float)weighted / mid / mass;
  return true;
}
bool obstacleClear(int margin) {
  if (S.front < 0 || S.front <= FRONT_STOP_CM + margin) return false;
  if (S.left >= 0 && S.left <= SIDE_STOP_CM + margin) return false;
  if (S.right >= 0 && S.right <= SIDE_STOP_CM + margin) return false;
  return true;
}

// ---- Motors ------------------------------------------------------------------------------------------------------
Drive drive = {0, 0, false};
uint8_t pwmL = 0, pwmR = 0;

uint8_t toPwm(float v) { return v <= 0.01f ? 0 : (uint8_t)(PWM_MIN + min(v, 1.0f) * (PWM_MAX - PWM_MIN) + 0.5f); }
uint8_t ramp(uint8_t current, uint8_t target) {
  if (target == 0) return 0;                           // stopping is immediate
  if (current < PWM_MIN) current = PWM_MIN;            // start straight from the dead band
  return target > current ? min((int)target, current + PWM_RAMP_PER_TICK) : target;
}
void applyDrive() {
  uint8_t tl = drive.enabled ? toPwm(drive.left) : 0, tr = drive.enabled ? toPwm(drive.right) : 0;
  pwmL = ramp(pwmL, tl); pwmR = ramp(pwmR, tr);
  digitalWrite(PIN_IN1, HIGH); digitalWrite(PIN_IN2, LOW);    // forward only: the rover never reverses on its own
  digitalWrite(PIN_IN3, HIGH); digitalWrite(PIN_IN4, LOW);
  analogWrite(PIN_ENA, pwmL); analogWrite(PIN_ENB, pwmR);
}
void motorsOff() {
  drive = {0, 0, false}; pwmL = pwmR = 0;
  digitalWrite(PIN_ENA, LOW); digitalWrite(PIN_ENB, LOW);
}

// ---- Mission state -----------------------------------------------------------------------------------------------
State state = IDLE, resumeTo = IDLE;
char bootId[13];
char missionId[65] = "", stationId[8] = "";
uint32_t lastSeq = 0, visit = 0, heartbeatAt = 0, lastTick = 0, lostSince = 0, stationSince = 0;
uint32_t departSince = 0, clearSince = 0, markerSince = 0, markerClearSince = 0;
uint8_t nextStation = 0;
bool heartbeatSeen = false, ticked = false, lost = false, departing = false, clearHeld = false;
bool markerCandidate = false, markerArmed = true, markerClearing = false;
float baseSpeed = BASE_SPEED, pidIntegral = 0, pidPrevious = 0; bool pidFirst = true;

bool active() {
  return state == LINE_FOLLOWING || state == STATION_REACHED || state == WAITING_FOR_SCAN || state == PAUSED ||
         state == OBSTACLE_STOP;
}
void enter(State s) { state = s; motorsOff(); pidIntegral = pidPrevious = 0; pidFirst = true; lost = false; departing = false; }
bool fresh(uint32_t now) { return heartbeatSeen && now - heartbeatAt < HEARTBEAT_MS; }
// Safe to move: no E-stop, path clear, on the line (or on a marker when leaving one), Pi alive.
bool safe(uint32_t now, bool markerOk) {
  float e;
  return !S.estop && obstacleClear(0) && (linePosition(S.mask, e) || (markerOk && S.mask == LINE_ALL)) && fresh(now);
}
void beginDeparture(uint32_t now) { departing = true; departSince = now; }
void resetMarkers() { markerCandidate = false; markerArmed = true; markerClearing = false; }

// Debounced stop marker: true once per marker. Markers are identical tape strips, so the rover counts them.
bool markerDetected(uint32_t now) {
  if (S.mask != LINE_ALL) {
    markerCandidate = false;
    if (!markerClearing) { markerClearSince = now; markerClearing = true; }
    if (now - markerClearSince >= MARKER_CLEAR_MS) markerArmed = true;
    return false;
  }
  markerClearing = false;
  if (!markerArmed) return false;
  if (!markerCandidate) { markerCandidate = true; markerSince = now; return false; }
  if (now - markerSince >= MARKER_DEBOUNCE_MS) { markerArmed = false; return true; }
  return false;
}

void follow(float error, float dt) {
  dt = constrain(dt, 0.001f, 0.05f);
  float derivative = pidFirst ? 0 : (error - pidPrevious) / dt;
  float candidate = constrain(pidIntegral + error * dt, -INTEGRAL_LIMIT, INTEGRAL_LIMIT);
  float raw = KP * error + KI * candidate + KD * derivative;
  float correction = constrain(raw, -MAX_SPEED, MAX_SPEED);
  if (fabs(raw) <= MAX_SPEED) pidIntegral = candidate;   // anti-windup
  pidPrevious = error; pidFirst = false;
  float base = baseSpeed * (1.0f - 0.65f * min(1.0f, fabs(error)));
  // Positive error = line to the right: the left wheel goes faster.
  drive = {constrain(base + correction, 0.0f, MAX_SPEED), constrain(base - correction, 0.0f, MAX_SPEED), true};
}

void tick(uint32_t now) {
  readSensors(now);
  if (obstacleClear(CLEAR_MARGIN_CM)) { if (!clearHeld) { clearHeld = true; clearSince = now; } }
  else clearHeld = false;
  if (S.estop) { if (state != EMERGENCY_STOP) enter(EMERGENCY_STOP); lastTick = now; ticked = true; return; }
  if (state == EMERGENCY_STOP) return;                  // latched until the Uno restarts
  uint32_t elapsed = ticked ? now - lastTick : 10;
  lastTick = now; ticked = true;
  if (active() && elapsed > MAX_TICK_GAP_MS) { enter(FAULT); return; }
  if (active() && !fresh(now)) { enter(FAULT); return; }
  if (state == CALIBRATING) { enter(IDLE); return; }    // digital channels need no calibration
  if (state == STATION_REACHED) { if (now - stationSince >= SETTLE_MS) enter(WAITING_FOR_SCAN); return; }
  if (state != LINE_FOLLOWING) { motorsOff(); return; }
  if (!obstacleClear(0)) { resumeTo = LINE_FOLLOWING; enter(OBSTACLE_STOP); return; }   // only while moving

  if (departing) {                                       // drive straight off the marker we stopped on
    if (S.mask == LINE_ALL) {
      if (now - departSince > DEPART_MAX_MS) { enter(LINE_LOST); return; }
      drive = {baseSpeed, baseSpeed, true}; return;
    }
    departing = false;
  }
  if (markerDetected(now)) {
    if (nextStation >= STATION_COUNT) { enter(FAULT); return; }   // more markers than configured
    snprintf_P(stationId, sizeof stationId, PSTR("S%u"), (unsigned)(nextStation + 1));
    visit++; stationSince = now; enter(STATION_REACHED); return;
  }
  float error;
  if (!linePosition(S.mask, error)) {
    motorsOff();                                         // stop at once, latch LINE_LOST if it lasts
    if (!lost) { lostSince = now; lost = true; }
    if (now - lostSince >= LINE_LOSS_MS) enter(LINE_LOST);
    return;
  }
  lost = false;
  follow(error, elapsed / 1000.0f);
}

// ---- Serial framing ----------------------------------------------------------------------------------------------
const uint16_t LINE_SIZE = 400, OUT_SIZE = 600;   // longest command the schema allows: 394; longest status: 559
char line[LINE_SIZE + 1]; uint16_t lineLen = 0; bool lineDiscard = false, lineReady = false;
char out[OUT_SIZE]; uint16_t outLen = 0, outPos = 0;

class OutBuffer : public Print {
 public:
  bool overflow = false;
  size_t write(uint8_t c) override { if (outLen < OUT_SIZE) { out[outLen++] = c; return 1; } overflow = true; return 0; }
} outp;

bool outBusy() { return outLen > 0; }
void outDrain() {                                        // never waits for the serial port
  while (outPos < outLen) {
    int room = Serial.availableForWrite();
    if (room <= 0) return;
    uint16_t n = min((uint16_t)room, (uint16_t)(outLen - outPos));
    Serial.write((const uint8_t*)out + outPos, n); outPos += n;
  }
  outLen = outPos = 0;
}
void outFinish() {
  if (outp.overflow) { outLen = 0; outp.overflow = false; return; }   // never send a cut-off message
  outp.write('\n'); outPos = 0;
}
void readSerial() {
  for (uint8_t budget = 64; budget && !lineReady && Serial.available(); budget--) {
    char ch = Serial.read();
    if (ch == '\n') {
      if (!lineDiscard && lineLen > 0) { line[lineLen] = 0; lineReady = true; }
      else lineLen = 0;
      lineDiscard = false;
      continue;
    }
    if (lineDiscard) continue;
    if (lineLen >= LINE_SIZE) { lineDiscard = true; lineLen = 0; continue; }   // oversized: drop through newline
    line[lineLen++] = ch;
  }
}

// ---- Strict flat JSON parser (in place). Accepts only {"key":"string"|number,...}; anything else is rejected. ----
Field fields[12]; uint8_t fieldCount = 0;

char* skipWs(char* p) { while (*p == ' ' || *p == '\t' || *p == '\r') p++; return p; }
char* readString(char* p) {                              // p after the opening quote; returns the closing quote
  for (; *p != '"'; p++) if (*p == 0 || *p == '\\' || (uint8_t)*p < 0x20) return nullptr;
  return p;
}
bool parseFlat(char* p) {
  fieldCount = 0;
  p = skipWs(p);
  if (*p++ != '{') return false;
  p = skipWs(p);
  if (*p == '}') return *skipWs(p + 1) == 0;
  for (;;) {
    if (fieldCount >= 12 || *p++ != '"') return false;
    char* key = p; char* end = readString(p); if (!end) return false;
    *end = 0; p = skipWs(end + 1);
    if (*p++ != ':') return false;
    p = skipWs(p);
    Field f; f.key = key;
    char next;
    if (*p == '"') {
      f.val = p + 1; end = readString(p + 1); if (!end) return false;
      *end = 0; f.str = true; p = skipWs(end + 1); next = *p;
    } else {
      f.val = p; f.str = false;
      while ((*p >= '0' && *p <= '9') || *p == '-' || *p == '+' || *p == '.' || *p == 'e' || *p == 'E') p++;
      if (p == f.val) return false;                      // true/false/null, objects and arrays are not allowed
      next = *p; *p = 0;                                 // cut the token; remember what followed it
      if (next == ' ' || next == '\t' || next == '\r') { p = skipWs(p + 1); next = *p; }
    }
    for (uint8_t i = 0; i < fieldCount; i++) if (!strcmp(fields[i].key, key)) return false;   // duplicate key
    fields[fieldCount++] = f;
    if (next == ',') { p = skipWs(p + 1); continue; }
    if (next == '}') return *skipWs(p + 1) == 0;
    return false;
  }
}
Field* field(PGM_P key) { for (uint8_t i = 0; i < fieldCount; i++) if (!strcmp_P(fields[i].key, key)) return &fields[i]; return nullptr; }
bool asUint(Field* f, uint32_t& v) {
  if (!f || f->str || !*f->val) return false;
  uint32_t r = 0;
  for (const char* p = f->val; *p; p++) {
    if (*p < '0' || *p > '9') return false;
    uint32_t d = *p - '0';
    if (r > (0xFFFFFFFFUL - d) / 10) return false;
    r = r * 10 + d;
  }
  v = r; return true;
}
bool identifier(Field* f, bool emptyOk) {
  if (!f || !f->str) return false;
  size_t n = 0;
  for (const char* p = f->val; *p; p++, n++) {
    char c = *p;
    if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-')) return false;
    if (n >= 64) return false;
  }
  return emptyOk || n > 0;
}
uint32_t fnv(const char* s) { uint32_t h = 2166136261UL; while (*s) { h ^= (uint8_t)*s++; h *= 16777619UL; } return h; }

// ---- Commands ----------------------------------------------------------------------------------------------------
Seen history[8]; uint8_t historyCount = 0, historyNext = 0;   // retries arrive within 450 ms; 8 entries cover > 1.5 s

bool decode(Cmd& c) {
  if (fieldCount != 11) return false;
  uint32_t version;
  Field* type = field(PSTR("type"));
  if (!asUint(field(PSTR("version")), version) || version != 1 || !type || !type->str || strcmp_P(type->val, PSTR("command"))) return false;
  if (!identifier(field(PSTR("command")), false) || !identifier(field(PSTR("command_id")), false) || !identifier(field(PSTR("boot_id")), false) ||
      !identifier(field(PSTR("mission_id")), true) || !identifier(field(PSTR("station_id")), true)) return false;
  if (!asUint(field(PSTR("seq")), c.seq) || !asUint(field(PSTR("expires_at_ms")), c.expires) || !asUint(field(PSTR("visit")), c.visit) ||
      c.visit > 1000000UL) return false;
  Field* sp = field(PSTR("speed"));
  if (!sp || sp->str) return false;
  char* end; double v = strtod(sp->val, &end);
  if (*end || !isfinite(v) || v < 0 || v > 0.5) return false;
  c.speed = (float)v;
  c.op = field(PSTR("command"))->val; c.id = field(PSTR("command_id"))->val; c.boot = field(PSTR("boot_id"))->val;
  c.mission = field(PSTR("mission_id"))->val; c.station = field(PSTR("station_id"))->val;
  return true;
}

Code execute(const Cmd& c, uint32_t now) {
  const char* op = c.op;
  if (!strcmp_P(op, PSTR("GET_STATUS"))) return OK;
  if (!strcmp_P(op, PSTR("HEARTBEAT"))) { heartbeatAt = now; heartbeatSeen = true; return OK; }
  if (state == EMERGENCY_STOP) return ESTOP_LATCHED;
  if (!strcmp_P(op, PSTR("STOP_MISSION"))) { enter(IDLE); missionId[0] = 0; stationId[0] = 0; return OK; }
  if (!strcmp_P(op, PSTR("CALIBRATE_LINE")) && state == IDLE) { enter(CALIBRATING); return OK; }
  if (!strcmp_P(op, PSTR("SET_SPEED")) && state == IDLE) {
    if (c.speed > MAX_SPEED) return BAD_SPEED;
    baseSpeed = c.speed; return OK;
  }
  if (!strcmp_P(op, PSTR("START_MISSION"))) {
    if (state != IDLE && state != MISSION_COMPLETE) return BAD_STATE;
    if (!*c.mission || STATION_COUNT == 0 || !safe(now, false)) return NOT_READY;
    strncpy(missionId, c.mission, sizeof missionId - 1); missionId[sizeof missionId - 1] = 0;
    stationId[0] = 0; visit = 0; nextStation = 0; resetMarkers();
    enter(LINE_FOLLOWING); beginDeparture(now); return OK;
  }
  if (!*missionId || strcmp(c.mission, missionId)) return WRONG_MISSION;
  if (!strcmp_P(op, PSTR("PAUSE_MISSION")) && (state == LINE_FOLLOWING || state == STATION_REACHED ||
                                       state == WAITING_FOR_SCAN || state == OBSTACLE_STOP)) {
    resumeTo = state == OBSTACLE_STOP ? LINE_FOLLOWING : state;
    enter(PAUSED); return OK;
  }
  if (!strcmp_P(op, PSTR("RESUME_MISSION")) && (state == PAUSED || state == OBSTACLE_STOP)) {
    State target = state == OBSTACLE_STOP ? LINE_FOLLOWING : resumeTo;
    if (!safe(now, true)) return NOT_READY;
    if (target == LINE_FOLLOWING && !(clearHeld && now - clearSince >= CLEAR_HOLD_MS)) return NOT_READY;
    // Resuming a scan pause returns to waiting; it never authorises leaving the stop.
    if (target == STATION_REACHED) { enter(STATION_REACHED); stationSince = now; }
    else { enter(target); if (target == LINE_FOLLOWING) beginDeparture(now); }
    return OK;
  }
  if (!strcmp_P(op, PSTR("CONTINUE")) && state == WAITING_FOR_SCAN) {
    if (strcmp(c.station, stationId) || c.visit != visit) return WRONG_STATION;
    if (!safe(now, true)) return NOT_READY;
    nextStation++;
    if (nextStation >= STATION_COUNT) enter(MISSION_COMPLETE);
    else { enter(LINE_FOLLOWING); beginDeparture(now); }
    return OK;
  }
  return BAD_STATE_OR_COMMAND;
}

// ---- Messages to the Pi ------------------------------------------------------------------------------------------
void printNum(Print& p, float v, uint8_t digits) { if (isfinite(v)) p.print(v, digits); else p.print(F("null")); }
void printCm(Print& p, int cm) { if (cm < 0) p.print(F("null")); else p.print(cm / 100.0f, 2); }
// Every message carries the core fields; status messages (full) add the sensor readings. Acks stay short so even
// the longest ids fit the output buffer.
void printCommon(Print& p, bool full) {
  float e; bool onLine = linePosition(S.mask, e);
  p.print(F("{\"version\":1,\"boot_id\":\"")); p.print(bootId);
  p.print(F("\",\"uptime_ms\":")); p.print(millis());
  p.print(F(",\"last_seq\":")); p.print(lastSeq);
  p.print(F(",\"state\":\"")); printState(p, state);
  p.print(F("\",\"mission_id\":\"")); p.print(missionId);
  p.print(F("\",\"station_id\":\"")); p.print(stationId);
  p.print(F("\",\"visit\":")); p.print(visit);
  p.print(F(",\"motors_enabled\":")); p.print(drive.enabled ? F("true") : F("false"));
  p.print(F(",\"hardware_ready\":")); p.print(HARDWARE_READY ? F("true") : F("false"));
  if (!full) return;
  p.print(F(",\"line_calibrated\":true,\"obstacle_valid\":")); p.print(S.front >= 0 ? F("true") : F("false"));
  p.print(F(",\"emergency_stop_input\":")); p.print(S.estop ? F("true") : F("false"));
  p.print(F(",\"marker_id\":")); p.print(S.mask == LINE_ALL ? nextStation + 1 : 0);
  p.print(F(",\"obstacle_m\":")); printCm(p, S.front);
  p.print(F(",\"line_error\":")); if (onLine) p.print(e, 2); else p.print(F("null"));
  p.print(F(",\"motor_left\":")); p.print(drive.enabled ? drive.left : 0.0f, 2);
  p.print(F(",\"motor_right\":")); p.print(drive.enabled ? drive.right : 0.0f, 2);
  p.print(F(",\"line_mask\":")); p.print(S.mask);
  p.print(F(",\"obstacle_left_m\":")); printCm(p, S.left);
  p.print(F(",\"obstacle_right_m\":")); printCm(p, S.right);
  p.print(F(",\"battery_v\":")); printNum(p, S.batteryV, 2);
}
void sendStatus() {
  printCommon(outp, true);
  outp.print(F(",\"type\":\"event\",\"event\":\""));
  outp.print(state == WAITING_FOR_SCAN ? F("STATION_REACHED") : F("STATUS_UPDATE"));
  outp.print(F("\"}"));
  outFinish();
}
void sendAck(const char* id, uint32_t seq, Code code, bool duplicate) {
  printCommon(outp, false);
  outp.print(F(",\"type\":\"ack\",\"command_id\":\"")); outp.print(id);
  outp.print(F("\",\"seq\":")); outp.print(seq);
  outp.print(F(",\"ok\":")); outp.print(code == OK ? F("true") : F("false"));
  outp.print(F(",\"code\":\"")); printCode(outp, code);
  outp.print(F("\",\"duplicate\":")); outp.print(duplicate ? F("true") : F("false"));
  outp.print('}');
  outFinish();
}

void handleLine(uint32_t now) {
  uint32_t lineHash = fnv(line);                         // before parsing: the parser edits the line in place
  if (!parseFlat(line)) return;                          // malformed input never authorises movement
  Field* type = field(PSTR("type"));
  uint32_t version;
  if (fieldCount == 2 && type && type->str && !strcmp_P(type->val, PSTR("status_request")) &&
      asUint(field(PSTR("version")), version) && version == 1) { sendStatus(); return; }
  Cmd c;
  if (!decode(c)) return;
  if (S.estop && state != EMERGENCY_STOP) enter(EMERGENCY_STOP);
  if (strcmp(c.boot, bootId)) { sendAck(c.id, c.seq, WRONG_BOOT, false); return; }
  uint32_t idHash = fnv(c.id);
  for (uint8_t i = 0; i < historyCount; i++) if (history[i].idHash == idHash) {
    if (history[i].lineHash != lineHash) sendAck(c.id, c.seq, COMMAND_ID_COLLISION, false);
    else sendAck(c.id, c.seq, history[i].code, true);   // a retry: answer again, don't run it twice
    return;
  }
  int32_t remaining = (int32_t)(c.expires - now);
  if (remaining <= 0 || (uint32_t)remaining > MAX_COMMAND_TTL_MS) { sendAck(c.id, c.seq, EXPIRED_OR_BAD_DEADLINE, false); return; }
  if (c.seq == 0 || c.seq <= lastSeq) { sendAck(c.id, c.seq, STALE_SEQUENCE, false); return; }
  lastSeq = c.seq;
  Code code = execute(c, now);
  history[historyNext] = {idHash, lineHash, code};
  historyNext = (historyNext + 1) % 8; if (historyCount < 8) historyCount++;
  applyDrive();
  sendAck(c.id, c.seq, code, false);
}

// ---- Arduino entry points ----------------------------------------------------------------------------------------
uint32_t lastControl = 0, lastStatus = 0;

void setup() {
  // Motors off before anything else (the 10 kΩ pull-downs on ENA/ENB cover the reset itself).
  pinMode(PIN_ENA, OUTPUT); pinMode(PIN_ENB, OUTPUT); digitalWrite(PIN_ENA, LOW); digitalWrite(PIN_ENB, LOW);
  pinMode(PIN_IN1, OUTPUT); pinMode(PIN_IN2, OUTPUT); pinMode(PIN_IN3, OUTPUT); pinMode(PIN_IN4, OUTPUT);
  for (uint8_t i = 0; i < LINE_N; i++) pinMode(LINE_PINS[i], INPUT);
  for (uint8_t i = 0; i < 3; i++) { pinMode(TRIG[i], OUTPUT); digitalWrite(TRIG[i], LOW); pinMode(ECHO[i], INPUT); }
  PCICR |= _BV(PCIE0) | _BV(PCIE1);
  PCMSK0 |= _BV(PCINT2) | _BV(PCINT5);
  PCMSK1 |= _BV(PCINT9);

  // Boot id: a boot counter kept in EEPROM plus noise, so every restart is recognisably new to the Pi.
  uint32_t boots; EEPROM.get(0, boots); boots++; EEPROM.put(0, boots);
  randomSeed(boots ^ micros() ^ ((uint32_t)analogRead(PIN_BATTERY) << 16));
  snprintf_P(bootId, sizeof bootId, PSTR("%08lx%04x"), (unsigned long)boots, (unsigned)random(0x10000));

  Serial.begin(115200);
  wdt_enable(WDTO_500MS);                                // a stalled loop restarts the Uno; restart = motors off
  readSensors(millis());
  sendStatus();
}

void loop() {
  wdt_reset();
  uint32_t now = millis();
  ultrasonicService(now);
  if (now - lastControl >= 10) { lastControl = now; tick(now); applyDrive(); }
  outDrain();
  readSerial();
  if (lineReady && !outBusy()) { handleLine(now); lineReady = false; lineLen = 0; }   // the Pi waits for each ack
  if (!outBusy() && !lineReady && now - lastStatus >= 250) { lastStatus = now; sendStatus(); }
}
