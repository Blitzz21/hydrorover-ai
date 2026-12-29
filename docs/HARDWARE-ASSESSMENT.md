# HydroRover: hardware and architecture assessment

**Stage 1 of the rover build: hardware review, controller choice, wiring, power and pin maps.**
No rover code is written yet. Code starts once this design is confirmed on the bench (see §14).

Every statement is tagged:

- **[VERIFIED]**: checked against the dashboard's actual source code or `docs/ROVER-PROTOCOL.md`.
- **[PROPOSED]**: a design decision made here. It can be changed.
- **[CONFIRM]**: unknown. Someone has to check the physical part before wiring.

> **About the source code.** The task brief says the dashboard source is not available. It is: the dashboard lives in this repository, and its rover API was checked directly. The real API is in §11, and the integration uses only fields that already exist.

---

## 1. Summary

| Decision | Choice |
|---|---|
| Controller architecture | **Arduino Uno R3 (real-time and safety) + Raspberry Pi 5 (camera, AI, GPS, dashboard)**, linked by **USB serial** |
| Pico W | One unit optional, later, as a **wireless handheld joystick**. The second is a spare. |
| ESP32-S3 | **Not used** (not confirmed available, and not needed) |
| Bluetooth module | **Not used** (Pi 5 has Wi-Fi; Uno is on USB) |
| Motor driver | Keep the **L298N**. It handles the current; the problem is its voltage drop (§4). |
| Motor power | **Replace the 4×AA holder** with a 2S Li-ion pack. Keep the AA holder for bench tests only. |
| Line following | The single IR sensor is **not enough** for reliable steering. **The team chose a 3-channel IR line array.** |
| Stop positions | **Cross-tape markers** on the guide line, detected by the line array |
| Emergency stop | **Latching mushroom switch** in the motor battery line. It works without any software. |
| Must-buy items | Pi 5 camera cable (15→22 pin), 3-channel line array, 2S battery + BMS + charger, E-stop switch, fuse, two 5 V buck converters, guide tape (full list in §12) |

**Biggest blockers today:**

1. The **camera cable** probably does not fit the Pi 5.
2. There is **one IR sensor**.
3. There is **no battery that can run the Pi 5 or drive the motors properly**.

---

## 2. Hardware inventory (consolidated)

The inventory in the brief listed some items twice. Each item is counted once below.

| # | Item | Qty | Status | Notes |
|---|---|---|---|---|
| 1 | Rover chassis, 2 wheels, 1 caster | 1 | Confirmed | Two-wheel differential drive, **not 4WD** |
| 2 | DC geared motors (fitted) | 2 | Confirmed | **[CONFIRM]** rated voltage and stall current (§4) |
| 3 | L298N motor driver (ZX-040 board) | 1 | Confirmed | **[CONFIRM]** board has ENA/ENB jumpers and a 5 V regulator jumper |
| 4 | 4×AA battery holder | 1 | Confirmed | Bench use only (§9) |
| 5 | Power switch | 1 | Confirmed | **[CONFIRM]** current rating. Use it for the logic supply. |
| 6 | Arduino Uno R3 | 1 | Confirmed, in use | Main real-time controller |
| 7 | Raspberry Pi 5 | 1 | Confirmed | **[CONFIRM]** RAM size, microSD, cooler |
| 8 | Raspberry Pi Pico W | 2 | Confirmed | Optional handheld (§8.3); one spare |
| 9 | ESP32-S3 | 1 | **Unconfirmed** (previously used) | Excluded |
| 10 | Raspberry Pi Camera Module V2 + ribbon | 1 | Confirmed | IMX219 sensor. **[CONFIRM]** cable type (§7) |
| 11 | HC-SR04 ultrasonic | 3 | Confirmed working | 5 V parts |
| 12 | Infrared sensor | 1 | **Type unknown** | **[CONFIRM]** pins and type (§6) |
| 13 | SG90 servo | 1 | Confirmed | Camera pan |
| 14 | NEO-6M GPS | 1 | Confirmed | **[CONFIRM]** board supply voltage and TX logic level |
| 15 | Bluetooth serial module | 1 | **Model unknown** | Excluded (§8.4) |
| 16 | 16×2 LCD | 1 | Confirmed | **[CONFIRM]** has an I²C backpack (4 pins) or not (16 pins) |
| 17 | Joystick module | 1 | Confirmed | 2 analog axes + button (typical) **[CONFIRM]** |
| 18 | Relay module | 1 | Confirmed | **[CONFIRM]** coil voltage, active-low/high, opto-isolated |
| 19 | LEDs: 2 green, 2 red | 4 | Confirmed | Status lights |
| 20 | Breadboards, jumpers, resistors, screws, brackets | — | Confirmed | Breadboards are for the bench only (§9.6) |

---

## 3. Controller architecture

### 3.1 Options compared

