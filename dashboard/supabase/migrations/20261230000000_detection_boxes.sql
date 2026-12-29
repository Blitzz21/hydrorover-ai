-- Symptom detector (RF-DETR) boxes on each detection: [{label, confidence, x, y, w, h}], fractions of the photo.
-- Null when the detector did not run (healthy plants, or a rover without the detector model).
alter table public.detections add column if not exists boxes jsonb;
