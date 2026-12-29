# HydroRover Arduino Uno firmware

The team chose the **Arduino Uno R3** as the rover's microcontroller. It does the time-critical and safety jobs; the
Raspberry Pi 5 does the camera, AI, mission plan and dashboard link (docs/HARDWARE-ASSESSMENT.md §3.2).

| The Uno does | The Pi does |
|---|---|
| Both motors through the L298N (forward only, speed ramp, instant stop) | Camera, servo, AI, photos |
| Line following with the 3-channel IR array (PID) | Mission plan: which stops, which sides, camera time |
| Counting the cross-tape stop markers | Talking to the dashboard |
| Stopping for obstacles (3× HC-SR04) | GPS, LCD, LEDs |
| Motor battery voltage and E-stop sense (A5) | |
| Stopping the motors if the Pi goes quiet for 1 s | |

It speaks the same USB serial protocol as the ESP32 build ([docs/serial-protocol.md](../../docs/serial-protocol.md)),
so the Pi's rover API (`services/rover-api`) works with it unchanged.

Wiring: [docs/HARDWARE-ASSESSMENT.md §10.1](../../docs/HARDWARE-ASSESSMENT.md). Nothing has been tested on the real
rover yet.

## Upload

**Arduino IDE:** open `hydrorover_uno/hydrorover_uno.ino`, choose **Tools → Board → Arduino Uno** and the port, then
**Upload**. No extra libraries are needed.

**PlatformIO:** from this folder, `pio run -t upload`.

Size: about 16 KB of 32 KB flash and 1.6 KB of 2 KB RAM.

## Settings (`hydrorover_uno/config.h`)

Two settings stop the rover from moving until someone sets them on purpose:

| Setting | Default | Set it to |
|---|---|---|
| `STATION_COUNT` | 0 (refuses to start) | The number of cross-tape stop markers on the route |
| `HARDWARE_READY` | 0 (the Pi refuses real missions) | 1, only after every bench check below passes |

Check the other values marked **[CONFIRM]** on the real rover: obstacle distances, PWM dead band and cap, whether the
line array outputs HIGH or LOW over the tape, and the PID gains.

## Bench checks (wheels off the ground)

Do these in order before `HARDWARE_READY 1`. Keep a hand on the E-stop switch.

1. **Motors stay off at power-up and reset.** With the 10 kΩ pull-downs on ENA/ENB, the wheels must not twitch
   when the Uno restarts (unplug and replug USB).
2. **E-stop.** Press the mushroom switch: status shows `"state":"EMERGENCY_STOP"` and `battery_v` near 0. Release it:
   the state stays `EMERGENCY_STOP` until the Uno restarts.
3. **Battery reading.** `battery_v` in the status should match a multimeter on the motor pack (±0.2 V).
4. **Line array.** Move tape under each channel: `line_mask` shows 4, 2, 1 from left to right. If it shows
   the opposite (7 with no tape), flip `LINE_BLACK_IS_HIGH`.
5. **Ultrasonic.** Hold a hand in front of each sensor: `obstacle_m`, `obstacle_left_m`, `obstacle_right_m` drop.
6. **Directions.** Start a mission from the Pi with the line under the centre channel: both wheels turn forward. If
   one turns backwards, swap that motor's two wires (don't change the code).
7. **Steering.** Move the tape left: the left wheel slows. Move it right: the right wheel slows.
8. **Stops.** Put tape under all 3 channels: the wheels stop and the status shows `WAITING_FOR_SCAN` with `S1`.
9. **Safety stops.** Each of these must stop the wheels: a hand in front, lifting the line away, unplugging the Pi's
   USB (within 1 s).

Watch the status by opening the Serial Monitor at 115200 baud **without** the Pi connected. The Uno sends a status
line every 250 ms.

## How it works

- **States** match the protocol: `IDLE`, `LINE_FOLLOWING`, `STATION_REACHED`, `WAITING_FOR_SCAN`, `PAUSED`,
  `OBSTACLE_STOP`, `LINE_LOST`, `MISSION_COMPLETE`, `FAULT`, `EMERGENCY_STOP`.
- **Stops:** all 3 channels on tape for 50 ms = a marker. Put markers on straight sections: on a sharp curve all 3
  can see tape for a moment. Markers are identical, so the Uno counts them (`S1`, `S2`…).
  After `CONTINUE` it drives straight off the marker (up to 1.5 s) and then follows the line again.
- **Obstacles** stop the rover only while it is moving. Resuming needs the path clear (3 cm extra) for 1 s. The Pi
  waits `obstacleWaitSeconds`, then resumes or reports the mission as blocked.
- **Nothing blocks the loop.** Echo pulses are timed by pin-change interrupts, and serial output is sent as the
  transmit buffer frees up, so the 10 ms control loop and the heartbeat watchdog keep running.

### Differences from the ESP32 build

| | ESP32 | Uno |
|---|---|---|
| Longest command line | 1024 bytes | 400 bytes (the schema's longest is 394) |
| Remembered commands for retries | 32 | 8 (retries arrive within 450 ms) |
| Line sensors | Analog, calibrated | Digital; `CALIBRATE_LINE` just returns to `IDLE` |
| Stop markers | ID from a separate detector | Counted tape strips |
| Obstacle stop | Ends the mission | Can be resumed with `RESUME_MISSION` once clear |
| Extra status fields | | `line_mask`, `obstacle_left_m`, `obstacle_right_m`, `battery_v` |
| Acknowledgements | Full status | Core fields only (status messages carry the sensors) |

Manual driving from the dashboard is not in the serial protocol yet. It needs a new command on both the Pi and the
Uno.

## Test on a computer

`test/` runs the real firmware on a PC with simulated pins, echoes, battery and serial port, and drives it with
commands built like the Pi's. It covers framing, retries, deadlines, a full 3-stop mission, obstacles, line loss, a
silent Pi and the E-stop.

```
pip install ziglang        # only if there is no g++ or clang++
python firmware/uno/test/test_uno.py
```

This checks the logic only. The bench checks above are still needed.