| | 1. Uno + Pi 5 | 2. Pico W + Pi 5 | 3. Uno + Pico W + Pi 5 | 4. ESP32-S3 + Pi 5 |
|---|---|---|---|---|
| HC-SR04 (5 V echo) | Direct, no level shifting | 3 dividers needed | Direct | 3 dividers needed |
| L298N inputs | 5 V logic, direct | 3.3 V works (L298 logic-high threshold is 2.3 V) | Direct | 3.3 V works |
| GPIO count | 18 usable: **tight** (§10.1) | 26: comfortable | Plenty | Plenty |
| Analog in | 6 (10-bit) | 3 | 6 + 3 | Many |
| Already wired / working | **Yes** | No | Partly | Unknown, not confirmed available |
| Link to Pi | USB serial (power + data, no level issues) | USB serial | Two links to maintain | USB serial |
| Software complexity | Low | Low to medium (MicroPython / C) | **High** (three firmwares) | Medium |
| Failure modes | One link | One link | Two links, split safety logic | One link, unknown board state |

### 3.2 Recommendation: Option 1, Arduino Uno R3 + Raspberry Pi 5 [PROPOSED]

- The Uno is **already in use**, and its 5 V I/O matches the HC-SR04s, the L298N and typical IR modules with **no level shifting**.
- Motor control and obstacle stopping run on the Uno. They keep working even if the Pi crashes, the Wi-Fi drops or the AI is busy.
- **USB serial** powers the Uno and carries data on one cable. It is electrically safe: the Pi never sees 5 V on its GPIO.
- The Uno's main weakness is its pin count. It is solved by giving the Uno only the **time-critical** I/O and moving everything slow to the Pi (§10).

**Job split:**

| Arduino Uno R3: real-time and safety | Raspberry Pi 5: brains and connectivity |
|---|---|
| Both motors (PWM, direction, ramping, braking) | Camera capture, AI inference, image storage |
| 3× HC-SR04, auto-stop on obstacle | Mission sequencing (stops, sides, camera time) |
| Line array, line following, stop-marker detection | Dashboard link (`/api/rover/telemetry`, `/api/detections`) |
| Motor-battery / E-stop voltage sensing | GPS (UART) |
| Link watchdog: stops motors if the Pi goes silent | Servo (hardware PWM), LCD, LEDs, relay |

---

## 4. Motors and the L298N

### 4.1 Compatibility check

| Check | Result |
|---|---|
| Current | L298N: 2 A per channel continuous (datasheet). Small geared chassis motors usually stall well under that. **[CONFIRM]** measure stall current: hold the wheel briefly at full power with a multimeter in series. |
| Voltage drop | The L298 uses bipolar transistors. The datasheet gives a total drop of about **1.8 V typical, up to 3.2 V at 1 A**. That is **the real problem**. |
| With 4×AA | 6 V alkaline (sagging to ≈5 V under load) minus ≈2 V leaves **≈3–4 V at the motor**: weak, worse as the cells drain. NiMH (4.8 V) is worse still. |
| With a 2S Li-ion (7.4 V nominal, 8.4 V full) | ≈5.4–6.4 V at the motor. Good for typical 3–6 V geared motors. Cap the PWM in software so the average never exceeds the motor's rating. **[CONFIRM]** rating. |
| Heat | Fine at these currents. Keep the heatsink exposed. |
| Verdict | **Keep the L298N** with a 2S pack. Optional upgrade later: a MOSFET driver (for example TB6612FNG) for far less drop and heat. |

### 4.2 L298N set-up

- **Remove the ENA and ENB jumpers**, so the Uno's PWM controls speed.
- **Add 10 kΩ pull-down resistors from ENA and ENB to GND.** The Uno resets every time the Pi opens the USB serial port. During that ≈1–2 s its pins float, and the pull-downs keep the motors off.
- **5 V regulator jumper:** with a 2S pack (<12 V) it may stay on, but **do not use the L298N's 5 V output for anything** except the L298N's own logic. It cannot power the Pi, the Uno or the servo.

### 4.3 Wiring diagram: L298N, motors and Uno

```
      2S Li-ion (7.4 V) ─[FUSE 3 A]─[E-STOP NC]─┬──────────────► L298N +12V (VS)
                                                │
                                         10 kΩ ─┴─ 10 kΩ ──► GND      (divider midpoint ─► Uno A5)
      2S Li-ion (−) ─────────────────────────────────────────► L298N GND ◄── Uno GND (short wire)

                         ┌─────────── L298N ───────────┐
   Uno D5 (PWM) ───────► │ ENA            OUT1 ├──────► LEFT motor (+)
   Uno D7 ─────────────► │ IN1            OUT2 ├──────► LEFT motor (−)
   Uno D8 ─────────────► │ IN2                 │
   Uno D6 (PWM) ───────► │ ENB            OUT3 ├──────► RIGHT motor (+)
   Uno D4 ─────────────► │ IN3            OUT4 ├──────► RIGHT motor (−)
   Uno D12 ────────────► │ IN4                 │
                         └─────────────────────┘
   ENA ─ 10 kΩ ─ GND,  ENB ─ 10 kΩ ─ GND   (keep motors off during Uno reset)
```

### 4.4 Drive logic [PROPOSED]

| Move | Left (IN1/IN2) | Right (IN3/IN4) | PWM |
|---|---|---|---|
| Forward | H/L | H/L | both = speed |
| Backward | L/H | L/H | both = speed (slow, no rear sensor) |
| Spin left | L/H | H/L | both = turn speed |
| Spin right | H/L | L/H | both = turn speed |
| Gradual turn | both forward | both forward | inner wheel slower: `L = v − k·turn`, `R = v + k·turn` |
| Brake | H/H | H/H | EN high ≈100 ms, then EN low |
| Coast / safe state | any | any | **EN low** |

