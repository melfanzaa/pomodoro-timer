/* Stand-up check: during a break, use the camera to tell whether you are
 * still sitting at the screen.
 *
 * "Seated" = a face that is close to the camera (large in the frame). Once you
 * stand up and step back, your face is small or leaves the frame (a laptop
 * camera sits at seated head height), which counts as standing.
 *
 * Everything runs in the browser: frames go to an on-device model (MediaPipe
 * face detector, ~230 KB) and are never uploaded or stored. The library and
 * model are fetched from public CDNs the first time the check is used.
 */
const StandCheck = (() => {
  const LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0';
  const MODEL = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
  // Face box wider than 12% of the frame = sitting at the screen. Seated at a
  // laptop, a face is ~15–25% of the frame; at ~1.5 m it's under 10%, where
  // this short-range model stops seeing it at all.
  const SEATED_WIDTH = 0.12;
  const SETTLE_MS = 1200;    // a state must hold this long before it is reported

  let detectorP = null, stream = null, video = null, timer = null;
  let onChange = () => {}, reported = null, candidate = null, since = 0;

  function load() {
    detectorP ||= (async () => {
      const { FilesetResolver, FaceDetector } = await import(`${LIB}/vision_bundle.mjs`);
      const files = await FilesetResolver.forVisionTasks(`${LIB}/wasm`);
      return FaceDetector.createFromOptions(files, {
        baseOptions: { modelAssetPath: MODEL, delegate: 'GPU' },
        runningMode: 'VIDEO',
        minDetectionConfidence: 0.5,
      });
    })();
    detectorP.catch(() => { detectorP = null; }); // allow a retry next break
    return detectorP;
  }

  const supported = () => !!navigator.mediaDevices?.getUserMedia;

  function openCamera() {
    return navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    });
  }

  // Ask for camera permission now (from a click), then release the camera.
  async function prime() {
    if (!supported()) throw Object.assign(new Error('This browser has no camera access'), { code: 'unsupported' });
    const s = await openCamera();
    s.getTracks().forEach(t => t.stop());
    load(); // fetch the model in the background
  }

  function report(state) {
    if (state === reported) return;
    reported = state;
    onChange(state);
  }

  function tick() {
    if (!video || video.readyState < 2 || !video.videoWidth) return;
    if (document.hidden) { candidate = null; return; }
    let det;
    try { det = active.detectForVideo(video, performance.now()); } catch { return; }
    const w = video.videoWidth;
    const seated = det.detections.some(d => d.boundingBox.width / w > SEATED_WIDTH);
    const state = seated ? 'seated' : 'standing';
    const now = performance.now();
    if (state !== candidate) { candidate = state; since = now; }
    else if (now - since >= SETTLE_MS) report(state);
  }

  let active = null;
  async function start(videoEl, cb) {
    stop();
    onChange = cb; reported = null; candidate = null;
    report('loading');
    try {
      if (!supported()) throw Object.assign(new Error('no camera API'), { code: 'unsupported' });
      const [s, detector] = await Promise.all([openCamera(), load()]);
      if (onChange !== cb) { s.getTracks().forEach(t => t.stop()); return; } // stopped meanwhile
      stream = s; active = detector; video = videoEl;
      video.srcObject = stream;
      await video.play().catch(() => {});
      timer = setInterval(tick, 250);
    } catch (err) {
      if (onChange !== cb) return;
      const reason = err?.name === 'NotAllowedError' ? 'camera blocked'
        : err?.name === 'NotFoundError' ? 'no camera found'
        : err?.code === 'unsupported' ? 'camera not available here'
        : 'detector failed to load';
      report('error:' + reason);
    }
  }

  function stop() {
    clearInterval(timer); timer = null;
    stream?.getTracks().forEach(t => t.stop()); stream = null;
    if (video) { video.srcObject = null; video = null; }
    onChange = () => {}; reported = null;
  }

  return { supported, prime, preload: load, start, stop };
})();
