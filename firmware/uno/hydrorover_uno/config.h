#pragma once
// HydroRover Arduino Uno settings. Values marked [CONFIRM] must be checked on the real rover before the first floor test.
// Wiring follows docs/HARDWARE-ASSESSMENT.md §10.1.

// ---- Safety gate ------------------------------------------------------------------------------------------------
// The Pi refuses to start a real mission while this is 0. Set it to 1 only after the bench checks in
// firmware/uno/README.md (wheels off the ground, motor directions, sensors, E-stop).
#ifndef HARDWARE_READY
#define HARDWARE_READY 0
#endif

// Number of cross-tape stop markers on the route. 0 = not set: START_MISSION is refused. [CONFIRM]
#ifndef STATION_COUNT
#define STATION_COUNT 0
#endif

// ---- Line array (5 digital channels, leftmost = D2) ---------------------------------------------------------------
// 1 if a channel's output is HIGH over the black tape, 0 if it is LOW over the tape. [CONFIRM] with the real module.
#define LINE_BLACK_IS_HIGH 1
#define LINE_LOSS_MS 300          // no line for this long -> LINE_LOST (motors already stop on the first lost reading)
#define MARKER_DEBOUNCE_MS 50     // all 5 channels on tape this long = a stop marker
#define MARKER_CLEAR_MS 100       // must be off the marker this long before the next one counts
#define DEPART_MAX_MS 1500        // leaving a marker: give up (LINE_LOST) if still on it after this long
#define SETTLE_MS 250             // wait after stopping at a marker before the scan may start

// ---- Ultrasonic sensors (front, front-left, front-right) ----------------------------------------------------------
#define FRONT_STOP_CM 20          // [CONFIRM] stopping distance in the real rows
#define SIDE_STOP_CM 12           // shorter, so the row channels beside the rover don't trigger stops [CONFIRM]
#define CLEAR_MARGIN_CM 3         // resuming after an obstacle needs this much extra room...
#define CLEAR_HOLD_MS 1000        // ...for this long
#define FRONT_STALE_MS 500        // no valid front reading for this long -> treated as blocked (don't drive blind)

// ---- Motors (L298N) -----------------------------------------------------------------------------------------------
#define PWM_MIN 70                // dead band: below this duty the geared motors don't turn [CONFIRM per motor]
#define PWM_MAX 200               // cap so the average voltage stays within the motor rating [CONFIRM]
#define PWM_RAMP_PER_TICK 5       // acceleration limit per 10 ms tick; stopping is always immediate
#define BASE_SPEED 0.20f          // normalised 0..MAX_SPEED (not m/s)
#define MAX_SPEED 0.50f
#define KP 0.20f                  // line-following PID; tune KP first, then KD [CONFIRM]
#define KI 0.01f
#define KD 0.002f
#define INTEGRAL_LIMIT 0.50f

// ---- Motor battery / E-stop sense on A5 (10k/10k divider from the motor pack after the E-stop switch) ---------------
#define USE_BATTERY_SENSE 1       // 0 on the bench without the divider: A5 then floats and must not be read
#define BATTERY_DIVIDER 2.0f
#define ESTOP_BELOW_V 3.0f        // motor pack under this = power cut (E-stop pressed or battery off)

// ---- Link to the Pi ---------------------------------------------------------------------------------------------
#define HEARTBEAT_MS 1000         // no heartbeat from the Pi for this long during a mission -> FAULT, motors off
#define MAX_TICK_GAP_MS 50        // control loop stalled this long during a mission -> FAULT
#define MAX_COMMAND_TTL_MS 2000
