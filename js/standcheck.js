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
  let onChange = () => {}, onFrame = () => {}, reported = null, candidate = null, since = 0;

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

  async function openCamera() {
    try {
      return await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
    } catch (err) {
      // Some webcams reject the size/facing hints: retry with no hints at all.
      if (err?.name === 'OverconstrainedError') return navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      throw err;
    }
  }

  // Why the camera didn't open, as { short } for the break screen and
  // { long } with the fix, for the setup screen.
  function explain(err) {
    const fromFile = location.protocol === 'file:';
    if (err?.code === 'unsupported') return fromFile
      ? { short: 'blocked for pages opened from a file', long: 'This browser blocks the camera for pages opened from a file. In the project folder run `npm start`, then open http://127.0.0.1:5178.' }
      : { short: 'camera not available here', long: 'This browser does not allow camera access on this page. Try Chrome, or open http://127.0.0.1:5178 via `npm start`.' };
    switch (err?.name) {
      case 'NotAllowedError':
      case 'SecurityError': return { short: 'camera blocked',
        long: 'Camera blocked. Allow it for this page (camera icon in the address bar or site settings), and on a Mac also in System Settings → Privacy & Security → Camera for your browser. Then tick again.' };
      case 'NotFoundError':
      case 'OverconstrainedError': return { short: 'no camera found',
        long: 'No camera found. Connect a webcam, or keep your iPhone nearby to use it as a camera (Continuity Camera). Then tick again.' };
      case 'NotReadableError':
      case 'AbortError': return { short: 'camera busy in another app',
        long: 'The camera is busy or could not start. Close other apps using it (Zoom, FaceTime, Photo Booth…), then tick again.' };
      default: return { short: 'detector failed to load',
        long: `The stand-up check could not start (${err?.name || err?.message || 'unknown error'}). Check your internet connection: the detector loads from a CDN the first time.` };
    }
  }

  // Ask for camera permission now (from a click), then release the camera.
  async function prime() {
    if (!supported()) throw Object.assign(new Error('no camera API'), { code: 'unsupported' });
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
    const w = video.videoWidth, h = video.videoHeight;
    // Biggest face, as fractions of the frame (for drawing a box on the preview).
    const big = det.detections.map(d => d.boundingBox).sort((a, b) => b.width - a.width)[0];
    onFrame(big ? { x: big.originX / w, y: big.originY / h, w: big.width / w, h: big.height / h } : null, w / h);
    const seated = !!big && big.width / w > SEATED_WIDTH;
    const state = seated ? 'seated' : 'standing';
    const now = performance.now();
    if (state !== candidate) { candidate = state; since = now; }
    else if (now - since >= SETTLE_MS) report(state);
  }

  let active = null;
  // cb(state): 'loading' | 'seated' | 'standing' | 'error:<reason>'
  // frameCb(face | null, aspect): every detection, face as fractions of the frame.
  async function start(videoEl, cb, frameCb = () => {}) {
    stop();
    onChange = cb; onFrame = frameCb; reported = null; candidate = null;
    report('loading');
    try {
      if (!supported()) throw Object.assign(new Error('no camera API'), { code: 'unsupported' });
      const detectorP = load();
      const s = await openCamera();
      if (onChange !== cb) { s.getTracks().forEach(t => t.stop()); return; } // stopped meanwhile
      // Show the camera straight away; detection starts once the model is ready.
      stream = s; video = videoEl;
      video.srcObject = stream;
      await video.play().catch(() => {});
      const detector = await detectorP;
      if (onChange !== cb) return;
      active = detector;
      timer = setInterval(tick, 250);
    } catch (err) {
      if (onChange !== cb) return;
      // Don't leave the camera on when there's nothing to detect with.
      stream?.getTracks().forEach(t => t.stop()); stream = null;
      if (video) { video.srcObject = null; video = null; }
      console.info('[stand check]', err);
      report('error:' + explain(err).short);
    }
  }

  function stop() {
    clearInterval(timer); timer = null;
    stream?.getTracks().forEach(t => t.stop()); stream = null;
    if (video) { video.srcObject = null; video = null; }
    onChange = () => {}; onFrame = () => {}; reported = null; active = null;
  }

  return { supported, explain, prime, preload: load, start, stop };
})();
