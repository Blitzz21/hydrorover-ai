# USB serial protocol v1

115200 baud, UTF-8 JSON, one object per newline. Command payload limit: 1024 bytes on the ESP32, 400 bytes on the Arduino Uno (the schema's longest command is 394), excluding newline. Oversized input is discarded through the next newline. Pi rejects telemetry over 2048 bytes. USB is a trusted local hardware interface; replay defenses do not authenticate a person. Protect physical/OS serial access.

`shared/schemas/command.schema.json` specifies the complete wire command. Send every field, including defaults. The Python model supplies defaults before serializing; the firmware parser requires the canonical complete object and rejects unexpected fields, invalid identifiers, negative/range-invalid numbers and nested payloads. No blocking camera or inference call occurs in the ESP32 loop.

```json
{"version":1,"type":"status_request"}
```

This read-only probe returns an event containing `boot_id`, `uptime_ms`, `last_seq`, `state`, `mission_id`, `station_id`, `visit`, `motors_enabled` and `hardware_ready`. Probe or read status before sending commands. `hardware_ready:false` means the default unconfigured board adapter cannot drive anything.

```json
{"version":1,"type":"command","command":"CONTINUE","command_id":"C42","boot_id":"current_boot_nonce","seq":42,"expires_at_ms":12500,"mission_id":"M1","station_id":"S1","visit":1,"speed":0.2}
```

`expires_at_ms` uses the **ESP32 millisecond clock**, not wall time. Synchronize from fresh telemetry and add the locally elapsed time. The sender uses a 500 ms lease, retries the identical bytes after 150 ms and gives up after 450 ms. Firmware rejects expired leases or leases more than 2000 ms ahead using wrapping 32-bit arithmetic. These are development defaults pending physical timing tests.

Command IDs are unique within a boot. Sequences strictly increase, including heartbeats and rejected state-dependent commands. Use `last_seq+1` after synchronization. Sequence exhaustion requires a controlled reboot; do not wrap to zero. ESP32 caches the last 32 complete commands and acknowledgments. Repeating an identical command returns the cached result without re-executing it. Reusing its ID for different content is rejected. Older commands outside the cache are rejected by sequence. Repeated heartbeats do not refresh the watchdog a second time.

```json
{"version":1,"type":"ack","command_id":"C42","seq":42,"ok":true,"code":"OK","duplicate":false,"boot_id":"current_boot_nonce","uptime_ms":12120,"last_seq":42,"state":"LINE_FOLLOWING","mission_id":"M1","station_id":"S1","visit":1,"motors_enabled":false,"hardware_ready":true}
```

An acknowledgment reports **current** state and outputs. `ok:true` on a duplicate describes the original command's acceptance; it is not a fresh movement authorization. The first steering tick after departure supplies motor output. If the acknowledgment is lost, its outcome is unknown until status is observed. Pi stops the serial worker after its bounded timeout; missing heartbeats then latch an ESP32 fault. No automatic reconnect or resume occurs. Reopen only after inspection and initiate a fresh mission explicitly.

```json
{"version":1,"type":"event","event":"STATION_REACHED","boot_id":"current_boot_nonce","uptime_ms":12000,"last_seq":41,"state":"WAITING_FOR_SCAN","mission_id":"M1","station_id":"S1","visit":1,"motors_enabled":false,"hardware_ready":true}
```

While waiting, this event repeats in periodic status. Deduplicate using boot/mission/station/visit; store camera records by mission/station/visit/side. `visit` increases per station encounter and is required by `CONTINUE`. Unique physical plant IDs are not implemented. Station IDs come from a separate board-specific marker detector and must match the configured itinerary. The default board profile has **no itinerary**.

## Command/state rules

| Command | Allowed behavior |
| --- | --- |
| `HEARTBEAT`, `GET_STATUS` | Allowed in all states; never clear faults |
| `START_MISSION` | IDLE or MISSION_COMPLETE; requires fresh heartbeat, calibrated valid line, clear valid obstacle reading and a configured itinerary |
| `PAUSE_MISSION` | LINE_FOLLOWING, STATION_REACHED or WAITING_FOR_SCAN; disables drive and remembers state |
| `RESUME_MISSION` | PAUSED with fresh safe sensors; returning to WAITING_FOR_SCAN does not depart |
| `CONTINUE` | WAITING_FOR_SCAN only; matching mission, station and visit, fresh safe sensors |
| `STOP_MISSION` | Any non-emergency state to IDLE; explicit new start is still required |
| `CALIBRATE_LINE` | IDLE to CALIBRATING; motors remain disabled; board adapter must reset/sample calibration |
| `SET_SPEED` | IDLE only; bounded normalized output, not a calibrated physical velocity |

Internal transitions: LINE_FOLLOWING → STATION_REACHED when a debounced expected marker appears → WAITING_FOR_SCAN after the configurable settling interval. The interval represents an unverified stopping allowance, not encoder confirmation. Departure from the last configured station enters MISSION_COMPLETE with drive disabled. Clear-gap marker hysteresis prevents re-counting a marker while leaving it. All-white and ambiguous all-black line readings disable motors immediately; persistent loss latches LINE_LOST.

Invalid/stale obstacle readings, communication loss, late control ticks and emergency-stop input override movement. Emergency stop remains latched even after its input clears; ordinary STOP/START/CONTINUE commands cannot reset it. A physical stop circuit must cut drive independently of firmware. The task watchdog resets a stalled ESP32 loop; safe electrical outputs during reset still require the actual driver's enable pull-down and wiring.

Firmware telemetry additionally reports line calibration, normalized line error (nullable), marker ID, obstacle validity/distance (nullable), stop input and normalized motor outputs. These are not calibrated physical speed or stopping-distance measurements. Pi exposes the latest snapshot and GNSS fix through `GET /telemetry`. STOP/PAUSE are prioritized over ordinary queued Pi commands; the currently in-flight command still has its bounded acknowledgment interval.

## Arduino Uno build

The team chose the Arduino Uno. [`firmware/uno`](../firmware/uno/README.md) implements this protocol with these differences: it remembers the last 8 commands for retries (not 32), acknowledgements carry the core fields only (status events carry the sensors), `OBSTACLE_STOP` can be left with `RESUME_MISSION` once the path has been clear for 1 s, stop markers are counted tape strips, and status events add `line_mask`, `obstacle_left_m`, `obstacle_right_m` and `battery_v`.