- Ramp the PWM about 10 steps per 20 ms when accelerating. An emergency or obstacle stop skips the ramp.
- If a wheel turns the wrong way, **swap that motor's two wires**. Do not change the code. **[CONFIRM]** on the bench with wheels off the ground.
- A PWM minimum ("dead band") is needed because geared motors don't start below a certain duty. Measure it per motor on the bench.

---

## 5. Ultrasonic sensors (3× HC-SR04)

### 5.1 Placement [PROPOSED]

Pure side-facing sensors would see the hydroponic channels beside the rover **all the time**, so they would always report "obstacle". The proposed layout instead:

```
                 FRONT
          ╲      │      ╱
     30°   ╲     │     ╱   30°
   [LEFT US] [FRONT US] [RIGHT US]
          ┌────────────────┐
          │                │
       (L wheel)       (R wheel)
          │                │
          └──────(caster)──┘
```

- **Front:** straight ahead, centred, ≈10 cm above the floor **[CONFIRM]** below the channel height.
- **Front-left / front-right:** angled ≈30° outward, to catch objects the front cone (≈15°) misses at the corners.
- Each sensor has its own threshold. The side thresholds are shorter, so the row channels don't trigger stops. Calibrate them in the real rows.

### 5.2 Behaviour on the Uno [PROPOSED]

- **Fire one sensor at a time**, ≥30 ms apart, to avoid crosstalk. Each sensor updates about 8–10 times a second.
- Echo timeout ≈25 ms (≈4 m). A timeout counts as "no reading", **not** "clear".
- Median of the last 3 readings. Reject values under 2 cm or over 400 cm.
- **Auto-stop on the Uno itself** when a validated reading is under the threshold while moving forward. This does not wait for the Pi.
- **Fail-safe:** if the front sensor gives no valid reading for 500 ms, stop. Don't drive blind.
- Then the Pi follows the dashboard rule **[VERIFIED: protocol]**: wait `obstacleWaitSeconds`. If the path clears, resume. If not, report `missionState: "blocked"`, which makes the dashboard pause the mission and raise an alert.
- Resuming after a stop needs the reading to stay **clear for 1 s**, plus a small extra margin (hysteresis).

### 5.3 Electrical

HC-SR04s run on 5 V and their echo outputs are 5 V. **They connect to the Uno directly. No level shifting is needed.** They would need dividers only if they were ever moved to the Pi, Pico or ESP32, which this design avoids.

```
 Uno 5V ──┬── VCC (front)  ┬── VCC (left)  ┬── VCC (right)
 Uno GND ─┴── GND          ┴── GND         ┴── GND
 D9  ─► TRIG front     D10 ◄─ ECHO front
 D11 ─► TRIG left      D13 ◄─ ECHO left
 A0  ─► TRIG right     A1  ◄─ ECHO right        (A0/A1 used as digital pins)
```

---

## 6. Infrared line following

### 6.1 Identify the sensor first [CONFIRM]

| What you see | Type | Usable for |
|---|---|---|
| 3 pins: VCC, GND, DO/OUT, plus a blue trim pot | Single-channel **digital** module | On/off line detection only |
| 4 pins: VCC, GND, DO, **AO** | Single-channel, analog + digital | Line detection and a rough "how far off" value |
| 5+ outputs, several IR emitters in a row | **Multi-channel array** | Proper line following |

### 6.2 Why one sensor is not enough

- One sensor can only say **"on the line" or "off the line"**. When it goes off, it **cannot tell whether the rover drifted left or right**.
- The only one-sensor method is **edge following**: zig-zag along one edge of the tape. It wobbles, is slow, and loses the line on curves. It also **cannot detect stop markers** without confusing them with the line.
- **The team chose a 3-channel IR line-tracking array** (left, centre, right), the minimum for proper line following. The dashboard reads `lineSensors` as a **3-bit mask** (left sensor = bit 2). A 5-channel array would steer more smoothly on curves, but 3 is enough for straight tray rows.

### 6.3 Algorithm with the 3-channel array [PROPOSED]

- Position error from the sensor weights `−1, 0, +1` (averaged over the sensors that see the line): left only = −1, left + centre = −0.5, centre = 0, centre + right = +0.5, right only = +1.
- **PD control** (proportional + derivative) on that error adjusts the left/right wheel speeds. Tune Kp first, then Kd.
- **Line lost** (no sensor sees the line) for >300 ms → stop and report `line lost`. Recovery: one slow, limited sweep (±15°). If the line is still not found, stay stopped and send an alert. No open-ended searching.
- **Stop marker** = a tape strip across the line: **all 3 sensors see the line for ≥50 ms** → stop and count the stop.
- **Keep markers on straight sections.** On a sharp curve all 3 sensors can briefly see tape at once, which would look like a marker. Make the guide tape at least as wide as one sensor's spacing and no wider than two, so normal driving never covers all 3.

### 6.4 How the rover knows where the stops are [PROPOSED]

The IR sensor **cannot** measure distance, and it cannot recognise individual lettuce plants. Recommendation:

