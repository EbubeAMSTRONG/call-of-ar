// Finds people in the camera picture. Runs on the phone; no picture leaves it.
const LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';
let loading, boxes = [], seenAt = -1e9, ranAt = -1e9;

export const loadVision = () => loading ??= (async () => {
  const { FilesetResolver, ObjectDetector } = await import(LIB + '/vision_bundle.mjs');
  const files = await FilesetResolver.forVisionTasks(LIB + '/wasm');
  const make = delegate => ObjectDetector.createFromOptions(files, {
    baseOptions: { modelAssetPath: MODEL, delegate },
    runningMode: 'VIDEO', categoryAllowlist: ['person'], scoreThreshold: .4, maxResults: 6,
  });
  return make('GPU').catch(() => make('CPU'));
})().catch(e => { loading = null; throw e; });

// shortcut: runs on the main thread 8 times a second, move to a worker if aiming stutters on slow phones.
export function look(detector, video, now) {
  if (now - ranAt < 120 || video.readyState < 2 || !video.videoWidth) return;
  ranAt = now;
  boxes = detector.detectForVideo(video, now).detections.map(d => d.boundingBox);
  seenAt = now;
}

// The crosshair is always the centre of the picture, zoomed or not.
export function personInCrosshair(video, now) {
  if (now - seenAt > 400) return false;
  const x = video.videoWidth / 2, y = video.videoHeight / 2;
  return boxes.some(b => x > b.originX + b.width * .12 && x < b.originX + b.width * .88 && y > b.originY && y < b.originY + b.height);
}
