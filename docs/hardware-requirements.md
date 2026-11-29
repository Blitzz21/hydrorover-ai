# Tray and hardware feasibility gates

The red annotation denotes the intended navigation loop; it is not a physical red line that the code should follow. The handoff requires a black strip and downward reflectance sensing.

Observed in the supplied photo: a perforated styrofoam growing board, planting holes close to/crossed by the drawn route, near-square drawn end turns, planted neighboring boards and what appears to be a cord spanning the board. Perspective prevents reliable dimensional measurement. The picture does not establish that either proposed lane is 18–20 cm wide, that the deck supports the loaded rover, or that the corners are traversable.

With a 13.5 cm chassis in an 18–20 cm lane, nominal centered side clearance is only 2.25–3.25 cm. Camera mounts, sensor bars, wheels and mature leaves may consume it. A 15 by 13.5 cm rectangle rotated about its center sweeps a circle approximately 20.18 cm in diameter; that is only a geometric lower bound for a centered pivot, not a 4WD turning-radius specification. A turn made around a different instantaneous center needs a different envelope.

Before elevated tests:

- Measure board dimensions, hole diameter/spacing, every wheel-support corridor and both turn areas. Mark the complete swept footprint, not merely the strip centerline.
- Weigh the assembled rover; check board support, local wheel pressure, deck bending, seams, moisture and traction. Styrofoam may be a floating raft: verify the actual support and load capacity.
- Keep wheels away from uncovered holes. Redesign the route or install a secured load-spreading deck/track if continuous support is absent. A front ultrasonic sensor does not detect a wheel dropping into a hole or driving off an edge.
- Remove/reposition any cross-path cord and verify overhead camera clearance and mature-plant encroachment.
- Replace sharp drawn corners with curves that the actual chassis and sensor offset can follow, or separately validate an explicit corner maneuver. PID cannot compensate for impossible geometry.
- Start with a flat supported floor course; test physical emergency stop, line loss, obstacle response and measured stopping distance before any tray trial.

## Component decisions

Prefer a 5–8 channel calibrated reflectance array with known 3.3 V compatibility; select its technology and mounting height after testing wet/light/dark tray surfaces. Encoders improve measured travel and stopping logs but do not establish plant identity. Use separately detectable station markers with a start/home reference; a black patch cannot inherently encode a unique station. Firmware supports indexed visits; physical marker implementation remains pending.

Do not approve L298N merely because it appears in the manuscript. Check actual motor voltage, total per-channel stall current (including parallel motors), driver voltage loss and dissipation before choosing the bridge. Implement motors-disabled boot, driver-enable pull-down, suitable protection/regulators and a physical circuit that removes drive power independently of software. Exact ratings and pins are intentionally unspecified.

Use two fixed camera adapters to match the current thesis. First measure one camera's focus, field of view, mounting height and visibility on both plant sides; then verify both mounted cameras fit the corridor. A pan camera adds settling and clearance requirements and is an alternate configuration, not an assumed simplification. Pi Camera Module 3 integration uses Picamera2; validate its cables and camera indices on the Pi.

GPS supplies nullable geographic metadata. Use station and visit identifiers for scans. Receiver selection and fix freshness require site tests; no coordinate is synthesized when a fix is absent.

## Manuscript issues discovered while reading

- The later User Acceptance scale includes `7.01–7.40` on a seven-point scale, overlapping ranges and labels inconsistent with Table 2. Correct it before using the questionnaire.
- The data-gathering text says images are duplicated to remove duplicates. Specify deduplication and grouping of related plant/session captures.
- References are repeated. Keep a single reviewed bibliography.
- Specify whether the growing board is a rigid supported deck or a floating raft. Hardware feasibility depends on that distinction.

These notes do not edit the source thesis.