- Put **cross-tape markers** on the guide line at each scanning position, centred on the lettuce. The rover counts markers. This needs **no extra hardware** beyond the line array, and the stop positions stay fixed physically.
- The dashboard's `spacingCm` setting then becomes informational. The tape sets the real spacing.
- Optional later: **wheel encoders**, if the chassis motors have encoder discs. They give `speedMps` for the dashboard and a distance check between markers. With the 3-channel array, D2 and D3 (the Uno's interrupt pins) are free for them (§10.1).

### 6.5 Wiring

Typical modules are 5 V with 5 V digital outputs, so they connect directly to the Uno.

| Line array pin | Uno pin |
|---|---|
| VCC / GND | 5V / GND |
| Left (bit 2) | A2 |
| Centre (bit 1) | A3 |
| Right (bit 0) | A4 |

This leaves **D2 and D3 free**. They are the Uno's two external-interrupt pins, so they are the right pins for wheel encoders later (§6.4).

---

## 7. Camera and servo

### 7.1 Camera Module V2 on the Pi 5 [VERIFIED: hardware fact]

- The V2 uses the Sony **IMX219** sensor (8 MP). It is **not** Camera Module 3 (IMX708). The software must use the IMX219 settings.
- **The Pi 5 has smaller 22-pin camera connectors.** The V2 ships with a **15-pin** cable. **[CONFIRM]** If the "existing ribbon cable" is the original 15-pin one, **buy a 15-to-22-pin Pi 5 camera cable**. Get a 300–500 mm one, because the camera sits on a mast.
- Software: Raspberry Pi OS (Bookworm) with **libcamera + Picamera2**. Check the camera with `rpicam-hello --list-cameras`. If it isn't detected, add `camera_auto_detect=0` and `dtoverlay=imx219,cam0` to `/boot/firmware/config.txt`.
- The field of view is fixed at roughly 62° × 49°. **[CONFIRM]** mast height after measuring plant spacing.

### 7.2 Mount [PROPOSED]

```
            camera (tilted ~45° down)
               ┌──┐
               │▣ │◄── light bracket on the servo horn
               └┬─┘
          ┌─────┴─────┐
          │  SG90     │  pans left ⇄ right (servo axis vertical)
          └─────┬─────┘
                │  mast (height [CONFIRM])
                │  ribbon cable runs down the mast
                │  with a loose service loop at the top
       ═════════╧═════════  rover deck
```

- **Pan positions:** e.g. 30° = look at left row, 90° = centre, 150° = look at right row. These are set in software and calibrated on site. **Limit travel** to the angles you need, never the full 0–180°.
- **Ribbon cable:** leave a loose loop of 3–4 cm at the pivot and never fold it sharply. Tape it to the mast with strain relief, so the servo twists the loop and not the connector.
- After each servo move, **wait ≈0.5 s** for it to settle before capturing (vibration blurs the image).
- The camera board is very light, well within the SG90's capability. Keep the bracket light too.

### 7.3 Servo electrical [PROPOSED]

- **Signal:** Pi 5 **GPIO18** (physical pin 12), using **hardware PWM** at 50 Hz. Software PWM causes jitter. Enable it with the `pwm` / `pwm-2chan` device-tree overlay; check `/boot/firmware/overlays/README` for the Pi 5 `func` value. **[CONFIRM]** on the device. A 3.3 V signal drives an SG90 normally.
- **Power:** a **dedicated 5 V buck converter (≥2 A)**, **never** the Pi's or the Uno's 5 V pin. SG90 current spikes can reset the boards. Add a **470–1000 µF capacitor** across the servo supply. **Connect its ground to the common ground.**
- Why on the Pi and not the Uno: the Arduino Servo library disables PWM on pins 9 and 10, and the Uno has no pins to spare. Camera angle is also the Pi's job.

---

## 8. GPS, LCD, joystick, Bluetooth, relay, LEDs

### 8.1 NEO-6M GPS → Pi 5 UART [PROPOSED]

| GPS pin | Pi 5 |
|---|---|
| VCC | 5 V (pin 4) **or** 3.3 V (pin 1): **[CONFIRM]** which your board accepts (most have their own 3.3 V regulator) |
| GND | GND (pin 6) |
| TX | GPIO15 / RXD (pin 10): **[CONFIRM] TX is 3.3 V logic**. Measure with a multimeter. If it is 5 V, use a divider (e.g. 1 kΩ / 2 kΩ). |
| RX | GPIO14 / TXD (pin 8): optional, only for configuring the module |

- Turn off the serial login console and turn on the serial port (`raspi-config` → Interface → Serial). The port then appears as `/dev/ttyAMA0`. NEO-6M default: 9600 baud, NMEA.
- **Use a reading only when** it has a 3D/2D fix (GGA fix > 0, RMC status = A) and ≥4 satellites. Otherwise send `gpsFix: false` and **leave out** the coordinates, so the dashboard shows "—" **[VERIFIED: dashboard behaviour]**.
- **GPS is not for navigation.** Accuracy is metres at best, and worse under greenhouse roofs. It only marks *where the farm is*. The line array steers the rover.

### 8.2 16×2 LCD → Pi 5 [PROPOSED]

Shows: mode (AUTO / MAN / ESTOP), stop number, obstacle cm, line status, battery, link status.

- **If it has a 4-pin I²C backpack (PCF8574):** the backpack needs 5 V to drive the LCD, and its pull-ups would put 5 V on the Pi's I²C pins. **Use an I²C level shifter.** The LV side goes to the Pi's 3.3 V, SDA GPIO2 (pin 3) and SCL GPIO3 (pin 5); the HV side to 5 V and the backpack.
- **If it has 16 pins (no backpack):** wire 4-bit mode with **RW tied to GND**, so the LCD never drives 5 V back into the Pi. The Pi's 3.3 V outputs are high enough for a 5 V LCD's inputs.
  - Pi to LCD: RS→GPIO5 (pin 29), E→GPIO6 (pin 31), D4→GPIO13 (pin 33), D5→GPIO19 (pin 35), D6→GPIO26 (pin 37), D7→GPIO16 (pin 36).
  - VSS→GND, VDD→5 V.
  - V0 (contrast) → ≈1–2.2 kΩ to GND (adjust to taste).
  - Backlight A→5 V through ≈100 Ω (if not built in), K→GND.

### 8.3 Joystick [PROPOSED]

A joystick wired to a moving rover means walking beside it holding a cable. Two stages:

- **Bench stage (now):** joystick on the Uno's spare pins while the single IR sensor is fitted. X→A3, Y→A4, button→D3 (`INPUT_PULLUP`), VCC 5 V. Good for testing motors.
- **Final:** once the line array uses those pins, move the joystick to **one Pico W as a wireless handheld**. Joystick VCC goes to the Pico's **3V3 (pin 36), not 5 V**, so the analog outputs never exceed 3.3 V. X→GP26/ADC0, Y→GP27/ADC1, button→GP22 (pull-up). The Pico sends stick positions to the Pi over Wi-Fi 10 times a second. If nothing arrives for 300 ms, the rover stops.
- Either way, joystick commands go through **the same motor layer and priority rules** as dashboard manual drive (§9.5).

### 8.4 Bluetooth module: excluded [PROPOSED]

- The model is unknown: it might be an HC-05/06, a BLE module or something else. **[CONFIRM]** the marking before any use.
- It is not needed. The Pi 5 has built-in Wi-Fi and Bluetooth, and the Uno talks over USB.
- Adding it would use 2 Uno pins (none are free) and create a second, unauthenticated control path. Keep it for future debugging only.

### 8.5 Relay: optional camera light [PROPOSED]

- **Not used for the emergency stop.** The E-stop is a direct mechanical cut (§9.4).
- A useful job: switching a **small LED light for the camera**, giving even lighting for the AI. That would be a purchase. Pi GPIO24 (pin 18) → relay IN.
- **[CONFIRM]** coil voltage (usually 5 V, powered from 5 V), whether it is active-low, and whether it triggers reliably from a 3.3 V signal. Many opto-isolated modules do; some need a transistor.

### 8.6 Status LEDs → Pi 5 [PROPOSED]

| LED | Pi pin | Meaning |
|---|---|---|
| Green 1 | GPIO17 (pin 11) | Solid = rover software running and ready. Blinking = starting up. |
| Green 2 | GPIO27 (pin 13) | Solid = dashboard online. Blinking = mission running. |
| Red 1 | GPIO22 (pin 15) | Solid = obstacle stop. Blinking = waiting for the path to clear. |
| Red 2 | GPIO23 (pin 16) | Solid = E-stop (hardware or dashboard). Fast blink = fault (line lost, Uno link lost, camera error). |

Each LED: GPIO → **330 Ω** → LED anode, cathode → GND. That gives about 4 mA, safely within Pi GPIO limits.

---

## 9. Power and safety

### 9.1 What needs power

| Load | Supply | Notes |
|---|---|---|
| Raspberry Pi 5 | **5 V, 5 A recommended** (27 W USB-C PD). It runs on 5 V / 3 A, but USB is then limited to 600 mA total. | Enough here: only the Uno is on USB. |
| Uno + 3 HC-SR04 + line array | From the Pi over USB | Roughly 100–250 mA in total. **[CONFIRM]** measure. |
| 2 motors via L298N | 2S Li-ion, 7.4 V | Fused, through the E-stop |
| SG90 | **Separate 5 V buck, ≥2 A** | Large current spikes. Cut by the E-stop too. |
| GPS, LCD, LEDs, level shifter | Pi 5 V / 3.3 V pins | Tens of mA each |
| Relay (if used) | Pi 5 V | ≈70 mA coil, typical |

### 9.2 Is the 4×AA holder enough? No.

- 4×AA cannot power the Pi 5 at all. Under motor load it gives only ≈3–4 V at the motors through the L298N (§4.1).
- **Use it only for bench motor tests**, with the wheels lifted.

### 9.3 Power distribution [PROPOSED]

```
 ┌──────────────── MOTOR SIDE ───────────────────────┐
 │ 2S 18650 Li-ion pack (with BMS)                   │
 │   + ─[FUSE ~3 A]─[E-STOP latching NC]─┬─► L298N VS │──► motors
 │                                       ├─► 5V 2A buck ─► SG90 (+470 µF)
 │                                       └─► 10k/10k divider ─► Uno A5 (battery + E-stop sense)
 │   − ──────────────────────────┐                   │
 └───────────────────────────────┼───────────────────┘
                                 │   COMMON GROUND (one star point)
 ┌──────────────── LOGIC SIDE ───┼───────────────────┐
 │ USB-C PD power bank (5V ≥3A; 5A best)             │
 │   ─[power switch]─► Raspberry Pi 5                │
 │                        ├─ USB ─► Arduino Uno ─► sensors
 │                        ├─ 5V/3V3 ─► GPS, LCD, LEDs│
 │                        └─ GND ───────────────────┘ (joined to motor-side GND)
 └───────────────────────────────────────────────────┘
```

- **Two batteries**, so motor current spikes can't brown out the Pi in the middle of AI or camera work. This is simpler and safer than one pack plus filtering.
- **One common ground:** motor pack (−), L298N GND, servo buck GND, Uno GND and Pi GND all meet at **one point**. Without it, the PWM and sensor signals mean nothing.
- **Fuse** right at the motor pack (+). Start at 3 A; **[CONFIRM]** after measuring stall current (fuse ≈ 1.5× the normal running current of both motors, below the wiring's limit).
- Use **Li-ion cells only with a protection board (BMS) and a proper charger.** Never leave them charging unattended.

### 9.4 Emergency stop: works without software

| Layer | How | Depends on software? |
|---|---|---|
| **1. Hardware E-stop** | Latching red mushroom switch (normally-closed) in the **motor battery line**. Pressing it cuts power to the L298N and the servo. | **No** |
| 2. Uno safety | EN pins low on: obstacle, front sensor fault, line lost, **no message from the Pi for 500 ms** | Uno firmware only |
| 3. Dashboard E-stop | `estop` command → Pi → Uno: motors off until `estop-reset` **[VERIFIED: protocol]** | Wi-Fi and dashboard |

- The Uno reads A5. **≈0 V means "motor power is off"** (E-stop pressed or battery off). The Pi reports `emergencyStop: true` to the dashboard and the red LED lights.
- Releasing the mushroom switch **does not restart the rover by itself**. Motion needs an explicit reset (the dashboard's Reset E-stop, or a button press on the bench).
- **Battery %:** the same A5 reading gives the motor-pack voltage. The Pi converts it to an *approximate* `batteryPercent` (2S: 6.4 V ≈ 0 %, 8.4 V ≈ 100 %). The logic power bank can't be measured, and that is noted on the LCD.

### 9.5 Who controls the motors (priority) [PROPOSED]

1. **Hardware E-stop**: power is physically cut.
2. **Dashboard E-stop**: latched on the Uno until reset.
3. **Safety stops on the Uno**: obstacle, sensor fault, line lost, lost link to the Pi.
4. **Manual drive**: only when the dashboard's *manual mode* is on. In manual mode the handheld joystick, when moved past its dead zone, takes precedence over dashboard nudges.
5. **Autonomous**: only when manual mode is off.

**Only the Pi sends drive commands to the Uno**, so two sources can never fight over the motors. Every drive command on the Uno has a **time-to-live of 300 ms** and the motors stop if it isn't refreshed.

### 9.6 Build quality

Breadboards and jumper wires shake loose on a moving rover. Move the circuit to **soldered perfboard or screw terminals before the first floor test**. Keep the breadboards for the bench.

---

## 10. Pin maps

### 10.1 Arduino Uno R3: final (with the 3-channel line array)

All 18 usable pins are assigned. D0/D1 are reserved for USB serial. **No conflicts:** PWM is only on D5/D6 (Timer0), and no Servo library is used on the Uno.

| Pin | Connected to | Signal | Dir | Level |
|---|---|---|---|---|
| D0 / D1 | USB to Pi 5 | Serial RX/TX, 115200 baud | — | **Do not wire** |
| D2 | Free (wheel encoder, left, later) | Interrupt | — | — |
| D3 | Free (wheel encoder, right, later) | Interrupt | — | — |
| D4 | L298N IN3 | Right motor direction | Out | 5 V |
| D5 | L298N ENA | **Left motor PWM** | Out | 5 V PWM |
| D6 | L298N ENB | **Right motor PWM** | Out | 5 V PWM |
| D7 | L298N IN1 | Left motor direction | Out | 5 V |
| D8 | L298N IN2 | Left motor direction | Out | 5 V |
| D9 | HC-SR04 front TRIG | Trigger pulse | Out | 5 V |
| D10 | HC-SR04 front ECHO | Echo pulse | In | 5 V |
| D11 | HC-SR04 left TRIG | Trigger pulse | Out | 5 V |
| D12 | L298N IN4 | Right motor direction | Out | 5 V |
| D13 | HC-SR04 left ECHO | Echo pulse | In | 5 V (on the R3 the onboard LED is buffered, so this is fine as an input) |
| A0 | HC-SR04 right TRIG | Trigger (pin used as digital) | Out | 5 V |
| A1 | HC-SR04 right ECHO | Echo (pin used as digital) | In | 5 V |
| A2 | Line array left | Digital | In | 5 V |
| A3 | Line array centre | Digital | In | 5 V |
| A4 | Line array right | Digital | In | 5 V |
| A5 | Motor-pack divider | Battery / E-stop sense | Analog in | 0–4.2 V |
| 5V / GND | Sensors, L298N logic GND | Power | — | — |

**Bench stage (before the line array is fitted):** D3 = joystick button, A3 = joystick X, A4 = joystick Y, D2 spare.

### 10.2 Raspberry Pi 5 (3.3 V GPIO, **not 5 V-tolerant**)

| Physical pin | GPIO | Connected to | Signal | Dir | Level / protocol |
|---|---|---|---|---|---|
| 1 | 3V3 | Level shifter LV / GPS (if 3.3 V) | Power | — | 3.3 V |
| 2, 4 | 5V | LCD, level shifter HV, GPS (if 5 V), relay VCC | Power | — | 5 V |
| 3 | GPIO2 | LCD (via level shifter) | SDA | I/O | I²C, 3.3 V side |
| 5 | GPIO3 | LCD (via level shifter) | SCL | Out | I²C, 3.3 V side |
| 8 | GPIO14 | GPS RX (optional) | TXD | Out | UART 3.3 V |
| 10 | GPIO15 | GPS TX | RXD | In | UART **3.3 V only** |
| 11 | GPIO17 | Green LED 1 + 330 Ω | Ready | Out | 3.3 V |
| 12 | GPIO18 | SG90 signal | PWM 50 Hz | Out | 3.3 V hardware PWM |
| 13 | GPIO27 | Green LED 2 + 330 Ω | Online / mission | Out | 3.3 V |
| 15 | GPIO22 | Red LED 1 + 330 Ω | Obstacle | Out | 3.3 V |
| 16 | GPIO23 | Red LED 2 + 330 Ω | E-stop / fault | Out | 3.3 V |
| 18 | GPIO24 | Relay IN (optional) | Light on/off | Out | 3.3 V **[CONFIRM]** module triggers |
| 29, 31, 33, 35, 36, 37 | GPIO5, 6, 13, 19, 16, 26 | LCD RS, E, D4–D7 (**only if there is no backpack**) | Parallel 4-bit | Out | 3.3 V, RW tied to GND |
| 6, 9, 14, 20, 25, 30, 34, 39 | GND | Common ground | — | — | — |
| CAM/DISP 0 | — | Camera V2 via 22-pin cable | MIPI CSI-2 | — | — |
| USB-A | — | Arduino Uno | USB serial | — | — |

No conflicts: I²C (2/3), UART (14/15) and PWM (18) don't overlap with the LED, relay or LCD pins.

### 10.3 Pico W handheld (optional, final stage)

| Pin | GP | Connected to | Note |
|---|---|---|---|
| 31 | GP26 / ADC0 | Joystick X | 0–3.3 V |
| 32 | GP27 / ADC1 | Joystick Y | 0–3.3 V |
| 29 | GP22 | Joystick button | Internal pull-up |
| 36 | 3V3(OUT) | Joystick VCC | **Not 5 V** |
| 38 | GND | Joystick GND | — |
| 39 | VSYS | Battery / USB power bank | 1.8–5.5 V |

---

## 11. Integration with the dashboard (what really exists)

Checked directly against the dashboard code and `docs/ROVER-PROTOCOL.md`. **[VERIFIED]**

### 11.1 Telemetry the rover can actually fill

| Field (exists in the API) | Can we send it? | Source |
|---|---|---|
| `batteryPercent` | Yes, approximate | Uno A5 → motor-pack voltage |
| `latitude`, `longitude`, `gpsFix` | Yes, when there is a fix | NEO-6M |
| `speedMps` | **No.** Leave it out (dashboard shows "—"). | Needs encoders |
| `headingDeg` | **No.** Leave it out. | No compass on board |
| `status`, `emergencyStop`, `manualMode` | Yes | Pi + Uno |
| `missionId`, `missionState`, `stopsCompleted`, `stopsTotal`, `currentStop`, `phase`, `phaseSecondsLeft` | Yes | Pi mission logic + marker count |
| `obstacleCm`, `obstacleDetected`, `blockedSecondsLeft` | Yes | Uno ultrasonics (closest relevant reading) |
| `lineSensors` (3-bit mask) | Yes | Line array: left = bit 2, centre = bit 1, right = bit 0 |
| `lastCommandId`, `events` | Yes | Pi |

### 11.2 Gaps in the current dashboard, to decide later

- **One obstacle field only.** Left and right distances, servo angle, camera state and motor PWM have **no telemetry fields**. For now they go into `events` and the `phase` text. Adding dedicated fields would be a small, separate dashboard change. **Not done; needs your decision.**
- **Low-confidence results.** The dashboard puts every new detection in *Needs review*. It has no confidence threshold, but it raises an alert only for non-healthy results. Proposed rover rule: below the confidence threshold (e.g. 0.70), send `result: "VisibleSymptoms"` with `disease: "Unknown"` and `notes: "Low confidence: …"`, so a person checks it. **[CONFIRM]** this rule or a dashboard change.
- **Length of a manual nudge.** The dashboard sends one `move` per click (speed capped at 0.25 m/s, expires 1.5 s after it was created) and doesn't define how long to drive. Proposed: drive in that direction until a newer command arrives or the `expiresAt` time passes, whichever is first. While manual mode is on, the Pi polls `GET /api/rover/commands` every ≈200 ms, so nudges arrive quickly. The Pi takes its time from the `serverTime` in each reply, so the expiry check doesn't depend on its own clock. **[CONFIRM]**

### 11.3 Detections and photos [VERIFIED: payload]

```json
POST /api/detections
{ "plantId": "R1-S06-L", "station": "R1-S06", "result": "Healthy" | "VisibleSymptoms",
  "disease": "Tipburn" | "DownyMildew" | "BacterialLeafSpot" | "NutrientDeficiency" | "Unknown" | null,
  "confidence": 0.0-1.0, "imageUrl": "/datasets/file/raw/<file>.jpg", "notes": "..." }
```

- `plantId`, `station` and `result` are required. A missing one returns a 400 error.
- The defect type the brief calls **"Other"** is called **`Unknown`** in the API. **"Raw"** is not a result; it is the dataset folder for unlabelled photos.
- Photos: upload with `POST /api/datasets/raw` (multipart, field `files`). The reply gives the saved path. Use `/datasets/file/<path>` as the detection's `imageUrl`, so the photo appears on the detection card.
- If an API key is set on the dashboard, every request needs `X-Api-Key`.

---

## 12. What to buy

| Priority | Item | Why |
|---|---|---|
| **Must** | Pi 5 camera cable, **15-pin to 22-pin**, 300–500 mm | The Pi 5 connector doesn't fit the V2's cable (§7.1) |
| **Must** | **3-channel IR line-tracking array** (team's choice) | Steering and stop markers (§6) |
| **Must** | 2× 18650 Li-ion cells + **2S holder with BMS** + a proper charger | Motor power (§4.1, §9) |
| **Must** | **Latching E-stop mushroom switch**, NC, rated ≥5 A DC | Hardware emergency stop (§9.4) |
| **Must** | Inline fuse holder + fuses (start at 3 A) | Short-circuit protection |
| **Must** | USB-C PD power bank, 5 V ≥3 A (5 A ideal) | Raspberry Pi 5 power |
| **Must** | 5 V buck converter, ≥2 A | Servo supply |
| **Must** | Guide-line tape + contrasting marker tape | Line and stop markers |
| **Must** | 470–1000 µF and 100 nF capacitors | Servo and motor supply smoothing |
| Should | Pi 5 active cooler | Sustained AI inference |
| Should | Perfboard / screw terminals, heat-shrink | Vibration-proof wiring |
| If needed | I²C level shifter (BSS138-type) | Only if the LCD has an I²C backpack |
| If needed | microSD 32 GB+ | **[CONFIRM]** you have one |
| Optional | Small LED light for the camera | Even lighting for the AI, switched by the relay |
| Optional | 2 wheel encoder sensors | Real `speedMps` and distance checks |
| Optional | MOSFET motor driver (e.g. TB6612FNG) | Less voltage drop and heat than the L298N |

---

## 13. Open questions and limitations

**To check on the physical parts:**

1. Motor rated voltage and stall current
2. IR sensor type (pins)
3. LCD backpack: yes or no
4. Whether the GPS TX is 3.3 V
5. Relay coil voltage and trigger level
6. Bluetooth model
7. Camera cable type
8. Pi 5 RAM, and whether there is a microSD card
9. Whether the chassis motors have encoder discs
10. Plant height and row spacing, for the mast height and sensor thresholds
11. Floor surface and colour, to choose the tape colour

**Limitations to accept:**

- There will be **no speed or heading** on the dashboard without encoders or a compass.
- **GPS will be weak or absent** under a greenhouse roof.
- **Battery %** covers the motor pack only.
- **There is no rear sensor**, so reversing is manual and slow only.
- **No AI model exists yet.** Detection needs labelled photos first. The plan:
  1. Collect raw photos with the rover.
  2. Label them in the dashboard's Datasets page.
  3. Train a small image classifier on a PC.
  4. Run it on the Pi 5 with TensorFlow Lite or ONNX Runtime.

  Status today: *model proposed, not trained, not tested, not deployed.*

---

## 14. Next steps (in order)

| Step | What | Done when |
|---|---|---|
| 1 | Answer the open questions in §13 and buy the "Must" items | Parts in hand |
| 2 | **Bench motor test**: wheels off the ground, AA pack, Uno only | Both wheels forward/back/turn; polarity fixed; E-stop cuts power |
| 3 | Sensor bench test: 3× HC-SR04, IR, A5 voltage sense | Stable readings printed over serial |
| 4 | Pi 5 set-up: OS, camera, GPS, serial link to the Uno | `rpicam-hello` works; GPS fix outdoors; heartbeat round-trip with the Uno |
| 5 | Uno firmware: motors, safety, line following, serial protocol | Uno stops on obstacle, on line loss and when the Pi is unplugged |
| 6 | Pi rover software: dashboard link, missions, camera, servo | Dashboard shows the rover online; a mission runs marker to marker |
| 7 | Photo collection → labelling → model training → on-rover AI | Detections appear on the dashboard |

**After this assessment is approved, the next deliverable is:** the Uno firmware and the Pi↔Uno serial protocol (step 5), plus bench-test sketches for steps 2–3. Nothing in this document has been tested on hardware yet.
