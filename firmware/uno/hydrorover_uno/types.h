#pragma once
// Types shared by the sketch. They live here because the Arduino tools put generated function prototypes above
// everything in the .ino file, so types used in function signatures must be declared in a header.
#include <stdint.h>

// States and answer codes: names match docs/serial-protocol.md.
enum State : uint8_t { IDLE, CALIBRATING, LINE_FOLLOWING, STATION_REACHED, WAITING_FOR_SCAN, PAUSED,
                       OBSTACLE_STOP, LINE_LOST, MISSION_COMPLETE, FAULT, EMERGENCY_STOP };
enum Code : uint8_t { OK, ESTOP_LATCHED, BAD_SPEED, NOT_READY, BAD_STATE, WRONG_MISSION, WRONG_STATION,
                      BAD_STATE_OR_COMMAND, WRONG_BOOT, COMMAND_ID_COLLISION, EXPIRED_OR_BAD_DEADLINE,
                      STALE_SEQUENCE };

struct Ranger { uint16_t cm[3]; uint8_t n, next; uint32_t lastValid; };   // last 3 valid readings of one sensor
struct Sensors { uint8_t mask; bool estop; float batteryV; int front, left, right; };   // distances in cm, -1 = none
struct Drive { float left, right; bool enabled; };                          // normalised wheel speeds
struct Field { const char* key; char* val; bool str; };                     // one key/value of a parsed JSON line
struct Cmd { const char *op, *id, *boot, *mission, *station; uint32_t seq, expires, visit; float speed; };
struct Seen { uint32_t idHash, lineHash; Code code; };                      // recent command, to answer retries
